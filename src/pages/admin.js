// Back office. Every route is admin only (404 otherwise); every change is written to audit.
import { h } from '../html.js';
import { page, ukDate } from '../layout.js';
import { json, redirect, form, HttpError } from '../http.js';
import { all, one, run, now } from '../db.js';
import { DEFAULTS, config } from '../config.js';
import { search, publicView, memberView, tradesOf } from '../data.js';
import { AUDIENCES, LOCATIONS, STATUSES, slugify } from '../taxonomy.js';
import { templates, render, redact, deliver } from '../email.js';
import { EMAIL_DEFAULTS, emailSettings } from '../growth/schedule.js';
import { adminWithdrawn } from './growth.js';
import { analytics, rate, MIN_SAMPLE, MIN_ARM, MIN_PURCHASES } from '../admin/analytics.js';
import { ctaBeacon } from '../track.js';
import { experimentsProblem } from '../experiments.js';

export const PROJECT_STATES = ['draft', 'under_review', 'approved', 'published', 'withdrawn', 'archived'];
const REQUEST_STATUSES = ['open', 'in_progress', 'resolved', 'rejected', 'notified'];
const SOURCES = ['facebook', 'instagram', 'tiktok', 'linkedin', 'google', 'leaflet', 'partner', 'other'];
const MAGNETS = ['free-briefing', 'sample', 'pricing'];
const TABS = [['', 'Overview'], ['projects', 'Projects'], ['data', 'Data quality'], ['people', 'People'], ['requests', 'Requests'], ['trades', 'Trades'], ['email', 'Email'], ['campaigns', 'Campaigns'], ['preview', 'Preview as'], ['analytics', 'Analytics'], ['settings', 'Settings']];

const view = (c, title, ...body) => page(c, { title: 'Admin: ' + title, noindex: true, path: '/admin', styles: ['/css/admin.css'] },
  h`<section class="wrap section admin"><h1>${title}</h1><nav class="tabs" aria-label="Admin">${TABS.map(([p, t]) => { const href = '/admin' + (p ? '/' + p : ''); return h`<a href="${href}"${c.url.pathname === href ? h` aria-current="page"` : ''}>${t}</a>`; })}</nav>${body}</section>`);
const table = (heads, rows) => rows.length ? h`<div class="table-wrap"><table><thead><tr>${heads.map(x => h`<th>${x}</th>`)}</tr></thead><tbody>${rows.map(r => h`<tr>${r.map(x => h`<td>${x}</td>`)}</tr>`)}</tbody></table></div>` : h`<p class="fine">Nothing to show.</p>`;
const stats = items => h`<div class="stats">${items.map(([label, value]) => h`<div><strong>${value}</strong>${label}</div>`)}</div>`;
const options = (list, selected, blank) => h`${blank ? h`<option value="">${blank}</option>` : ''}${list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return h`<option value="${v}"${v === selected ? h` selected` : ''}>${t}</option>`; })}`;
const pick = (name, label, list, selected, blank) => h`<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}">${options(list, selected, blank)}</select></div>`;
const rowForm = (action, ...inner) => h`<form method="post" action="${action}" class="inline">${inner}<button class="btn btn-small">Save</button></form>`;
const money = p => p == null ? 'not enough data' : '£' + (p / 100).toFixed(2);
const audit = (c, action, detail) => run(c.env, 'INSERT INTO audit(at,actor,action,detail) VALUES(?,?,?,?)', now(), c.user.email, action, JSON.stringify(detail));
const back = (c, fallback) => { const r = c.req.headers.get('Referer'); return redirect(r && r.startsWith(c.url.origin + '/admin') ? r.slice(c.url.origin.length) : fallback); };
const areas = Object.entries(LOCATIONS).map(([k, l]) => [k, l.name]);
const audiences = Object.entries(AUDIENCES).map(([k, a]) => [k, a.plural]);

async function overview(c) {
  const e = c.env;
  const states = await all(e, 'SELECT state, COUNT(*) n FROM projects GROUP BY state');
  const mail = await all(e, 'SELECT status, COUNT(*) n FROM outbox GROUP BY status');
  const run_ = await one(e, 'SELECT * FROM ingest_runs WHERE dry=0 ORDER BY id DESC LIMIT 1');
  const sent = await one(e, "SELECT MAX(sent_at) at FROM outbox WHERE status='sent'");
  const open = (await one(e, "SELECT COUNT(*) n FROM requests WHERE status='open'")).n;
  const set = k => e[k] ? 'set' : 'missing';
  return view(c, 'Overview',
    stats([...states.map(s => ['Projects: ' + s.state, s.n]), ['Open requests', open]]),
    h`<h2>System health</h2>`,
    table(['Check', 'State'], [['Environment', e.ENVIRONMENT || 'not set'], ['Email mode', e.EMAIL_MODE || 'preview'], ['Last data publish', run_ ? `${ukDate(run_.at)}: ${run_.added} added, ${run_.updated} updated, ${run_.withdrawn} withdrawn, ${run_.rejected} rejected` : 'never'], ['Last email sent', sent.at ? ukDate(sent.at) : 'never'], ['Outbox', mail.map(m => `${m.status} ${m.n}`).join(', ') || 'empty'],
      ...['APP_SECRET', 'INGEST_TOKEN', 'CRON_TOKEN', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'EMAIL_WEBHOOK_SECRET'].map(k => [k, set(k)])]),
    h`<h2>Recent changes</h2>`,
    table(['When', 'Who', 'Action', 'Detail'], (await all(e, 'SELECT * FROM audit ORDER BY id DESC LIMIT 20')).map(a => [a.at.slice(0, 16).replace('T', ' '), a.actor, a.action, a.detail])));
}
async function health(c) {
  try { await one(c.env, 'SELECT 1 n'); return json({ ok: true }); } catch { return json({ ok: false }, { status: 503 }); }
}

async function projects(c) {
  const q = (c.url.searchParams.get('q') || '').slice(0, 60), state = c.url.searchParams.get('state') || '', offset = Math.max(Number(c.url.searchParams.get('offset')) || 0, 0);
  const where = ['1=1'], args = [];
  if (PROJECT_STATES.includes(state)) { where.push('state=?'); args.push(state); }
  if (q) { where.push('(title LIKE ? OR location_label LIKE ? OR ref LIKE ? OR ext_id LIKE ?)'); args.push(...Array(4).fill('%' + q + '%')); }
  const rows = await all(c.env, `SELECT * FROM projects WHERE ${where.join(' AND ')} ORDER BY updated_at DESC, id LIMIT 51 OFFSET ?`, ...args, offset);
  return view(c, 'Projects',
    h`<form class="row panel"><div class="field"><label for="q">Search</label><input id="q" name="q" value="${q}"></div>${pick('state', 'State', PROJECT_STATES, state, 'Any')}<button class="btn">Filter</button></form>`,
    table(['Project', 'Source status', 'State and featured', 'Preview'], rows.slice(0, 50).map(p => [h`${p.title}<br><span class="fine">${p.location_label} · ${p.authority}</span>`, STATUSES[p.status] || p.status,
      rowForm(`/admin/projects/${p.id}`, h`<select name="state" aria-label="State">${options(PROJECT_STATES, p.state)}</select><label><input type="checkbox" name="featured" value="1"${p.featured ? h` checked` : ''}>Featured</label>`),
      h`<a href="/admin/preview?project=${p.id}">Preview</a>`])),
    rows.length > 50 ? h`<p><a href="?${new URLSearchParams({ q, state, offset: String(offset + 50) })}">Next page</a></p>` : '');
}
async function updateProject(c) {
  const f = await form(c.req), p = await one(c.env, 'SELECT id,ext_id,state,featured FROM projects WHERE id=?', c.params.id);
  if (!p) return null;
  if (!PROJECT_STATES.includes(f.state)) throw new HttpError(400, 'Unknown state.');
  const featured = f.featured === '1' ? 1 : 0;
  await run(c.env, 'UPDATE projects SET state=?,featured=?,updated_at=? WHERE id=?', f.state, featured, now(), p.id);
  if (f.state !== p.state) {
    await run(c.env, 'INSERT INTO project_history(project_id,at,change) VALUES(?,?,?)', p.id, now(), f.state === 'withdrawn' ? 'Withdrawn' : f.state === 'published' ? 'Published' : 'Updated by the editor');
    const held = new Set(await adminWithdrawn(c.env));
    f.state === 'withdrawn' ? held.add(p.ext_id) : held.delete(p.ext_id);
    await run(c.env, "INSERT OR REPLACE INTO settings(name,value) VALUES('admin_withdrawn',?)", JSON.stringify([...held]));
  }
  await audit(c, 'project.update', { id: p.id, from: { state: p.state, featured: p.featured }, to: { state: f.state, featured } });
  return back(c, '/admin/projects');
}

async function quality(c) {
  const stale = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const live = "state='published' AND current=1";
  const n = async (where, ...a) => (await one(c.env, `SELECT COUNT(*) n FROM projects WHERE ${where}`, ...a)).n;
  const rejected = (await all(c.env, 'SELECT at,dry,detail FROM ingest_runs WHERE rejected>0 ORDER BY id DESC LIMIT 10')).flatMap(r => JSON.parse(r.detail || '[]').map(x => [ukDate(r.at), r.dry ? 'dry run' : 'publish', x.ext_id, x.why])).slice(0, 100);
  const licences = await all(c.env, 'SELECT source,licence,attribution,commercial_reuse,COUNT(*) n, MAX(verified_at) checked FROM projects GROUP BY source,licence,attribution,commercial_reuse ORDER BY source');
  return view(c, 'Data quality',
    stats([['Current and published', await n(live)], ['Stale (checked over 90 days ago)', await n(`${live} AND COALESCE(evidence_date,'')<?`, stale)], ['Missing location point', await n(`${live} AND (lat IS NULL OR lon IS NULL)`)], ['No trade matched', await n(`${live} AND NOT EXISTS(SELECT 1 FROM project_trades t WHERE t.project_id=projects.id)`)]]),
    h`<h2>Stale records</h2>`, table(['Project', 'Authority', 'Last evidence'], (await all(c.env, `SELECT id,title,authority,evidence_date FROM projects WHERE ${live} AND COALESCE(evidence_date,'')<? ORDER BY evidence_date LIMIT 50`, stale)).map(p => [h`<a href="/admin/preview?project=${p.id}">${p.title}</a>`, p.authority, ukDate(p.evidence_date)])),
    h`<h2>Rejected publish rows</h2>`, table(['Date', 'Run', 'Record', 'Reason'], rejected),
    h`<h2>Source licences</h2>`, table(['Source', 'Licence', 'Attribution', 'Commercial reuse', 'Records', 'Last checked'], licences.map(l => [l.source, l.licence, l.attribution, l.commercial_reuse ? 'yes' : 'no', l.n, ukDate(l.checked)])));
}

async function people(c) {
  const q = (c.url.searchParams.get('q') || '').slice(0, 60), like = '%' + q + '%';
  const subs = await all(c.env, 'SELECT s.*, x.reason FROM subscribers s LEFT JOIN suppressions x ON x.email=s.email WHERE s.email LIKE ? ORDER BY s.created DESC LIMIT 200', like);
  const members = await all(c.env, 'SELECT u.email,s.status,s.period_end,s.cancel_at_end FROM subscriptions s JOIN users u ON u.id=s.user_id WHERE u.email LIKE ? ORDER BY s.updated DESC LIMIT 200', like);
  return view(c, 'People', h`<form class="row panel"><div class="field"><label for="q">Email contains</label><input id="q" name="q" value="${q}"></div><button class="btn">Search</button></form><h2>Members</h2>`,
    table(['Email', 'Status', 'Period ends', 'Cancelling'], members.map(m => [m.email, m.status, ukDate(m.period_end), m.cancel_at_end ? 'yes' : 'no'])),
    h`<h2>Subscribers</h2>`, table(['Email', 'Status', 'Suppressed', 'Consented', 'Confirmed', 'Source'], subs.map(s => [s.email, s.status, s.reason || 'no', s.consent_at ? ukDate(s.consent_at) : '', s.confirmed_at ? ukDate(s.confirmed_at) : '', s.source || ''])));
}

async function requests(c) {
  const kind = c.url.searchParams.get('kind') || '';
  const rows = await all(c.env, "SELECT * FROM requests WHERE (?='' OR kind=?) ORDER BY status<>'open', id DESC LIMIT 200", kind, kind);
  return view(c, 'Requests', h`<p class="tabs">${[['', 'All'], ['correction', 'Corrections'], ['refund', 'Refunds'], ['enterprise', 'Enterprise'], ['coverage', 'Coverage'], ['priority', 'Priority access'], ['contact', 'Contact']].map(([k, t]) => h`<a href="/admin/requests?kind=${k}"${k === kind ? h` aria-current="page"` : ''}>${t}</a>`)}</p>`,
    table(['Received', 'Kind', 'From', 'Message', 'Project', 'Status'], rows.map(r => [ukDate(r.at), r.kind, r.email, h`<div class="pre">${r.body}</div>`, r.project_id ? h`<a href="/admin/preview?project=${r.project_id}">View</a>` : '',
      rowForm(`/admin/requests/${r.id}`, h`<select name="status" aria-label="Status">${options(REQUEST_STATUSES, r.status)}</select>`)])));
}
async function updateRequest(c) {
  const f = await form(c.req);
  if (!REQUEST_STATUSES.includes(f.status)) throw new HttpError(400, 'Unknown status.');
  const r = await run(c.env, 'UPDATE requests SET status=? WHERE id=?', f.status, c.params.id);
  if (!r.changes) return null;
  await audit(c, 'request.status', { id: c.params.id, status: f.status });
  return back(c, '/admin/requests');
}

async function outbox(c) {
  const status = c.url.searchParams.get('status') || '';
  const rows = await all(c.env, "SELECT * FROM outbox WHERE (?='' OR status=?) ORDER BY id DESC LIMIT 200", status, status);
  const suppressed = await all(c.env, 'SELECT * FROM suppressions ORDER BY at DESC LIMIT 100');
  return view(c, 'Email', h`<p class="fine">Mode: ${c.env.EMAIL_MODE || 'preview'}. In preview mode nothing is sent; on the live site queued messages wait until the mode is live.</p><p class="tabs">${['', 'queued', 'preview', 'sent', 'failed', 'cancelled', 'skipped'].map(s => h`<a href="/admin/email?status=${s}"${s === status ? h` aria-current="page"` : ''}>${s || 'All'}</a>`)}</p>`,
    table(['#', 'To', 'Template', 'Status', 'Tries', 'Due or sent', 'Error', ''], rows.map(r => [h`<a href="/admin/email/${r.id}">${r.id}</a>`, r.email, r.template, r.status, r.attempts, (r.sent_at || r.send_after).slice(0, 16).replace('T', ' '), r.error || '',
      r.status === 'failed' ? h`<form method="post" action="/admin/email/${r.id}/retry"><button class="btn btn-small">Retry</button></form>` : ''])),
    h`<h2>Template preview</h2><p>${Object.keys(templates).map(n => h`<a href="/admin/email/templates/${n}">${n}</a> `)}</p><h2>Suppressions</h2>`, table(['Email', 'Reason', 'Date'], suppressed.map(s => [s.email, s.reason, ukDate(s.at)])));
}
const messageView = (c, title, m, note) => view(c, title, note ? h`<p class="notice">${note}</p>` : '', h`<dl class="facts"><dt>Subject</dt><dd>${m.subject || 'Not built yet'}</dd></dl><pre class="panel pre">${redact(m.text)}</pre>`);
async function outboxRow(c) {
  const r = await one(c.env, 'SELECT * FROM outbox WHERE id=?', c.params.id); if (!r) return null;
  const m = r.body ? { subject: r.subject, text: r.body } : await render(c.env, r);
  return messageView(c, 'Message ' + r.id, m, `${r.status}. Links that sign someone in are hidden.`);
}
async function templatePreview(c) {
  const name = c.params.name; if (!Object.hasOwn(templates, name)) return null;
  const cfg = await config(c.env), site = c.env.SITE_URL || c.url.origin;
  const data = { link: site + '/example-link', price: '£' + (cfg.plan.pricePence / 100).toFixed(2), date: '1 June', until: '1 June', consent: 'Example consent wording', area: c.url.searchParams.get('area') || 'derbyshire', trade: c.url.searchParams.get('trade') || 'roofers', name: 'Example search', ids: [] };
  const marketing = ['sample', 'day2', 'day4', 'day7', 'day10', 'day14', 'weekly', 'new-coverage'].includes(name);
  const m = await render(c.env, { id: 0, template: name, kind: marketing ? 'marketing' : 'transactional', email: c.user.email, data: JSON.stringify(data) });
  return messageView(c, 'Template: ' + name, m, m.skip ? 'With this data the message would be skipped rather than sent.' : 'Example data. Nothing is sent.');
}
async function retry(c) {
  const r = await run(c.env, "UPDATE outbox SET status='queued',attempts=0,error=NULL,send_after=? WHERE id=? AND status='failed'", now(), c.params.id);
  if (!r.changes) return null;
  await audit(c, 'email.retry', { id: c.params.id });
  c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
  return redirect('/admin/email');
}

async function settingsPage(c, error = '', values) {
  const stored = async name => JSON.stringify(JSON.parse((await one(c.env, 'SELECT value FROM settings WHERE name=?', name))?.value || '{}'), null, 2);
  const config_ = values?.config ?? await stored('config'), mail = values?.email ?? await stored('email');
  const res = view(c, 'Settings', error ? h`<p class="notice notice-error" role="alert">${error}</p>` : c.url.searchParams.has('saved') ? h`<p class="notice notice-ok">Saved.</p>` : '',
    h`<p class="fine">Only the values you override are stored. The amount charged is set by the Stripe price, so change both together.</p>
<form method="post" action="/admin/settings" class="panel"><div class="field"><label for="config">Pricing and site configuration (JSON)</label><textarea id="config" name="config" rows="14" spellcheck="false">${config_}</textarea></div>
<div class="field"><label for="email">Email sequence and caps (JSON)</label><textarea id="email" name="email" rows="10" spellcheck="false">${mail}</textarea></div><button class="btn">Save settings</button></form>
<h2>Experiments</h2><p class="fine">Add an "experiments" key to the site configuration. One can be enabled at a time. Keys the pages use: primary (purchase or preview), headline (inbox, before or weekly), sticky (on or off), proof (project or map), finder (guided or single). The four landing tests are listed under Defaults: copy one and set enabled to true. Example:</p>
<pre class="panel pre">${'{"experiments":{"primary":{"enabled":true,"variants":[{"id":"purchase","value":"purchase","weight":1},{"id":"preview","value":"preview","weight":1}]}}}'}</pre>
<h2>Defaults</h2><pre class="panel pre">${JSON.stringify(DEFAULTS, null, 2)}</pre><pre class="panel pre">${JSON.stringify(EMAIL_DEFAULTS, null, 2)}</pre>`);
  return error ? new Response(res.body, { status: 400, headers: res.headers }) : res;
}
// Each key must exist in the defaults and keep the same type. Numbers are whole and not negative.
export function invalid(value, defaults, at = '') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return (at || 'settings') + ' must be a JSON object';
  for (const [k, v] of Object.entries(value)) {
    const key = at + k;
    if (!Object.hasOwn(defaults, k)) return 'unknown key ' + key;
    if (key === 'experiments') { const e = experimentsProblem(v); if (e) return e; continue; }
    const d = defaults[k];
    if (d && typeof d === 'object') { const e = invalid(v, d, key + '.'); if (e) return e; }
    else if (typeof v !== typeof d) return `${key} must be a ${typeof d}`;
    else if (typeof v === 'number' && !(Number.isInteger(v) && v >= 0 && v <= 1e6)) return key + ' must be a whole number from 0 upwards';
    else if (typeof v === 'string' && (!v.trim() || v.length > 200)) return key + ' must be 1 to 200 characters';
    else if (k === 'interval' && !['month', 'year'].includes(v)) return key + ' must be month or year';
    else if (k === 'pricePence' && v < 100) return key + ' must be at least 100';
  }
  return null;
}
async function saveSettings(c) {
  const f = await form(c.req), parsed = {};
  for (const [name, defaults] of [['config', DEFAULTS], ['email', EMAIL_DEFAULTS]]) {
    try { parsed[name] = JSON.parse(f[name] || '{}'); } catch { return settingsPage(c, name + ': not valid JSON', f); }
    const why = invalid(parsed[name], defaults); if (why) return settingsPage(c, `${name}: ${why}`, f);
  }
  for (const [name, value] of Object.entries(parsed)) {
    const old = (await one(c.env, 'SELECT value FROM settings WHERE name=?', name))?.value || '{}', next = JSON.stringify(value);
    if (old === next) continue;
    await run(c.env, 'INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)', name, next);
    await audit(c, 'settings.' + name, { from: JSON.parse(old), to: value });
  }
  return redirect('/admin/settings?saved=1');
}

async function campaigns(c) {
  const site = c.env.SITE_URL || c.url.origin;
  const rows = await all(c.env, `SELECT m.*, s.value extra, (SELECT COUNT(DISTINCT visitor) FROM events e WHERE e.campaign=m.campaign) visits,
    (SELECT COUNT(*) FROM events e WHERE e.campaign=m.campaign AND e.name='newsletter_signup') signups,
    (SELECT COUNT(*) FROM events e WHERE e.campaign=m.campaign AND e.name='priority_signup') priority
    FROM campaigns m LEFT JOIN settings s ON s.name='campaign:'||m.campaign ORDER BY m.id DESC LIMIT 200`);
  const link = m => `${site}${m.path}?${new URLSearchParams({ utm_source: m.source, utm_medium: m.medium || '', utm_campaign: m.campaign, c: m.campaign })}`;
  const field = (name, label, max) => h`<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" maxlength="${max}"></div>`;
  return view(c, 'Campaigns', h`<form method="post" action="/admin/campaigns" class="panel"><div class="row"><div class="field"><label for="name">Campaign name</label><input id="name" name="name" required maxlength="40"></div>${pick('source', 'Traffic source', SOURCES, 'facebook')}${pick('area', 'Location', areas, 'derbyshire')}${pick('audience', 'Trade', audiences, 'roofers')}${pick('magnet', 'Lead magnet', MAGNETS, 'free-briefing')}</div>
<div class="row">${field('featured', 'Featured project id (optional)', 80)}${field('headline', 'Headline variant (optional)', 120)}${field('offer', 'Offer variant (optional)', 160)}</div><p></p><button class="btn btn-primary">Create tracked link</button></form>`,
    table(['Name', 'Tracked link', 'Headline, offer, project', 'Visitors', 'Sign-ups', 'Priority'], rows.map(m => {
      const x = JSON.parse(m.extra || '{}');
      return [m.name, h`<input readonly aria-label="Tracked link" value="${link(m)}">`, [x.headline, x.offer, x.featured].filter(Boolean).join(' / '), m.visits, m.signups, m.priority];
    })));
}
async function createCampaign(c) {
  const f = await form(c.req), text = (v, max) => String(v || '').trim().slice(0, max), name = text(f.name, 40);
  if (!name || !SOURCES.includes(f.source) || !LOCATIONS[f.area] || !AUDIENCES[f.audience] || !MAGNETS.includes(f.magnet)) throw new HttpError(400, 'Please complete every field.');
  const extra = { headline: text(f.headline, 120), offer: text(f.offer, 160), featured: text(f.featured, 80) };
  if (extra.featured && !await one(c.env, "SELECT 1 FROM projects WHERE id=? AND state='published' AND commercial_reuse=1", extra.featured)) throw new HttpError(400, 'The featured project must be a published record. Copy its id from the Projects preview.');
  const base = slugify(name).slice(0, 40) || 'campaign';
  let campaign = base;
  for (let i = 2; await one(c.env, 'SELECT 1 FROM campaigns WHERE campaign=?', campaign); i++) campaign = `${base}-${i}`;
  const path = `/${f.area}/${f.audience}`;
  await run(c.env, 'INSERT INTO campaigns(name,path,source,medium,campaign,created) VALUES(?,?,?,?,?,?)', name, path, f.source, f.magnet, campaign, now());
  await run(c.env, 'INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)', 'campaign:' + campaign, JSON.stringify(extra));
  await audit(c, 'campaign.create', { campaign, path, source: f.source, ...extra });
  return redirect('/admin/campaigns');
}

const facts = v => h`<dl class="facts">${Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => h`<dt>${k}</dt><dd>${String(x)}</dd>`)}</dl>`;
async function previewAs(c) {
  const s = c.url.searchParams, as = ['free', 'member', 'social'].includes(s.get('as')) ? s.get('as') : 'free';
  const id = (s.get('project') || '').trim(), areaSlug = LOCATIONS[s.get('area')] ? s.get('area') : '', trade = Object.hasOwn(AUDIENCES, s.get('trade') || '') ? s.get('trade') : '';
  const shape = as === 'member' ? memberView : publicView;
  const controls = h`<form class="row panel">${pick('as', 'View as', [['free', 'Free visitor'], ['member', 'Paid member'], ['social', 'Social media visitor']], as)}<div class="field"><label for="project">Project id (or use a search)</label><input id="project" name="project" value="${id}"></div>${pick('area', 'Area', areas, areaSlug, 'All')}${pick('trade', 'Trade', audiences, trade, 'Any')}<button class="btn">Show</button></form>`;
  let body = '';
  if (id) {
    const p = await one(c.env, 'SELECT * FROM projects WHERE id=?', id);
    if (!p) body = h`<p>No project with that id.</p>`;
    else {
      const visible = p.state === 'published' || p.state === 'archived';
      const trades = (await tradesOf(c.env, p.id)).map(t => t.trade).join(', ');
      body = h`${visible && p.commercial_reuse ? '' : h`<p class="notice">Not visible on the site (state ${p.state}). This shows what would appear if published.</p>`}<div class="panel">${facts(shape(p))}<p class="fine">Trades: ${trades || 'none'}</p></div>`;
    }
  } else if (s.has('area') || s.has('trade')) {
    const cfg = await config(c.env), r = await search(c.env, { area: areaSlug, trades: AUDIENCES[trade]?.trades || [], limit: as === 'member' ? 20 : as === 'social' ? cfg.samples : 20 });
    body = h`<p>${r.total} matching record${r.total === 1 ? '' : 's'}; showing ${r.rows.length} as this visitor.</p>${r.rows.map(p => h`<div class="panel">${facts(shape(p))}</div>`)}`;
  }
  const landing = as === 'social' && areaSlug ? h`<p class="fine">Social visitors arrive on a landing page such as <a href="/${areaSlug}/roofers?utm_source=facebook">/${areaSlug}/roofers</a> and see public fields only.</p>` : '';
  return view(c, 'Preview as', controls, landing, body);
}

const outcomeHeads = ['Visitors', 'Clicked a button', 'Viewed a project', 'Free sign-up', 'Checkout started', 'Verified purchases', 'Purchase rate', 'Revenue per visitor', 'Refunded', 'First renewal', 'Still subscribed'];
const outcomeRow = r => [r.label, r.n, rate(r.clicked, r.n), rate(r.engaged, r.n), rate(r.free, r.n), rate(r.checkout, r.n), r.purchases, rate(r.purchases, r.n),
  money(r.n >= MIN_SAMPLE ? Math.round(r.net / r.n) : null), rate(r.refunds, r.purchases), rate(r.renewed, r.due), rate(r.retained, r.due)];

async function dashboard(c) {
  const a = await analytics(c.env, { days: Math.min(Math.max(Number(c.url.searchParams.get('days')) || 30, 1), 365) });
  const conversion = (title, rows) => h`<h2>${title}</h2>${table(['Page or group', 'Visitors', 'Converted', 'Rate'], rows.map(r => [r.label, r.n, r.converted, r.rate]))}`;
  return view(c, 'Analytics', h`<p class="fine">Last ${a.days} days. A visitor is counted per day. Rates are hidden below ${MIN_SAMPLE}. Revenue comes only from verified payments.</p>`,
    stats([['Visitors', a.visitors], ['MRR (latest paid amounts, active)', money(a.revenue.mrr)], ['Gross received', money(a.revenue.gross)], ['Refunded', money(a.revenue.refunded)], ['Net revenue', money(a.revenue.net)], ['Net, all time', money(a.revenue.lifetimeNet)], ['Revenue per visitor', money(a.revenue.perVisitor)], ['Active members', a.members.active], ['Churn', a.members.churn], ['Free to paid', a.freeToPaid.rate], ['Checkout completion', a.checkout.rate], ['Average net per paying customer to date', money(a.averagePerCustomer)]]),
    h`<h2>Funnel</h2>`, table(['Step', 'Count'], a.funnel),
    h`<h2>Visits by source</h2>`, table(['Source', 'Visitors'], a.sources.map(r => [r.label, r.n])),
    conversion('Landing conversion by page', a.landingByPath), conversion('By trade', a.landingByTrade), conversion('By area', a.landingByArea),
    h`<h2>Conversion testing</h2><p class="fine">Landing visitors and what they did afterwards. A rate needs ${MIN_SAMPLE} in its group. A winner needs every variant to have ${MIN_ARM} visitors and ${MIN_PURCHASES} verified purchases, and the best purchase rate to be ahead at 95% confidence without earning less per visitor; button clicks never decide it.</p>
<p class="fine">Limits: visitors are recognised for one day only, so a variant can change the next day and a purchase started on a later day is not attributed. Free sign-ups are requests, not yet confirmed. Renewal and subscription columns count purchases over 35 days old: <a href="/admin/analytics?days=180">show 180 days</a>.</p>`,
    table(['Experiment', 'Result'], a.verdicts.map(v => [v.key, v.verdict])),
    a.breakdowns.map(b => h`<h3>By ${b.title.toLowerCase()}</h3>${table([b.title, ...outcomeHeads], b.rows.map(outcomeRow))}`),
    h`<h2>Revenue by campaign</h2>`, table(['Campaign', 'Paying customers', 'Net revenue'], a.campaignRevenue.map(r => [r.label, r.customers, money(r.net)])),
    h`<h2>Subscribers</h2>`, table(['Status', 'Count'], a.subscribers.map(r => [r.label, r.n])),
    h`<h2>Monthly cohorts (by first payment)</h2>`, table(['Month', 'Customers', 'Still active', 'Retained'], a.cohorts.map(r => [r.month, r.customers, r.active, r.retained])),
    h`<h2>Searches with no results</h2>`, table(['Area', 'Trade', 'Searches'], a.zeroSearches.map(r => [r.area, r.trade, r.n])),
    h`<h2>Unmet demand by area</h2>`, table(['Area', 'Empty searches', 'Coverage requests'], a.unmet.map(r => [r.area, r.searches, r.requests])));
}

const admin = { admin: true };
export const routes = [
  ['GET', '/api/health', health],
  ['POST', '/api/cta', ctaBeacon],
  ...[['GET', '/admin', overview], ['GET', '/admin/projects', projects], ['POST', '/admin/projects/:id', updateProject], ['GET', '/admin/data', quality], ['GET', '/admin/people', people],
    ['GET', '/admin/requests', requests], ['POST', '/admin/requests/:id', updateRequest], ['GET', '/admin/email', outbox], ['GET', '/admin/email/templates/:name', templatePreview], ['GET', '/admin/email/:id', outboxRow], ['POST', '/admin/email/:id/retry', retry],
    ['GET', '/admin/settings', c => settingsPage(c)], ['POST', '/admin/settings', saveSettings], ['GET', '/admin/campaigns', campaigns], ['POST', '/admin/campaigns', createCampaign], ['GET', '/admin/preview', previewAs], ['GET', '/admin/analytics', dashboard]].map(r => [...r, admin])
];
