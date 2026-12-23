import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seed, demo, client, SITE } from './helpers.js';
import { handle } from '../src/app.js';
import { ingest } from '../src/ingest.js';
import { run } from '../src/db.js';
import { weekly, reportPreview } from '../src/report/weekly.js';
import { pdf } from '../src/report/pdf.js';

const secrets = /DEMO secret full description|12 Example Road|DEMO\/\d|example\.test\/app/;
const latin1 = bytes => Buffer.from(bytes).toString('latin1');
function checkPdf(s) {
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.endsWith('%%EOF\n'));
  const xref = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(xref, xref + 4), 'xref');
  const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].map(m => Number(m[1]));
  assert.ok(offsets.length >= 6);
  offsets.forEach((at, i) => assert.ok(s.slice(at).startsWith(`${i + 1} 0 obj`), 'object ' + (i + 1)));
  for (const [, len, body] of s.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) assert.equal(body.length, Number(len));
}

test('sample report shows three rows, the rest count and no premium fields', async () => {
  const env = makeEnv(); await seed(env, 12);
  const res = await client(env).get('/report/nottingham/roofers');
  assert.equal(res.status, 200);
  assert.equal(res.text.match(/class="rp-row"/g).length, 3);
  assert.match(res.text, /9 more current projects/);
  assert.match(res.text, /href="\/report\/nottingham\/roofers\.pdf"/);
  assert.match(res.text, /href="\/checkout\?area=nottingham&amp;trade=roofers"/);
  assert.match(res.text, /DEMO attribution/);
  assert.doesNotMatch(res.text, secrets);
});

test('PDF download is valid and public only', async () => {
  const env = makeEnv(); await seed(env, 12);
  const res = await handle(new Request(SITE + '/report/nottingham/roofers.pdf'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'application/pdf');
  assert.match(res.headers.get('Content-Disposition'), /attachment; filename=".+\.pdf"/);
  const s = latin1(await res.arrayBuffer());
  checkPdf(s);
  assert.match(s, /9 more current projects/);
  assert.match(s, /\xa39\.99/);
  assert.doesNotMatch(s, secrets);
});

test('PDF writer encodes, escapes, wraps and paginates', () => {
  const s = latin1(pdf([{ text: 'Owner’s £5 (a\\b) Łódź' }, { text: 'word '.repeat(2000) }, { text: 'x'.repeat(300) }]));
  checkPdf(s);
  assert.ok(s.includes('(Owner\x92s \xa35 \\(a\\\\b\\) ?\xf3dz)'));
  assert.ok(Number(/\/Count (\d+)/.exec(s)[1]) > 1);
  assert.ok([...s.matchAll(/\((.*)\) Tj/g)].every(m => m[1].length < 110));
});

test('unknown area or trade is a 404', async () => {
  const env = makeEnv(); await seed(env, 3);
  const web = client(env);
  for (const p of ['/report/london/roofers', '/report/nottingham/wizards', '/report/nottingham/wizards.pdf', '/report/toString/roofers']) assert.equal((await web.get(p)).status, 404, p);
});

test('week markers need a baseline, and editor re-publishing is not a change', async () => {
  const env = makeEnv(); await seed(env, 3);
  const get = async () => (await weekly(env, { area: 'nottingham', trade: 'roofers' })).items;
  assert.ok((await get()).every(i => !i.marker), 'first import is not news');
  await run(env, "UPDATE projects SET first_published='2020-01-01T00:00:00Z' WHERE ext_id<>'demo:1'");
  await run(env, "INSERT INTO project_history(project_id,at,change) SELECT id,?,'Published' FROM projects", new Date().toISOString());
  await ingest(env, { records: [demo(2, { status: 'refused' })] });
  const items = await get();
  assert.deepEqual(items.map(i => i.marker).sort(), ['', 'New this week', 'Status changed this week']);
});

test('landing preview block', async () => {
  const env = makeEnv(); await seed(env, 5);
  const out = String(reportPreview({}, await weekly(env, {})));
  assert.equal(out.match(/class="rp-row"/g).length, 3);
  assert.match(out, /All trades<\/strong> · East Midlands/);
  assert.match(out, /href="\/report\/east-midlands\/contractors">Open the full sample/);
  assert.doesNotMatch(out, secrets);
});
