import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, client, SITE } from './helpers.js';
import { all, one } from '../src/db.js';
import { deliver } from '../src/email.js';
import { liveContracts } from '../src/pages/trades.js';

const WHO = 'sam@example.test';
const setup = async () => {
  const env = makeEnv(); await seed(env);
  env.fetch = async () => new Response(JSON.stringify({ result: { latitude: 52.955, longitude: -1.15 } }));
  return { env, who: client(env) };
};
const join = (who, extra = {}) => who.post('/trades?utm_source=instagram&utm_campaign=reel1', { email: WHO, trade: 'Roofing', place: 'NG1', work: 'yes', weekly: 'yes', ...extra });
const linkIn = (text, path) => text.split(/\s+/).find(x => x.startsWith(SITE + path + '?')).slice(SITE.length);

test('join, add details, confirm, unsubscribe stops both', async () => {
  const { env, who } = await setup();
  const r = await join(who);
  assert.match(r.text, /Matching planning projects near NG1/);
  const hidden = Object.fromEntries([...r.text.matchAll(/type="hidden" name="(\w)" value="([^"]*)"/g)].map(m => [m[1], m[2]]));
  await who.post('/trades/more', { ...hidden, insurance: '£2m', first_name: 'Sam' });
  await deliver(env, { limit: 5 });
  const mail = (await one(env, "SELECT body FROM outbox WHERE template='trade-confirm'")).body;
  assert.match((await who.get(linkIn(mail, '/trades/confirm'))).text, /Email confirmed/);
  let row = await one(env, 'SELECT * FROM trade_signups');
  assert.equal(row.insurance, '£2m'); assert.equal(row.source, 'instagram'); assert.equal(row.campaign, 'reel1'); assert.ok(row.confirmed_at);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'confirmed');
  await who.get(linkIn(mail, '/unsubscribe'));
  await who.post(linkIn(mail, '/unsubscribe'), {});
  row = await one(env, 'SELECT * FROM trade_signups');
  assert.deepEqual([row.wants_work, row.wants_weekly, !!row.unsubscribed_at], [0, 0, true]);
  assert.equal((await one(env, 'SELECT status FROM subscribers')).status, 'unsubscribed');
});

test('validation, duplicates, honeypot, uncovered area, admin privacy', async () => {
  const { env, who } = await setup();
  assert.equal((await join(who, { work: '', weekly: '' })).status, 400);
  await join(who, { website: 'spam' });
  assert.equal((await all(env, 'SELECT 1 FROM trade_signups')).length, 0);
  await join(who); await join(who, { trade: 'Plumbing' });
  assert.deepEqual((await all(env, 'SELECT trade FROM trade_signups')).map(x => x.trade), ['Plumbing']);
  env.fetch = async () => new Response('', { status: 404 });
  assert.match((await join(who, { place: 'Coventry' })).text, /We&#39;ll be in touch when we cover it|We'll be in touch when we cover it/);
  for (const p of ['/admin/trades', '/admin/trades.csv']) assert.equal((await who.get(p)).status, 404, p);
});

test('closed contracts are hidden', () => {
  const list = [{ closes: '2027-01-06T12:00:00Z' }];
  assert.equal(liveContracts(new Date('2027-01-06T11:00:00Z'), list).length, 1);
  assert.equal(liveContracts(new Date('2027-01-06T13:00:00Z'), list).length, 0);
});

test('outside coverage, confirming does not start the weekly email', async () => {
  const { env, who } = await setup();
  env.fetch = async () => new Response('', { status: 404 });
  await join(who, { place: 'Coventry' });
  await deliver(env, { limit: 5 });
  const mail = (await one(env, "SELECT body FROM outbox WHERE template='trade-confirm'")).body;
  assert.match((await who.get(linkIn(mail, '/trades/confirm'))).text, /Email confirmed/);
  assert.equal((await all(env, 'SELECT 1 FROM subscribers')).length, 0);
});
