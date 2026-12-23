// Sales landing page, guided finder and pricing. Project data only through publicView.
import { h } from '../html.js';
import { page, ukDate } from '../layout.js';
import { redirect, setCookie } from '../http.js';
import { search, project, publicView, outcodeOf } from '../data.js';
import { AUDIENCES, LOCATIONS, slugify } from '../taxonomy.js';
import { price, BRAND, paymentsReady } from '../config.js';
import { all } from '../db.js';
import { track, attribution } from '../track.js';
import { experiment, campaignFor } from '../experiments.js';
import { present } from '../present.js';
import { projectCards, look, place } from '../ui/card.js';
import { signupForm } from '../ui/signup.js';
import { icon } from '../ui/icons.js';

export const TILES = [['builders', 'Builder'], ['roofers', 'Roofer'], ['electricians', 'Electrician'], ['plumbers', 'Plumber'], ['groundworks', 'Groundworks'], ['windows-doors', 'Windows and doors'], ['suppliers', 'Material supplier'], ['contractors', 'Other']];
const HERO = { roofers: 'roof', builders: 'extension', 'windows-doors': 'newbuild', groundworks: 'site', suppliers: 'newbuild', electricians: 'conversion', plumbers: 'conversion' };
const WORK = { roofers: 'roofing job', builders: 'building job', electricians: 'electrical job', plumbers: 'plumbing job', groundworks: 'groundworks job', 'windows-doors': 'window and door order', suppliers: 'supply order', scaffolding: 'scaffolding job', kitchens: 'kitchen order' };

const pick = (o, k) => Object.hasOwn(o, k || '') ? k : '';
const styles = ['/css/landing.css', '/css/projects.css', '/css/signup.css'];
const img = (key, alt, extra = '') => h`<img src="/img/${key}.webp" alt="${alt}" width="720" height="480">`;

// Areas that hold current records, with the newest check date. This is the live coverage line.
export async function coverage(env) {
  const rows = await all(env, "SELECT authority, COUNT(*) n, MAX(verified_at) checked FROM projects WHERE state='published' AND commercial_reuse=1 AND current=1 AND kind<>'minor' GROUP BY authority ORDER BY n DESC");
  return { areas: rows.map(r => r.authority), total: rows.reduce((s, r) => s + r.n, 0), checked: rows.reduce((m, r) => r.checked > m ? r.checked : m, '').slice(0, 10) };
}
const findHref = ({ trade, area } = {}) => { const q = new URLSearchParams(Object.entries({ t: trade, area }).filter(([, v]) => v)).toString(); return '/find' + (q ? '?' + q : ''); };
const campaignCookie = c => {
  if (!c.url.searchParams.get('utm_source')) return {};
  const a = attribution(c);
  return { 'Set-Cookie': setCookie(c.env, 'dlx_c', [a.source, a.medium, a.campaign].map(v => v || '').join('|'), 86400 * 7) };
};

const FAQ = (c, cov) => [
  ['Is it free to search?', 'Yes. Search any covered area, see real examples and read area reports without an account or card.'],
  ['Which areas are covered?', `Current projects: ${cov.areas.join(', ') || 'none yet'}. Elsewhere in Derbyshire and Nottinghamshire we only hold older council register entries, and we say so. You can ask to be told when we reach your area.`],
  ['How often is it updated?', `Records are refreshed from council open data. The latest check was ${cov.checked ? ukDate(cov.checked) : 'not yet recorded'}, and every project shows its own date.`],
  ['Can I cancel?', 'Yes, online from your account, whenever you like. You keep access to the end of the month you have paid for.'],
  ['Is this public information?', 'Yes, planning records are public. You pay for the time saved: we collect them, put them in plain English, sort them by trade and tell you what is new.'],
  ['Does a project mean guaranteed work?', 'No. It shows that work has been proposed or approved. It is not a tender, a contract or a confirmed start date.'],
  ['How do I follow up a project?', 'Open it, check the council record, then decide on a suitable approach. Pro includes outreach templates. Do not send marketing email or texts to householders without their consent.'],
  ['What is included for each project?', 'Plain-English summary, status, dates, likely trades and why. Pro adds the site address, council reference, source link and history where the source provides them.'],
  ['Does it work on my phone?', 'Yes. It is built for phones first and needs no app.'],
  ['Can I download the data?', `Pro includes CSV export, up to ${c.cfg.exportRowsPerMonth.toLocaleString('en-GB')} rows a month, and printable area summaries.`]
];
const faqSection = (c, cov) => h`<section class="section"><div class="wrap"><h2 class="center">Questions, answered</h2><div class="faq">${FAQ(c, cov).map(([q, a]) => h`<details><summary>${q}</summary><p>${a}</p></details>`)}</div></div></section>`;

export function offerSection(c, f, offerLine, thin = false) {
  const ready = paymentsReady(c.env);
  const q = new URLSearchParams(Object.entries({ area: f.area, trade: f.trade }).filter(([, v]) => v)).toString();
  const href = '/checkout' + (q ? '?' + q : '');
  return h`<section class="section section-dark" id="pricing"><div class="wrap offer"><div>
<p class="eyebrow">One simple plan</p><h2>Everything you need to stay ahead of local developments.</h2>
<p class="lead" style="color:#e4e5e9">${offerLine || 'Know what is being planned near you, which jobs suit your trade, and what has changed since you last looked.'}</p>
<div class="calc" data-calc="${c.cfg.plan.pricePence}"><label for="profit">What profit would one extra job make you? (£)</label><input id="profit" type="number" inputmode="numeric" min="0" step="50" value="500"><output for="profit" aria-live="polite">${Math.floor(50000 / c.cfg.plan.pricePence)} months of Pro</output><p class="fine">An illustration of the subscription cost only. It does not predict or guarantee that you will win work.</p></div></div>
<div class="panel"><h3>${c.cfg.plan.name}</h3><p class="price">${price(c.cfg)} <small>a month</small></p><p class="day">About ${Math.round(c.cfg.plan.pricePence * 12 / 365)}p a day, billed monthly</p>
<ul class="ticks"><li>Every current project in covered areas</li><li>Matched to your trade, with the reason why</li><li>Interactive map and full project details</li><li>Site addresses and council references where available</li><li>Email alerts for new projects</li><li>Saved projects and simple job tracking</li><li>Area reports and CSV export</li></ul>
${c.member ? h`<a class="btn btn-lg btn-block" href="/dashboard">Open my projects</a>` : thin ? h`<p><strong>Our coverage here is not yet good enough to charge you for it.</strong></p><a class="btn btn-lg btn-block" href="/coverage?area=${f.area || ''}">Tell me when it’s ready</a>` : h`<a class="btn btn-lg btn-block" href="${href}">${ready ? 'Get instant access' : 'Join priority access'}</a>`}
<p class="fine">${ready ? 'Renews monthly until you cancel. Cancel online any time.' : 'Membership is not on sale yet. Priority access is free and takes no payment.'} Current projects cover ${f.areas || 'Nottingham'} only. Not VAT registered. <a href="/refund-policy">Cancellation and refunds</a></p></div></div></section>`;
}

export async function landing(c, { area = '', trade = '', focused = false, path }) {
  const camp = await campaignFor(c);
  const a = AUDIENCES[trade], loc = LOCATIONS[area], cov = await coverage(c.env);
  const samples = (await experiment(c, 'samples', c.cfg.samples)).value;
  const f = { area, trade, trades: a?.trades, radius: c.cfg.radiusMiles };
  let found = await search(c.env, { ...f, limit: samples });
  const thin = found.total < c.cfg.minCurrentForSale;
  // A general page with no matches still shows real examples from the whole covered area.
  if (!found.total && !loc) found = await search(c.env, { limit: samples });
  let rows = found.rows.map(publicView);
  if (camp?.featured) { const p = await project(c.env, camp.featured); if (p && p.state === 'published') rows = [publicView(p), ...rows.filter(r => r.id !== p.id)].slice(0, samples); }
  const where = loc && area !== 'east-midlands' ? loc.name : '';
  const defaultHead = a && WORK[trade] ? `Find your next ${WORK[trade]}${where ? ' in ' + where : ''} before building work begins.` : where ? `Find your next job in ${where} before building work begins.` : 'Find your next job before building work begins.';
  const headline = camp?.headline || (await experiment(c, 'headline', defaultHead)).value;
  const cta = (await experiment(c, 'cta', 'Find projects near me')).value;
  const hero = (await experiment(c, 'heroImage', HERO[trade] || '')).value;
  const demo = rows.slice(0, 3);
  const covered = cov.areas.join(', ');
  const primary = (label = cta, cls = '') => h`<a class="btn btn-lg ${cls}" href="${findHref({ trade, area })}">${label}</a>`;
  await track(c, 'landing_view', { trade, area, value: found.total });
  const expanding = thin && !!where;
  return page(c, {
    path, focused, styles, scripts: ['/js/calc.js'],
    title: where || a ? headline.replace(/\.$/, '') : 'Find your next job before building work begins',
    description: 'Discover upcoming construction projects near you, matched to your trade. Free to search.',
    noindex: (!!where || !!a) && thin && path !== '/' && path !== '/discover', headers: campaignCookie(c)
  }, h`<section class="hero"><div class="wrap hero-grid"><div>
<p class="eyebrow">For ${a ? a.plural.toLowerCase() : 'builders, trades and suppliers'}${where ? ' in ' + where : ''}</p>
<h1>${headline.includes('before building work begins') ? h`${headline.split('before building work begins')[0]}<mark>before building work begins</mark>${headline.split('before building work begins')[1]}` : headline}</h1>
${expanding ? h`<p class="lead">We’re expanding into ${where}. Get notified when new construction projects become available in your area.</p><p><a class="btn btn-lg" href="/coverage?area=${area}">Tell me when it’s ready</a></p><p class="reassure">Free. Or <a href="/find?t=${trade}">search the areas we cover now</a>.</p>`
      : h`<p class="lead">Discover upcoming construction projects in your area, without spending hours searching council websites.</p>
<ul class="ticks"><li>See what’s being built near you</li><li>Find projects relevant to your trade</li><li>Get notified when new projects appear</li></ul>
${primary()}<p class="reassure">Free to search. No card or account required.</p>`}
${cov.total ? h`<p class="live"><i></i>Live now: ${cov.total.toLocaleString('en-GB')} current records in ${covered} · checked ${ukDate(cov.checked)}</p>` : ''}</div>
<div class="demo"><div class="demo-window"><div class="demo-bar"><i></i><i></i><i></i>&nbsp;${where || covered || 'Your area'} · ${a ? a.plural : 'All trades'}</div>
${hero ? h`<img class="demo-map" src="/img/${hero}.webp" alt="Illustrative construction photograph" width="720" height="450">` : h`<img class="demo-map" src="/img/map.webp" alt="Map of current planning records around Nottingham" width="800" height="500">`}
<div class="demo-list">${demo.slice(0, 2).map(v => { const p = present(v); return h`<a class="demo-item" href="/projects/${v.id}"><img src="/img/${look(p.image, v.id)}.webp" alt="" width="76" height="60"><span><strong>${p.headline}</strong><small>${place(v)}</small></span></a>`; })}</div></div></div></div></section>
<div class="band"><ul class="wrap"><li>Council open data, with the source</li><li>Plain English, not planning jargon</li><li>Sorted by trade</li><li>No card needed to search</li></ul></div>
${rows.length ? h`<section class="section section-grey"><div class="wrap"><p class="eyebrow">Real projects, live from the database</p><h2>See the work that’s being planned around you.</h2><div class="cards">${projectCards(rows, { trade })}</div><p class="fine">Photographs are illustrative and do not show these sites.</p>${primary('See more projects')}</div></section>` : ''}
<section class="section"><div class="wrap"><div class="center"><h2>Stop spending your evenings looking for work.</h2><p class="lead">The information is public. Finding the useful part is the hard bit.</p></div>
<div class="versus"><div class="without"><h3>Doing it yourself</h3><ul><li>Search each council website separately</li><li>Decode application codes and legal wording</li><li>Scroll past tree works and signs</li><li>Check back to see what changed</li><li>Keep track in your head or a notebook</li></ul></div>
<div class="with"><h3>With DLX Intelligence</h3><ul><li>One search across covered areas</li><li>Each project in plain English</li><li>Filtered to your trade</li><li>Alerts when new projects appear</li><li>Saved projects, notes and follow-up stages</li></ul></div></div>
<p class="center">${primary()}</p></div></section>
<section class="section" id="how"><div class="wrap"><h2 class="center">Three steps to your next lead</h2><div class="steps">
<div class="step"><b>1</b><h3>Choose your trade</h3><p>Tap what you do. It takes a few seconds.</p><img src="/img/shot-finder.webp" alt="Screenshot of the trade selection screen" width="600" height="450" loading="lazy"></div>
<div class="step"><b>2</b><h3>Discover developments</h3><p>See projects near you and why each one matches.</p><img src="/img/shot-results.webp" alt="Screenshot of search results" width="600" height="450" loading="lazy"></div>
<div class="step"><b>3</b><h3>Go after the work</h3><p>Check the source, save it, and track your follow-up.</p><img src="/img/shot-project.webp" alt="Screenshot of a project page" width="600" height="450" loading="lazy"></div></div>
<p class="center">${primary('Try it free')}</p></div></section>
${offerSection(c, { area, trade, areas: covered }, camp?.offer, thin)}
<section class="section section-grey"><div class="wrap"><h2 class="center">Check it before you trust it</h2><div class="proof">
<div class="panel"><h3>Sourced, not scraped guesswork</h3><p>Council planning data and brownfield registers, reused under the Open Government Licence.</p><a href="/data-sources">See our sources</a></div>
<div class="panel"><h3>Dated on every project</h3><p>${cov.checked ? h`Latest check: <strong>${ukDate(cov.checked)}</strong>. ` : ''}We label older records instead of passing them off as new.</p><a href="/reports/nottingham">Open a free sample report</a></div>
<div class="panel"><h3>A real UK company</h3><p class="fine">${BRAND.legal}</p><a href="/contact">Contact us</a></div></div>
${c.cfg.demoVideo ? h`<video class="shot" controls preload="none" poster="/img/shot-results.webp" src="${c.cfg.demoVideo}"></video>` : ''}</div></section>
${faqSection(c, cov)}
<section class="section final"><div class="wrap"><h2>What could be getting built near you?</h2>${primary('Find projects for free', 'btn-dark')}
<div class="panel"><h3>Get local projects by email</h3>${signupForm(c, { area, trade })}</div></div></section>
${focused && !thin ? h`<div class="sticky-cta">${primary(cta, 'btn-block')}</div>` : ''}`);
}

// Two-step finder. Works without JavaScript; answers already in the URL are not asked again.
async function finder(c) {
  const p = c.url.searchParams;
  const trades = [...new Set([...p.getAll('t'), p.get('trade') || ''])].filter(t => Object.hasOwn(AUDIENCES, t)).slice(0, 4);
  const where = (p.get('where') || '').trim().slice(0, 40), area = pick(LOCATIONS, p.get('area'));
  const radius = [5, 10, 15, 25, 40].includes(Number(p.get('radius'))) ? Number(p.get('radius')) : c.cfg.radiusMiles;
  const change = p.get('change');
  const single = (await experiment(c, 'finder', 'guided')).value === 'single';
  const answered = trades.length && (where || area) && !change;
  if (answered) {
    await track(c, 'finder_complete', { trade: trades[0], area: area || outcodeOf(where) });
    const q = new URLSearchParams({ trade: trades[0] });
    if (trades.length > 1) q.set('also', trades.slice(1).join(','));
    if (where) { q.set('where', outcodeOf(where) || where); q.set('radius', radius); } else q.set('area', area);
    return redirect('/opportunities?' + q);
  }
  const step = single ? 0 : !trades.length || change === 'trade' ? 1 : 2;
  if (step !== 2) await track(c, 'finder_start', { trade: trades[0], area });
  const cov = await coverage(c.env);
  const covered = h`<p class="live"><i></i>Current projects today: ${cov.areas.join(', ') || 'none yet'}. More areas are on the way.</p>`;
  const hidden = (k, v) => v ? h`<input type="hidden" name="${k}" value="${v}">` : '';
  const place = h`<div class="field"><label for="where">Town or postcode</label><input id="where" name="where" value="${where || (area ? LOCATIONS[area].name : '')}" placeholder="e.g. NG7 or Nottingham" autocomplete="postal-code" maxlength="40" required></div>
<div class="field"><label for="radius">How far will you travel?</label><select id="radius" name="radius">${[5, 10, 15, 25, 40].map(n => h`<option value="${n}"${n === radius ? h` selected` : ''}>${n} miles</option>`)}</select></div>`;
  const body = step === 1 ? h`<div class="progress" aria-label="Step 1 of 2"><i class="on"></i><i></i></div><h1>What do you do?</h1><p class="lead">Pick one, or a few.</p>
<form method="get" action="/find">${hidden('where', where)}${hidden('area', area)}${where ? hidden('radius', radius) : ''}
<fieldset class="tiles"><legend class="skip">Your trades</legend>${TILES.map(([k, label]) => h`<label class="tile"><input type="checkbox" name="t" value="${k}"${trades.includes(k) ? h` checked` : ''}><span>${icon(k)}${label}</span></label>`)}</fieldset>
${covered}<div class="finder-actions"><button class="btn btn-lg" type="submit">Next</button></div>
<p class="fine">Nothing ticked? Choose “Other” to see everything.</p></form>`
    : step === 2 ? h`<div class="progress" aria-label="Step 2 of 2"><i class="on"></i><i class="on"></i></div><h1>Where do you work?</h1>${covered}
<form method="get" action="/find">${trades.map(t => hidden('t', t))}${place}<div class="finder-actions"><a class="btn btn-ghost" href="/find?${new URLSearchParams([...trades.map(t => ['t', t]), ['change', 'trade'], ...(where ? [['where', where], ['radius', radius]] : [])])}">Back</a><button class="btn btn-lg" type="submit">Show my projects</button></div><p class="fine">Free. No email or account needed.</p></form>`
      : h`<h1>Find projects near you</h1>${covered}<form method="get" action="/find"><div class="field"><label for="t">Your trade</label><select id="t" name="t">${TILES.map(([k, l]) => h`<option value="${k}"${trades[0] === k ? h` selected` : ''}>${l}</option>`)}</select></div>${place}<button class="btn btn-lg btn-block" type="submit">Show my projects</button></form>`;
  return page(c, { title: 'Find projects near you', path: '/find', focused: true, noindex: c.url.search !== '', styles, headers: campaignCookie(c) }, h`<section class="wrap narrow section">${body}</section>`);
}

async function pricing(c) {
  await track(c, 'pricing_view');
  const cov = await coverage(c.env);
  const f = { area: pick(LOCATIONS, c.url.searchParams.get('area')), trade: pick(AUDIENCES, c.url.searchParams.get('trade')), areas: cov.areas.join(', ') };
  return page(c, { title: 'Pricing', path: '/pricing', styles, scripts: ['/js/calc.js'], description: `DLX Intelligence Pro is ${price(c.cfg)} a month. Cancel online at any time.` },
    h`${offerSection(c, f)}<section class="section section-grey"><div class="wrap narrow"><h2>Free, with no card</h2><ul class="ticks"><li>Search and project examples</li><li>Area reports</li><li>Weekly email briefing</li></ul><p><a class="btn" href="/find">Find projects free</a> <a class="btn btn-ghost" href="/enterprise">Teams and enterprise</a></p></div></section>${faqSection(c, cov)}`);
}

export const routes = [
  ['GET', '/', c => landing(c, { path: '/' })],
  ['GET', '/discover', c => landing(c, { focused: true, path: '/discover', area: pick(LOCATIONS, c.url.searchParams.get('area')), trade: pick(AUDIENCES, c.url.searchParams.get('trade')) })],
  ['GET', '/find', finder],
  ['GET', '/pricing', pricing]
];
