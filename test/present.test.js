import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, demo, client } from './helpers.js';
import { present } from '../src/present.js';
import { search, score, sameSite } from '../src/data.js';
import { ingest } from '../src/ingest.js';
import { one } from '../src/db.js';

// All wording below is invented for testing.
const say = (summary, o = {}) => present({ summary, kind: 'householder', type_label: 'Alterations and extensions', status: 'approved', ...o });

test('headlines read as plain English', () => {
  assert.equal(say('Erection of two storey side extension and rear dormer').headline, 'Two-storey side extension and new dormer');
  assert.equal(say('DOUBLE STOREY SIDE AND SINGLE STOREY REAR EXTENSION').headline, 'Two-storey side and single-storey rear extensions');
  assert.equal(say('Demolition of workshop and construction of 4 houses and 6 flats', { kind: 'new-build' }).headline, '4 new houses and 6 flats');
  assert.equal(say('Change of use from shop to hot food takeaway', { kind: 'change-of-use' }).headline, 'Shop to hot food takeaway');
  assert.equal(say('Details submitted to discharge condition 4 (drainage) of an earlier application', { kind: 'conditions' }).headline, 'Approved scheme: conditions on drainage');
});

test('unreadable text falls back safely and nothing is invented', () => {
  const p = say('Qwerty 123', { kind: 'other', type_label: 'Planning application' });
  assert.equal(p.headline, 'Planning application');
  assert.deepEqual([p.work, p.trades], [[], []]);
  assert.equal(say('').headline, 'Alterations and extensions');
  assert.doesNotMatch(JSON.stringify(say('Single storey rear extension')), /£|\d+ weeks|square met/);
});

test('trades separate what is mentioned from what is inferred', () => {
  const basis = Object.fromEntries(say('Single storey rear extension with new windows').trades.map(t => [t.trade, t.basis]));
  assert.equal(basis['Windows and doors'], 'mentioned');
  assert.equal(basis.Groundworks, 'likely');
  assert.deepEqual(say('Existing use as a house in multiple occupation', { kind: 'certificate' }).trades, []);
});

test('meaningful development ranks first', async () => {
  assert.ok(score({ kind: 'new-build', public_summary: 'Construction of 9 dwellings' }) > score({ kind: 'householder', public_summary: 'New porch' }));
  assert.ok(score({ kind: 'householder', public_summary: 'Two storey side extension' }) > score({ kind: 'certificate', public_summary: 'Existing use as flats' }));
  const env = makeEnv();
  await ingest(env, { records: [
    demo(1, { kind: 'certificate', public_summary: 'Existing use as two flats', decided: '2026-12-10' }),
    demo(2, { kind: 'new-build', public_summary: 'Construction of 9 dwellings', decided: '2026-10-01', address: '2 Other Road' })] });
  assert.equal((await search(env, {})).rows[0].ext_id, 'demo:2');
  assert.equal((await search(env, { sort: 'recent' })).rows[0].ext_id, 'demo:1');
});

test('applications for one site count once; uncertain matches stay separate', async () => {
  const at = { address: '7 Invented Lane, Nottingham, NG1 1AA', authority: 'Nottingham', lat: 52.95, lon: -1.15 };
  assert.ok(sameSite(at, { ...at, address: '7 Invented Lane, Nottingham City' }));
  assert.ok(!sameSite(at, { ...at, address: '9 Invented Lane' }));
  assert.ok(!sameSite(at, { ...at, lat: 52.97 }));
  const env = makeEnv(), place = { lat: 52.95, lon: -1.15 };
  await ingest(env, { records: [demo(1, place), demo(2, place)] });
  assert.equal((await search(env, {})).total, 1);
  const { id } = await one(env, "SELECT id FROM projects WHERE ext_id='demo:1'");
  const page = (await client(env).get('/projects/' + id)).text;
  assert.match(page, /1 other application is filed for this site/);
  assert.match(page, /Original planning description/);
  assert.doesNotMatch(page, /DEMO secret|12 Example Road|DEMO\/\d|example\.test\/app/);
});

test('results show three projects, locked previews without detail, and one offer', async () => {
  const env = makeEnv();
  for (let i = 0; i < 12; i += 4) await ingest(env, { records: [0, 1, 2, 3].map(j => demo(i + j + 1, { address: `${i + j + 1} Invented Lane` })) });
  const text = (await client(env).get('/opportunities')).text;
  assert.match(text, /12 projects found/);
  const locked = text.match(/<article class="pcard pcard-locked">[\s\S]*?<\/article>/g);
  assert.equal(locked.length, 3);
  assert.doesNotMatch(locked.join(''), /href=|Example Road/);
  assert.equal(text.match(/class="unlock"/g).length, 1);
});
