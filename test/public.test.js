import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, demo, client, SITE } from './helpers.js';
import { ingest } from '../src/ingest.js';
import { examples } from '../src/relevance.js';
import { search, milesBetween, outcodeOf } from '../src/data.js';
import { one, run } from '../src/db.js';

const secrets = /DEMO secret full description|12 Example Road|DEMO\/\d|example\.test\/app/;

test('free pages never contain premium fields', async () => {
  const env = makeEnv(); await seed(env, 12);
  const web = client(env);
  const { id } = await one(env, 'SELECT id FROM projects LIMIT 1');
  for (const path of ['/', '/discover', '/opportunities', '/map', '/api/map', '/projects/' + id, '/reports/nottingham', '/nottingham/roofers', '/sitemap.xml']) {
    const res = await web.get(path === '/nottingham/roofers' ? path : path);
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(res.text, secrets, path);
  }
  const map = JSON.parse((await web.get('/api/map')).text);
  assert.ok(map.points.every(p => !p.id && p.count));
});

test('search shows the real count and only three free samples', async () => {
  const env = makeEnv(); await seed(env, 12);
  const res = await client(env).get('/opportunities?trade=roofers');
  assert.match(res.text, /12 projects found/);
  assert.equal(res.text.match(/ data-example/g).length, 3);
  assert.equal(res.text.match(/class="pcard pfeature"/g).length, 1);
  assert.match(res.text, /Unlock the remaining 9 projects/);
  assert.equal(res.text.match(/class="stickybar" data-sticky/g).length, 1);
  assert.equal(res.text.match(/action="\/free"/g).length, 1);
  assert.doesNotMatch(res.text, /action="\/priority"/);
  assert.match(res.text, /Not on sale yet/);
  assert.doesNotMatch(res.text, /Recurring|Renews monthly/);
});

test('free examples prefer records that name the trade and differ between trades', async () => {
  const env = makeEnv();
  const say = (n, public_summary, o = {}) => demo(n, { public_summary, address: n + ' Invented Lane', location_label: `Invented Lane ${n}, Nottingham`, ...o });
  await ingest(env, { records: [
    say(1, 'Construction of 20 dwellings'), say(2, 'Rear dormer and replacement roof', { kind: 'householder' }), say(3, 'Installation of 12 solar panels', { kind: 'other', trades: [{ trade: 'Solar installation', basis: 'mentioned' }, { trade: 'Roofing', basis: 'derived' }] }),
    say(4, 'Loft conversion with rooflights', { kind: 'householder', status: 'refused' })] });
  const roof = await examples(env, { trade: 'roofers' });
  assert.equal(roof.items[0].level, 'direct');
  assert.match(roof.items[0].why, /dormer/i);
  assert.equal(roof.items[0].image, 'dormer');
  assert.equal(roof.items.find(i => i.title.startsWith('20')).level, 'inferred');
  assert.match((await examples(env, { trade: 'electricians' })).items[0].why, /solar/i);
});

test('thin coverage offers notification instead of a sale', async () => {
  const env = makeEnv(); await seed(env, 2);
  const res = await client(env).get('/discover');
  assert.match(res.text, /We will not charge for an area we do not cover well enough/);
  assert.doesNotMatch(res.text, /href="\/checkout/);
});

test('filters, radius and older records', async () => {
  const env = makeEnv();
  await ingest(env, { records: [demo(1), demo(2, { lat: 53.4 }), demo(3, { current: 0 }), demo(4, { status: 'pending', trades: [] }), demo(5, { kind: 'minor' })] });
  const near = { lat: 52.95, lon: -1.15 };
  assert.equal((await search(env, {})).total, 3);
  assert.equal((await search(env, { older: true })).total, 4);
  assert.equal((await search(env, { point: near, radius: 5 })).total, 2);
  assert.equal((await search(env, { trades: ['Roofing'] })).total, 2);
  assert.equal((await search(env, { status: 'pending' })).total, 1);
  assert.equal((await search(env, { area: 'derbyshire' })).total, 0);
});

test('publishing rules: unlicensed rows rejected, withdrawal removes a page, dry run writes nothing', async () => {
  const env = makeEnv();
  const bad = await ingest(env, { records: [demo(1, { commercial_reuse: 0 }), demo(2, { attribution: '' })] });
  assert.equal(bad.rejected.length, 2);
  assert.equal((await ingest(env, { records: [demo(3)], dry: true })).added, 1);
  assert.equal((await search(env, {})).total, 0);
  await ingest(env, { records: [demo(3, { private_note: 'x' })] });
  const { id } = await one(env, 'SELECT id FROM projects');
  assert.equal((await ingest(env, { records: [demo(3)] })).unchanged, 1);
  await ingest(env, { records: [demo(3, { status: 'refused' })] });
  assert.equal((await one(env, 'SELECT COUNT(*) n FROM project_history')).n, 2);
  await ingest(env, { withdraw: ['demo:3'] });
  assert.equal((await client(env).get('/projects/' + id)).status, 404);
  await ingest(env, { records: [demo(4)], review: true });
  assert.equal((await search(env, {})).total, 0);
  await assert.rejects(ingest(env, { records: Array.from({ length: 11 }, (_, i) => demo(i)) }), /at most/);
});

test('places resolve through the geocoder and full postcodes are reduced', async () => {
  assert.equal(outcodeOf('ng7 2rd'), 'NG7');
  const asked = [];
  const env = makeEnv({ fetch: async url => { asked.push(url); return Response.json({ result: { latitude: 52.95, longitude: -1.17 } }); } });
  await seed(env, 3);
  const res = await client(env).get('/opportunities?where=NG7+2RD');
  assert.deepEqual(asked, ['https://api.postcodes.io/outcodes/NG7']);
  assert.match(res.text, /Within 15 miles of NG7/);
  assert.doesNotMatch(res.text, /2RD/);
  assert.ok(Math.abs(milesBetween(52.95, -1.15, 52.92, -1.47) - 13.5) < 1);
});

test('routing, escaping, cross-site posts and indexing rules', async () => {
  const env = makeEnv(); await seed(env, 12);
  const web = client(env);
  assert.equal((await web.get('/nope')).status, 404);
  assert.equal((await web.get('/derbyshire')).location, '/locations/derbyshire');
  assert.match((await web.get('/ig')).location, /^\/discover\?utm_source=instagram/);
  assert.doesNotMatch((await web.get('/opportunities?where=<script>alert(1)</script>')).text, /<script>alert/);
  assert.equal((await web.post('/cookies', { optout: '1' }, { headers: { Origin: 'https://evil.test' } })).status, 403);
  assert.match((await web.get('/robots.txt')).text, /Disallow: \/\n/);
  env.ENVIRONMENT = 'production';
  assert.doesNotMatch((await web.get('/pricing')).text, /noindex/);
  assert.match((await web.get('/sitemap.xml')).text, new RegExp(SITE + '/projects/'));
  await run(env, 'UPDATE projects SET sensitive=1');
  assert.doesNotMatch((await web.get('/sitemap.xml')).text, /\/projects\//);
});

test('analytics respects objection and ignores bots', async () => {
  const env = makeEnv(); await seed(env, 3);
  const web = client(env);
  await web.get('/discover'); await web.call('/discover', { headers: { 'User-Agent': 'Googlebot' } });
  web.jar.dlx_optout = '1'; await web.get('/discover');
  assert.equal((await one(env, "SELECT COUNT(*) n FROM events WHERE name='landing_view'")).n, 1);
});

test('live site without email or payments offers no dead ends', async () => {
  const env = makeEnv({ ENVIRONMENT: 'production' }); await seed(env, 12);
  const web = client(env);
  const home = (await web.get('/discover')).text;
  assert.match(home, /Join priority access/);
  assert.doesNotMatch(home, /Get instant access/);
  assert.match((await web.get('/checkout')).text, /priority/i);
  assert.match((await web.get('/login')).text, /Log in is not open yet/);
  for (const p of ['/free', '/contact', '/corrections']) assert.doesNotMatch((await web.get(p)).text, /Email us instead/, p);
  env.EMAIL_MODE = 'live';
  assert.doesNotMatch((await web.get('/login')).text, /not open yet/);
});

test('public location labels carry no house numbers', async () => {
  const { noHouseNumber } = await import('../src/data.js');
  assert.equal(noHouseNumber('17 Bradgate Road'), 'Bradgate Road');
  assert.equal(noHouseNumber('23A Private Road'), 'Private Road');
  assert.equal(noHouseNumber('Land rear of No20 & 22 Mapperley Hall Drive'), 'Land rear of Mapperley Hall Drive');
  assert.equal(noHouseNumber('23 new homes'), '23 new homes');
});
