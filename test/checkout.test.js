// Checkout, priority, coverage and briefing pages follow the sales state in src/sales.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client } from './helpers.js';
import { one, all } from '../src/db.js';

const STRIPE = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_ID: 'price_test', STRIPE_WEBHOOK_SECRET: 'whsec_test' };
const main = r => /<main id="main">([\s\S]*)<\/main>/.exec(r.text)[1];
const setup = async (extra = {}, n = 12) => { const env = makeEnv(extra); await seed(env, n); return { env, who: client(env) }; };
const buy = who => who.post('/checkout', { consent_immediate: 'yes', area: 'nottingham', trade: 'roofers' });
const Q = '?area=nottingham&trade=roofers';

test('prelaunch: priority registration, no payment and no recurring-charge wording', async () => {
  const { env, who } = await setup();
  for (const path of ['/checkout' + Q, '/priority' + Q]) {
    const text = main(await who.get(path));
    assert.match(text, /No payment is taken/i, path); assert.match(text, /action="\/priority"/, path);
    assert.doesNotMatch(text, /renews|until you cancel|Subscribe|per month/i, path);
  }
  assert.equal((await buy(who)).status, 200);
  assert.equal((await one(env, 'SELECT COUNT(*) n FROM checkouts')).n, 0);
});

test('thin coverage: coverage sign-up and no purchase, even when payments work or a preview forces live', async () => {
  const { env, who } = await setup(STRIPE, 3);
  for (const text of [main(await who.get('/checkout' + Q)), main(await buy(who))]) {
    assert.match(text, /href="\/coverage\?area=nottingham&amp;trade=roofers"/); assert.doesNotMatch(text, /<form|£/);
  }
  assert.doesNotMatch(main(await who.get('/priority' + Q)), /<form/);
  assert.doesNotMatch(main(await who.get('/checkout' + Q + '&state=live')), /<form/);
  assert.equal((await one(env, 'SELECT COUNT(*) n FROM checkouts')).n, 0);
});

test('a preview forced to live without Stripe says so and offers nothing to press', async () => {
  const { env, who } = await setup();
  for (const r of [await who.get('/checkout' + Q + '&state=live'), await buy(who)]) {
    assert.match(main(r), /Sandbox checkout is not connected on this preview/); assert.doesNotMatch(main(r), /<form|<button|class="btn/);
  }
  assert.equal((await one(env, 'SELECT COUNT(*) n FROM checkouts')).n, 0);
  // The override does nothing on the live site.
  const prod = await setup({ ENVIRONMENT: 'production' });
  assert.match(main(await prod.who.get('/checkout' + Q + '&state=live')), /not open yet/);
});

test('member state: every page offers the dashboard and no sales pitch', async () => {
  const { who } = await setup(STRIPE);
  await who.get('/?state=member');
  for (const path of ['/checkout', '/priority', '/free']) {
    const text = main(await who.get(path));
    assert.match(text, /href="\/dashboard">Open my dashboard/, path); assert.doesNotMatch(text, /£|<form/, path);
  }
  assert.match(main(await who.get('/coverage')), /Open my dashboard/);
});

test('live checkout page is short: one button, price, terms, and a browser hint only inside social apps', async () => {
  const { who } = await setup(STRIPE);
  const plain = main(await who.get('/checkout' + Q));
  assert.equal(plain.match(/<button/g).length, 1); assert.doesNotMatch(plain, /class="btn[^"]*" href/);
  assert.match(plain, /£9\.99 today, then every month until you cancel\. Cancel online anytime/);
  assert.doesNotMatch(plain, /Open in your browser/);
  for (const ua of ['Instagram 300.0', 'FBAN/FBIOS', 'musical_ly_34 BytedanceWebview'])
    assert.match((await who.call('/checkout', { headers: { 'User-Agent': ua } })).text, /Open in your browser/, ua);
});

test('briefing forms promise a weekly send only when one runs', async () => {
  const later = await setup();
  for (const path of ['/free', '/nottingham/roofers']) {
    const form = /<form method="post" action="\/free"[\s\S]*?<\/form>/.exec((await later.who.get(path)).text)?.[0];
    if (path === '/free') { assert.ok(form); assert.match(main(await later.who.get(path)), /starts when email goes live/); }
    if (form) assert.doesNotMatch(form, /every week|opportunities weekly/, path);
  }
  await later.who.post('/free', { email: 'sam@example.test', consent: 'yes' });
  assert.match((await one(later.env, 'SELECT consent_text FROM subscribers')).consent_text, /when it starts/);
  assert.doesNotMatch((await all(later.env, 'SELECT data FROM outbox'))[0].data, /every week/);
  const weekly = await setup({ WEEKLY_BRIEFING: 'live' });
  assert.match(main(await weekly.who.get('/free')), /every week/);
  assert.match(main(await later.who.get('/free?state=live')), /every week/);
});
