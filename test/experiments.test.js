import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, client, SITE } from './helpers.js';
import { experiment, experimentsProblem, LANDING_TESTS } from '../src/experiments.js';
import { attribution, track, CTAS } from '../src/track.js';
import { DEFAULTS } from '../src/config.js';
import { analytics, verdict } from '../src/admin/analytics.js';
import { all, one, run, now } from '../src/db.js';

const on = (...keys) => Object.fromEntries(Object.entries(DEFAULTS.experiments).map(([k, e]) => [k, { ...e, enabled: keys.includes(k) }]));
const ctx = (env, cfg, ip, agent = 'Mozilla/5.0 (iPhone) Mobile') => ({ env, cfg, url: new URL(SITE + '/'), req: new Request(SITE, { headers: { 'User-Agent': agent, 'CF-Connecting-IP': ip } }) });

test('landing tests: defaults are off and valid, assignment is stable, both arms are used', async () => {
  const env = makeEnv();
  assert.equal(experimentsProblem(DEFAULTS.experiments), null);
  for (const [key, ids] of Object.entries(LANDING_TESTS)) assert.deepEqual(DEFAULTS.experiments[key].variants.map(v => v.value), ids);
  assert.deepEqual(await experiment(ctx(env, DEFAULTS, '1.1.1.1'), 'primary', 'purchase'), { value: 'purchase', id: 'control' });
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    const get = () => experiment(ctx(env, { experiments: on('primary') }, '10.0.0.' + i), 'primary', 'purchase');
    const first = await get();
    assert.deepEqual(await get(), first);
    seen.add(first.value);
  }
  assert.deepEqual([...seen].sort(), ['preview', 'purchase']);
});

test('only one experiment can be active', async () => {
  const env = makeEnv(), two = on('primary', 'sticky');
  assert.match(experimentsProblem(two), /only one experiment/);
  assert.equal((await experiment(ctx(env, { experiments: two }, '1.1.1.1'), 'primary', 'purchase')).id, 'control');
  assert.ok(experimentsProblem({ headline: { enabled: false, variants: [{ id: 'a', value: 'free text', weight: 1 }] } }));
});

test('beacon: validated, same-origin, objection respected, rate limited', async () => {
  const env = makeEnv(), cl = client(env);
  const beacon = (body, headers) => cl.call('/api/cta', { method: 'POST', body, headers });
  for (const name of CTAS) assert.equal((await beacon(name)).status, 204);
  assert.equal((await beacon('nope')).status, 400);
  assert.equal((await beacon('x'.repeat(100), { 'Content-Length': '100' })).status, 413);
  assert.equal((await beacon('sticky', { Origin: 'https://evil.example' })).status, 403);
  cl.jar.dlx_optout = '1';
  assert.equal((await beacon('sticky')).status, 204);
  assert.equal((await all(env, "SELECT 1 FROM events WHERE name='cta'")).length, CTAS.length);
  assert.match((await one(env, "SELECT meta FROM events WHERE name='cta'")).meta, /"cta":"hero-buy","d":"desktop"/);
  let status;
  for (let i = 0; i < 60; i++) status = (await beacon('sticky')).status;
  assert.equal(status, 429);
});

test('outcomes follow a visitor to a verified purchase, with no winner on a small sample', async () => {
  const env = makeEnv(), cfg = { experiments: on('primary') }, c = ctx(env, cfg, '2.2.2.2');
  await track(c, 'landing_view', { trade: 'roofers', area: 'derby' });
  await track(c, 'cta', { meta: { cta: 'hero-buy' } });
  const { ref } = attribution(c);
  await track(c, 'checkout_started');
  await run(env, "INSERT INTO users(id,email,created) VALUES('u','u@example.test',?)", now());
  await run(env, "INSERT INTO checkouts(id,nonce_hash,context,status,user_id,created) VALUES('k','n',?,'complete','u',?)", JSON.stringify({ attribution: { ref } }), '2000-01-01T00:00:00Z');
  await run(env, "INSERT INTO payments(id,customer_id,user_id,amount,refunded,status,paid_at) VALUES('p','c','u',999,0,'paid',?)", now());
  const a = await analytics(env);
  const rows = dim => a.breakdowns.find(b => b.dim === dim).rows;
  const [arm] = rows('variant');
  assert.deepEqual([arm.n, arm.clicked, arm.checkout, arm.purchases, arm.net, arm.due], [1, 1, 1, 1, 999, 0]);
  assert.equal(rows('device')[0].label, 'mobile');
  assert.equal(rows('trade')[0].label, 'roofers');
  assert.deepEqual(a.verdicts, [{ key: 'primary', verdict: 'not enough data' }]);
});

test('winner rule uses purchases, never clicks', () => {
  const arm = (variant, n, purchases, clicked = 0) => ({ variant, n, purchases, clicked, net: purchases * 999 });
  assert.equal(verdict([arm('a', 199, 50), arm('b', 500, 20)]), 'not enough data');
  assert.equal(verdict([arm('a', 500, 9, 400), arm('b', 500, 40)]), 'not enough data');
  assert.equal(verdict([arm('a', 500, 20, 400), arm('b', 500, 22, 5)]), 'no clear difference');
  assert.equal(verdict([arm('a', 1000, 20, 900), arm('b', 1000, 60, 5)]), 'winner: b');
});
