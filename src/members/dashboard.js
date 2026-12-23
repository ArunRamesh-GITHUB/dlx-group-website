// Member area. Every query is scoped to c.user.id; premium fields leave only through memberView after c.member.
import { h } from '../html.js';
import { redirect, send, form, HttpError } from '../http.js';
import { all, one, run, now } from '../db.js';
import { card, ukDate, statusBadge } from '../layout.js';
import { search, memberView, project, geocode } from '../data.js';
import { track } from '../track.js';
import { LOCATIONS, AUDIENCES, STATUSES } from '../taxonomy.js';
import { dash, context, query, hidden, select, prefFields, browserAdvice } from './common.js';

export const STAGES = ['Interested', 'Reviewing', 'Contacted', 'Quoted', 'Won', 'Lost', 'Archived'];
const VISIBLE = "p.commercial_reuse=1 AND p.state IN ('published','archived')";
const prefsOf = c => JSON.parse(c.user.prefs || '{}');
const locked = c => h`<div class="locked"><h2>Your membership is not active</h2><p>Your saved items are kept. Resubscribe to see project details, new opportunities and reports again.</p><p><a class="btn" href="/checkout?${query(prefsOf(c))}">Resubscribe</a> <a class="btn btn-ghost" href="/account/billing">Billing</a></p></div>`;

// The signed-in member's own preferences as a search. A district point replaces the area filter.
async function feed(c, prefs, extra = {}) {
  const point = prefs.outcode ? await geocode(c.env, prefs.outcode) : null;
  return { point, ...await search(c.env, { area: point ? undefined : prefs.area, point, radius: prefs.radius || c.cfg.radiusMiles, trades: AUDIENCES[prefs.trade]?.trades, limit: 100, ...extra }) };
}
const describe = p => [AUDIENCES[p.trade]?.plural || 'All construction work', p.outcode ? `within ${p.radius || 15} miles of ${p.outcode}` : LOCATIONS[p.area]?.name || 'all covered areas'].join(', ');
const saveForm = (id, saved) => saved ? h`<p class="fine">Saved. <a href="/dashboard/saved">View saved</a></p>` : h`<form method="post" action="/dashboard/save">${hidden({ project: id })}<button class="btn btn-ghost btn-small">Save project</button></form>`;
const grid = (rows, saved, empty) => rows.length ? h`<div class="cards">${rows.slice(0, 9).map(p => h`<div class="member-card">${card(memberView(p))}${saveForm(p.id, saved.has(p.id))}</div>`)}</div>` : h`<p class="notice">${empty}</p>`;

async function dashboard(c) {
  if (!c.member) return lapsed(c, 'Dashboard');
  let user = c.user;
  // Sessions last 30 days, so the "since last visit" marker also rolls on a return after an hour away.
  if (user.last_seen && Date.now() - Date.parse(user.last_seen) > 3600000) {
    await run(c.env, 'UPDATE users SET prev_seen=last_seen,last_seen=? WHERE id=?', now(), user.id);
    user = { ...user, prev_seen: user.last_seen };
    await track(c, 'return_visit', { trade: prefsOf(c).trade, area: prefsOf(c).area });
  }
  const prefs = prefsOf(c), since = user.prev_seen || new Date(Date.now() - 30 * 864e5).toISOString();
  const r = await feed(c, prefs), recent = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const saved = new Set((await all(c.env, 'SELECT project_id FROM saved_projects WHERE user_id=?', c.user.id)).map(x => x.project_id));
  const fresh = r.all.filter(p => p.first_published > since);
  const approved = r.all.filter(p => p.status === 'approved' && (p.decided || '') >= recent);
  const pending = r.all.filter(p => p.status === 'pending');
  const inFeed = new Set(r.all.map(p => p.id));
  const changes = (await all(c.env, `SELECT h.project_id,h.at,h.change,p.title FROM project_history h JOIN projects p ON p.id=h.project_id WHERE ${VISIBLE} AND h.at>? AND h.change<>'First published' ORDER BY h.at DESC LIMIT 2000`, since))
    .filter(x => inFeed.has(x.project_id) || saved.has(x.project_id)).slice(0, 20);
  const viewed = prefs.project && !saved.has(prefs.project) && await project(c.env, prefs.project);
  const alerting = await one(c.env, 'SELECT 1 FROM saved_searches WHERE user_id=? AND alert=1', c.user.id);
  const regions = ['derbyshire', 'nottinghamshire'].map(k => [LOCATIONS[k], k]);
  const counts = await all(c.env, "SELECT authority,COUNT(*) n FROM projects WHERE state='published' AND commercial_reuse=1 AND current=1 AND kind<>'minor' GROUP BY authority");
  return dash(c, 'What is new', h`${c.url.searchParams.has('welcome') ? h`<p class="notice notice-ok">Welcome. Your membership is active and this page is set up from your search.</p>${browserAdvice(c)}` : ''}
<p>${describe(prefs)}. <a href="/dashboard/settings">Change</a></p>${prefs.outcode && !r.point ? h`<p class="notice">We could not locate ${prefs.outcode} just now, so results are not filtered by distance.</p>` : ''}
<div class="stats"><div><strong>${fresh.length}</strong>new since ${ukDate(since)}</div><div><strong>${approved.length}</strong>recently approved</div><div><strong>${pending.length}</strong>awaiting decision</div><div><strong>${r.total}</strong>current projects in your feed</div></div>
${viewed ? h`<h2>The project you were looking at</h2>${grid([viewed], saved, '')}` : ''}
<h2>New since your last visit</h2>${grid(fresh, saved, 'Nothing new has been published for your search since your last visit.')}
${!saved.size ? h`<p class="notice">Save a project that interests you to track it from first look to quote.</p>` : ''}
${!alerting ? h`<div class="panel"><p>Get a weekly email when there is something new for this search.</p><form method="post" action="/dashboard/alerts">${hidden({ action: 'create' })}<button class="btn">Switch on weekly alert</button></form></div>` : ''}
<h2>Updated statuses</h2>${changes.length ? h`<ul>${changes.map(x => h`<li><a href="/projects/${x.project_id}">${x.title}</a>: ${x.change} (${ukDate(x.at)})</li>`)}</ul>` : h`<p>No changes since your last visit.</p>`}
<h2>Recently approved</h2>${grid(approved, saved, 'No approvals in the last 60 days match this search.')}
<h2>Awaiting decision</h2>${grid(pending, saved, 'No applications awaiting decision match this search.')}
<h2>Regional summary</h2><div class="stats">${regions.map(([loc]) => h`<div><strong>${counts.filter(x => loc.authorities.includes(x.authority)).reduce((n, x) => n + x.n, 0)}</strong>current projects in ${loc.name}</div>`)}</div>`);
}

// Titles only: nothing premium for an account without a live membership.
async function lapsed(c, title) {
  const rows = await all(c.env, `SELECT s.project_id,p.title FROM saved_projects s LEFT JOIN projects p ON p.id=s.project_id AND ${VISIBLE} WHERE s.user_id=? ORDER BY s.updated DESC`, c.user.id);
  return dash(c, title, h`${locked(c)}${rows.length ? h`<h2>Your saved projects</h2><ul>${rows.map(x => h`<li>${x.title || 'Record no longer available'}</li>`)}</ul>` : ''}`);
}

async function save(c) {
  const id = String((await form(c.req)).project || '').slice(0, 80);
  if (!c.user) return redirect('/login?next=' + encodeURIComponent(/^[a-z0-9-]+$/.test(id) ? '/projects/' + id : '/dashboard'));
  if (!c.member) return redirect('/dashboard');
  const p = await project(c.env, id);
  if (!p) throw new HttpError(404, 'That project is not available.');
  const first = !await one(c.env, 'SELECT 1 FROM saved_projects WHERE user_id=?', c.user.id);
  await run(c.env, 'INSERT OR IGNORE INTO saved_projects(user_id,project_id,created,updated) VALUES(?,?,?,?)', c.user.id, p.id, now(), now());
  if (first) await track(c, 'first_saved_project', { trade: prefsOf(c).trade, area: prefsOf(c).area });
  return redirect('/dashboard/saved');
}

async function savedPage(c) {
  if (!c.member) return lapsed(c, 'Saved');
  const rows = await all(c.env, `SELECT s.project_id,s.stage,s.note,p.title,p.location_label,p.status FROM saved_projects s LEFT JOIN projects p ON p.id=s.project_id AND ${VISIBLE} WHERE s.user_id=? ORDER BY s.updated DESC`, c.user.id);
  const searches = await all(c.env, 'SELECT * FROM saved_searches WHERE user_id=? ORDER BY id', c.user.id);
  return dash(c, 'Saved', h`<h2>Projects</h2>${rows.length ? rows.map((x, i) => h`<div class="panel">
<h3>${x.title ? h`<a href="/projects/${x.project_id}">${x.title}</a>` : 'Record no longer available'}</h3>${x.title ? h`<p class="where">${x.location_label} ${statusBadge(x.status)}</p>` : ''}
<form method="post" action="/dashboard/saved">${hidden({ project: x.project_id })}<div class="field"><label for="stage-${i}">Stage</label><select id="stage-${i}" name="stage">${STAGES.map(s => h`<option${s === x.stage ? h` selected` : ''}>${s}</option>`)}</select></div>
<div class="field"><label for="note-${i}">Notes (only you can see these)</label><textarea id="note-${i}" name="note" rows="3" maxlength="2000">${x.note}</textarea></div>
<button class="btn btn-small">Update</button> <button class="btn btn-ghost btn-small" name="action" value="remove">Remove</button></form></div>`) : h`<p class="notice">Nothing saved yet. Use "Save project" on your <a href="/dashboard">dashboard</a>.</p>`}
<h2>Saved searches</h2>${searches.length ? h`<ul>${searches.map(s => h`<li><form class="inline" method="post" action="/dashboard/searches">${hidden({ action: 'delete', id: s.id })}<span>${s.name}</span> <button class="btn btn-ghost btn-small">Delete</button></form></li>`)}</ul>` : h`<p>No saved searches yet.</p>`}
<div class="panel"><h3>Save a new search</h3><form method="post" action="/dashboard/searches">${prefFields(prefsOf(c))}<button class="btn">Save search</button></form></div>`);
}

async function updateSaved(c) {
  if (!c.member) return redirect('/dashboard');
  const f = await form(c.req), id = String(f.project || '');
  if (f.action === 'remove') await run(c.env, 'DELETE FROM saved_projects WHERE user_id=? AND project_id=?', c.user.id, id);
  else {
    if (!STAGES.includes(f.stage)) throw new HttpError(400, 'Unknown stage.');
    await run(c.env, 'UPDATE saved_projects SET stage=?,note=?,updated=? WHERE user_id=? AND project_id=?', f.stage, String(f.note || '').slice(0, 2000), now(), c.user.id, id);
  }
  return redirect('/dashboard/saved');
}

async function createSearch(c, prefs, alert) {
  if ((await one(c.env, 'SELECT COUNT(*) n FROM saved_searches WHERE user_id=?', c.user.id)).n >= 20) throw new HttpError(400, 'You can keep up to 20 saved searches. Delete one first.');
  const { project: _, ...q } = context(prefs);
  await run(c.env, 'INSERT INTO saved_searches(user_id,name,query,alert,created) VALUES(?,?,?,?,?)', c.user.id, describe(q), JSON.stringify(q), alert, now());
}
const firstAlert = async (c, hadAlert) => { if (!hadAlert) await track(c, 'first_alert', { trade: prefsOf(c).trade, area: prefsOf(c).area }); };
const hasAlert = c => one(c.env, 'SELECT 1 FROM saved_searches WHERE user_id=? AND alert=1', c.user.id);

async function searches(c) {
  const f = await form(c.req);
  if (f.action === 'delete') await run(c.env, 'DELETE FROM saved_searches WHERE user_id=? AND id=?', c.user.id, Number(f.id) || 0);
  else if (c.member) await createSearch(c, f, 0);
  return redirect('/dashboard/saved');
}

async function alertsPage(c) {
  const rows = await all(c.env, 'SELECT * FROM saved_searches WHERE user_id=? ORDER BY id', c.user.id);
  return dash(c, 'Alerts', h`${c.member ? '' : locked(c)}<p>A weekly email is sent only when there is something new for that search.</p>
${rows.length ? rows.map(s => h`<div class="panel"><form method="post" action="/dashboard/alerts">${hidden({ id: s.id })}${select('alert', s.name, [['off', 'Off'], ['weekly', 'Weekly email']], s.alert ? 'weekly' : 'off')}<button class="btn btn-small">Update</button></form></div>`) : h`<p class="notice">You have no saved searches yet.</p>`}
${c.member ? h`<form method="post" action="/dashboard/alerts">${hidden({ action: 'create' })}<button class="btn">Add a weekly alert for my current settings</button></form>` : ''}`);
}

// Anyone may switch an alert off; only members may switch one on.
async function updateAlerts(c) {
  const f = await form(c.req), had = await hasAlert(c);
  if (f.action === 'create') {
    if (!c.member) return redirect('/dashboard');
    const wanted = JSON.stringify((({ project: _, ...q }) => q)(context(prefsOf(c))));
    const same = await one(c.env, 'SELECT id FROM saved_searches WHERE user_id=? AND query=?', c.user.id, wanted);
    if (same) await run(c.env, 'UPDATE saved_searches SET alert=1 WHERE user_id=? AND id=?', c.user.id, same.id);
    else await createSearch(c, prefsOf(c), 1);
    await firstAlert(c, had);
  } else {
    const on = f.alert === 'weekly' && c.member ? 1 : 0;
    const r = await run(c.env, 'UPDATE saved_searches SET alert=? WHERE user_id=? AND id=?', on, c.user.id, Number(f.id) || 0);
    if (on && r.changes) await firstAlert(c, had);
  }
  return redirect('/dashboard/alerts');
}

const used = async c => (await one(c.env, 'SELECT COALESCE(SUM(rows),0) n FROM exports WHERE user_id=? AND at>=?', c.user.id, now().slice(0, 7))).n;
const tally = (rows, key) => Object.entries(rows.reduce((m, p) => (m[p[key]] = (m[p[key]] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]);
const table = (head, entries) => h`<div class="table-wrap"><table><tr><th>${head}</th><th>Projects</th></tr>${entries.map(([k, n]) => h`<tr><td>${k}</td><td>${n}</td></tr>`)}</table></div>`;

async function reportsPage(c) {
  if (!c.member) return lapsed(c, 'Reports');
  const prefs = prefsOf(c), r = await feed(c, prefs), spent = await used(c);
  const history = await all(c.env, 'SELECT at,rows FROM exports WHERE user_id=? ORDER BY id DESC LIMIT 24', c.user.id);
  return dash(c, 'Reports', h`<h2>Regional summary report</h2><p>${describe(prefs)}. ${r.total} current projects, data checked up to ${ukDate(r.updated)}. Prepared ${ukDate(now())}.</p>
<p class="fine">To keep a PDF, use your browser's Print option and choose "Save as PDF".</p>
${table('Status', Object.entries(r.stages).map(([k, n]) => [STATUSES[k], n]))}${table('Council area', tally(r.all, 'authority'))}${table('Type of work', tally(r.all, 'type_label'))}
<p class="fine">${[...new Set(r.all.map(p => p.attribution))].join(' ')} A planning record is not a confirmed contract, tender or start date.</p>
<div class="no-print"><h2>CSV export</h2><p>${Math.max(0, c.cfg.exportRowsPerMonth - spent)} of ${c.cfg.exportRowsPerMonth} rows left this month.</p>
<form method="post" action="/dashboard/reports/export"><button class="btn">Download CSV</button></form>
<h3>Export history</h3>${history.length ? h`<ul>${history.map(x => h`<li>${ukDate(x.at)}: ${x.rows} rows</li>`)}</ul>` : h`<p>No exports yet.</p>`}
<h2>Useful downloads</h2><ul><li><a href="/downloads/outreach-templates.txt" download>Contractor outreach templates, with notes on marketing rules</a></li><li><a href="/downloads/opportunity-tracker.csv" download>Opportunity tracker spreadsheet</a></li></ul></div>`);
}

// Quoted, and prefixed with an apostrophe where a spreadsheet would read the text as a formula.
export const csvCell = v => {
  let s = v == null ? '' : String(v);
  if (typeof v !== 'number' && /^\s*[=+\-@]|^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};
const COLUMNS = ['title', 'location_label', 'address', 'authority', 'status', 'type_label', 'units', 'ref', 'submitted', 'decided', 'evidence_date', 'summary', 'source_url', 'attribution', 'licence'];

async function exportCsv(c) {
  if (!c.member) return redirect('/dashboard');
  const r = await feed(c, prefsOf(c)), limit = c.cfg.exportRowsPerMonth;
  const rows = r.all.slice(0, Math.max(0, limit - await used(c)));
  if (!r.all.length) throw new HttpError(404, 'No projects match your settings, so there is nothing to export.');
  // Check and record in one statement so parallel requests cannot exceed the allowance.
  const booked = rows.length && (await run(c.env, 'INSERT INTO exports(user_id,at,rows) SELECT ?,?,? WHERE (SELECT COALESCE(SUM(rows),0) FROM exports WHERE user_id=? AND at>=?)+?<=?',
    c.user.id, now(), rows.length, c.user.id, now().slice(0, 7), rows.length, limit)).changes;
  if (!booked) throw new HttpError(429, 'You have used this month\'s export allowance. It resets on the 1st.');
  const lines = [COLUMNS, ...rows.map(p => { const v = memberView(p); return COLUMNS.map(k => k === 'status' ? STATUSES[v[k]] : v[k]); })];
  return send('﻿' + lines.map(l => l.map(csvCell).join(',')).join('\r\n') + '\r\n', { type: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="dlx-projects-${now().slice(0, 10)}.csv"` } });
}

async function settingsPage(c) {
  return dash(c, 'Settings', h`${c.url.searchParams.has('saved') ? h`<p class="notice notice-ok">Settings saved.</p>` : ''}<p>These choose what your dashboard and reports show.</p><form method="post" action="/dashboard/settings">${prefFields(prefsOf(c))}<button class="btn">Save settings</button></form>`);
}
async function updateSettings(c) {
  const { project: _, ...next } = context(await form(c.req)), keep = prefsOf(c).project;
  await run(c.env, 'UPDATE users SET prefs=? WHERE id=?', JSON.stringify({ ...next, ...(keep && { project: keep }) }), c.user.id);
  return redirect('/dashboard/settings?saved=1');
}

const auth = { auth: true };
export const routes = [
  ['GET', '/dashboard', dashboard, auth],
  ['POST', '/dashboard/save', save],
  ['GET', '/dashboard/saved', savedPage, auth],
  ['POST', '/dashboard/saved', updateSaved, auth],
  ['POST', '/dashboard/searches', searches, auth],
  ['GET', '/dashboard/alerts', alertsPage, auth],
  ['POST', '/dashboard/alerts', updateAlerts, auth],
  ['GET', '/dashboard/reports', reportsPage, auth],
  ['POST', '/dashboard/reports/export', exportCsv, auth],
  ['GET', '/dashboard/settings', settingsPage, auth],
  ['POST', '/dashboard/settings', updateSettings, auth]
];
