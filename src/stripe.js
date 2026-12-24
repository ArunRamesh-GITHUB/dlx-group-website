// Stripe over fetch: API client, webhook signature, idempotent fulfilment and reconciliation.
// Webhooks can be missed, repeated or out of order, so subscription state is re-read from the API.
import { all, one, run, now } from './db.js';
import { hmac, safeEqual, sha256, email as cleanEmail } from './http.js';
import { queueEmail } from './queue.js';
import { track } from './track.js';
import { config, price } from './config.js';
import { ukDate } from './layout.js';

export const siteUrl = env => String(env.SITE_URL || 'http://localhost').replace(/\/$/, '');
export const liveBlocked = env => /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '') && env.ALLOW_LIVE_BILLING !== 'true';
export const stripeReady = env => !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.STRIPE_WEBHOOK_SECRET) && !liveBlocked(env);

export async function api(env, method, path, params, idempotencyKey) {
  if (!env.STRIPE_SECRET_KEY || liveBlocked(env)) throw new Error('Stripe is not configured');
  const get = env.fetch || fetch;
  const headers = { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY };
  if (params) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const r = await get('https://api.stripe.com/v1/' + path, { method, headers, body: params ? new URLSearchParams(params).toString() : undefined });
  if (!r.ok) throw Object.assign(new Error(`Stripe ${method} ${path.split('?')[0]} failed (${r.status})`), { status: r.status });
  return r.json();
}

export async function verifySignature(secret, header, body, at = Date.now() / 1000) {
  const parts = String(header || '').split(',').map(p => p.split('='));
  const t = parts.find(p => p[0] === 't')?.[1];
  if (!secret || !t || !(Math.abs(at - Number(t)) <= 300)) return false;
  const expected = await hmac(secret, t + '.' + body);
  return parts.some(([k, v]) => k === 'v1' && safeEqual(v, expected));
}

const idOf = x => (typeof x === 'string' ? x : x?.id) || null;
const iso = s => s ? new Date(s * 1000).toISOString() : null;
// The id an account gets when a checkout creates it. Proves "no account existed before this payment".
export const accountId = async checkoutId => (await sha256('checkout:' + checkoutId)).slice(0, 32);

// Server-side events have no visitor request, so the attribution saved at checkout is replayed.
async function ev(env, name, ctx = {}, value) {
  const a = ctx.attribution || {}, url = new URL(siteUrl(env) + '/api/stripe');
  const req = new Request(url, { headers: { Cookie: 'dlx_c=' + encodeURIComponent([a.source, a.medium, a.campaign].map(x => x || '').join('|')) } });
  await track({ env, url, req }, name, { trade: ctx.trade, area: ctx.area, value });
}
async function contextFor(env, userId) {
  const row = userId && await one(env, "SELECT context FROM checkouts WHERE user_id=? AND status='complete' ORDER BY created DESC LIMIT 1", userId);
  return row ? JSON.parse(row.context) : {};
}
const userById = (env, id) => id ? one(env, 'SELECT * FROM users WHERE id=?', id) : null;

// Cancellation and end-of-contract confirmations, and the six-monthly reminder.
async function notices(env, old, sub, uid, cancel, end) {
  const gone = sub.status === 'canceled';
  const scheduled = old && !gone && cancel && !old.cancel_at_end && old.status !== 'canceled';
  const ended = old && gone && old.status !== 'canceled';
  if (scheduled || ended) {
    const user = await userById(env, uid), until = scheduled ? iso(sub.cancel_at || end) : null;
    await queueEmail(env, { to: user.email, template: 'cancelled', data: until ? { until: ukDate(until) } : { on: ukDate(now()) }, dedupe: until ? `cancelled:${sub.id}:${until.slice(0, 10)}` : 'ended:' + sub.id });
    if (scheduled || !old.cancel_at_end) await ev(env, 'subscription_cancelled', await contextFor(env, uid));
  }
  const started = sub.start_date || sub.created;
  if (sub.status !== 'active' || cancel || !started) return;
  // Due a week before each six-month anniversary; the daily reconciliation makes sure it is noticed.
  const soon = new Date(Date.now() + 7 * 864e5), start = new Date(started * 1000);
  const months = (soon.getUTCFullYear() - start.getUTCFullYear()) * 12 + soon.getUTCMonth() - start.getUTCMonth() - (soon.getUTCDate() < start.getUTCDate() ? 1 : 0);
  const period = Math.floor(months / 6);
  if (period < 1) return;
  const user = await userById(env, uid), cfg = await config(env), amount = sub.items?.data?.[0]?.price?.unit_amount;
  const each = price(amount ? { plan: { pricePence: amount } } : cfg), last = await one(env, "SELECT amount FROM payments WHERE user_id=? AND status='paid' ORDER BY paid_at DESC LIMIT 1", uid);
  await queueEmail(env, { to: user.email, template: 'renewal-reminder', data: { link: siteUrl(env) + '/account/billing', price: `${each} per month`, amount: each, last: last ? price({ plan: { pricePence: last.amount } }) : each, date: end ? ukDate(iso(end)) : '' }, dedupe: `renewal-reminder:${sub.id}:${period}` });
}

async function saveSubscription(env, sub, userId, ts = 0, fromPayload = false) {
  const old = await one(env, 'SELECT * FROM subscriptions WHERE id=?', sub.id);
  const uid = old?.user_id || userId;
  if (!uid) return null;
  // A stale event payload never overrides newer state, and cancellation is final.
  if (fromPayload && old && (ts < old.event_ts || old.status === 'canceled')) return old;
  const items = sub.items?.data || [];
  const end = sub.current_period_end ?? Math.max(0, ...items.map(i => i.current_period_end || 0));
  // While past_due Stripe has already moved on to the unpaid period; the grace period runs from the last paid one.
  const paidTo = sub.status === 'past_due' ? sub.current_period_start ?? items[0]?.current_period_start ?? end : end;
  const cancel = sub.cancel_at_period_end || sub.cancel_at ? 1 : 0;
  await run(env, `INSERT INTO subscriptions(id,user_id,customer_id,status,price_id,period_end,cancel_at_end,event_ts,updated) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET customer_id=excluded.customer_id,status=excluded.status,price_id=excluded.price_id,period_end=excluded.period_end,cancel_at_end=excluded.cancel_at_end,event_ts=MAX(event_ts,excluded.event_ts),updated=excluded.updated`,
    sub.id, uid, idOf(sub.customer), sub.status, idOf(items[0]?.price), iso(paidTo), cancel, ts, now());
  await notices(env, old, sub, uid, cancel, end);
  return one(env, 'SELECT * FROM subscriptions WHERE id=?', sub.id);
}

export async function syncSubscription(env, subId, { payload, ts = 0 } = {}) {
  let sub, fromPayload = false;
  try { sub = await api(env, 'GET', 'subscriptions/' + encodeURIComponent(subId)); }
  catch (e) { if (e.status !== 404 || !payload) throw e; sub = payload; fromPayload = true; }
  // A subscription we have not seen is only attached once its checkout has been verified as paid.
  const checkout = sub.metadata?.checkout_id && await one(env, "SELECT user_id FROM checkouts WHERE id=? AND status='complete'", sub.metadata.checkout_id);
  return saveSubscription(env, sub, checkout?.user_id, ts, fromPayload);
}

async function checkoutFor(env, session) {
  const ref = session.client_reference_id;
  if (!ref || session.mode !== 'subscription') return null;
  return one(env, 'SELECT * FROM checkouts WHERE id=? AND (stripe_session=? OR stripe_session IS NULL)', ref, session.id);
}

// Safe to call from the webhook, the success page and reconciliation, in any order and any number of times.
export async function fulfil(env, session, ts = 0) {
  const row = await checkoutFor(env, session);
  if (!row) return null;
  if (session.status !== 'complete') return { row };
  if (!['paid', 'no_payment_required'].includes(session.payment_status)) {
    await run(env, "UPDATE checkouts SET status='pending' WHERE id=? AND status='open'", row.id);
    return { row, pending: true };
  }
  const ctx = JSON.parse(row.context), subId = idOf(session.subscription);
  if (!subId) return null;
  const sub = await api(env, 'GET', 'subscriptions/' + encodeURIComponent(subId));
  const derived = await accountId(row.id);
  let user = await userById(env, row.user_id || ctx.user_id);
  if (!user) {
    const address = cleanEmail(session.customer_details?.email || session.customer_email);
    if (!address) return null;
    await run(env, 'INSERT OR IGNORE INTO users(id,email,created) VALUES(?,?,?)', derived, address, now());
    user = await one(env, 'SELECT * FROM users WHERE email=?', address);
  }
  const saved = await saveSubscription(env, sub, user.id, ts);
  await run(env, 'UPDATE payments SET user_id=? WHERE customer_id=? AND user_id IS NULL', user.id, saved.customer_id);
  const first = (await run(env, "UPDATE checkouts SET status='complete',user_id=? WHERE id=? AND status<>'complete'", user.id, row.id)).changes;
  if (first) {
    // An anonymous checkout never overwrites the preferences of an account that already had some.
    if (user.id === derived || ctx.user_id === user.id || user.prefs === '{}') {
      const prefs = { ...JSON.parse(user.prefs || '{}') };
      for (const k of ['area', 'trade', 'outcode', 'radius', 'project']) if (ctx[k]) prefs[k] = ctx[k];
      await run(env, 'UPDATE users SET prefs=? WHERE id=?', JSON.stringify(prefs), user.id);
    }
    await queueEmail(env, { to: user.email, template: 'welcome', data: { link: siteUrl(env) + '/dashboard', price: price(await config(env)), joined: ukDate(ctx.consent_immediate_at || row.created), consent: ctx.consent_text && `${ctx.consent_text} (agreed ${ukDate(ctx.consent_immediate_at)})` }, dedupe: 'welcome:' + row.id });
    await ev(env, 'payment_verified', ctx, session.amount_total);
    await ev(env, 'membership_activated', ctx);
    // Paying twice cannot be stopped before the email is known, so flag it for a human to refund.
    if (await one(env, "SELECT 1 FROM subscriptions WHERE user_id=? AND id<>? AND status IN ('active','trialing','past_due')", user.id, sub.id))
      await run(env, "INSERT INTO requests(kind,email,body,at) VALUES('duplicate-subscription',?,?,?)", user.email, `Second subscription ${sub.id} created while another is live. Review and refund.`, now());
  }
  return { row, user, isNew: user.id === derived };
}

async function paymentFailedAtCheckout(env, session) {
  const row = await checkoutFor(env, session);
  if (!row) return;
  const changed = (await run(env, "UPDATE checkouts SET status='failed' WHERE id=? AND status<>'complete'", row.id)).changes;
  const address = cleanEmail(session.customer_details?.email || session.customer_email);
  if (!changed) return;
  if (address) await queueEmail(env, { to: address, template: 'payment-failed', data: { link: siteUrl(env) + '/checkout?' + new URLSearchParams(Object.entries(JSON.parse(row.context)).filter(([k]) => ['area', 'trade', 'outcode', 'radius', 'project'].includes(k))), first: true }, dedupe: 'payment-failed:' + row.id });
  await ev(env, 'payment_failed', JSON.parse(row.context));
}

const lookup = async (env, path) => { try { return await api(env, 'GET', path); } catch (e) { if (e.status === 400 || e.status === 404) return null; throw e; } };

async function recordInvoice(env, inv, paid) {
  const details = inv.parent?.subscription_details || inv.subscription_details;
  const subId = idOf(inv.subscription) || idOf(inv.parent?.subscription_details?.subscription);
  const known = subId && await one(env, 'SELECT user_id FROM subscriptions WHERE id=?', subId);
  const meta = details?.metadata?.checkout_id;
  const ours = known || (meta && await one(env, 'SELECT 1 FROM checkouts WHERE id=?', meta)) ||
    (inv.lines?.data || []).some(l => (idOf(l.price) || idOf(l.pricing?.price_details?.price)) === env.STRIPE_PRICE_ID);
  if (!ours) return null;
  let ref = idOf(inv.charge) || idOf(inv.payment_intent) || idOf(inv.payments?.data?.[0]?.payment?.payment_intent);
  // Newer API versions keep the payment reference outside the invoice.
  if (!ref && paid) ref = idOf((await lookup(env, 'invoice_payments?invoice=' + encodeURIComponent(inv.id)))?.data?.[0]?.payment?.payment_intent);
  const customer = idOf(inv.customer);
  const userId = known?.user_id || (await one(env, 'SELECT user_id FROM subscriptions WHERE customer_id=? LIMIT 1', customer))?.user_id;
  const r = await run(env, `INSERT INTO payments(id,customer_id,user_id,amount,currency,status,paid_at,charge_id) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET amount=excluded.amount,status=excluded.status,paid_at=excluded.paid_at,charge_id=COALESCE(excluded.charge_id,charge_id),user_id=COALESCE(excluded.user_id,user_id) WHERE payments.status='failed'`,
    inv.id, customer, userId, paid ? inv.amount_paid || 0 : 0, inv.currency || 'gbp', paid ? 'paid' : 'failed',
    paid ? iso(inv.status_transitions?.paid_at || inv.created) || now() : null, ref);
  return { subId, userId, customer, changed: r.changes > 0 };
}

// Finds the payment behind a charge or dispute, fetching the invoice if its event has not arrived yet.
async function findPayment(env, chargeId, intentId, invoiceId) {
  const find = () => one(env, 'SELECT * FROM payments WHERE charge_id IN (?,?) OR id=?', chargeId, intentId || chargeId, invoiceId);
  let p = await find();
  if (p) return p;
  if (!invoiceId && intentId) invoiceId = idOf((await lookup(env, 'invoice_payments?payment[type]=payment_intent&payment[payment_intent]=' + encodeURIComponent(intentId)))?.data?.[0]?.invoice);
  const inv = invoiceId && await lookup(env, 'invoices/' + encodeURIComponent(invoiceId));
  if (inv) {
    await recordInvoice(env, { ...inv, charge: inv.charge || (inv.payment_intent ? undefined : intentId || chargeId) }, true);
    p = await find();
  }
  return p;
}

async function refunded(env, charge) {
  const p = await findPayment(env, charge.id, idOf(charge.payment_intent), idOf(charge.invoice));
  if (!p || !(charge.amount_refunded > p.refunded)) return;
  const full = charge.amount_refunded >= p.amount;
  await run(env, 'UPDATE payments SET refunded=?,status=CASE WHEN ? THEN \'refunded\' ELSE status END WHERE id=?', charge.amount_refunded, full, p.id);
  await ev(env, 'refund', await contextFor(env, p.user_id), charge.amount_refunded - p.refunded);
}

async function disputed(env, dispute) {
  const p = await findPayment(env, idOf(dispute.charge), idOf(dispute.payment_intent), null);
  if (!p) return;
  await run(env, "UPDATE payments SET status='disputed' WHERE id=?", p.id);
  await run(env, "INSERT INTO audit(at,actor,action,detail) VALUES(?,'stripe','payment-disputed',?)", now(), p.id);
}

export async function handleEvent(env, event) {
  if (!event?.id || !event.data?.object) return 'ignored';
  if (await one(env, 'SELECT 1 FROM stripe_events WHERE id=?', event.id)) return 'duplicate';
  const o = event.data.object, ts = event.created || 0;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': await fulfil(env, o, ts); break;
    case 'checkout.session.async_payment_failed': await paymentFailedAtCheckout(env, o); break;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': await syncSubscription(env, o.id, { payload: o, ts }); break;
    case 'invoice.paid': {
      const r = await recordInvoice(env, o, true);
      if (!r) break;
      if (r.changed && o.billing_reason === 'subscription_cycle') await ev(env, 'renewal', await contextFor(env, r.userId), o.amount_paid);
      if (r.subId) await syncSubscription(env, r.subId, { ts });
      break;
    }
    case 'invoice.payment_failed': {
      const r = await recordInvoice(env, o, false);
      if (!r) break;
      if (r.subId) await syncSubscription(env, r.subId, { ts });
      const user = await userById(env, r.userId);
      // A later successful retry may already have been recorded; do not alarm a customer who has paid.
      if (user && !await one(env, "SELECT 1 FROM payments WHERE id=? AND status<>'failed'", o.id)) {
        await queueEmail(env, { to: user.email, template: 'payment-failed', data: { link: siteUrl(env) + '/account/billing' }, dedupe: 'payment-failed:' + o.id });
        await ev(env, 'payment_failed', await contextFor(env, r.userId));
      }
      break;
    }
    case 'charge.refunded': await refunded(env, o); break;
    case 'charge.dispute.created': await disputed(env, o); break;
    default: return 'ignored';
  }
  // Recorded only after success, so a failed delivery is retried by Stripe.
  await run(env, 'INSERT OR IGNORE INTO stripe_events(id,type,created,processed) VALUES(?,?,?,?)', event.id, event.type, ts, now());
  return 'processed';
}

// The cron runs every minute and the D1 free plan allows about 50 queries per request, hence the small batches.
export async function reconcile(env, { staleHours = 6 } = {}) {
  const result = { subscriptions: 0, checkouts: 0, errors: 0 };
  await run(env, 'DELETE FROM login_tokens WHERE expires<?', new Date(Date.now() - 864e5).toISOString());
  if (!env.STRIPE_SECRET_KEY || liveBlocked(env)) return { ...result, skipped: true };
  const attempt = async fn => { try { await fn(); } catch (e) { result.errors++; console.error('reconcile', e.message); } };
  // Least recently updated first, so large sets are covered over successive runs.
  for (const s of await all(env, "SELECT id FROM subscriptions WHERE status NOT IN ('canceled','incomplete_expired') AND updated<=? ORDER BY updated LIMIT 3", new Date(Date.now() - staleHours * 36e5).toISOString())) {
    // Stamped first, so one that keeps failing does not block the rest.
    await run(env, 'UPDATE subscriptions SET updated=? WHERE id=?', now(), s.id);
    await attempt(async () => { await syncSubscription(env, s.id); result.subscriptions++; });
  }
  // Delayed payment methods can take several days to clear.
  for (const row of await all(env, "SELECT id,stripe_session FROM checkouts WHERE status IN ('open','pending') AND stripe_session IS NOT NULL AND created>? ORDER BY RANDOM() LIMIT 2", new Date(Date.now() - 14 * 864e5).toISOString()))
    await attempt(async () => {
      const session = await api(env, 'GET', 'checkout/sessions/' + encodeURIComponent(row.stripe_session));
      if (session.status === 'expired') await run(env, "UPDATE checkouts SET status='expired' WHERE id=?", row.id);
      else if ((await fulfil(env, session))?.user) result.checkouts++;
    });
  return result;
}
