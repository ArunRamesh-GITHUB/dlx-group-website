import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client, SITE } from './helpers.js';
import { deliver } from '../src/email.js';
import { experiment, experimentsProblem, campaignFor } from '../src/experiments.js';
import { signupForm, priorityForm } from '../src/ui/signup.js';
import { findOrCreateUser, startSession } from '../src/session.js';
import { analytics } from '../src/admin/analytics.js';
import { all, one, run, now } from '../src/db.js';

const WHO = 'sam@example.test';
const signup = cl => cl.post('/free', { email: WHO, area: 'nottingham', trade: 'roofers', consent: 'yes' });
const ab = (enabled = true) => ({ enabled, variants: [{ id: 'a', value: 'One', weight: 1 }, { id: 'b', value: 'Two', weight: 1 }] });

test('forms post to real routes', () => {
  const c = { env: { ENVIRONMENT: 'production', WEEKLY_BRIEFING: 'live', SALES: 'open' } };
  const free = String(signupForm(c, { area: 'derby', trade: 'roofers' }));
  assert.match(free, /action="\/free"/); assert.match(free, /name="area" value="derby"/); assert.match(free, /name="consent"/); assert.match(free, /delivered to your inbox every week/);
  assert.match(String(priorityForm(c, { outcode: 'NG1' })), /action="\/priority"[\s\S]*name="outcode" value="NG1"/);
});

test('live site without email: sign-up is held, then sent with a working link once live', async () => {
  const sent = [];
  const env = makeEnv({ ENVIRONMENT: 'production', fetch: async (u, o) => { sent.push(JSON.parse(o.body)); return new Response('{"id":"p"}'); } });
  const cl = client(env);
  const res = await signup(cl);
  assert.equal(res.status, 200); assert.match(res.text, /nothing is sent until you confirm/); assert.doesNotMatch(res.text, /Check your inbox/);
  await signup(cl);
  assert.equal((await all(env, 'SELECT 1 FROM outbox')).length, 1);
  assert.ok((await one(env, 'SELECT consent_text,consent_at FROM subscribers')).consent_text);
  assert.equal((await deliver(env)).held, true);
  assert.equal((await one(env, 'SELECT status FROM outbox')).status, 'queued');

  // A month passes before email is switched on.
  const old = new Date(Date.now() - 30 * 864e5).toISOString();
  await run(env, 'UPDATE outbox SET data=?,send_after=?', JSON.stringify({ area: 'nottingham', trade: 'roofers', at: old, link: SITE + '/free/confirm?x=1' }), old);
  Object.assign(env, { EMAIL_MODE: 'live', RESEND_API_KEY: 'k', EMAIL_FROM: 'DLX <a@example.test>' });
  assert.equal((await deliver(env)).sent, 1);
  const link = sent[0].text.split(/\s+/).find(x => x.startsWith(SITE + '/free/confirm?'));
  assert.match(sent[0].text, /\/unsubscribe\?/);
  assert.equal((await cl.post(link.slice(SITE.length), {})).status, 200);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'confirmed');
});

test('unsubscribing cancels a waiting confirmation and signing up again restores it', async () => {
  const env = makeEnv({ ENVIRONMENT: 'production' }), cl = client(env);
  await signup(cl);
  const { unsubscribe } = await import('../src/pages/growth.js');
  await unsubscribe(env, WHO);
  assert.equal((await one(env, 'SELECT status FROM outbox')).status, 'cancelled');
  await signup(cl);
  assert.equal((await one(env, 'SELECT status FROM outbox')).status, 'queued');
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'pending');
});

test('live site without email: other forms store requests; only log in is closed', async () => {
  const env = makeEnv({ ENVIRONMENT: 'production' }), cl = client(env);
  for (const p of ['/free', '/coverage', '/contact', '/corrections', '/enterprise', '/priority']) assert.equal((await cl.get(p)).status, 200, p);
  assert.match((await cl.get('/login')).text, /not open yet/);
  await cl.post('/coverage', { email: WHO, place: 'Matlock Bath', consent: 'yes' });
  await cl.post('/coverage', { email: WHO, place: 'Matlock Bath', consent: 'yes' });
  await cl.post('/contact', { email: WHO, message: 'Hi' });
  await cl.post('/priority', { email: WHO, trade: 'roofers', outcode: 'ng1' });
  await cl.post('/priority', { email: WHO, trade: 'builders' });
  for (const p of ['/contact', '/corrections', '/enterprise']) {
    const page = (await cl.get(p)).text;
    assert.match(page, /mailto:support@dlxsolutions\.co\.uk/, p); assert.doesNotMatch(page, /<textarea/, p);
  }
  const rows = await all(env, 'SELECT kind,body FROM requests ORDER BY id');
  assert.deepEqual(rows.map(r => r.kind), ['coverage', 'priority']);
  assert.equal(JSON.parse(rows[0].body).place, 'Matlock Bath');
  assert.equal(JSON.parse(rows[1].body).trade, 'builders');
  assert.equal((await all(env, 'SELECT 1 FROM subscribers')).length, 0);
  assert.equal((await all(env, "SELECT 1 FROM events WHERE name='priority_signup'")).length, 2);
  await seed(env, 12);
  assert.match((await cl.get('/checkout?trade=roofers')).text, /not open yet[\s\S]*£9\.99[\s\S]*action="\/priority"/);
});

test('experiments: stable, recorded on events, one at a time, bad config falls back', async () => {
  const env = makeEnv(), cfg = { experiments: { offer: ab() } };
  const c = () => ({ env, cfg, req: new Request(SITE, { headers: { 'User-Agent': 'x', 'CF-Connecting-IP': '1.2.3.4' } }) });
  const first = await experiment(c(), 'offer', 'Plain');
  assert.match(first.value, /One|Two/);
  assert.deepEqual(await experiment(c(), 'offer', 'Plain'), first);
  assert.deepEqual(await experiment(c(), 'cta', 'Go'), { value: 'Go', id: 'control' });
  assert.match(experimentsProblem({ offer: ab(), cta: ab() }), /one experiment/);
  assert.ok(experimentsProblem({ finder: ab() }));
  cfg.experiments = { offer: ab(), cta: ab() };
  assert.equal((await experiment(c(), 'offer', 'Plain')).value, 'Plain');

  await run(env, "INSERT INTO settings(name,value) VALUES('config',?)", JSON.stringify({ experiments: { offer: ab() } }));
  await client(env).post('/priority', { email: WHO });
  assert.match((await one(env, 'SELECT meta FROM events')).meta, /"exp":"offer","v":"[ab]"/);
  await run(env, "INSERT INTO events(at,name,visitor,meta) VALUES(?,'landing_view','v1',?)", now(), '{"exp":"offer","v":"a"}');
  assert.deepEqual((await analytics(env)).experiments, [{ key: 'offer', variant: 'a', n: 1, converted: 0, rate: 'not enough data' }]);
});

test('campaign generator, campaignFor and revenue by campaign', async () => {
  const env = makeEnv(); await seed(env, 2);
  const admin = client(env), user = await findOrCreateUser(env, 'admin@example.test');
  admin.jar.dlx_s = (await startSession(env, user.id)).split(';')[0].split('=')[1];
  const { id } = await one(env, 'SELECT id FROM projects LIMIT 1');
  const form = { name: 'Roof test', source: 'facebook', area: 'nottingham', audience: 'roofers', magnet: 'sample', headline: 'Roofs near you', offer: 'Free sample', featured: id };
  assert.equal((await admin.post('/admin/campaigns', { ...form, featured: 'nope' })).status, 400);
  assert.equal((await admin.post('/admin/campaigns', form)).status, 303);
  assert.match((await admin.get('/admin/campaigns')).text, /\/nottingham\/roofers\?utm_source=facebook[^"]*c=roof-test/);
  assert.deepEqual(await campaignFor({ env, url: new URL(SITE + '/nottingham/roofers?c=roof-test') }), { headline: 'Roofs near you', featured: id, offer: 'Free sample' });
  assert.equal(await campaignFor({ env, url: new URL(SITE + '/?c=unknown') }), null);
  await run(env, "INSERT INTO checkouts(id,nonce_hash,context,status,user_id,created) VALUES('k','n',?,'complete',?,?)", JSON.stringify({ attribution: { campaign: 'roof-test' } }), user.id, now());
  await run(env, "INSERT INTO payments(id,customer_id,user_id,amount,status,paid_at) VALUES('p','c',?,999,'paid',?)", user.id, now());
  assert.deepEqual((await analytics(env)).campaignRevenue, [{ label: 'roof-test', customers: 1, net: 999 }]);
  assert.equal((await admin.get('/admin/analytics')).status, 200);
  assert.equal((await admin.get('/admin/settings')).status, 200);
  assert.equal((await admin.post('/admin/settings', { config: JSON.stringify({ experiments: { offer: ab(), cta: ab() } }), email: '{}' })).status, 400);
  assert.equal((await admin.post('/admin/settings', { config: JSON.stringify({ experiments: { offer: ab() } }), email: '{}' })).status, 303);
});

test('tick needs no token, does due work once and then waits', async () => {
  const env = makeEnv({ ENVIRONMENT: 'production' }), cl = client(env);
  const call = () => cl.post('/api/tick', {}, { headers: { Origin: 'https://elsewhere.example' } });
  assert.doesNotMatch((await call()).text, /waited/);
  assert.match((await call()).text, /waited/);
});
