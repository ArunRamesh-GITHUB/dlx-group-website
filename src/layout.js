import { h, raw } from './html.js';
import { send } from './http.js';
import { BRAND, selling } from './config.js';
import { STATUSES } from './taxonomy.js';

// Change this whenever a file in public/css or public/js changes, or visitors keep the cached copy.
export const ASSETS = '3';

export const ukDate = d => d ? new Date(d.length === 7 ? d + '-01' : d).toLocaleDateString('en-GB', d.length === 7 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unknown';
export const logo = () => h`<a class="logo" href="/"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#ff5c00"/><path d="M8 25V13l8-6 8 6v12h-5v-7h-6v7Z" fill="#101114"/></svg>DLX <span>Intelligence</span></a>`;

// opts: title, description, path (canonical), noindex, focused (no site navigation), status, scripts[], styles[], jsonld, image, headers
export function page(c, opts, body) {
  const site = c.env.SITE_URL || c.url.origin, canonical = site + (opts.path ?? c.url.pathname);
  const title = opts.title ? `${opts.title} | ${BRAND.name}` : BRAND.name;
  const noindex = opts.noindex || c.env.ENVIRONMENT !== 'production';
  const account = c.user ? '/dashboard' : '/login';
  const open = selling(c.env);
  const links = [['/#proof', 'Free examples'], ['/find', 'Search projects'], ['/trades', 'Subcontract work'], ...(open ? [['/pricing', 'Pricing']] : []), ['/reports', 'Area reports'], open ? ['/free', 'Free briefing'] : ['/priority', 'Join the email list']];
  const nav = h`<nav aria-label="Main">${opts.focused ? '' : links.slice(0, open ? 4 : 3).map(([u, t]) => h`<a class="nav-extra" href="${u}">${t}</a>`)}${open || c.user ? h`<a class="login" href="${account}">${c.user ? 'Dashboard' : 'Log in'}</a>` : ''}
<details class="menu"><summary aria-label="Menu"><span></span></summary><div>${links.map(([u, t]) => h`<a href="${u}">${t}</a>`)}</div></details></nav>`;
  const forced = c.env.ENVIRONMENT !== 'production' && c.previewState;
  const doc = h`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title><meta name="description" content="${opts.description || 'Planning and development intelligence for construction businesses in the East Midlands.'}">
<link rel="canonical" href="${canonical}">${noindex ? raw('<meta name="robots" content="noindex">') : ''}
<meta property="og:title" content="${opts.title || BRAND.name}"><meta property="og:description" content="${opts.description || ''}"><meta property="og:url" content="${canonical}"><meta property="og:type" content="website"><meta property="og:image" content="${site}${opts.image || '/og.png'}"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/css/site.css?v=${ASSETS}">${(opts.styles || []).map(s => h`<link rel="stylesheet" href="${s}?v=${ASSETS}">`)}
${opts.jsonld ? raw('<script type="application/ld+json">' + JSON.stringify(opts.jsonld).replace(/</g, '\\u003c') + '</script>') : ''}</head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">${logo()}${nav}</div></header>
${forced ? h`<p class="preview-flag">Preview: “${forced}” state · <a href="?state=off">Turn off</a></p>` : ''}
<main id="main">${body}</main>
<footer><div class="wrap">${logo()}<p><a href="/opportunities">Search projects</a><a href="/map">Map</a><a href="/trades">Subcontract work</a><a href="/reports">Area reports</a>${open ? h`<a href="/free">Free briefing</a><a href="/pricing">Pricing</a>` : h`<a href="/priority">Join the email list</a>`}${open || c.user ? h`<a href="${account}">Log in</a>` : ''}</p><p><a href="/about">About</a><a href="/data-sources">Data sources</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/cookies">Cookies</a>${open ? h`<a href="/refund-policy">Refunds and cancellation</a>` : ''}<a href="/contact">Contact</a></p>
<p class="fine">${BRAND.legal}</p><p class="fine">A planning record is not a confirmed contract, tender or start date. Photographs are illustrative.</p></div></footer>
<script src="/js/site.js?v=${ASSETS}" defer></script>${(opts.scripts || []).map(s => h`<script src="${s}?v=${ASSETS}" defer></script>`)}</body></html>`;
  return send(String(doc), { status: opts.status || 200, headers: opts.headers });
}

export const statusBadge = s => h`<span class="badge badge-${s}">${STATUSES[s]}</span>`;
// v must be a publicView or memberView row.
export const card = v => h`<article class="card"><div class="card-meta">${statusBadge(v.status)}<span>${v.type_label}</span></div>
<h3><a href="/projects/${v.id}">${v.title}</a></h3>
<p class="where">${v.location_label} · ${v.authority}${v.miles != null ? h` · ${v.miles.toFixed(1)} miles` : ''}</p>
<p>${(v.summary || '').slice(0, 180)}${(v.summary || '').length > 180 ? '…' : ''}</p>
<p class="fine">${v.decided || v.month ? h`${ukDate(v.decided || v.month)} · ` : ''}Checked ${ukDate(v.evidence_date)}</p></article>`;
export const message = (c, title, text, status = 200) => page(c, { title, noindex: true, status }, h`<section class="wrap narrow section"><h1>${title}</h1><p>${text}</p><p><a class="btn" href="/">Back to the start</a></p></section>`);
