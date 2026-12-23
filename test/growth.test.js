import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { makeEnv, seed, demo, client, SITE } from './helpers.js';
import { deliver, render, templates } from '../src/email.js';
import { queueEmail } from '../src/queue.js';
import { scheduleDue } from '../src/growth/schedule.js';
import { all, one, run } from '../src/db.js';

const WHO = 'sam@example.test';
const signup = (cl, email = WHO, extra = {}) => cl.post('/free', { email, area: 'nottingham', trade: 'roofers', consent: 'yes', ...extra });
const linkIn = (text, path) => text.split(/\s+/).find(x => x.startsWith(SITE + path + '?')).slice(SITE.length);
async function confirmed(env, cl = client(env), email = WHO) {
  await signup(cl, email);
  const row = await one(env, "SELECT data FROM outbox WHERE template='confirm' AND email=?", email);
  const path = JSON.parse(row.data).link.slice(SITE.length);
  assert.equal((await cl.post(path, {})).status, 200);
  return path;
}

test('double opt-in: nothing until the POST, consent stored, same answer for everyone', async () => {
  const env = makeEnv(), cl = client(env); await seed(env);
  const first = await signup(cl);
  const sub = await one(env, 'SELECT * FROM subscribers');
  assert.equal(sub.status, 'pending'); assert.ok(sub.consent_text && sub.consent_at);
  const path = JSON.parse((await one(env, 'SELECT data FROM outbox')).data).link.slice(SITE.length);
  assert.equal((await cl.get(path)).status, 200);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'pending');
  assert.equal((await cl.post(path.replace('nottingham', 'derby'), {})).status, 400);
  await cl.post(path, {});
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'confirmed');
  assert.equal((await all(env, "SELECT 1 FROM outbox WHERE dedupe LIKE 'seq:%'")).length, 6);
  const again = await signup(client(env), WHO, { trade: 'electricians' });
  assert.equal(again.text, first.text);
  assert.match((await one(env, 'SELECT prefs FROM subscribers')).prefs, /roofers/);
});

test('honeypot, consent and rate limit', async () => {
  const env = makeEnv(), cl = client(env);
  assert.equal((await signup(cl, WHO, { website: 'x' })).status, 200);
  assert.equal((await signup(cl, WHO, { consent: '' })).status, 400);
  assert.equal((await all(env, 'SELECT 1 FROM subscribers')).length, 0);
  for (let i = 0; i < 3; i++) await signup(cl);
  assert.equal((await signup(cl)).status, 429);
});

test('preview mode sends nothing; marketing carries identity and one-click unsubscribe', async () => {
  const env = makeEnv(); await seed(env); await confirmed(env);
  const r = await deliver(env); // fetch in tests throws, so any send attempt would fail
  assert.equal(r.sent + r.failed + r.retry, 0); assert.ok(r.preview >= 2);
  const sample = await one(env, "SELECT * FROM outbox WHERE template='sample'");
  assert.equal(sample.status, 'preview');
  assert.match(sample.body, /DEMO public description/); assert.doesNotMatch(sample.body, /secret full description|12 Example Road/);
  assert.match(sample.body, /company number/);
  const m = await render(env, sample);
  assert.match(m.headers['List-Unsubscribe'], /\/unsubscribe\?/);
});

test('unsubscribe suppresses, cancels and is checked again at send time', async () => {
  const env = makeEnv(), cl = client(env); await seed(env); await confirmed(env, cl);
  await deliver(env);
  const url = linkIn((await one(env, "SELECT body FROM outbox WHERE template='sample'")).body, '/unsubscribe');
  assert.equal((await cl.get(url)).status, 200);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'confirmed', 'GET changes nothing');
  assert.equal((await cl.post(url + 'x', {})).status, 400);
  // One-click from a mail provider: no cookie, foreign origin.
  assert.equal((await client(env).post(url, { 'List-Unsubscribe': 'One-Click' }, { headers: { Origin: 'https://mail.example' } })).status, 200);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'unsubscribed');
  assert.equal((await all(env, "SELECT 1 FROM outbox WHERE kind='marketing' AND status='queued'")).length, 0);
  assert.equal(await queueEmail(env, { to: WHO, kind: 'marketing', template: 'weekly' }), false);
  await run(env, "UPDATE outbox SET status='queued', send_after='2000-01-01' WHERE template='day2'");
  await deliver(env);
  assert.equal((await one(env, "SELECT status FROM outbox WHERE template='day2'")).status, 'cancelled');
});

test('duplicate protection, retries, max attempts, test mode and daily cap', async () => {
  const sent = [];
  let status = 200;
  const env = makeEnv({ EMAIL_MODE: 'live', RESEND_API_KEY: 'test-key', EMAIL_FROM: 'DLX <hello@example.test>', fetch: async (u, o) => { sent.push(o); return new Response(JSON.stringify({ id: 'p1' }), { status }); } });
  const q = () => queueEmail(env, { to: WHO, template: 'login', data: { link: SITE + '/login/verify?token=abc123' }, dedupe: 'one' });
  assert.equal(await q(), true); assert.equal(await q(), false);
  await Promise.all([deliver(env), deliver(env)]);
  assert.equal(sent.length, 1);
  const row = await one(env, 'SELECT * FROM outbox');
  assert.equal(row.status, 'sent'); assert.doesNotMatch(row.body + row.data, /abc123/);

  status = 500;
  await queueEmail(env, { to: WHO, template: 'payment-failed', data: { link: SITE }, dedupe: 'two' });
  for (let i = 0; i < 5; i++) { await run(env, "UPDATE outbox SET send_after='2000-01-01' WHERE dedupe='two'"); await deliver(env); }
  const failed = await one(env, "SELECT * FROM outbox WHERE dedupe='two'");
  assert.equal(failed.status, 'failed'); assert.equal(failed.attempts, 5);

  status = 200; env.EMAIL_MODE = 'test'; env.EMAIL_TEST_DOMAIN = 'safe.test';
  const before = sent.length;
  await queueEmail(env, { to: 'x@other.example', template: 'cancelled', dedupe: 'three' });
  await queueEmail(env, { to: 'x@safe.test', template: 'cancelled', dedupe: 'four' });
  await deliver(env);
  assert.equal(sent.length, before + 1);

  await run(env, "INSERT INTO settings(name,value) VALUES('email',?)", JSON.stringify({ dailyCap: 2 }));
  await queueEmail(env, { to: 'y@safe.test', template: 'cancelled', dedupe: 'five' });
  assert.equal((await deliver(env)).capped, 1);
});

test('sequence stops for members; weekly and alerts are queued once', async () => {
  const env = makeEnv(); await seed(env); await confirmed(env);
  const later = new Date(Date.now() + 8 * 864e5);
  assert.equal((await scheduleDue(env, later)).weekly, 1);
  assert.equal((await scheduleDue(env, later)).weekly, 0);
  await run(env, "INSERT INTO users(id,email,created) VALUES('u1',?,'2026-01-01')", WHO);
  await run(env, "INSERT INTO subscriptions(id,user_id,customer_id,status,updated) VALUES('s1','u1','c1','active','2026-01-01')");
  await run(env, "UPDATE outbox SET send_after='2000-01-01' WHERE template LIKE 'day%'");
  for (let i = 0; i < 4; i++) await deliver(env, { limit: 10 });
  assert.equal((await all(env, "SELECT 1 FROM outbox WHERE template LIKE 'day%' AND error='already a member'")).length, 5);

  await run(env, "INSERT INTO saved_searches(user_id,name,query,alert,created) VALUES('u1','Roofs',?,1,'2000-01-01')", JSON.stringify({ area: 'nottingham', trade: 'roofers' }));
  assert.equal((await scheduleDue(env)).alerts, 1);
  assert.equal((await scheduleDue(env)).alerts, 0);
  const alert = await one(env, "SELECT * FROM outbox WHERE template='alert'");
  assert.match((await render(env, alert)).text, /12 Example Road, Nottingham/);
  await run(env, "UPDATE subscriptions SET status='canceled'");
  const after = await render(env, alert);
  assert.equal(after.skip, true); assert.doesNotMatch(after.text, /Address:|secret full/);
});

test('every template builds with no data and invents nothing', async () => {
  const env = makeEnv();
  for (const name of Object.keys(templates)) { const m = await templates[name]({ link: SITE, consent: 'I agree' }, env); assert.ok(m.subject && m.text, name); assert.doesNotMatch(m.text, /undefined|DEMO/); }
  assert.match((await templates.welcome({ link: SITE, price: '£9.99', consent: 'I agree' }, env)).text, /I agree[\s\S]*cancel[\s\S]*14-day/i);
});

test('webhook checks the signature and suppresses bounces and complaints', async () => {
  const secret = Buffer.from('webhook-secret-value').toString('base64');
  const env = makeEnv({ EMAIL_WEBHOOK_SECRET: 'whsec_' + secret }), cl = client(env);
  const body = JSON.stringify({ type: 'email.complained', data: { to: [WHO] } }), ts = String(Math.floor(Date.now() / 1000));
  const sig = 'v1,' + createHmac('sha256', Buffer.from(secret, 'base64')).update(`m1.${ts}.${body}`).digest('base64');
  const post = s => cl.call('/api/email/webhook', { method: 'POST', body, headers: { 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': s } });
  assert.equal((await post('v1,AAAA')).status, 401);
  assert.equal((await all(env, 'SELECT 1 FROM suppressions')).length, 0);
  assert.equal((await post(sig)).status, 200);
  assert.equal((await one(env, 'SELECT reason FROM suppressions')).reason, 'complaint');
});

test('ingest API: auth, size, dry run, withdrawal and admin withdrawal', async () => {
  const env = makeEnv({ CRON_TOKEN: 'cron-token' }), cl = client(env);
  const api = (body, tok = 'ingest-token', method = 'POST') => cl.call('/api/ingest', { method, body: body && JSON.stringify(body), headers: { Authorization: 'Bearer ' + tok, Origin: 'https://publisher.example' } });
  assert.equal((await api({ records: [demo(1)] }, 'wrong')).status, 401);
  assert.equal((await api(null, 'cron-token', 'GET')).status, 401);
  assert.equal((await api({ records: 'no' })).status, 400);
  assert.equal((await api({ records: [null] })).status, 400);
  assert.equal((await api({ pad: 'x'.repeat(2 * 1024 * 1024) })).status, 413);
  assert.equal(JSON.parse((await api({ records: [demo(1)], dry: true })).text).added, 1);
  assert.equal((await all(env, 'SELECT 1 FROM projects')).length, 0);
  assert.equal((await api({ records: Array.from({ length: 11 }, (_, i) => demo(i + 1)) })).status, 413);
  await api({ records: [demo(1), demo(2)] });
  assert.equal(JSON.parse((await api(null, 'ingest-token', 'GET')).text).length, 2);
  assert.equal(JSON.parse((await api({ withdraw: ['demo:1'] })).text).withdrawn, 1);
  assert.equal(JSON.parse((await api(null, 'ingest-token', 'GET')).text).length, 1);
  await run(env, "INSERT INTO settings(name,value) VALUES('admin_withdrawn','[\"demo:2\"]')");
  await run(env, "UPDATE projects SET state='withdrawn'");
  await api({ records: [demo(2)] });
  assert.equal((await one(env, "SELECT state FROM projects WHERE ext_id='demo:2'")).state, 'withdrawn');
  const cron = tok => cl.call('/api/cron/email', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } });
  assert.equal((await cron('ingest-token')).status, 401);
  assert.equal((await cron('cron-token')).status, 200);
});

test('contact, corrections and coverage are stored', async () => {
  const env = makeEnv(), cl = client(env); await seed(env);
  const p = await one(env, 'SELECT id FROM projects LIMIT 1');
  assert.equal((await cl.get('/corrections?project=' + p.id)).status, 200);
  await cl.post('/corrections', { email: WHO, message: 'Wrong', project: p.id });
  await cl.post('/contact', { email: WHO, message: 'Refund please', topic: 'refund' });
  await cl.post('/coverage', { email: WHO, area: 'nottingham', consent: 'yes' });
  await cl.post('/enterprise', { email: WHO, message: 'x', website: 'bot' });
  assert.deepEqual((await all(env, 'SELECT kind FROM requests ORDER BY id')).map(r => r.kind), ['correction', 'refund', 'coverage']);
  assert.equal((await scheduleDue(env)).coverage, 1);
});
