import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client, demo, SITE } from './helpers.js';
import { hmac, sha256 } from '../src/http.js';
import { one, all, run } from '../src/db.js';
import { ingest } from '../src/ingest.js';
import { reconcile, accountId } from '../src/stripe.js';
import { csvCell } from '../src/members/dashboard.js';
import { safeNext } from '../src/members/auth.js';
import { templates } from '../src/email.js';

const nowS = () => Math.floor(Date.now() / 1000), DAY = 86400;

// An in-memory stand-in for the Stripe API. Nothing leaves the process.
function stripe() {
  const s = { sessions: {}, subs: {}, invoices: {}, calls: [], n: 0 };
  s.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.hostname !== 'api.stripe.com') throw new Error('network is disabled in tests');
    const path = u.pathname.slice(4), body = Object.fromEntries(new URLSearchParams(o.body || ''));
    s.calls.push({ method: o.method, path, body });
    const ok = x => new Response(JSON.stringify(x)), missing = () => new Response('{}', { status: 404 });
    if (o.method === 'POST' && path === 'checkout/sessions') {
      const id = 'cs_test_' + ++s.n;
      s.sessions[id] = { id, mode: 'subscription', status: 'open', payment_status: 'unpaid', client_reference_id: body.client_reference_id, url: 'https://checkout.stripe.com/c/' + id };
      return ok(s.sessions[id]);
    }
    if (path === 'billing_portal/sessions') return ok({ url: 'https://billing.stripe.com/p/' + body.customer });
    if (path === 'invoice_payments') return ok({ data: [] });
    const [kind, id] = [path.slice(0, path.lastIndexOf('/')), path.slice(path.lastIndexOf('/') + 1)];
    if (kind === 'subscriptions' && s.subs[id] && o.method === 'POST') s.subs[id].cancel_at_period_end = body.cancel_at_period_end === 'true';
    if (kind === 'subscriptions' && s.subs[id] && o.method === 'DELETE') s.subs[id].status = 'canceled';
    const found = { 'checkout/sessions': s.sessions, subscriptions: s.subs, invoices: s.invoices }[kind]?.[id];
    return found ? ok(found) : missing();
  };
  // Marks a session paid, as if the customer completed Stripe's page.
  s.pay = (id, address, payment_status = 'paid') => {
    const n = id.split('_').pop(), sub = 'sub_' + n;
    s.subs[sub] = { id: sub, customer: 'cus_' + n, status: payment_status === 'paid' ? 'active' : 'incomplete', metadata: { checkout_id: s.sessions[id].client_reference_id }, items: { data: [{ price: { id: 'price_test' }, current_period_start: nowS(), current_period_end: nowS() + 30 * DAY }] }, cancel_at_period_end: false };
    Object.assign(s.sessions[id], { status: 'complete', payment_status, subscription: sub, customer: 'cus_' + n, amount_total: 999, customer_details: { email: address } });
    return s.sessions[id];
  };
  return s;
}
const setup = async (extra = {}) => {
  const s = stripe(), env = makeEnv({ fetch: s.fetch, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_ID: 'price_test', STRIPE_WEBHOOK_SECRET: 'whsec_test', CRON_TOKEN: 'cron-token', ...extra });
  // Above the 10-record minimum, so the searched area may be sold.
  await seed(env, 12);
  return { s, env };
};
let events = 0;
async function hook(env, type, object, { id = 'evt_' + ++events, created = nowS(), secret = 'whsec_test', at = nowS() } = {}) {
  const body = JSON.stringify({ id, type, created, data: { object } });
  return client(env).call('/api/stripe/webhook', { method: 'POST', body, headers: { Origin: 'https://stripe.test', 'Stripe-Signature': `t=${at},v1=${await hmac(secret, at + '.' + body)}` } });
}
const start = async (who, body = {}) => {
  const r = await who.post('/checkout', { consent_immediate: 'yes', area: 'nottingham', trade: 'roofers', ...body });
  return { r, id: r.location?.split('/').pop() };
};
async function member(env, s, address) {
  const who = client(env), { id } = await start(who);
  s.pay(id, address);
  const r = await who.get('/checkout/success?session_id=' + id);
  assert.equal(r.location, '/dashboard?welcome=1');
  return { who, id, sub: s.sessions[id].subscription, user: await one(env, 'SELECT * FROM users WHERE email=?', address) };
}
const count = async (env, table, where = '1=1') => (await one(env, `SELECT COUNT(*) n FROM ${table} WHERE ${where}`)).n;
const loginToken = async (env, address) => {
  const row = await one(env, "SELECT data FROM outbox WHERE template='login' AND email=? ORDER BY id DESC LIMIT 1", address);
  return row && new URL(JSON.parse(row.data).link).searchParams.get('t');
};

test('checkout needs consent and configuration, uses only the server price and records consent', async () => {
  const { s, env } = await setup(), who = client(env);
  const page = await who.get('/checkout?area=nottingham&trade=roofers&project=abc');
  assert.match(page.text, /£9\.99/); assert.match(page.text, /not VAT registered/i); assert.match(page.text, /refund-policy/);
  assert.match(page.text, /name="project" value="abc"/);
  assert.match(page.text, /Subscribe and pay £9\.99 per month/); assert.match(page.text, /14-day cooling-off/); assert.match(page.text, /I agree to the terms of service/); assert.match(page.text, /Before you pay/);
  assert.doesNotMatch(page.text, /checked/);
  const refused = await who.post('/checkout', { area: 'nottingham' });
  assert.equal(refused.status, 400); assert.equal(s.calls.length, 0);
  const { r } = await start(who, { price: 'price_evil', radius: '10', outcode: 'ng1 1aa' });
  assert.equal(r.status, 303); assert.match(r.location, /^https:\/\/checkout\.stripe\.com\//);
  assert.match(r.headers.get('Set-Cookie'), /HttpOnly/);
  const sent = s.calls.at(-1).body;
  assert.equal(sent['line_items[0][price]'], 'price_test'); assert.equal(sent.mode, 'subscription');
  assert.ok(!JSON.stringify(sent).includes('price_evil'));
  const ctx = JSON.parse((await one(env, 'SELECT context FROM checkouts')).context);
  assert.ok(ctx.consent_immediate_at); assert.ok(ctx.terms_version); assert.match(sent['custom_text[submit][message]'], /obligation to pay £9\.99/); assert.equal(ctx.outcode, 'NG1'); assert.equal(ctx.radius, 10);

  for (const extra of [{ STRIPE_PRICE_ID: '' }, { STRIPE_SECRET_KEY: 'sk_live_x' }]) {
    const x = await setup(extra), res = await start(client(x.env));
    assert.match(res.r.text, /not open yet/); assert.equal(x.s.calls.length, 0);
  }
  await run(env, "INSERT INTO settings VALUES('config',?)", '{"checkoutEnabled":false}');
  assert.match((await client(env).get('/checkout')).text, /not open yet/);
});

test('cancelled checkout keeps the search', async () => {
  const { env } = await setup(), r = await client(env).get('/checkout/cancel?area=nottingham&trade=roofers&next=//evil');
  assert.match(r.text, /href="\/checkout\?area=nottingham&amp;trade=roofers"/);
  assert.match(r.text, /not been charged/); assert.ok(!r.text.includes('evil'));
});

test('the success URL alone grants nothing; verified payment signs in the paying browser once', async () => {
  const { s, env } = await setup(), who = client(env), { id } = await start(who);
  const early = await who.get('/checkout/success?session_id=' + id);
  assert.match(early.text, /not been paid/); assert.equal(await count(env, 'users'), 0);
  assert.match((await who.get('/checkout/success?session_id=cs_test_999')).text, /could not find/);
  s.pay(id, 'new@example.test');
  const stranger = client(env), other = await stranger.get('/checkout/success?session_id=' + id);
  assert.match(other.text, /check your email/i); assert.ok(!stranger.jar.dlx_s);
  const mine = await who.get('/checkout/success?session_id=' + id);
  assert.equal(mine.location, '/dashboard?welcome=1'); assert.ok(who.jar.dlx_s);
  const user = await one(env, 'SELECT * FROM users');
  assert.equal(user.id, await accountId((await one(env, 'SELECT id FROM checkouts')).id));
  assert.equal(JSON.parse(user.prefs).trade, 'roofers');
  assert.match((await who.get('/dashboard')).text, /DEMO new dwelling/);
  for (const again of [await who.get('/checkout'), (await start(who)).r]) {
    assert.match(again.text, /Open my dashboard/); assert.doesNotMatch(again.text, /Subscribe|£9\.99/);
  }
  assert.equal(s.calls.filter(x => x.method === 'POST' && x.path === 'checkout/sessions').length, 1);
  assert.equal(await count(env, 'outbox', "template='welcome'"), 1);
  assert.equal(await count(env, 'events', "name='membership_activated'"), 1);
});

test('paying with an existing account email never signs the payer in or changes its settings', async () => {
  const { s, env } = await setup();
  await run(env, "INSERT INTO users(id,email,created,prefs) VALUES('victim','victim@example.test','2026-01-01','{\"trade\":\"plumbers\"}')");
  const who = client(env), { id } = await start(who);
  s.pay(id, 'Victim@Example.test');
  const r = await who.get('/checkout/success?session_id=' + id);
  assert.equal(r.status, 200); assert.ok(!who.jar.dlx_s);
  await who.get('/checkout/success?session_id=' + id);
  assert.equal(await count(env, 'outbox', "template='login'"), 1);
  assert.equal(await count(env, 'users'), 1);
  assert.equal((await one(env, 'SELECT prefs FROM users')).prefs, '{"trade":"plumbers"}');
  // Nor may a payment mint an administrator session.
  const admin = client(env), a = await start(admin);
  s.pay(a.id, 'admin@example.test');
  await admin.get('/checkout/success?session_id=' + a.id);
  assert.ok(!admin.jar.dlx_s);
});

test('webhooks: bad signature, stale timestamp, duplicates and any order', async () => {
  const { s, env } = await setup(), { id } = await start(client(env));
  const session = s.pay(id, 'hook@example.test'), sub = s.subs[session.subscription];
  assert.equal((await hook(env, 'checkout.session.completed', session, { secret: 'wrong' })).status, 400);
  assert.equal((await hook(env, 'checkout.session.completed', session, { at: nowS() - 600 })).status, 400);
  assert.equal(await count(env, 'users'), 0);
  // The subscription event arrives first: nothing is granted until the checkout is verified.
  assert.equal((await hook(env, 'customer.subscription.created', sub)).status, 200);
  assert.equal(await count(env, 'subscriptions'), 0);
  const first = await hook(env, 'checkout.session.completed', session, { id: 'evt_dup' });
  assert.equal(first.status, 200);
  assert.match((await hook(env, 'checkout.session.completed', session, { id: 'evt_dup' })).text, /duplicate/);
  await hook(env, 'checkout.session.completed', session);
  assert.equal(await count(env, 'subscriptions', "status='active'"), 1);
  assert.equal(await count(env, 'outbox', "template='welcome'"), 1);
  // An old "active" update delivered after cancellation must not bring access back.
  const stale = structuredClone(sub);
  sub.status = 'canceled';
  await hook(env, 'customer.subscription.deleted', sub);
  await hook(env, 'customer.subscription.updated', stale, { created: nowS() - 100 });
  assert.equal((await one(env, 'SELECT status FROM subscriptions')).status, 'canceled');
  delete s.subs[sub.id];
  await hook(env, 'customer.subscription.updated', stale, { created: nowS() - 100 });
  assert.equal((await one(env, 'SELECT status FROM subscriptions')).status, 'canceled');
});

test('a failed delivery is not marked processed, so the retry works', async () => {
  const { s, env } = await setup(), { id } = await start(client(env));
  const session = s.pay(id, 'retry@example.test'), sub = s.subs[session.subscription];
  delete s.subs[sub.id];
  assert.equal((await hook(env, 'checkout.session.completed', session, { id: 'evt_r' })).status, 500);
  s.subs[sub.id] = sub;
  assert.equal((await hook(env, 'checkout.session.completed', session, { id: 'evt_r' })).status, 200);
  assert.equal(await count(env, 'subscriptions'), 1);
});

test('delayed payment: pending, then success or failure', async () => {
  const { s, env } = await setup(), who = client(env), { id } = await start(who);
  const session = s.pay(id, 'slow@example.test', 'unpaid');
  assert.match((await who.get('/checkout/success?session_id=' + id)).text, /still processing/);
  assert.equal(await count(env, 'users'), 0);
  await hook(env, 'checkout.session.async_payment_failed', session);
  assert.equal(await count(env, 'outbox', "template='payment-failed'"), 1);
  assert.equal(await count(env, 'users'), 0);
  s.pay(id, 'slow@example.test');
  await hook(env, 'checkout.session.async_payment_succeeded', s.sessions[id]);
  assert.equal(await count(env, 'subscriptions', "status='active'"), 1);
});

test('renewal, failed payment, cancellation and refund', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'pay@example.test'), sub = s.subs[m.sub];
  const invoice = (id, extra) => ({ id, customer: sub.customer, currency: 'gbp', amount_paid: 999, parent: { subscription_details: { subscription: sub.id } }, payment_intent: 'pi_' + id, billing_reason: 'subscription_cycle', ...extra });
  await hook(env, 'invoice.paid', invoice('in_1'));
  await hook(env, 'invoice.paid', invoice('in_1'));
  assert.equal(await count(env, 'payments', "status='paid' AND amount=999"), 1);
  assert.equal(await count(env, 'events', "name='renewal'"), 1);
  await hook(env, 'invoice.paid', { id: 'in_other', customer: 'cus_other', amount_paid: 5000, lines: { data: [{ price: { id: 'price_other' } }] } });
  assert.equal(await count(env, 'payments'), 1);

  // past_due: Stripe has moved to the new period; grace runs from the last paid one.
  sub.status = 'past_due';
  sub.items.data[0].current_period_start = nowS() - 2 * DAY;
  await hook(env, 'invoice.payment_failed', invoice('in_2', { amount_paid: 0 }));
  assert.equal(await count(env, 'payments', "id='in_2' AND status='failed' AND amount=0"), 1);
  assert.equal(await count(env, 'outbox', "template='payment-failed'"), 1);
  assert.match((await m.who.get('/dashboard')).text, /DEMO new dwelling/);
  sub.items.data[0].current_period_start = nowS() - 8 * DAY;
  await hook(env, 'customer.subscription.updated', sub);
  assert.match((await m.who.get('/dashboard')).text, /not active/);

  sub.status = 'active'; sub.cancel_at_period_end = true;
  await hook(env, 'customer.subscription.updated', sub);
  assert.match((await m.who.get('/account/billing')).text, /Access ends/);
  sub.status = 'canceled';
  await hook(env, 'customer.subscription.deleted', sub);
  assert.equal(await count(env, 'outbox', "template='cancelled'"), 2);
  assert.equal(await count(env, 'events', "name='subscription_cancelled'"), 1);

  const charge = { id: 'ch_1', payment_intent: 'pi_in_1', amount: 999, amount_refunded: 999 };
  await hook(env, 'charge.refunded', charge);
  await hook(env, 'charge.refunded', charge);
  await hook(env, 'invoice.paid', invoice('in_1'));
  assert.equal(await count(env, 'payments', "id='in_1' AND refunded=999 AND status='refunded'"), 1);
  assert.equal(await count(env, 'events', "name='refund'"), 1);
  // Refund that overtakes its invoice event.
  s.invoices.in_3 = invoice('in_3', { payment_intent: undefined, charge: 'ch_3' });
  await hook(env, 'charge.refunded', { id: 'ch_3', invoice: 'in_3', amount_refunded: 500 });
  assert.equal(await count(env, 'payments', "id='in_3' AND refunded=500 AND status='paid'"), 1);
  await hook(env, 'charge.dispute.created', { id: 'dp_1', charge: 'ch_3' });
  assert.equal(await count(env, 'payments', "id='in_3' AND status='disputed'"), 1);
});

test('lapsed members keep saved titles but see no premium data', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'lapse@example.test');
  const p = await one(env, 'SELECT id FROM projects ORDER BY id LIMIT 1');
  await m.who.post('/dashboard/save', { project: p.id });
  await run(env, "UPDATE subscriptions SET status='canceled'");
  for (const path of ['/dashboard', '/dashboard/saved', '/dashboard/reports']) {
    const r = await m.who.get(path);
    assert.match(r.text, /Resubscribe/); assert.match(r.text, /DEMO new dwelling/);
    assert.ok(!r.text.includes('DEMO secret'), path);
  }
  assert.equal((await m.who.post('/dashboard/reports/export', {})).location, '/dashboard');
  // Resubscribing goes to the same account and customer.
  const again = await start(m.who);
  assert.equal(s.calls.at(-1).body.customer, 'cus_1');
  s.pay(again.id, 'typed-differently@example.test');
  assert.equal((await m.who.get('/checkout/success?session_id=' + again.id)).location, '/dashboard?welcome=1');
  assert.equal(await count(env, 'users'), 1);
});

test('reconcile recovers missed webhooks and needs the cron token', async () => {
  const { s, env } = await setup(), { id } = await start(client(env));
  s.pay(id, 'missed@example.test');
  const post = auth => client(env).post('/api/cron/reconcile', '', { headers: { Authorization: auth } });
  assert.equal((await post('Bearer nope')).status, 401);
  assert.equal((await post('Bearer cron-token')).status, 200);
  assert.equal(await count(env, 'subscriptions', "status='active'"), 1);
  s.subs.sub_1.status = 'canceled';
  assert.equal((await reconcile(env, { staleHours: 0 })).subscriptions, 1);
  assert.equal((await one(env, 'SELECT status FROM subscriptions')).status, 'canceled');
});

test('magic link: no enumeration, confirm step, single use, expiry, safe next', async () => {
  const { s, env } = await setup();
  await member(env, s, 'link@example.test');
  const who = client(env);
  const known = await who.post('/login', { email: 'link@example.test', next: '//evil.test' });
  const unknown = await who.post('/login', { email: 'nobody@example.test' });
  assert.equal(known.text, unknown.text);
  assert.equal(await count(env, 'outbox', "email='nobody@example.test'"), 0);
  const t = await loginToken(env, 'link@example.test');
  assert.equal(await count(env, 'login_tokens', `token_hash='${t}'`), 0);
  for (let i = 0; i < 2; i++) assert.match((await who.get('/login/verify?t=' + t)).text, /Sign me in/);
  assert.ok(!who.jar.dlx_s);
  const ok = await who.post('/login/verify', { t });
  assert.equal(ok.location, '/dashboard'); assert.ok(who.jar.dlx_s);
  assert.equal((await client(env).post('/login/verify', { t })).status, 400);
  await who.post('/logout', {});
  assert.ok(!who.jar.dlx_s);
  await who.post('/login', { email: 'link@example.test' });
  const t2 = await loginToken(env, 'link@example.test');
  await run(env, "UPDATE login_tokens SET expires='2000-01-01' WHERE token_hash=?", await sha256(t2));
  assert.equal((await who.post('/login/verify', { t: t2 })).status, 400);
  assert.ok(!who.jar.dlx_s);
  for (const bad of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/a\nb']) assert.equal(safeNext(bad), '/dashboard');
  let last; for (let i = 0; i < 4; i++) last = await who.post('/login', { email: 'x@example.test' });
  assert.equal(last.status, 429);
  // Administrators may sign in without a payment.
  const boss = client(env);
  await boss.post('/login', { email: 'admin@example.test' }, { headers: { 'CF-Connecting-IP': '192.0.2.9' } });
  await boss.post('/login/verify', { t: await loginToken(env, 'admin@example.test') });
  assert.ok(boss.jar.dlx_s);
});

test('members cannot see or change each other\'s data; cross-site posts are refused', async () => {
  const { s, env } = await setup(), a = await member(env, s, 'a@example.test'), b = await member(env, s, 'b@example.test');
  const p = await one(env, 'SELECT id FROM projects ORDER BY id LIMIT 1');
  await a.who.post('/dashboard/save', { project: p.id });
  await a.who.post('/dashboard/saved', { project: p.id, stage: 'Quoted', note: 'private <b>note</b> of A' });
  await a.who.post('/dashboard/alerts', { action: 'create' });
  const search = await one(env, 'SELECT * FROM saved_searches');
  assert.match((await a.who.get('/dashboard/saved')).text, /private &lt;b&gt;note/);
  await b.who.post('/dashboard/saved', { project: p.id, stage: 'Lost', note: 'overwritten' });
  await b.who.post('/dashboard/saved', { project: p.id, action: 'remove' });
  await b.who.post('/dashboard/alerts', { id: search.id, alert: 'off' });
  await b.who.post('/dashboard/searches', { action: 'delete', id: search.id });
  for (const path of ['/dashboard', '/dashboard/saved', '/dashboard/alerts', '/dashboard/reports', '/account/billing']) {
    const r = await b.who.get(path);
    assert.equal(r.status, 200, path); assert.ok(!r.text.includes('note of A') && !r.text.includes('a@example.test'), path);
  }
  assert.equal(await count(env, 'saved_projects', "stage='Quoted'"), 1);
  assert.equal(await count(env, 'saved_searches', 'alert=1'), 1);
  assert.equal(await count(env, 'events', "name='first_alert'"), 1);
  assert.equal(await count(env, 'events', "name='first_saved_project'"), 1);
  assert.equal((await a.who.post('/dashboard/save', { project: p.id }, { headers: { Origin: 'https://evil.test' } })).status, 403);
  assert.equal((await client(env).post('/dashboard/save', { project: p.id })).location, '/login?next=' + encodeURIComponent('/projects/' + p.id));
  assert.match((await a.who.post('/account/billing/portal', {})).location, /billing\.stripe\.com\/p\/cus_1$/);
  await a.who.post('/account/delete-request', {}); await a.who.post('/account/delete-request', {});
  assert.equal(await count(env, 'requests', "kind='account-deletion'"), 1);
  assert.match((await client(env).get('/dashboard/reports')).location, /^\/login\?next=/);
});

test('dashboard shows status changes and counts a return visit', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'news@example.test');
  await run(env, "UPDATE users SET last_seen=?", new Date(Date.now() - 2 * 3600000).toISOString());
  await ingest(env, { records: [demo(1, { status: 'refused' })] });
  const r = await m.who.get('/dashboard');
  assert.match(r.text, /Status changed from Approved to Refused/);
  assert.equal(await count(env, 'events', "name='return_visit'"), 1);
});

test('CSV export: allowance, history, attribution and formula safety', async () => {
  const { s, env } = await setup();
  await ingest(env, { records: [demo(9, { title: '=HYPERLINK("http://evil.test")' })] });
  await run(env, "INSERT INTO settings VALUES('config',?)", '{"exportRowsPerMonth":16}');
  const m = await member(env, s, 'csv@example.test');
  const one_ = await m.who.post('/dashboard/reports/export', {});
  assert.equal(one_.status, 200); assert.match(one_.headers.get('Content-Type'), /text\/csv/);
  assert.match(one_.text, /"attribution"/); assert.match(one_.text, /"DEMO attribution"/); assert.match(one_.text, /"'=HYPERLINK\(""/);
  assert.equal(one_.text.trim().split('\r\n').length, 13);
  const two = await m.who.post('/dashboard/reports/export', {});
  assert.equal(two.text.trim().split('\r\n').length, 5);
  assert.equal((await m.who.post('/dashboard/reports/export', {})).status, 429);
  assert.equal((await one(env, 'SELECT SUM(rows) n FROM exports')).n, 16);
  assert.match((await m.who.get('/dashboard/reports')).text, /0 of 16 rows left/);
  for (const v of ['=1', '+1', '-1', '@a', '\tx', '  =1']) assert.ok(csvCell(v).startsWith('"\''), v);
  assert.equal(csvCell(-1.5), '"-1.5"');
});

test('cancelling in the site, cooling-off, fallback request and confirmations', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'stop@example.test');
  assert.match(JSON.parse((await one(env, "SELECT data FROM outbox WHERE template='welcome'")).data).consent, /I agree to the terms.*agreed/);
  assert.match((await m.who.get('/account/billing')).text, /Cancel now under the 14-day right/);
  await m.who.post('/account/cancel', {});
  assert.equal(s.subs[m.sub].cancel_at_period_end, true);
  assert.equal(await count(env, 'outbox', "template='cancelled'"), 1);
  assert.equal(await count(env, 'requests'), 0);
  await m.who.post('/account/cancel', { cooling_off: 'yes' });
  assert.equal((await one(env, 'SELECT status FROM subscriptions')).status, 'canceled');
  assert.equal(await count(env, 'outbox', "dedupe LIKE 'ended:%'"), 1);
  assert.equal(await count(env, 'requests', "kind='cooling-off'"), 1);
  assert.equal(await count(env, 'events', "name='subscription_cancelled'"), 1);

  const other = await member(env, s, 'manual@example.test');
  delete s.subs[other.sub];
  assert.equal((await other.who.post('/account/cancel', {})).location, '/account/billing?requested=1');
  assert.equal(await count(env, 'requests', "kind='cancellation' AND email='manual@example.test'"), 1);
});

test('six-monthly reminder is queued once per period', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'long@example.test');
  await reconcile(env, { staleHours: 0 });
  assert.equal(await count(env, 'outbox', "template='renewal-reminder'"), 0);
  s.subs[m.sub].start_date = nowS() - 190 * DAY;
  await reconcile(env, { staleHours: 0 }); await reconcile(env, { staleHours: 0 });
  assert.equal(await count(env, 'outbox', "template='renewal-reminder'"), 1);
  const data = JSON.parse((await one(env, "SELECT data FROM outbox WHERE template='renewal-reminder'")).data);
  assert.ok(data.link && data.date); assert.equal(data.price, '£9.99 per month');
});

const sessions = s => s.calls.filter(x => x.method === 'POST' && x.path === 'checkout/sessions');

test('declined, cancelled and unfinished checkouts grant nothing and can simply be retried', async () => {
  const { s, env } = await setup(), who = client(env), first = await start(who);
  // A declined card leaves the Stripe page open and unpaid.
  assert.match((await who.get('/checkout/success?session_id=' + first.id)).text, /not been paid/);
  const back = await who.get('/checkout/cancel?area=nottingham&trade=roofers');
  assert.match(back.text, /not been charged/);
  // Abandoned part way: starting again makes a new session, and the old one expires quietly.
  const second = await start(who);
  assert.notEqual(second.id, first.id);
  s.sessions[first.id].status = 'expired';
  await reconcile(env, { staleHours: 0 }); await reconcile(env, { staleHours: 0 });
  assert.equal(await count(env, 'checkouts', "status='expired'"), 1);
  for (const table of ['users', 'subscriptions', 'outbox']) assert.equal(await count(env, table), 0, table);
});

test('trade, area and campaign reach Stripe metadata and the dashboard, with no step before payment', async () => {
  const { s, env } = await setup(), who = client(env);
  const page = await who.get('/checkout?area=nottingham&trade=roofers&utm_source=tiktok&utm_campaign=roof-test');
  assert.doesNotMatch(page.text, /type="(password|email)"/);
  const action = /action="(\/checkout[^"]*)"/.exec(page.text)[1].replaceAll('&amp;', '&');
  const r = await who.post(action, { consent_immediate: 'yes', area: 'nottingham', trade: 'roofers' });
  assert.equal(r.status, 303);
  const sent = sessions(s).at(-1).body;
  for (const prefix of ['metadata', 'subscription_data[metadata]']) {
    assert.equal(sent[prefix + '[area]'], 'nottingham'); assert.equal(sent[prefix + '[trade]'], 'roofers'); assert.equal(sent[prefix + '[campaign]'], 'roof-test');
  }
  assert.equal(sent.locale, 'en-GB'); assert.ok(!Object.keys(sent).some(k => k.startsWith('payment_method_types')));
  s.pay(r.location.split('/').pop(), 'ad@example.test');
  await who.get('/checkout/success?session_id=' + r.location.split('/').pop());
  assert.deepEqual(JSON.parse((await one(env, 'SELECT prefs FROM users')).prefs), { area: 'nottingham', trade: 'roofers' });
});

test('paid before the webhook arrives: the success page fulfils, and the late webhook changes nothing', async () => {
  const { s, env } = await setup(), who = client(env), { id } = await start(who);
  const session = s.pay(id, 'quick@example.test');
  assert.equal((await who.get('/checkout/success?session_id=' + id)).location, '/dashboard?welcome=1');
  assert.equal((await who.get('/checkout/success?session_id=' + id)).location, '/dashboard?welcome=1');
  await hook(env, 'checkout.session.completed', session);
  assert.equal(await count(env, 'subscriptions'), 1);
  assert.equal(await count(env, 'outbox', "template='welcome'"), 1);
});

test('a failed delayed payment says so, and the email leads back to the same checkout', async () => {
  const { s, env } = await setup(), who = client(env), { id } = await start(who);
  const session = s.pay(id, 'bounced@example.test', 'unpaid');
  await hook(env, 'checkout.session.async_payment_failed', session);
  const page = await who.get('/checkout/success?session_id=' + id);
  assert.match(page.text, /did not go through/); assert.doesNotMatch(page.text, /still processing/);
  assert.match(page.text, /href="\/checkout\?area=nottingham&amp;trade=roofers"/);
  const data = JSON.parse((await one(env, "SELECT data FROM outbox WHERE template='payment-failed'")).data);
  assert.equal(data.link, SITE + '/checkout?area=nottingham&trade=roofers');
  assert.match((await templates['payment-failed'](data)).text, /not been charged/);
});

test('a member with an unpaid subscription is sent to billing, not charged a second time', async () => {
  const { s, env } = await setup(), m = await member(env, s, 'owes@example.test');
  for (const status of ['past_due', 'unpaid', 'paused']) {
    await run(env, "UPDATE subscriptions SET status=?,period_end='2000-01-01'", status);
    assert.equal((await m.who.get('/checkout')).location, '/account/billing', status);
    assert.equal((await start(m.who)).r.location, '/account/billing', status);
  }
  assert.equal(sessions(s).length, 1);
});
