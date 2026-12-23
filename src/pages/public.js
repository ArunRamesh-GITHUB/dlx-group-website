// Public acquisition pages. Project rows are only ever rendered through publicView/memberView.
import { h } from '../html.js';
import { page, card, message, statusBadge, ukDate } from '../layout.js';
import { send, json, redirect, setCookie, rateLimit, HttpError } from '../http.js';
import { search, geocode, project, tradesOf, publicView, memberView, outcodeOf } from '../data.js';
import { AUDIENCES, LOCATIONS, STATUSES, KINDS, slugify } from '../taxonomy.js';
import { price, BRAND, emailReady, paymentsReady } from '../config.js';
import { all, one } from '../db.js';
import { track, attribution } from '../track.js';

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
async function readSearch(c, defaults = {}) {
  const p = c.url.searchParams, raw = (p.get('where') || '').trim();
  const f = {
    area: slug(LOCATIONS, p.get('area')) || defaults.area || '', trade: slug(AUDIENCES, p.get('trade')) || defaults.trade || '',
    radius: Math.min(Math.max(Number(p.get('radius')) || c.cfg.radiusMiles, 1), 60), status: slug(STATUSES, p.get('status')), kind: slug(KINDS, p.get('kind')),
    since: /^\d{4}-\d\d-\d\d$/.test(p.get('since') || '') ? p.get('since') : '', older: p.get('older') === '1', sort: p.get('sort') === 'nearest' ? 'nearest' : 'recent',
    units: Math.max(Number(p.get('units')) || 0, 0), q: c.member ? (p.get('q') || '').slice(0, 60) : '', offset: Math.max(Number(p.get('offset')) || 0, 0)
  };
  f.trades = AUDIENCES[f.trade]?.trades;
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
  const v = { where: f.point ? f.where : '', area: f.area, trade: f.trade, radius: f.point ? f.radius : '', status: f.status, kind: f.kind, since: f.since, older: f.older ? '1' : '', sort: f.sort === 'nearest' ? 'nearest' : '', units: f.units || '', ...extra };
  for (const [k, val] of Object.entries(v)) if (val) q.set(k, val);
  return q.toString();
};
const byUnits = (r, f) => { if (!f.units) return r; const rows = r.all.filter(p => (p.units || 0) >= f.units); return { ...r, total: rows.length, rows: rows.slice(f.offset, f.offset + 20), all: rows }; };
const areaName = f => f.point ? `within ${f.radius} miles of ${f.point.label}` : `in ${LOCATIONS[f.area]?.name || 'our covered area'}`;

export const checkoutHref = f => '/checkout?' + new URLSearchParams(Object.entries({ area: f.area, trade: f.trade, outcode: f.point ? outcodeOf(f.where) || '' : '', radius: f.point ? f.radius : '', project: f.project }).filter(([, v]) => v));
const buy = (c, f, text) => !paymentsReady(c.env) ? h`<p><strong>Membership is not open yet.</strong> Search is free in the meantime.</p>` : h`<a class="btn btn-block" href="${checkoutHref(f)}">${text || `Get Pro for ${price(c.cfg)} a month`}</a><p class="fine">Recurring monthly. Not VAT registered, so no VAT is added. <a href="/refund-policy">Cancellation and refunds</a>.</p>`;

const finder = (c, f = {}, cta = c.cfg.cta) => h`<form class="panel" action="/opportunities" method="get">
<div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${f.where || ''}" autocomplete="postal-code" placeholder="e.g. NG7 or Nottingham" maxlength="40"></div>
<div class="field"><label for="trade">Your trade (optional)</label><select id="trade" name="trade">${audienceOptions(f.trade)}</select></div>
${f.area ? h`<input type="hidden" name="area" value="${f.area}">` : ''}
<button class="btn btn-block" type="submit">${cta}</button><p class="fine">No account required. Free results straight away.</p></form>`;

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
const faqs = (c, a) => {
  const list = [
    ['Where does the information come from?', 'Council planning application data and brownfield land registers published under the Open Government Licence. Every record shows its source and when we last checked it.'],
    ['Is each record a job I can quote for?', `No. A planning record shows that work has been proposed or approved. It does not confirm a tender, a buyer, a start date or any need for ${a?.noun || 'your services'}.`],
    ['Which areas are covered?', 'Current planning applications are covered for Nottingham city. Other Derbyshire and Nottinghamshire councils are represented by brownfield register entries, many of them years old. We label them and do not count them as current opportunities.'],
    ['Can I cancel?', 'Yes, online from your account at any time. See the refund policy for your cancellation rights.']
  ];
  return h`<h2>Questions</h2>${list.map(([q, a]) => h`<details><summary>${q}</summary><p>${a}</p></details>`)}`;
};
const newsletterBox = (c, area, trade) => emailReady(c.env) && h`<div class="panel"><h3>Not ready to pay?</h3><p>Get a free weekly briefing: up to five selected records when there is enough matching data.</p><a class="btn btn-ghost" href="/free?area=${area || ''}&trade=${trade || ''}">Get the free briefing</a></div>`;

// Personalised landing page shared by /, /discover, /:location, /:trade and /:location/:trade.
async function landing(c, { area = '', trade = '', focused = false, path }) {
  const a = AUDIENCES[trade], loc = LOCATIONS[area];
  const f = { area, trade, trades: a?.trades, radius: c.cfg.radiusMiles };
  const r = await search(c.env, { ...f, limit: c.cfg.samples });
  const headline = a ? `${a.headline}${loc ? ' in ' + loc.name : ''}.` : loc ? `Find upcoming construction work in ${loc.name}.` : c.cfg.headline;
  const sub = a ? `New developments and planning decisions that may be relevant to ${a.plural.toLowerCase()}, with the source for each one.` : c.cfg.subheadline;
  const thin = r.total < c.cfg.minCurrentForSale;
  await track(c, 'landing_view', { trade, area, value: r.total });
  return page(c, {
    path, focused, title: a || loc ? headline.replace(/\.$/, '') : focused ? 'Find construction work near you' : '',
    description: sub, noindex: focused ? false : (loc || a) && thin, headers: campaignCookie(c)
  }, h`<section class="hero"><div class="wrap split"><div><p class="eyebrow">${BRAND.name}</p><h1>${headline}</h1><p>${sub}</p>
<p>${r.total ? h`<strong>${r.total} current records</strong> ${areaName(f)} right now. See ${Math.min(r.total, c.cfg.samples)} free.` : h`We do not yet hold current records ${areaName(f)} for this trade.`}</p></div>
<div>${finder(c, f)}</div></div></section>
<section class="wrap section">${r.rows.length ? h`<p class="eyebrow">Real records, not mock-ups</p><h2>Latest examples</h2><div class="cards">${r.rows.map(p => card(publicView(p)))}</div>${stageStats(r)}` : ''}
<h2>What you get</h2><div class="cards"><div class="panel"><h3>A feed for your trade and patch</h3><p>Set your area once. Your dashboard shows what has appeared or changed since your last visit.</p></div>
<div class="panel"><h3>Evidence you can check</h3><p>Status, dates, council reference and a link to the source. Where something is our own classification, we say so.</p></div>
<div class="panel"><h3>A simple pipeline</h3><p>Save records, add notes and mark them contacted, quoted, won or lost.</p></div></div>
<h2>One plan</h2>${thin && !c.member ? offer(c, f, r.total) : h`<div class="panel narrow"><p class="eyebrow">${c.cfg.plan.name}</p><p class="price">${price(c.cfg)} <small>a month</small></p>
<ul class="ticks"><li>Every record in the covered area</li><li>Filters, map, saved searches and alerts</li><li>Project watchlist and status changes</li><li>Regional summaries and CSV export (fair use)</li></ul>${c.member ? h`<a class="btn" href="/dashboard">Open your dashboard</a>` : buy(c, f)}</div>`}
${newsletterBox(c, area, trade)}${faqs(c, a)}</section>
${focused && !thin && !c.member && paymentsReady(c.env) ? h`<div class="sticky-cta"><a class="btn btn-block" href="${checkoutHref(f)}">Get Pro – ${price(c.cfg)} a month</a></div>` : ''}`);
}

async function results(c) {
  await rateLimit(c.env, c.req, 'search', 90, 600);
  const { filters: f, unknownPlace } = await readSearch(c);
  const found = unknownPlace ? { total: 0, stages: {}, rows: [], all: [], updated: '' } : byUnits(await search(c.env, { ...f, limit: c.member ? 20 : c.cfg.samples, offset: c.member ? f.offset : 0 }), f);
  const rows = found.rows.slice(0, c.member ? 20 : c.cfg.samples);
  await track(c, 'search', { trade: f.trade, area: f.area || outcodeOf(f.where), value: found.total });
  const filters = h`<form method="get" action="/opportunities"><div class="row">
<div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${f.where || ''}" maxlength="40"></div>
<div class="field"><label for="area">Or area</label><select id="area" name="area">${options(Object.entries(LOCATIONS).map(([k, l]) => [k, k === 'east-midlands' ? 'All covered areas' : l.name]), f.area, 'Any')}</select></div>
<div class="field"><label for="trade">Trade</label><select id="trade" name="trade">${audienceOptions(f.trade)}</select></div>
<div class="field"><label for="radius">Radius (miles)</label><select id="radius" name="radius">${options([5, 10, 15, 25, 40].map(n => [String(n), String(n)]), String(f.radius))}</select></div></div>
<details${f.status || f.kind || f.since || f.units || f.older || f.q ? h` open` : ''}><summary>More filters</summary><div class="row">
<div class="field"><label for="status">Planning status</label><select id="status" name="status">${options(Object.entries(STATUSES), f.status, 'Any')}</select></div>
<div class="field"><label for="kind">Project category</label><select id="kind" name="kind">${options(Object.entries(KINDS), f.kind, 'Any')}</select></div>
<div class="field"><label for="units">Minimum dwellings</label><input id="units" name="units" type="number" min="0" value="${f.units || ''}"></div>
<div class="field"><label for="since">Dated since</label><input id="since" name="since" type="date" value="${f.since}"></div>
<div class="field"><label for="sort">Sort by</label><select id="sort" name="sort">${options([['recent', 'Most recent'], ['nearest', 'Nearest']], f.sort)}</select></div>
${c.member ? h`<div class="field"><label for="q">Keyword or reference</label><input id="q" name="q" value="${f.q}" maxlength="60"></div>` : ''}</div>
<p><label><input type="checkbox" name="older" value="1"${f.older ? h` checked` : ''}>Include older register entries</label></p></details>
<p><button class="btn" type="submit">Search</button> <a class="btn btn-ghost" href="/map?${queryString(f)}">Map view</a></p></form>`;
  const pages = c.member && found.total > 20 ? h`<p>${f.offset ? h`<a class="btn btn-ghost" href="/opportunities?${queryString(f, { offset: Math.max(f.offset - 20, 0) })}">Previous</a> ` : ''}${f.offset + 20 < found.total ? h`<a class="btn btn-ghost" href="/opportunities?${queryString(f, { offset: f.offset + 20 })}">Next</a>` : ''}</p>` : '';
  return page(c, { title: 'Construction opportunities', path: '/opportunities', noindex: c.url.search !== '' }, h`<section class="wrap section">
<h1>${unknownPlace ? 'We could not find that place' : `${found.total} matching record${found.total === 1 ? '' : 's'} ${areaName(f)}`}</h1>
${unknownPlace ? h`<p class="notice">“${unknownPlace}” was not recognised as an East Midlands town or UK postcode. Try a postcode such as NG7 or DE1.</p>` : ''}
${found.total ? h`<details class="panel"><summary>Change search or filters</summary>${filters}</details>` : filters}${found.total ? stageStats(found) : ''}
${rows.length ? h`<div class="cards">${rows.map(p => card(c.member ? { ...memberView(p), month: '' } : { ...publicView(p), miles: p.miles }))}</div>` : unknownPlace ? '' : h`<p class="notice">Nothing matches these filters. Try a wider radius, “Any trade”, or include older register entries.</p>`}
${pages}${offer(c, f, found.total)}
${!c.member && rows.length ? h`<p><a href="/projects/${rows[0].id}?sample=1">Explore one record in detail</a></p>` : ''}
${c.member ? h`<form method="post" action="/dashboard/save-search"><input type="hidden" name="query" value="${queryString(f)}"><button class="btn btn-ghost" type="submit">Save this search</button></form>` : newsletterBox(c, f.area, f.trade)}
<p class="fine">Trade matching is our own classification from the description and project type. Attribution for each record is on its page. <a href="/data-sources">Data sources</a>.</p></section>`);
}

async function projectPage(c) {
  const row = await project(c.env, c.params.slug);
  if (!row) return null;
  const v = c.member ? memberView(row) : publicView(row), trades = await tradesOf(c.env, row.id);
  const history = c.member ? await all(c.env, 'SELECT at,change FROM project_history WHERE project_id=? ORDER BY id DESC LIMIT 20', row.id) : [];
  const near = row.lat == null ? [] : (await search(c.env, { point: { lat: row.lat, lon: row.lon }, radius: 3, sort: 'nearest', limit: 4 })).rows.filter(p => p.id !== row.id).slice(0, 3);
  await track(c, c.url.searchParams.get('sample') ? 'sample_report_view' : 'free_project_view', { area: slugify(row.authority) });
  const month = (row.decided || row.submitted || '').slice(0, 7);
  const share = `${c.env.SITE_URL || c.url.origin}/projects/${row.id}`;
  return page(c, {
    title: `${row.title}, ${row.authority}`, path: '/projects/' + row.id, description: (row.public_summary || row.type_label).slice(0, 155),
    noindex: !!row.sensitive || row.state !== 'published' || (row.public_summary || '').length < 40, image: '/og.png', headers: campaignCookie(c), scripts: ['/js/share.js']
  }, h`<article class="wrap narrow section"><p class="eyebrow">${row.type_label} · ${row.authority}</p><h1>${row.title}</h1>
<p>${statusBadge(row.status)} ${row.current ? '' : h`<span class="badge">Older record: verify before acting</span>`}</p>
${row.state === 'archived' ? h`<p class="notice">This record is archived and no longer updated.</p>` : ''}
<p>${c.member ? row.summary : row.public_summary}</p>
<h2>Confirmed by the source</h2><dl class="facts">
<dt>Location</dt><dd>${c.member ? row.address || row.location_label : row.location_label}</dd>
<dt>Planning authority</dt><dd>${row.authority}</dd>
<dt>Status</dt><dd>${STATUSES[row.status]}${c.member && row.raw_status ? ` (source wording: ${row.raw_status})` : ''}</dd>
<dt>Submitted</dt><dd>${c.member ? ukDate(row.submitted) : row.submitted ? ukDate(row.submitted.slice(0, 7)) : 'Unknown'}</dd>
<dt>Decided</dt><dd>${c.member ? ukDate(row.decided) : row.decided ? ukDate(month) : 'Unknown'}</dd>
<dt>Dwellings</dt><dd>${row.units ?? 'Not stated'}</dd>
<dt>Site area</dt><dd>${row.hectares ? row.hectares + ' hectares' : 'Not stated'}</dd>
<dt>Last checked</dt><dd>${ukDate(row.evidence_date)}</dd>
${c.member ? h`<dt>Reference</dt><dd>${row.ref || 'Not stated'}</dd><dt>Source</dt><dd>${row.source_url ? h`<a href="${row.source_url}" rel="noopener nofollow" target="_blank">Open the council record</a>` : 'No link published'}</dd>` : ''}</dl>
<h2>Our classification</h2><p>${trades.length ? trades.map(t => h`<span class="badge">${t.trade}${t.basis === 'derived' ? ' (likely)' : ' (mentioned)'}</span> `) : 'No trade classification.'}</p>
<p class="fine">“Mentioned” means the description refers to that work. “Likely” is inferred from the project type. Neither confirms that a supplier or contractor is being sought.</p>
<h2>Not known from this record</h2><p>Who is carrying out the work, whether packages are available, budget and start date.</p>
${c.member ? h`${history.length ? h`<h2>History</h2><ul>${history.map(x => h`<li>${ukDate(x.at)}: ${x.change}</li>`)}</ul>` : ''}
${row.lat != null ? h`<p><a href="/map?focus=${row.id}">View on the map</a> (position is approximate)</p>` : ''}
<form method="post" action="/dashboard/save"><input type="hidden" name="project" value="${row.id}"><button class="btn" type="submit">Save to my watchlist</button></form>`
      : h`<div class="locked"><h3>Full record with Pro</h3><p>Site address, council reference, source link, exact dates, map position and change history.</p>${buy(c, { area: slugify(row.authority), project: row.id })}</div>`}
<p><button class="btn btn-ghost" type="button" data-share="${share}">Share this project</button> <span data-share-status role="status"></span></p>
<p class="fine">${row.attribution} <a href="${row.licence_url || '/data-sources'}">${row.licence}</a>. <a href="/corrections?project=${row.id}">Report a correction or ask for removal</a>.</p>
${near.length ? h`<h2>Nearby records</h2><div class="cards">${near.map(p => card(publicView(p)))}</div>` : ''}</article>`);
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
async function mapPage(c) {
  const { filters: f } = await readSearch(c);
  return page(c, { title: 'Opportunity map', path: '/map', noindex: c.url.search !== '', styles: ['/vendor/maplibre-gl.css'], scripts: ['/js/map-loader.js'] }, h`<section class="wrap section"><h1>Opportunity map</h1>
<p>${c.member ? 'Select a point to open the record. Positions are approximate.' : 'Free view shows how many current records fall in each area. Pro shows each site.'}</p>
<form class="panel" method="get" action="/map"><div class="row"><div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${f.where || ''}" maxlength="40"></div><div class="field"><label for="trade">Trade</label><select id="trade" name="trade">${audienceOptions(f.trade)}</select></div><div class="field"><button class="btn" type="submit">Update map</button></div></div></form>
<div id="map" data-query="${c.url.searchParams.toString()}" aria-label="Map of planning records"></div><p id="map-status" role="status" class="fine">Loading map…</p>
<p><a href="/opportunities?${queryString(f)}">View these results as a list</a></p>${c.member ? '' : offer(c, f, (await search(c.env, { ...f, limit: 1 })).total)}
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
  return page(c, { title: `${loc.name} planning report`, noindex: older.total < c.cfg.minCurrentForSale }, h`<section class="wrap narrow section"><h1>${loc.name} planning report</h1>
<p>Built ${ukDate(new Date().toISOString())} from ${older.total} published records, ${r.total} of them current.</p>
${r.total ? stageStats(r) : h`<p class="notice">We hold no current applications for ${loc.name}. The figures below are older register entries and are not current opportunities.</p>`}
<h2>Record types</h2><div class="table-wrap"><table><tbody>${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => h`<tr><th scope="row">${k}</th><td>${n}</td></tr>`)}</tbody></table></div>
<h2>${r.total ? 'Recent examples' : 'Examples'}</h2><div class="cards">${(r.total ? r : older).rows.map(p => card(publicView(p)))}</div>${offer(c, { area: c.params.slug }, r.total)}</section>`);
}

const simple = (title, description, body) => c => page(c, { title, description }, h`<section class="wrap narrow section"><h1>${title}</h1>${body(c)}</section>`);
const pricing = async c => {
  await track(c, 'pricing_view');
  const f = { area: slug(LOCATIONS, c.url.searchParams.get('area')), trade: slug(AUDIENCES, c.url.searchParams.get('trade')) };
  return page(c, { title: 'Pricing', description: `DLX Intelligence Pro is ${price(c.cfg)} a month. Cancel online at any time.` }, h`<section class="wrap narrow section"><h1>One plan, one price</h1>
<div class="panel"><p class="eyebrow">${c.cfg.plan.name}</p><p class="price">${price(c.cfg)} <small>a month</small></p>
<ul class="ticks"><li>Every record in the covered area</li><li>Filters, interactive map and saved searches</li><li>Weekly alerts and status changes</li><li>Watchlist with notes and pipeline stages</li><li>Regional summaries and CSV export up to ${c.cfg.exportRowsPerMonth.toLocaleString('en-GB')} rows a month</li><li>Outreach templates and an opportunity tracker</li></ul>
${c.member ? h`<a class="btn" href="/dashboard">Open your dashboard</a>` : buy(c, f)}</div>
<h2>Before you pay</h2><p>Current applications are covered for Nottingham city only. Elsewhere we hold brownfield register entries, many of them old. <a href="/reports">Check coverage for your area</a> first.</p>
<h2>Free</h2><p>Search, ${c.cfg.samples} examples per search, area reports and the weekly briefing.</p>
<h2>Larger teams</h2><p>Need more users, areas or a data feed? <a href="/enterprise">Make an enquiry</a>.</p>${faqs(c)}</section>`);
};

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
  ['GET', '/', c => landing(c, { path: '/' })],
  ['GET', '/discover', c => landing(c, { focused: true, path: '/discover', area: slug(LOCATIONS, c.url.searchParams.get('area')), trade: slug(AUDIENCES, c.url.searchParams.get('trade')) })],
  ['GET', '/ig', shortLink('/discover', 'instagram')], ['GET', '/tt', shortLink('/discover', 'tiktok')], ['GET', '/fb', shortLink('/discover', 'facebook')],
  ['GET', '/services', gone('/')], ['GET', '/work', gone('/')], ['GET', '/creators', gone('/')], ['GET', '/security', gone('/privacy')], ['GET', '/dpa', gone('/privacy')], ['GET', '/aup', gone('/terms')], ['GET', '/index', gone('/')],
  ['GET', '/opportunities', results], ['GET', '/map', mapPage], ['GET', '/api/map', mapData],
  ['GET', '/projects/:slug', projectPage], ['GET', '/reports', reports], ['GET', '/reports/:slug', report], ['GET', '/pricing', pricing],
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
