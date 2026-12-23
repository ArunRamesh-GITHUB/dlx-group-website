// Public acquisition pages. Project rows are only ever rendered through publicView/memberView.
import { h } from '../html.js';
import { page, message, ukDate } from '../layout.js';
import { send, json, redirect, setCookie, rateLimit, HttpError } from '../http.js';
import { search, geocode, project, tradesOf, publicView, memberView, outcodeOf, siteRecords, sameSite } from '../data.js';
import { present } from '../present.js';
import { projectCard, projectCards, lockedCard, picture, monthOf } from '../ui/card.js';
import { AUDIENCES, LOCATIONS, STATUSES, KINDS, slugify } from '../taxonomy.js';
import { price, BRAND, emailReady, paymentsReady } from '../config.js';
import { all, one } from '../db.js';
import { priorityForm, signupForm } from '../ui/signup.js';
import { track, attribution } from '../track.js';
import { landing } from './landing.js';

const slug = (o, k) => Object.hasOwn(o, k || '') ? k : '';
const options = (entries, selected, blank) => [blank != null ? h`<option value="">${blank}</option>` : '', ...entries.map(([v, l]) => h`<option value="${v}"${v === selected ? h` selected` : ''}>${l}</option>`)];
const audienceOptions = sel => options(Object.entries(AUDIENCES).map(([k, a]) => [k, a.label]), sel, 'Any trade');

// Remember campaign parameters for this visit so they survive to checkout. No personal data.
function campaignCookie(c) {
  if (!c.url.searchParams.get('utm_source')) return {};
  const a = attribution(c);
  return { 'Set-Cookie': setCookie(c.env, 'dlx_c', [a.source, a.medium, a.campaign].map(v => v || '').join('|'), 86400 * 7) };
}

// Turns query parameters into search filters. Returns {filters, query (shareable, outcode only), unknownPlace}.
const newsletterBox = (c, area, trade) => h`<div class="panel"><h3>Not ready to pay?</h3><p>Get selected local construction projects delivered to your inbox every week.</p>${signupForm(c, { area, trade })}</div>`;

async function readSearch(c, defaults = {}) {
  const p = c.url.searchParams, raw = (p.get('where') || '').trim();
  const f = {
    area: slug(LOCATIONS, p.get('area')) || defaults.area || '', trade: slug(AUDIENCES, p.get('trade')) || defaults.trade || '',
    radius: Math.min(Math.max(Number(p.get('radius')) || c.cfg.radiusMiles, 1), 60), status: slug(STATUSES, p.get('status')), kind: slug(KINDS, p.get('kind')),
    since: /^\d{4}-\d\d-\d\d$/.test(p.get('since') || '') ? p.get('since') : '', older: p.get('older') === '1', sort: ['nearest', 'recent'].includes(p.get('sort')) ? p.get('sort') : 'best',
    units: Math.max(Number(p.get('units')) || 0, 0), q: c.member ? (p.get('q') || '').slice(0, 60) : '', offset: Math.max(Number(p.get('offset')) || 0, 0)
  };
  f.also = [...new Set((p.get('also') || '').split(',').filter(t => Object.hasOwn(AUDIENCES, t) && t !== f.trade))].slice(0, 3);
  const chosen = [f.trade, ...f.also].filter(Boolean).map(t => AUDIENCES[t].trades);
  // A choice with no trade list (general contractor) means everything.
  f.trades = chosen.length && chosen.every(t => t.length) ? [...new Set(chosen.flat())] : undefined;
  let unknownPlace = '';
  if (raw) {
    const named = LOCATIONS[slugify(raw)] ? slugify(raw) : '';
    if (named && !outcodeOf(raw)) f.area = named;
    else {
      f.point = await geocode(c.env, raw);
      if (f.point) f.area = ''; else unknownPlace = raw.slice(0, 40);
    }
    f.where = outcodeOf(raw) || raw.slice(0, 40);
  }
  return { filters: f, unknownPlace };
}
const queryString = (f, extra = {}) => {
  const q = new URLSearchParams();
  const v = { where: f.point ? f.where : '', area: f.area, trade: f.trade, also: f.also?.join(','), radius: f.point ? f.radius : '', status: f.status, kind: f.kind, since: f.since, older: f.older ? '1' : '', sort: f.sort === 'best' ? '' : f.sort, units: f.units || '', ...extra };
  for (const [k, val] of Object.entries(v)) if (val) q.set(k, val);
  return q.toString();
};
const byUnits = (r, f) => { if (!f.units) return r; const rows = r.all.filter(p => (p.units || 0) >= f.units); return { ...r, total: rows.length, rows: rows.slice(f.offset, f.offset + 20), all: rows }; };
const areaName = f => f.point ? `within ${f.radius} miles of ${f.point.label}` : `in ${LOCATIONS[f.area]?.name || 'our covered area'}`;

export const checkoutHref = f => '/checkout?' + new URLSearchParams(Object.entries({ area: f.area, trade: f.trade, outcode: f.point ? outcodeOf(f.where) || '' : '', radius: f.point ? f.radius : '', project: f.project }).filter(([, v]) => v));
const buy = (c, f, text) => !paymentsReady(c.env) ? h`<p><strong>Membership is not open yet.</strong> Search is free in the meantime.</p>` : h`<a class="btn btn-block" href="${checkoutHref(f)}">${text || `Get Pro for ${price(c.cfg)} a month`}</a><p class="fine">Recurring monthly. Not VAT registered, so no VAT is added. <a href="/refund-policy">Cancellation and refunds</a>.</p>`;

// The offer block: sells only where there is enough current data, otherwise collects coverage interest.
function offer(c, f, total) {
  if (c.member) return h`<p><a class="btn" href="/dashboard">Open your dashboard</a></p>`;
  if (total < c.cfg.minCurrentForSale) return h`<div class="locked"><h3>Our coverage here is not yet good enough to charge you for it</h3>
<p>We found ${total} current record${total === 1 ? '' : 's'} ${areaName(f)}. We would rather tell you that than sell you a thin list.</p>
<p><a class="btn" href="/coverage?area=${f.area || ''}">Tell me when coverage improves</a> <a class="btn btn-ghost" href="/opportunities?trade=${f.trade || ''}">Search a wider area</a></p></div>`;
  return h`<div class="locked"><h3>See all ${total} matching records</h3>
<ul class="ticks"><li>Addresses, references and source links</li><li>Map, filters and saved searches</li><li>Weekly alerts for your area and trade</li><li>Watchlist, notes and CSV export</li></ul>
${buy(c, f, `Unlock all ${total} matching records – ${price(c.cfg)} a month`)}</div>`;
}
const stageStats = r => h`<div class="stats"><div><strong>${r.total}</strong>current records</div>${Object.entries(r.stages).map(([s, n]) => h`<div><strong>${n}</strong>${STATUSES[s].toLowerCase()}</div>`)}${r.updated ? h`<div><strong>${ukDate(r.updated)}</strong>last checked</div>` : ''}</div>`;
const EXTRA_FILTERS = f => f.status || f.kind || f.since || f.units || f.older || f.q;
const placeName = (f, unknownPlace) => unknownPlace || f.point?.label || (f.area && f.area !== 'east-midlands' ? LOCATIONS[f.area].name : 'your area');
const expanding = (f, place) => h`<div class="notice"><h2>We're expanding into ${place}</h2><p>Get notified when new construction projects become available in your area.</p><p><a class="btn" href="/coverage?area=${f.area || ''}">Notify me</a></p></div>`;
// The paid offer on results: one action, either checkout or the priority list.
function unlock(c, f, remaining) {
  const ctx = { area: f.area, trade: f.trade, outcode: f.point ? outcodeOf(f.where) || '' : '', radius: f.point ? f.radius : '' };
  return h`<section class="unlock"><h2>Unlock the remaining ${remaining} project${remaining === 1 ? '' : 's'}</h2>
<ul class="ticks"><li>Site addresses, council references and source links</li><li>Map, saved searches and weekly alerts for your area and trade</li><li>Watchlist, notes and CSV export</li></ul>
<p class="price">${price(c.cfg)} <small>a month</small></p>
${paymentsReady(c.env) ? h`<a class="btn btn-block btn-lg" href="${checkoutHref(f)}">Unlock all projects</a>` : h`<p><strong>Membership is not open yet.</strong> Join the priority list.</p>${priorityForm(c, ctx)}`}
<p class="fine">Recurring monthly. Cancel online any time. Not VAT registered, so no VAT is added. <a href="/refund-policy">Cancellation and refunds</a>.</p></section>`;
}

async function results(c) {
  await rateLimit(c.env, c.req, 'search', 90, 600);
  const { filters: f, unknownPlace } = await readSearch(c);
  const found = unknownPlace ? { total: 0, rows: [], all: [], updated: '' } : byUnits(await search(c.env, { ...f, limit: c.member ? 20 : 3, offset: c.member ? f.offset : 0 }), f);
  const rows = found.rows.slice(0, c.member ? 20 : Math.min(c.cfg.samples, 3));
  const thin = !c.member && found.total < c.cfg.minCurrentForSale;
  const remaining = found.total - rows.length;
  const preview = c.member || thin ? [] : found.all.slice(rows.length, rows.length + 3);
  await track(c, 'search', { trade: f.trade, area: f.area || outcodeOf(f.where), value: found.total });
  const filters = h`<form method="get" action="/opportunities"><div class="row">
<div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${f.where || ''}" maxlength="40"></div>
<div class="field"><label for="area">Or area</label><select id="area" name="area">${options(Object.entries(LOCATIONS).map(([k, l]) => [k, k === 'east-midlands' ? 'All covered areas' : l.name]), f.area, 'Any')}</select></div>
<div class="field"><label for="trade">Trade</label><select id="trade" name="trade">${audienceOptions(f.trade)}</select></div>
<div class="field"><label for="radius">Radius (miles)</label><select id="radius" name="radius">${options([5, 10, 15, 25, 40].map(n => [String(n), String(n)]), String(f.radius))}</select></div></div>
<details${EXTRA_FILTERS(f) ? h` open` : ''}><summary>More filters</summary><div class="row">
<div class="field"><label for="status">Planning status</label><select id="status" name="status">${options(Object.entries(STATUSES), f.status, 'Any')}</select></div>
<div class="field"><label for="kind">Project category</label><select id="kind" name="kind">${options(Object.entries(KINDS), f.kind, 'Any')}</select></div>
<div class="field"><label for="units">Minimum dwellings</label><input id="units" name="units" type="number" min="0" value="${f.units || ''}"></div>
<div class="field"><label for="since">Dated since</label><input id="since" name="since" type="date" value="${f.since}"></div>
<div class="field"><label for="sort">Sort by</label><select id="sort" name="sort">${options([['best', 'Best opportunities'], ['recent', 'Most recent'], ['nearest', 'Nearest']], f.sort)}</select></div>
${c.member ? h`<div class="field"><label for="q">Keyword or reference</label><input id="q" name="q" value="${f.q}" maxlength="60"></div>` : ''}</div>
<p><label><input type="checkbox" name="older" value="1"${f.older ? h` checked` : ''}>Include older register entries</label></p></details>
<p><button class="btn btn-primary" type="submit">Search</button> <a class="btn btn-ghost" href="/map?${queryString(f)}">Map view</a></p></form>`;
  const place = f.point ? `Within ${f.radius} miles of ${f.point.label}` : f.area && f.area !== 'east-midlands' ? LOCATIONS[f.area].name : 'East Midlands';
  const trade = f.trades?.length === 1 ? f.trades[0] : AUDIENCES[f.trade]?.plural || 'All trades';
  const pages = c.member && found.total > 20 ? h`<p>${f.offset ? h`<a class="btn btn-ghost" href="/opportunities?${queryString(f, { offset: Math.max(f.offset - 20, 0) })}">Previous</a> ` : ''}${f.offset + 20 < found.total ? h`<a class="btn btn-ghost" href="/opportunities?${queryString(f, { offset: f.offset + 20 })}">Next</a>` : ''}</p>` : '';
  return page(c, { title: 'Construction opportunities', path: '/opportunities', noindex: c.url.search !== '', styles: ['/css/projects.css', '/css/signup.css'] }, h`<section class="wrap section">
<h1>${unknownPlace ? 'We could not find that place' : `${found.total} project${found.total === 1 ? '' : 's'} found`}</h1>
${unknownPlace ? h`<p class="notice">“${unknownPlace}” was not recognised as an East Midlands town or UK postcode. Try a postcode such as NG7 or DE1.</p>` : h`<p class="chips"><span class="chip">${place}</span> <span class="chip">${trade}</span></p>`}
<details class="panel"${found.total ? '' : h` open`}><summary>Change search</summary>${filters}</details>
${rows.length ? h`<div class="cards">${projectCards(rows.map(p => ({ ...(c.member ? memberView(p) : publicView(p)), miles: p.miles })), { trade: f.trade })}</div>` : unknownPlace ? '' : h`<p class="notice">Nothing matches these filters. Try a wider radius, “Any trade”, or include older register entries.</p>`}
${preview.length ? h`<h2>More in this search</h2><div class="cards">${preview.map(p => lockedCard(publicView(p)))}</div>` : ''}
${pages}${thin ? expanding(f, placeName(f, unknownPlace)) : !c.member && remaining > 0 ? unlock(c, f, remaining) : ''}
${c.member ? h`<form method="post" action="/dashboard/save-search"><input type="hidden" name="query" value="${queryString(f)}"><button class="btn btn-ghost" type="submit">Save this search</button></form>` : newsletterBox(c, f.area, f.trade)}
<p class="fine">${found.updated ? `Last checked ${ukDate(found.updated)}. ` : ''}Trades and summaries are our reading of each planning description. Attribution for each record is on its page. <a href="/data-sources">Data sources</a>.</p></section>`);
}

async function projectPage(c) {
  const row = await project(c.env, c.params.slug);
  if (!row) return null;
  const v = c.member ? memberView(row) : publicView(row), p = present(v);
  const trades = [...p.trades];
  for (const t of await tradesOf(c.env, row.id)) if (t.basis !== 'derived' && !trades.some(x => x.trade === t.trade)) trades.push({ trade: t.trade, basis: 'mentioned', why: 'The description refers to this work.' });
  const history = c.member ? await all(c.env, 'SELECT at,change FROM project_history WHERE project_id=? ORDER BY id DESC LIMIT 20', row.id) : [];
  const related = await siteRecords(c.env, row);
  const near = row.lat == null ? [] : (await search(c.env, { point: { lat: row.lat, lon: row.lon }, radius: 3, sort: 'nearest', limit: 8 })).rows.filter(x => x.id !== row.id && !sameSite(row, x)).slice(0, 3);
  await track(c, c.url.searchParams.get('sample') ? 'sample_report_view' : 'free_project_view', { area: slugify(row.authority) });
  const month = monthOf(v), share = `${c.env.SITE_URL || c.url.origin}/projects/${row.id}`;
  const f = { area: slugify(row.authority), project: row.id };
  const unknown = ['Who is carrying out the work', 'Whether any work is available to other firms', 'Budget or value', 'Start date and programme'];
  return page(c, {
    title: `${p.headline}, ${row.location_label}`, path: '/projects/' + row.id, description: `${p.summary} ${row.location_label}.`.slice(0, 155),
    noindex: !!row.sensitive || row.state !== 'published' || (row.public_summary || '').length < 40, image: '/og.png', headers: campaignCookie(c), scripts: ['/js/share.js'], styles: ['/css/projects.css', '/css/signup.css']
  }, h`<article class="wrap narrow section">${picture(p.image, 'phero', false)}
<p class="eyebrow">${row.type_label} · ${row.authority}</p><h1>${p.headline}</h1>
<p><strong>${p.status}</strong>${month ? ` · ${ukDate(month)}` : ''} ${row.current ? '' : h`<span class="badge">Older record: verify before acting</span>`}</p>
<p class="pcard-meta">${v.address || v.location_label}</p>
${row.state === 'archived' ? h`<p class="notice">This record is archived and no longer updated.</p>` : ''}
<h2>What's planned</h2><p class="psummary">${p.summary}</p>
<h2>Potential work</h2>${p.work.length ? h`<p class="fine">Our reading of the project, not a list of confirmed work packages.</p><ul class="ticks">${p.work.map(w => h`<li>${w}</li>`)}</ul>` : h`<p>The description does not show what physical work, if any, is involved.</p>`}
${trades.length ? h`<h2>Trades and why</h2><ul class="tradewhy">${trades.map(t => h`<li><strong>${t.trade}</strong> <span class="badge">${t.basis === 'likely' ? 'Likely' : 'Mentioned'}</span><br>${t.why}</li>`)}</ul><p class="fine">“Mentioned” means the description refers to that work. “Likely” is our inference from the project type. Neither confirms that a supplier or contractor is being sought.</p>` : ''}
<h2>Confirmed facts</h2><p class="fine">From the published planning record.</p><dl class="facts">
<dt>Location</dt><dd>${v.address || v.location_label}</dd>
<dt>Planning authority</dt><dd>${row.authority}</dd>
<dt>Status</dt><dd>${STATUSES[row.status]}${c.member && row.raw_status ? ` (source wording: ${row.raw_status})` : ''}</dd>
${c.member ? h`<dt>Submitted</dt><dd>${ukDate(row.submitted)}</dd><dt>Decided</dt><dd>${ukDate(row.decided)}</dd>` : h`<dt>Latest date</dt><dd>${month ? ukDate(month) : 'Unknown'}</dd>`}
<dt>Dwellings</dt><dd>${v.units ?? 'Not stated'}</dd>
${v.hectares ? h`<dt>Site area</dt><dd>${v.hectares} hectares</dd>` : ''}
<dt>Last checked</dt><dd>${ukDate(v.evidence_date)}</dd>
${c.member ? h`<dt>Reference</dt><dd>${row.ref || 'Not stated'}</dd><dt>Source</dt><dd>${row.source_url ? h`<a href="${row.source_url}" rel="noopener nofollow" target="_blank">Open the council record</a>` : 'No link published'}</dd>` : ''}</dl>
<h2>Our reading</h2><p>The headline, summary, potential work and trades are worked out from the wording of the description. Check the council record before relying on them.</p>
<h2>Unknown</h2><ul>${unknown.map(u => h`<li>${u}</li>`)}</ul>
<div class="pnext"><h2>Next step</h2><p>${p.nextStep}</p></div>
<details><summary>Original planning description</summary><p>${v.summary || 'No description published.'}</p></details>
${related.length ? h`<h2>Also filed for this site</h2>${c.member ? h`<div class="cards">${projectCards(related.map(x => memberView(x)))}</div>` : h`<p>${related.length} other application${related.length === 1 ? ' is' : 's are'} filed for this site. Members can see ${related.length === 1 ? 'it' : 'them'}.</p>`}` : ''}
${c.member ? h`${history.length ? h`<h2>History</h2><ul>${history.map(x => h`<li>${ukDate(x.at)}: ${x.change}</li>`)}</ul>` : ''}
${row.lat != null ? h`<p><a href="/map?focus=${row.id}">View on the map</a> (position is approximate)</p>` : ''}
<form method="post" action="/dashboard/save"><input type="hidden" name="project" value="${row.id}"><button class="btn btn-primary" type="submit">Save to my watchlist</button></form>`
      : h`<div class="locked"><h3>Full record with Pro</h3><p>Site address, council reference, source link, exact dates, map position and change history.</p>${buy(c, f)}${paymentsReady(c.env) ? '' : priorityForm(c, f)}</div>`}
<p><button class="btn btn-ghost" type="button" data-share="${share}">Share this project</button> <span data-share-status role="status"></span></p>
<p class="fine">${row.attribution} <a href="${row.licence_url || '/data-sources'}">${row.licence}</a>. <a href="/corrections?project=${row.id}">Report a correction or ask for removal</a>.</p>
${near.length ? h`<h2>Nearby projects</h2><div class="cards">${projectCards(near.map(x => publicView(x)))}</div>` : ''}</article>`);
}

// Map data. Members get points; everyone else gets coarse area counts plus the free samples.
async function mapData(c) {
  await rateLimit(c.env, c.req, 'mapdata', 120, 600);
  const { filters: f, unknownPlace } = await readSearch(c);
  if (unknownPlace) return json({ points: [], total: 0, member: c.member });
  const found = byUnits(await search(c.env, { ...f, limit: 100 }), f);
  const focus = c.url.searchParams.get('focus');
  let points;
  if (c.member) points = found.all.filter(p => p.lat != null).slice(0, 1500).map(p => ({ id: p.id, lat: p.lat, lon: p.lon, title: p.title, status: p.status }));
  else {
    const cells = new Map();
    for (const p of found.all) if (p.lat != null) { const k = p.lat.toFixed(1) + ',' + p.lon.toFixed(1); cells.set(k, (cells.get(k) || 0) + 1); }
    points = [...cells].map(([k, n]) => ({ lat: Number(k.split(',')[0]), lon: Number(k.split(',')[1]), count: n }));
  }
  return json({ member: c.member, total: found.total, points, focus: c.member ? points.find(p => p.id === focus) || null : null });
}
async function mapFallback(c, f) {
  const found = await search(c.env, { ...f, limit: 3 }), areas = {};
  for (const p of found.all) areas[p.authority] = (areas[p.authority] || 0) + 1;
  return h`<div id="map-fallback"><h2>Projects by area</h2><ul class="chips">${Object.entries(areas).map(([a, n]) => h`<li class="chip">${a}: ${n}</li>`)}</ul><div class="cards">${projectCards(found.rows.map(p => publicView(p)), { trade: f.trade })}</div></div>`;
}
async function mapPage(c) {
  const { filters: f } = await readSearch(c);
  return page(c, { title: 'Opportunity map', path: '/map', noindex: c.url.search !== '', styles: ['/vendor/maplibre-gl.css', '/css/projects.css'], scripts: ['/js/map-loader.js'] }, h`<section class="wrap section"><h1>Opportunity map</h1>
<p>${c.member ? 'Select a point to open the record. Positions are approximate.' : 'Free view shows how many current records fall in each area. Pro shows each site.'}</p>
<form class="panel" method="get" action="/map"><div class="row"><div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${f.where || ''}" maxlength="40"></div><div class="field"><label for="trade">Trade</label><select id="trade" name="trade">${audienceOptions(f.trade)}</select></div><div class="field"><button class="btn" type="submit">Update map</button></div></div></form>
<div id="map" data-query="${c.url.searchParams.toString()}" aria-label="Map of planning records"></div><p id="map-status" role="status" class="fine">Loading map…</p>
<p><a class="btn btn-ghost" href="/opportunities?${queryString(f)}">View these results as a list</a></p>${await mapFallback(c, f)}${c.member ? '' : offer(c, f, (await search(c.env, { ...f, limit: 1 })).total)}
<p class="fine">Map tiles: OpenFreeMap © OpenMapTiles, data from OpenStreetMap. Postcode lookup: postcodes.io, contains OS, Royal Mail and National Statistics data.</p></section>`);
}

async function counts(c) {
  const rows = await all(c.env, "SELECT authority, SUM(current) live, COUNT(*) total FROM projects WHERE state='published' AND commercial_reuse=1 AND kind<>'minor' GROUP BY authority ORDER BY live DESC, total DESC");
  return rows;
}
const coverageTable = rows => h`<div class="table-wrap"><table><thead><tr><th>Planning authority</th><th>Current records</th><th>All published records</th></tr></thead><tbody>${rows.map(r => h`<tr><td><a href="/locations/${slugify(r.authority)}">${r.authority}</a></td><td>${r.live || 0}</td><td>${r.total}</td></tr>`)}</tbody></table></div>`;

async function reports(c) {
  const rows = await counts(c);
  return page(c, { title: 'Area reports', description: 'Live planning summaries for Derbyshire and Nottinghamshire authorities.' }, h`<section class="wrap section"><h1>Area reports</h1><p>Free summaries built from the records we hold today. Each one says plainly how current its data is.</p>${rows.length ? coverageTable(rows) : h`<p class="notice">No records have been published yet.</p>`}
<div class="cards">${rows.filter(r => r.total).map(r => h`<div class="panel"><h3><a href="/reports/${slugify(r.authority)}">${r.authority} report</a></h3><p>${r.live || 0} current, ${r.total} in total.</p></div>`)}</div></section>`);
}
async function report(c) {
  const loc = LOCATIONS[c.params.slug]; if (!loc) return null;
  const r = await search(c.env, { area: c.params.slug, limit: c.cfg.samples });
  const older = await search(c.env, { area: c.params.slug, older: true, limit: c.cfg.samples });
  const kinds = {}; for (const p of older.all) kinds[p.type_label] = (kinds[p.type_label] || 0) + 1;
  await track(c, 'sample_report_view', { area: c.params.slug });
  return page(c, { styles: ['/css/projects.css', '/css/signup.css'], title: `${loc.name} planning report`, noindex: older.total < c.cfg.minCurrentForSale }, h`<section class="wrap narrow section"><h1>${loc.name} planning report</h1>
<p>Built ${ukDate(new Date().toISOString())} from ${older.total} published records, ${r.total} of them current.</p>
${r.total ? stageStats(r) : h`<p class="notice">We hold no current applications for ${loc.name}. The figures below are older register entries and are not current opportunities.</p>`}
<h2>Record types</h2><div class="table-wrap"><table><tbody>${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => h`<tr><th scope="row">${k}</th><td>${n}</td></tr>`)}</tbody></table></div>
<h2>${r.total ? 'Recent examples' : 'Examples'}</h2><div class="cards">${(r.total ? r : older).rows.map(p => projectCard(publicView(p)))}</div>${offer(c, { area: c.params.slug }, r.total)}</section>`);
}

const simple = (title, description, body) => c => page(c, { title, description }, h`<section class="wrap narrow section"><h1>${title}</h1>${body(c)}</section>`);
async function trades(c) {
  const t = c.params.trade;
  return AUDIENCES[t] ? landing(c, { trade: t, path: '/' + t }) : null;
}
const sitemap = async c => {
  const site = c.env.SITE_URL || c.url.origin;
  const rows = await all(c.env, "SELECT id,authority,updated_at FROM projects WHERE state='published' AND commercial_reuse=1 AND sensitive=0 AND current=1 AND length(public_summary)>=40 LIMIT 5000");
  const live = (await counts(c)).filter(r => r.live >= c.cfg.minCurrentForSale).map(r => '/locations/' + slugify(r.authority));
  const urls = ['/', '/discover', '/opportunities', '/pricing', '/reports', '/insights', '/about', '/data-sources', '/free', ...live, ...rows.map(r => '/projects/' + r.id)];
  return send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${site}${u}</loc></url>`).join('')}</urlset>`, { type: 'application/xml' });
};
const robots = c => send(c.env.ENVIRONMENT === 'production' ? `User-agent: *\nDisallow: /dashboard\nDisallow: /account\nDisallow: /admin\nDisallow: /api\nDisallow: /checkout\nSitemap: ${c.env.SITE_URL || c.url.origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n', { type: 'text/plain' });

// Short campaign links for bios and posts.
const shortLink = (to, source) => c => redirect(`${to}?utm_source=${source}&utm_medium=social`, {}, 302);
// Pages from the previous dlxsolutions.co.uk site.
const gone = to => () => redirect(to, {}, 301);

export const routes = [
  ['GET', '/ig', shortLink('/discover', 'instagram')], ['GET', '/tt', shortLink('/discover', 'tiktok')], ['GET', '/fb', shortLink('/discover', 'facebook')],
  ['GET', '/services', gone('/')], ['GET', '/work', gone('/')], ['GET', '/creators', gone('/')], ['GET', '/security', gone('/privacy')], ['GET', '/dpa', gone('/privacy')], ['GET', '/aup', gone('/terms')], ['GET', '/index', gone('/')],
  ['GET', '/opportunities', results], ['GET', '/map', mapPage], ['GET', '/api/map', mapData],
  ['GET', '/projects/:slug', projectPage], ['GET', '/reports', reports], ['GET', '/reports/:slug', report],
  ['GET', '/insights', simple('Insights', 'Plain-English guides to reading planning records.', () => h`
<h2 id="status">What planning statuses mean</h2><dl class="facts"><dt>Awaiting decision</dt><dd>An application has been made. It may be refused, changed or withdrawn.</dd><dt>Approved</dt><dd>Permission or prior approval has been given. Work may start months later, or never. Conditions may need discharging first.</dd><dt>Pre-start conditions</dt><dd>An application to discharge conditions often means someone is preparing to start, but it does not prove it.</dd><dt>Brownfield register</dt><dd>A council list of previously developed land considered suitable for housing. An entry is not a live project.</dd></dl>
<h2>Approaching a lead responsibly</h2><p>Check the council record first. Contact businesses about work relevant to them. Do not send marketing email or texts to private householders without their consent, and screen calls against the Telephone Preference Service.</p>
<h2>Timing by trade</h2><p>Groundworks and demolition are usually needed early; roofing and windows follow the structure; kitchens and flooring come late. Use this to decide when to make contact, not as a schedule for any particular site.</p>`)],
  ['GET', '/visualisations', simple('Development visualisations', 'Exterior and interior CGI from DLX Visualisations.', () => h`<p>Selling or seeking consent for a scheme? DLX Visualisations, our sister service, produces exterior and interior imagery from your drawings.</p><p><a class="btn" href="https://dlxhomes.com/?utm_source=dlx-intelligence" rel="noopener">See visualisation packs</a></p><p class="fine">Sample imagery there is illustrative and labelled as such.</p>`)],
  ['GET', '/about', simple('About DLX Intelligence', 'Who we are and how we handle planning data.', () => h`<p>DLX Intelligence turns public planning records into a short, usable list for construction businesses in Derbyshire and Nottinghamshire.</p><p>We publish only data we are licensed to reuse, show where it came from, and say what we do not know. We would rather show a thin area as thin than pad it.</p><p>Contact: <a href="mailto:${BRAND.email}">${BRAND.email}</a></p><p class="fine">${BRAND.legal}</p>`)],
  ['GET', '/data-sources', async c => { const rows = await counts(c); const src = await all(c.env, "SELECT DISTINCT attribution,licence,licence_url FROM projects WHERE state='published' LIMIT 20"); return page(c, { title: 'Data sources and coverage' }, h`<section class="wrap narrow section"><h1>Data sources and coverage</h1><p>Current applications: Nottingham City Council open data. Other authorities: brownfield land registers from the Planning Data platform. Both are published under the Open Government Licence v3.0, which does not cover personal data, plans, drawings or photographs, so we do not republish those.</p>${src.map(s => h`<p class="fine">${s.attribution} <a href="${s.licence_url || '#'}">${s.licence}</a></p>`)}<p class="fine">Postcode lookup: postcodes.io. Contains OS data © Crown copyright and database right; Royal Mail data © Royal Mail copyright and database right; National Statistics data © Crown copyright and database right. Maps: OpenFreeMap © OpenMapTiles, data from OpenStreetMap.</p><h2>Coverage today</h2>${coverageTable(rows)}<p><a href="/corrections">Ask for a correction or removal</a></p></section>`); }],
  ['GET', '/sitemap.xml', sitemap], ['GET', '/robots.txt', robots],
  ['GET', '/locations/:location', c => LOCATIONS[c.params.location] ? landing(c, { area: c.params.location, path: '/locations/' + c.params.location }) : null],
  ['GET', '/trades/:trade', c => AUDIENCES[c.params.trade] ? redirect('/' + c.params.trade, {}, 301) : null],
  // Catch-alls last. /derbyshire is canonicalised to /locations/derbyshire.
  ['GET', '/:trade', c => LOCATIONS[c.params.trade] ? redirect('/locations/' + c.params.trade + c.url.search, {}, 301) : trades(c)],
  ['GET', '/:location/:trade', c => LOCATIONS[c.params.location] && AUDIENCES[c.params.trade] ? landing(c, { area: c.params.location, trade: c.params.trade, path: `/${c.params.location}/${c.params.trade}` }) : null]
];
