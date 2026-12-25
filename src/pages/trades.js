// /trades: a list of Midlands trades interested in subcontract work. Data is read only by admin routes.
import { h } from '../html.js';
import { page, ukDate } from '../layout.js';
import { redirect, send, form, email, rateLimit, hmac, safeEqual, HttpError } from '../http.js';
import { all, one, run, now } from '../db.js';
import { BRAND, emailReady } from '../config.js';
import { search, geocode, publicView } from '../data.js';
import { queueEmail } from '../queue.js';
import { deliver } from '../email.js';
import { track, attribution } from '../track.js';
import { verifyLink } from '../growth/links.js';
import { LOCATIONS, AUDIENCES, slugify } from '../taxonomy.js';
import { honeypot } from '../ui/signup.js';
import { projectCards } from '../ui/card.js';

// label: [project trades to match, weekly-email audience]
const JOBS = {
  'General building': [['Bricklaying', 'Groundworks', 'Roofing'], 'builders'], Bricklaying: [['Bricklaying'], 'builders'], Groundworks: [['Groundworks'], 'groundworks'],
  'Civils and surfacing': [['Civil engineering'], 'groundworks'], Demolition: [['Demolition'], 'groundworks'], Scaffolding: [['Scaffolding'], 'scaffolding'], Roofing: [['Roofing'], 'roofers'],
  'Structural steel': [['Structural steel']], Electrical: [['Electrical installation'], 'electricians'], Plumbing: [['Plumbing'], 'plumbers'], 'Heating and ventilation': [['HVAC'], 'plumbers'],
  Solar: [['Solar installation'], 'electricians'], 'Windows and doors': [['Windows and doors'], 'windows-doors'], Kitchens: [['Kitchens'], 'kitchens'], Bathrooms: [['Bathrooms'], 'plumbers'],
  Flooring: [['Flooring']], 'Painting and decorating': [[]], Plastering: [[]], 'Joinery and carpentry': [[]], Landscaping: [['Landscaping']], Fencing: [['Fencing']],
  'Commercial cleaning': [['Commercial cleaning']], Security: [['Security']], 'Plant hire': [['Plant hire']], Other: [[]]
};
export const INSURANCE = ['None', '£1m', '£2m', '£5m', '£10m+'];
export const WORK = 'Contact me about subcontract work that fits my trade and area.';
export const WEEKLY = 'Send me the free weekly projects email.';
const PROMISE = 'We won’t share your details with another firm without asking you first.';

// Each entry was checked against its official notice. closes: the notice's deadline; hidden after it.
export const CONTRACTS = [
  { title: 'Peak District trail resurfacing (Thornhill Trail)', value: 'About £45,000', closes: '2027-01-06T12:00:00Z', url: 'https://www.find-tender.service.gov.uk/Notice/120770-2026' },
  { title: 'Melton bungalow works (1 Beaconsfield)', value: 'About £85,000', closes: '2027-01-06T12:00:00Z', url: 'https://www.find-tender.service.gov.uk/Notice/113211-2026' },
  { title: 'Derby College Group painting, three sites', value: 'About £500,000', closes: '2027-01-08T12:00:00Z', url: 'https://www.find-tender.service.gov.uk/Notice/118500-2026' },
  { title: 'Nottingham 3G pitch replacement (Nottingham Trent University)', value: 'About £720,000', closes: '2027-01-15T12:00:00Z', url: 'https://www.find-tender.service.gov.uk/Notice/116255-2026' },
  { title: 'Newcastle-under-Lyme bus station refurbishment', value: 'About £1.3m', closes: '2027-01-21T12:00:00Z', url: 'https://www.find-tender.service.gov.uk/Notice/121946-2026' },
];

const clean = (v, max = 80) => String(v || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const field = (name, label, attrs, max = 80) => h`<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" maxlength="${max}" ${attrs || ''}></div>`;
const select = (name, label, list, required) => h`<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}"${required ? h` required` : ''}><option value="">Choose…</option>${list.map(x => h`<option>${x}</option>`)}</select></div>`;
const tick = (name, label) => h`<label class="tick"><input type="checkbox" name="${name}" value="yes"><span>${label}</span></label>`;
const shell = (c, title, body, opts = {}) => page(c, { title, path: '/trades', styles: ['/css/trades.css', '/css/signup.css', '/css/projects.css'], description: 'Join the free list for subcontract work in the Midlands.', ...opts }, h`<section class="wrap narrow section tr">${body}</section>`);
const utm = c => { const a = attribution(c), q = new URLSearchParams(Object.entries({ utm_source: a.source, utm_campaign: a.campaign }).filter(([, v]) => v)).toString(); return q ? '?' + q : ''; };

export const liveContracts = (at = new Date(), list = CONTRACTS) => list.filter(x => new Date(x.closes) > at);
const reel = () => {
  const live = liveContracts();
  return live.length ? h`<h2>As seen in our reel: ${live.length} live contract${live.length === 1 ? '' : 's'}</h2><ul class="tr-reel">${live.map(x => h`<li><strong>${x.title}</strong><br>${x.value}, closes ${ukDate(x.closes.slice(0, 10))}. <a href="${x.url}" rel="noopener" target="_blank">Official notice</a></li>`)}</ul>
<p class="fine">These are other organisations' contracts. Check the official notice before bidding.</p>` : '';
};

async function show(c) {
  await track(c, 'trades_view');
  return shell(c, 'Want subcontract work near you?', h`<h1>Want subcontract work near you?</h1>
<p class="lead">Join the free list. Tell us your trade and area, and we'll contact you when something fits.</p>
<p class="fine">Joining is free and doesn't guarantee work.</p>
<form method="post" action="/trades${utm(c)}">${select('trade', 'Your trade', Object.keys(JOBS), true)}
${field('place', 'Town or postcode area', h`required placeholder="e.g. Derby or NG7" autocomplete="postal-code"`)}
${field('email', 'Email', h`type="email" required autocomplete="email"`, 200)}${honeypot()}
${tick('work', WORK)}${tick('weekly', WEEKLY)}<p class="fine">${PROMISE} <a href="/privacy">Privacy notice</a>.</p>
<button class="btn btn-primary btn-block" type="submit">Join the free list</button></form>${reel()}`);
}

const sign = (c, address, until) => hmac(c.env.APP_SECRET || '', JSON.stringify(['trade-step2', address, until]));

// The search area around a town, or null where we do not hold enough current records to cover it.
async function coveredArea(c, place) {
  const point = await geocode(c.env, place), near = point && { point, radius: 10 };
  return near && (await search(c.env, { ...near, limit: 1 })).total >= c.cfg.minCurrentForSale ? near : null;
}

async function matches(c, trade, place) {
  const near = await coveredArea(c, place);
  if (!near)
    return h`<p>You're on the list for ${place}. We'll be in touch when we cover it.</p>`;
  const trades = JOBS[trade][0];
  const found = trades.length ? (await search(c.env, { ...near, trades, limit: 3 })).rows : [];
  return found.length ? h`<h2>Matching planning projects near ${place}</h2><p class="fine">Planning records, not offers of work.</p><div class="cards">${projectCards(found.map(publicView), { trade: JOBS[trade][1] })}</div>`
    : h`<p>You're on the list for ${place}. We have no matching projects to show for your trade today.</p>`;
}

async function step1(c) {
  await rateLimit(c.env, c.req, 'trades', 5, 3600);
  const f = await form(c.req);
  if (f.website) return shell(c, 'Thank you', h`<h1>Thank you</h1>`, { noindex: true });
  if (!c.env.APP_SECRET) throw new HttpError(503, 'Sign-up is not available just now.');
  const to = email(f.email), place = clean(f.place), work = f.work === 'yes' ? 1 : 0, weekly = f.weekly === 'yes' ? 1 : 0;
  if (!Object.hasOwn(JOBS, f.trade) || !place) throw new HttpError(400, 'Please choose your trade and enter a town or postcode area.');
  if (!to) throw new HttpError(400, 'Please enter a valid email address.');
  if (!work && !weekly) throw new HttpError(400, 'Please tick at least one box so we know what to send you.');
  const at = now(), a = attribution(c), consent = JSON.stringify({ ...(work && { work: WORK }), ...(weekly && { weekly: WEEKLY }), shown: PROMISE });
  const old = await one(c.env, 'SELECT * FROM trade_signups WHERE email=?', to);
  // A new tick or a return after unsubscribing must be confirmed again from the inbox.
  const keep = old && !old.unsubscribed_at && work <= old.wants_work && weekly <= old.wants_weekly ? old.confirmed_at : null;
  await run(c.env, `INSERT INTO trade_signups(email,trade,place,wants_work,wants_weekly,consent_text,consent_at,source,campaign,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET trade=excluded.trade,place=excluded.place,wants_work=excluded.wants_work,wants_weekly=excluded.wants_weekly,consent_text=excluded.consent_text,consent_at=excluded.consent_at,source=COALESCE(excluded.source,source),campaign=COALESCE(excluded.campaign,campaign),confirmed_at=?,updated=excluded.updated`,
    to, f.trade, place, work, weekly, consent, at, a.source, a.campaign, at, at, keep);
  if (old && !weekly && old.wants_weekly) await run(c.env, "UPDATE subscribers SET status='unsubscribed' WHERE email=?", to);
  if (!keep) {
    const data = JSON.stringify({ at }), waiting = await run(c.env, "UPDATE outbox SET data=? WHERE email=? AND template='trade-confirm' AND status='queued' AND attempts=0", data, to);
    if (!waiting.changes) await queueEmail(c.env, { to, template: 'trade-confirm', data: { at }, dedupe: `trade-confirm:${to}:${at.slice(0, 10)}` });
    c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
  }
  await track(c, 'trade_step1', { trade: slugify(f.trade) });
  const until = String(Date.now() + 864e5);
  return shell(c, "You're on the list", h`<h1>You're on the list</h1>
${keep ? '' : h`<p class="notice notice-ok">${emailReady(c.env) ? 'Check your inbox and click the link to confirm your email.' : 'We will email you a confirmation link.'}</p>`}
${await matches(c, f.trade, place)}
<h2>Tell us a bit more (optional)</h2><form method="post" action="/trades/more${utm(c)}">
<input type="hidden" name="e" value="${to}"><input type="hidden" name="x" value="${until}"><input type="hidden" name="s" value="${await sign(c, to, until)}">
${field('first_name', 'First name', h`autocomplete="given-name"`)}${field('business', 'Business name', h`autocomplete="organization"`)}
${field('phone', 'Phone', h`type="tel" autocomplete="tel"`, 30)}${field('travel', 'How far do you travel?', h`placeholder="e.g. 20 miles"`)}${field('team', 'Team size', h`inputmode="numeric"`, 20)}
${select('insurance', 'Public liability cover', INSURANCE)}
<div class="field"><label for="quals">Qualifications or cards</label><textarea id="quals" name="quals" rows="3" maxlength="500"></textarea></div>
${field('availability', 'When are you available?', '')}
<button class="btn btn-primary btn-block" type="submit">Save details</button></form>`, { noindex: true });
}

async function step2(c) {
  await rateLimit(c.env, c.req, 'trades-more', 10, 3600);
  const f = await form(c.req);
  if (!c.env.APP_SECRET || !safeEqual(String(f.s || ''), await sign(c, String(f.e || ''), String(f.x || ''))) || Number(f.x) < Date.now())
    throw new HttpError(400, 'That form has expired. Please join again from the subcontract work page.');
  const values = { first_name: clean(f.first_name), business: clean(f.business), phone: clean(f.phone, 30), travel: clean(f.travel), team: clean(f.team, 20), insurance: INSURANCE.includes(f.insurance) ? f.insurance : '', quals: clean(f.quals, 500), availability: clean(f.availability) };
  // Blank answers never wipe what was saved before.
  const filled = Object.entries(values).filter(([, v]) => v);
  if (filled.length) {
    await run(c.env, `UPDATE trade_signups SET ${filled.map(([k]) => k + '=?').join(',')},updated=? WHERE email=?`, ...filled.map(([, v]) => v), now(), f.e);
    await track(c, 'trade_step2');
  }
  return shell(c, 'Thank you', h`<h1>Thank you</h1><p>Your details are saved. To change or remove them, email ${BRAND.email}.</p>`, { noindex: true });
}

async function confirm(c) {
  const q = await verifyLink(c.env, c.url, 'trade-confirm', ['at', 'x']);
  const bad = () => shell(c, 'Link not valid', h`<h1>Link not valid</h1><p>That link is incomplete or has expired. <a href="/trades">Join again</a>.</p>`, { noindex: true });
  if (!q || Number(q.x) < Date.now()) return bad();
  const off = await one(c.env, "SELECT at FROM suppressions WHERE email=? AND reason='unsubscribe'", q.e);
  const row = await one(c.env, 'SELECT * FROM trade_signups WHERE email=?', q.e);
  if (!row || (off && off.at >= q.at)) return bad();
  const at = now();
  await run(c.env, "DELETE FROM suppressions WHERE email=? AND reason='unsubscribe'", q.e);
  await run(c.env, 'UPDATE trade_signups SET confirmed_at=?,unsubscribed_at=NULL WHERE email=?', at, q.e);
  // Outside coverage there is nothing local to send, so they are not put on the weekly send.
  if (row.wants_weekly && await coveredArea(c, row.place)) {
    // The existing weekly send goes to confirmed subscribers. The paid-membership email sequence is not started.
    const town = slugify(row.place), prefs = JSON.stringify({ area: LOCATIONS[town] ? town : '', trade: JOBS[row.trade]?.[1] || '' });
    await run(c.env, `INSERT INTO subscribers(email,status,prefs,consent_text,consent_at,confirmed_at,source,created) VALUES(?,'confirmed',?,?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET status='confirmed',prefs=excluded.prefs,consent_text=excluded.consent_text,consent_at=excluded.consent_at,confirmed_at=excluded.confirmed_at`, q.e, prefs, WEEKLY, row.consent_at, at, row.source, at);
  }
  return shell(c, 'Email confirmed', h`<h1>Email confirmed</h1><p>Thanks. Every email we send has an unsubscribe link.</p>`, { noindex: true });
}

// ---- Admin ----
const COLS = ['email', 'trade', 'place', 'first_name', 'business', 'phone', 'travel', 'team', 'insurance', 'quals', 'availability', 'wants_work', 'wants_weekly', 'consent_text', 'consent_at', 'source', 'campaign', 'confirmed_at', 'unsubscribed_at', 'created', 'updated'];
function filtered(c) {
  const q = c.url.searchParams, f = { trade: q.get('trade') || '', area: clean(q.get('area')), insurance: q.get('insurance') || '' };
  return [f, all(c.env, "SELECT * FROM trade_signups WHERE (?='' OR trade=?) AND (?='' OR place LIKE ?) AND (?='' OR insurance=?) ORDER BY created DESC LIMIT 5000", f.trade, f.trade, f.area, '%' + f.area + '%', f.insurance, f.insurance)];
}
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
async function csv(c) {
  const rows = await filtered(c)[1];
  return send('\ufeff' + [COLS, ...rows.map(r => COLS.map(k => r[k]))].map(l => l.map(cell).join(',')).join('\r\n') + '\r\n', { type: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="trade-signups-${now().slice(0, 10)}.csv"` } });
}
async function list(c) {
  const [f, query] = filtered(c), rows = await query;
  const counts = await all(c.env, "SELECT name,COUNT(*) n FROM events WHERE name IN ('trades_view','trade_step1','trade_step2') GROUP BY name");
  const n = name => counts.find(x => x.name === name)?.n || 0;
  const choose = (name, label, options) => h`<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}"><option value="">All</option>${options.map(o => h`<option${o === f[name] ? h` selected` : ''}>${o}</option>`)}</select></div>`;
  return page(c, { title: 'Admin: Trades', noindex: true, path: '/admin/trades', styles: ['/css/admin.css'] }, h`<section class="wrap section admin"><h1>Trades</h1><p><a href="/admin">Admin home</a></p>
<p>Page views ${n('trades_view')} · step 1 ${n('trade_step1')} · step 2 ${n('trade_step2')}</p>
<form method="get" action="/admin/trades">${choose('trade', 'Trade', Object.keys(JOBS))}<div class="field"><label for="area">Town or postcode</label><input id="area" name="area" value="${f.area}"></div>${choose('insurance', 'Insurance', INSURANCE)}<button class="btn">Filter</button></form>
<p><a href="/admin/trades.csv?${new URLSearchParams(f)}">Download CSV</a> · ${rows.length} shown</p>
<div class="table-wrap"><table><thead><tr>${['Email', 'Trade', 'Area', 'Name', 'Business', 'Phone', 'Cover', 'Wants', 'Status', 'Joined'].map(x => h`<th>${x}</th>`)}</tr></thead><tbody>${rows.slice(0, 200).map(r => h`<tr>${[r.email, r.trade, r.place, r.first_name, r.business, r.phone, r.insurance, [r.wants_work && 'work', r.wants_weekly && 'weekly'].filter(Boolean).join(', '), r.unsubscribed_at ? 'unsubscribed' : r.confirmed_at ? 'confirmed' : 'not confirmed', ukDate(r.created.slice(0, 10))].map(x => h`<td>${x}</td>`)}</tr>`)}</tbody></table></div></section>`);
}

const admin = { admin: true };
export const routes = [
  ['GET', '/trades', show], ['POST', '/trades', step1], ['POST', '/trades/more', step2], ['GET', '/trades/confirm', confirm],
  ['GET', '/admin/trades', list, admin], ['GET', '/admin/trades.csv', csv, admin]
];
