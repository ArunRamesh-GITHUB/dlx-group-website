import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client } from './helpers.js';
import { findOrCreateUser, startSession } from '../src/session.js';
import { analytics } from '../src/admin/analytics.js';
import { queueEmail } from '../src/queue.js';
import { all, one, run, now } from '../src/db.js';

async function login(env, email) {
  const cl = client(env), user = await findOrCreateUser(env, email);
  cl.jar.dlx_s = (await startSession(env, user.id)).split(';')[0].split('=')[1];
  return cl;
}
const PAGES = ['/admin', '/admin/projects', '/admin/data', '/admin/people', '/admin/requests', '/admin/email', '/admin/campaigns', '/admin/preview', '/admin/analytics', '/admin/settings', '/admin/email/templates/welcome'];

test('admin pages are 404 for everyone else and work for an administrator', async () => {
  const env = makeEnv(); await seed(env, 2);
  const anon = client(env), other = await login(env, 'someone@example.test'), admin = await login(env, 'admin@example.test');
  for (const p of PAGES) {
    assert.equal((await anon.get(p)).status, 404, p);
    assert.equal((await other.get(p)).status, 404, p);
    assert.equal((await admin.get(p)).status, 200, p);
  }
  const { id } = await one(env, 'SELECT id FROM projects LIMIT 1');
  assert.equal((await other.post('/admin/projects/' + id, { state: 'withdrawn' })).status, 404);
  assert.equal((await admin.post('/admin/projects/' + id, { state: 'withdrawn' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await one(env, 'SELECT state FROM projects WHERE id=?', id)).state, 'published');
  assert.equal((await anon.get('/api/health')).text, '{"ok":true}');
});

test('changes are validated and audited', async () => {
  const env = makeEnv(); await seed(env, 2);
  const admin = await login(env, 'admin@example.test');
  const { id, ext_id } = await one(env, 'SELECT id,ext_id FROM projects LIMIT 1');
  await admin.post('/admin/projects/' + id, { state: 'withdrawn', featured: '1' });
  assert.match((await one(env, "SELECT value FROM settings WHERE name='admin_withdrawn'")).value, new RegExp(ext_id));
  assert.equal((await admin.post('/admin/settings', { config: '{"nope":1}', email: '{}' })).status, 400);
  assert.equal((await admin.post('/admin/settings', { config: '{"samples":"3"}', email: '{}' })).status, 400);
  assert.equal((await admin.post('/admin/settings', { config: '{"plan":{"pricePence":1299}}', email: '{"dailyCap":50}' })).status, 303);
  await admin.post('/admin/campaigns', { name: 'Spring Roofs', source: 'facebook', area: 'derbyshire', audience: 'roofers', magnet: 'free-briefing' });
  assert.match((await admin.get('/admin/campaigns')).text, /\/derbyshire\/roofers\?utm_source=facebook&amp;utm_medium=free-briefing&amp;utm_campaign=spring-roofs/);
  assert.equal((await all(env, 'SELECT DISTINCT action FROM audit')).length, 4);
});

test('preview as keeps the free and member boundary; login links are hidden', async () => {
  const env = makeEnv(); await seed(env, 1);
  const admin = await login(env, 'admin@example.test'), { id } = await one(env, 'SELECT id FROM projects');
  assert.doesNotMatch((await admin.get(`/admin/preview?project=${id}&as=free`)).text, /secret full description/);
  assert.match((await admin.get(`/admin/preview?project=${id}&as=member`)).text, /secret full description/);
  await queueEmail(env, { to: 'a@example.test', template: 'login', data: { link: 'https://dlx.test/login/verify?token=topsecretvalue' } });
  const row = await one(env, 'SELECT id FROM outbox');
  assert.doesNotMatch((await admin.get('/admin/email/' + row.id)).text, /topsecretvalue/);
});

test('analytics: money from payments only, no rates from tiny samples', async () => {
  const env = makeEnv(), t = now();
  const event = (name, visitor, o = {}) => run(env, 'INSERT INTO events(at,name,visitor,path,source,area,value) VALUES(?,?,?,?,?,?,?)', t, name, visitor, o.path || '/x', o.source || null, o.area || null, o.value ?? null);
  for (let i = 0; i < 40; i++) await event('landing_view', 'v' + i, { path: '/derby/roofers', source: 'facebook' });
  for (let i = 0; i < 10; i++) await event('newsletter_signup', 'v' + i);
  await event('search', 'v1', { area: 'derby', value: 0 });
  await event('payment_verified', 'v2', { value: 999999 });
  for (const [u, amount, refunded, status] of [['a', 999, 0, 'paid'], ['b', 999, 999, 'refunded'], ['c', 999, 0, 'failed']]) {
    await run(env, 'INSERT INTO users(id,email,created) VALUES(?,?,?)', u, u + '@example.test', t);
    await run(env, 'INSERT INTO payments(id,customer_id,user_id,amount,refunded,status,paid_at) VALUES(?,?,?,?,?,?,?)', 'p' + u, 'c' + u, u, amount, refunded, status, t);
  }
  await run(env, "INSERT INTO subscriptions(id,user_id,customer_id,status,updated) VALUES('s','a','ca','active',?)", t);
  const a = await analytics(env);
  assert.equal(a.visitors, 40);
  assert.deepEqual([a.revenue.gross, a.revenue.refunded, a.revenue.net, a.revenue.mrr], [1998, 999, 999, 999]);
  assert.equal(a.revenue.perVisitor, 25);
  assert.equal(a.landingByPath[0].rate, '25.0%');
  assert.equal(a.members.churn, 'not enough data');
  assert.equal(a.averagePerCustomer, null);
  assert.deepEqual(a.unmet, [{ area: 'derby', searches: 1, requests: 0 }]);
  assert.equal(a.sources[0].label, 'facebook');
});
