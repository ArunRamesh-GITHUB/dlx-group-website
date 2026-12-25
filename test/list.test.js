// With SALES unset nothing is sold: every sign-up is just an email address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client, SITE } from './helpers.js';
import { all } from '../src/db.js';

const setup = async () => { const env = makeEnv({ SALES: undefined }); await seed(env); return { env, who: client(env) }; };

test('no public page quotes a price or offers payment', async () => {
  const { who } = await setup();
  for (const path of ['/', '/discover?trade=roofers&area=nottingham', '/nottingham/roofers', '/opportunities', '/projects/1', '/map', '/reports', '/reports/nottingham/roofers', '/priority', '/coverage', '/about']) {
    const r = await who.get(path);
    if (r.status !== 200) continue;
    assert.doesNotMatch(r.text, /£9\.99|href="\/(pricing|checkout)|\bsubscribe\b|priority access|\bPro\b|members only|members can|unlock the|site address, council/i, path);
  }
  assert.match((await who.get('/')).text, /Join the email list[\s\S]*action="\/priority"/);
});

test('old sales addresses lead to the email form', async () => {
  const { who } = await setup();
  for (const path of ['/pricing', '/checkout', '/free']) assert.equal((await who.get(path)).location, '/priority', path);
  assert.equal((await who.post('/checkout', { consent_immediate: 'yes' })).location, '/priority');
});

test('an email address alone joins the list and the owner is told', async () => {
  const { env, who } = await setup();
  assert.match((await who.post('/priority', { email: 'sam@example.test' })).text, /on the list/);
  const [row] = await all(env, 'SELECT * FROM requests');
  assert.equal(row.email, 'sam@example.test');
  assert.match(JSON.parse(row.body).consent, /DLX Intelligence news/);
  assert.equal((await all(env, "SELECT 1 FROM outbox WHERE template='owner-notice'")).length, 1);
});

test('nothing reads as unfinished or paid, including the legal pages', async () => {
  const { who } = await setup();
  for (const path of ['/', '/priority', '/trades', '/terms', '/privacy', '/cookies']) {
    const r = await who.get(path);
    assert.equal(r.status, 200, path);
    assert.doesNotMatch(r.text, /goes live|not on sale|£9\.99|Stripe|subscription|href="\/(pricing|checkout|free|refund-policy)"/i, path);
  }
  assert.equal((await who.get('/refund-policy')).location, '/terms');
  assert.match((await who.get('/')).text, /href="\/trades"/);
});
