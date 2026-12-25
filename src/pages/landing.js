// Sales landing page, guided finder and pricing. Project data only through publicView.
import { h } from '../html.js';
import { page, ukDate } from '../layout.js';
import { send, redirect, setCookie } from '../http.js';
import { outcodeOf, project, publicView } from '../data.js';
import { AUDIENCES, LOCATIONS } from '../taxonomy.js';
import { price, selling } from '../config.js';
import { all } from '../db.js';
import { track, attribution } from '../track.js';
import { experiment, campaignFor } from '../experiments.js';
import { present } from '../present.js';
import { sales } from '../sales.js';
import { examples } from '../relevance.js';
import { weekly, reportPreview } from '../report/weekly.js';
import { photo } from '../ui/photo.js';
import { signupForm } from '../ui/signup.js';
import { icon } from '../ui/icons.js';

export const TILES = [['builders', 'Builder'], ['roofers', 'Roofer'], ['electricians', 'Electrician'], ['plumbers', 'Plumber'], ['groundworks', 'Groundworks'], ['windows-doors', 'Windows and doors'], ['suppliers', 'Material supplier'], ['contractors', 'Other']];
// The trades offered on the free-example switcher, with the word used in sentences.
const SWITCH = [['roofers', 'Roofing', 'roofing'], ['builders', 'Building', 'building'], ['groundworks', 'Groundworks', 'groundworks'], ['electricians', 'Electrical', 'electrical'], ['suppliers', 'Suppliers', 'supply'], ['plumbers', 'Plumbing', 'plumbing'], ['windows-doors', 'Windows', 'window and door']];
const word = trade => SWITCH.find(t => t[0] === trade)?.[2] || '';
const HEADS = {
  inbox: ['New local building projects.', 'Straight to your inbox.'],
  matched: ['New local building projects.', 'Matched to your trade.'],
  before: ['Find your next job', 'before building work begins.'],
  weekly: ['Get local construction', 'opportunities every week.']
};
const WHY = { roofers: 'roof alterations, extensions and new construction', builders: 'extensions, conversions and new homes', electricians: 'conversions, extensions and new homes', groundworks: 'new homes, extensions and site works', suppliers: 'new homes, extensions and conversions' };
const pick = (o, k) => Object.hasOwn(o, k || '') ? k : '';
const styles = ['/css/landing.css', '/css/report.css', '/css/signup.css'];
const src = key => key === 'dormer' || key === 'housing' ? `/img/${key}-480.webp` : `/img/${key}.webp`;

// Areas that hold current records, with the newest check date. This is the live coverage line.
export async function coverage(env) {
  const rows = await all(env, "SELECT authority, COUNT(*) n, MAX(verified_at) checked FROM projects WHERE state='published' AND commercial_reuse=1 AND current=1 AND kind<>'minor' GROUP BY authority ORDER BY n DESC");
  return { areas: rows.map(r => r.authority), total: rows.reduce((s, r) => s + r.n, 0), checked: rows.reduce((m, r) => r.checked > m ? r.checked : m, '').slice(0, 10) };
}
const campaignCookie = c => {
  if (!c.url.searchParams.get('utm_source')) return {};
  const a = attribution(c);
  return { 'Set-Cookie': setCookie(c.env, 'dlx_c', [a.source, a.medium, a.campaign].map(v => v || '').join('|'), 86400 * 7) };
};
const arrow = h` <span aria-hidden="true">→</span>`;
const buy = (s, label, name, cls = '') => h`<a class="btn btn-lg btn-block ${cls}" href="${s.href}" data-cta="${name}">${label}${arrow}</a>`;

const FAQ = (c, cov, s) => selling(c.env) ? PAID_FAQ(c, cov, s) : [
  ['What exactly will I receive?', 'Join the list with your email address and we will send DLX Intelligence news, including local building projects. It is free.'],
  ...PAID_FAQ(c, cov, s).slice(1, 5)
];
const PAID_FAQ = (c, cov, s) => [
  ['What exactly will I receive?', `A ranked list of planning projects for your trade, each in plain English with the reason it matches, its status and what to check next. Pro adds the site address, council reference and source link where available, the map, saved projects and CSV export${s.weekly ? ', plus a weekly email of new matches' : ''}.`],
  ['Which areas are covered?', `Current projects: ${cov.areas.join(', ') || 'none yet'}. Elsewhere in Derbyshire and Nottinghamshire we only hold older records, and we do not sell those as new.`],
  ['How often is information updated?', `We refresh from council open data. The latest check was ${cov.checked ? ukDate(cov.checked) : 'not yet recorded'}, and every project shows its own date.`],
  ['Are these confirmed jobs?', 'No. A planning application shows work that is proposed or approved. It is not a tender, a contract or a start date.'],
  ['How do I pursue a project?', 'Check the council record, see who is named, then make a short, relevant approach. Do not email or text householders without their consent.'],
  ['How do I cancel?', 'Online from your account, at any time. You keep access to the end of the month you have paid for.']
];
const MORE = c => !selling(c.env) ? [
  ['Is it free to search?', 'Yes. Search, see examples and open sample shortlists without an account or card.'],
  ['Does it work on my phone?', 'Yes. It is built for phones first and needs no app.']
] : [
  ['Is it free to search?', 'Yes. Search, see examples and open sample shortlists without an account or card.'],
  ['Is this public information?', 'Yes. You pay for the time saved: collected, put in plain English, ranked for your trade.'],
  ['Does it work on my phone?', 'Yes. It is built for phones first and needs no app.'],
  ['Can I download the data?', `Pro includes CSV export, up to ${c.cfg.exportRowsPerMonth.toLocaleString('en-GB')} rows a month.`]
];
const faqList = rows => rows.map(([q, a]) => h`<details><summary>${q}</summary><p>${a}</p></details>`);
const faqs = (c, cov, s) => h`<div class="faq">${faqList(FAQ(c, cov, s))}<details class="more"><summary>More questions</summary><div>${faqList(MORE(c))}</div></details></div>`;

export function offerSection(c, s, offerLine) {
  if (!selling(c.env)) return '';
  const benefits = ['Projects ranked for your trade', 'Full site details and council links where available', ...(s.weekly ? ['Weekly email of new matches'] : []), 'Interactive project map', 'Saved projects, notes and CSV export'];
  return h`<section class="section" id="pricing"><div class="wrap offer">
<div class="offer-head"><h2>Let us do <mark>the searching.</mark></h2><p class="lead">${offerLine || 'Stop checking council websites in the evenings. Open one ranked list for your trade.'}</p>
<details class="calc"><summary>Is it worth it for me?</summary><div data-calc="${c.cfg.plan.pricePence}"><label for="profit">Profit from one extra job (£)</label><input id="profit" type="number" inputmode="numeric" min="0" step="50" value="500"><output for="profit" aria-live="polite">${Math.floor(50000 / c.cfg.plan.pricePence)} months of Pro</output><p class="fine">Shows subscription cost only. It does not predict or guarantee that you will win work.</p></div></details></div>
<div class="plan"><h3>${c.cfg.plan.name}</h3><p class="price">${price(c.cfg)} <small>/ month</small></p><p class="day">About ${Math.round(c.cfg.plan.pricePence * 12 / 365)}p a day</p>
<ul class="ticks">${benefits.map(b => h`<li>${b}</li>`)}</ul>
${buy(s, s.offer, 'offer-buy', 'btn-dark')}
<p class="plan-note">${s.note}</p><p class="plan-note"><a href="/refund-policy">Cancellation and refunds</a> · Not VAT registered</p></div></div></section>`;
}

// The free proof: one full project, two compact rows.
const exampleBlock = (e, trade) => {
  if (!e.items.length) return h`<p class="notice">No current ${word(trade)} matches here yet.</p>`;
  const [top, ...rest] = e.items;
  return h`<div class="ex"><article class="ex-main"><figure><img src="${src(top.image)}" alt="Illustrative image, not this site" width="480" height="320" loading="lazy" decoding="async"><span class="ex-status">${top.statusKey === 'approved' ? '✓ ' : ''}${top.status}</span><figcaption>Illustrative image</figcaption></figure>
<div class="ex-body"><h3>${top.title}</h3><p class="pin">${top.place}</p><p class="why"><b>Why it matches</b>${top.why}</p><a class="more-link" href="${top.href}" data-cta="hero-preview">View planning details<span aria-hidden="true"> ↗</span></a></div></article>
${rest.length ? h`<div class="ex-rows">${rest.map(i => h`<a class="ex-row" href="${i.href}"><img src="${src(i.image)}" alt="" width="96" height="72" loading="lazy" decoding="async"><span><strong>${i.title}</strong><small>${i.levelLabel}</small></span><em aria-hidden="true">›</em></a>`)}</div>` : ''}</div>`;
};

async function examplesFragment(c) {
  const trade = pick(AUDIENCES, c.url.searchParams.get('trade')) || 'roofers', area = pick(LOCATIONS, c.url.searchParams.get('area'));
  await track(c, 'sample_view', { trade, area });
  return send(String(exampleBlock(await examples(c.env, { trade, area, limit: 3 }), trade)), { headers: { 'X-Robots-Tag': 'noindex' } });
}

export async function landing(c, { area = '', trade = '', focused = false, path }) {
  const camp = await campaignFor(c);
  const a = AUDIENCES[trade], loc = LOCATIONS[area], cov = await coverage(c.env);
  const where = loc && area !== 'east-midlands' ? loc.name : '';
  const shown = trade && word(trade) ? trade : 'roofers';
  let proof = await examples(c.env, { trade: shown, area, limit: 3 });
  const matching = area || trade ? proof.total : cov.total;
  const s = sales(c, { current: matching, area, trade });
  if (!proof.total && !loc) proof = await examples(c.env, { trade: shown, limit: 3 });
  if (camp?.featured) {
    const p = await project(c.env, camp.featured);
    if (p && p.state === 'published') {
      const v = publicView(p), d = present(v);
      proof.items = [{ id: v.id, href: '/projects/' + v.id, title: d.headline, place: v.location_label, statusKey: v.status, status: d.status, image: trade === 'roofers' ? 'dormer' : 'housing', levelLabel: 'Featured', why: d.summary }, ...proof.items.filter(i => i.id !== v.id)].slice(0, 3);
    }
  }
  const expanding = s.state === 'unsupported' && !!where;
  const town = where || cov.areas[0] || 'your area';

  const primaryChoice = (await experiment(c, 'primary', 'purchase')).value;
  let head = (await experiment(c, 'headline', 'inbox')).value;
  if (!HEADS[head]) head = 'inbox';
  if (!s.weekly && head === 'inbox') head = 'matched';
  if (!s.weekly && head === 'weekly') head = 'before';
  const sticky = (await experiment(c, 'sticky', 'on')).value !== 'off';
  const proofStyle = (await experiment(c, 'proof', 'project')).value;

  const tradeHead = word(trade) ? [`Upcoming ${word(trade)} projects`, `in ${town}.`] : null;
  const [h1a, h1b] = camp?.headline ? [camp.headline, ''] : tradeHead || (where ? [`New building projects in ${where}.`, HEADS[head][1]] : HEADS[head]);
  const lead = expanding ? `We’re expanding into ${where}. Get told when we have current projects there.`
    : tradeHead ? `See developments involving ${WHY[trade] || 'building work'}, organised for your trade.`
      : s.weekly ? 'Get a weekly shortlist of planning applications matched to your trade.' : 'Planning applications in plain English, ranked for your trade.';
  const heroCta = s.state === 'live' && word(trade) ? `Get ${word(trade)} intelligence — ${s.monthly}` : s.cta;
  const freeLabel = word(trade) ? `See 3 free ${word(trade)} projects` : 'See 3 free projects';
  const top = proof.items[0];
  // The sample report is for one covered town, not the whole region.
  const reportArea = area || Object.keys(LOCATIONS).find(k => LOCATIONS[k].name === cov.areas[0]) || '';
  const report = expanding ? null : await weekly(c.env, { trade: shown, area: reportArea });
  await track(c, 'landing_view', { trade, area, value: matching });

  return page(c, {
    path, focused, styles, scripts: ['/js/calc.js', '/js/track.js'],
    title: tradeHead || where ? `${h1a} ${h1b}`.replace(/\.$/, '') : 'New local building projects for trades',
    description: `Upcoming construction projects in ${town}, matched to your trade. See 3 free.`,
    noindex: (!!where || !!a) && s.state === 'unsupported' && path !== '/' && path !== '/discover', headers: campaignCookie(c)
  }, h`<section class="hero"><div class="wrap hero-grid">
<div class="hero-copy">
<p class="pin hero-pin">${town} · For ${a ? a.plural.toLowerCase() : 'trades'}${focused && where ? h` · <a href="/find?change=area&t=${trade}">Change area</a>` : ''}</p>
<h1>${h1a}${h1b ? h` <mark>${h1b}</mark>` : ''}</h1>
<p class="lead">${lead}</p>
${primaryChoice === 'preview' && !expanding
      ? h`<a class="btn btn-lg btn-block" href="#proof" data-cta="hero-preview">${freeLabel}${arrow}</a><a class="text-cta" href="${s.href}" data-cta="hero-buy">${heroCta}</a>`
      : h`${buy(s, heroCta, 'hero-buy')}<a class="text-cta" href="#proof" data-cta="hero-preview">${freeLabel}</a>`}
<p class="reassure">${s.note}</p>
<ul class="benefits"><li>Matched to your trade</li><li>Ranked by relevance</li><li>${s.weekly ? 'New projects every week' : 'Dated on every project'}</li></ul>
${cov.total ? h`<p class="live"><i></i>Current projects: ${cov.areas.join(', ')} only · checked ${ukDate(cov.checked)}</p>` : ''}
</div>
<div class="hero-art">${proofStyle === 'map' ? h`<img class="hero-map" src="/img/map.webp" alt="Map of current planning records around Nottingham" width="800" height="500">`
      : photo(trade === 'roofers' ? 'dormer' : 'housing', { alt: 'Illustrative photograph of building work', eager: true, cls: 'hero-photo' })}
<span class="illus">Illustrative image</span>
${top ? h`<a class="alert-card" href="${top.href}"><span class="bell" aria-hidden="true"></span><span><strong>Latest ${word(shown)} match</strong><small>${top.title} · ${top.place}</small></span></a>` : ''}</div>
</div></section>

<section class="section section-grey" id="proof"><div class="wrap">
<h2>Here’s what <mark>you’ll get.</mark></h2>
<nav class="switch" aria-label="Choose a trade">${SWITCH.map(([k, label]) => h`<a href="/discover?trade=${k}${area ? '&area=' + area : ''}#proof" data-trade="${k}" data-area="${area}"${k === shown ? h` aria-current="true"` : ''}>${label}</a>`)}</nav>
<div id="examples" aria-live="polite">${exampleBlock(proof, shown)}</div>
<div class="after-proof">${buy(s, s.unlock, 'proof-buy')}<a class="text-cta" href="/opportunities?trade=${shown}${area ? '&area=' + area : ''}">See all ${proof.total} ${word(shown)} matches free</a></div>
</div></section>

${report ? h`<section class="section" id="shortlist"><div class="wrap weekly">
<div class="weekly-copy"><h2>Your local shortlist${s.weekly ? h`, <mark>delivered every week.</mark>` : h` <mark>for your trade.</mark>`}</h2>
<div class="weekly-art">${photo('tradesman', { alt: 'Illustrative photograph of a tradesperson checking a phone', sizes: '(min-width: 900px) 420px, 100vw' })}<span class="illus">Illustrative image</span>
${top ? h`<a class="alert-card" href="${top.href}"><span class="bell" aria-hidden="true"></span><span><strong>Project alert example</strong><small>${top.title} · ${top.place}</small></span></a>` : ''}</div></div>
<div>${reportPreview(c, report)}</div></div></section>` : ''}

${offerSection(c, s, camp?.offer)}

<section class="section section-grey" id="faq"><div class="wrap narrow"><h2>Questions</h2>${faqs(c, cov, s)}
<div class="final"><h2>What could be getting built near you?</h2>${buy(s, s.cta, 'final-buy')}
${selling(c.env) ? h`<details class="briefing"><summary>Not ready? Get free projects by email</summary>${signupForm(c, { area, trade })}</details>` : signupForm(c, { area, trade })}</div></div></section>
${sticky && s.state !== 'member' ? h`<div class="stickybar" data-sticky><a class="btn btn-lg btn-block" href="${s.href}" data-cta="sticky">${s.unlock}${arrow}</a></div>` : ''}`);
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
  if (!selling(c.env)) return redirect('/priority' + c.url.search);
  await track(c, 'pricing_view');
  const cov = await coverage(c.env);
  const area = pick(LOCATIONS, c.url.searchParams.get('area')), trade = pick(AUDIENCES, c.url.searchParams.get('trade'));
  const s = sales(c, { area, trade });
  return page(c, { title: 'Pricing', path: '/pricing', styles, scripts: ['/js/calc.js'], description: `DLX Intelligence Pro is ${price(c.cfg)} a month. Cancel online at any time.` },
    h`${offerSection(c, s)}<section class="section section-grey"><div class="wrap narrow"><h2>Questions</h2>${faqs(c, cov, s)}<p class="final"><a class="text-cta" href="/find">Or search free first</a><a class="text-cta" href="/enterprise">Teams and enterprise</a></p></div></section>`);
}

export const routes = [
  ['GET', '/', c => landing(c, { path: '/' })],
  ['GET', '/discover', c => landing(c, { focused: true, path: '/discover', area: pick(LOCATIONS, c.url.searchParams.get('area')), trade: pick(AUDIENCES, c.url.searchParams.get('trade')) })],
  ['GET', '/examples', examplesFragment],
  ['GET', '/find', finder],
  ['GET', '/pricing', pricing]
];
