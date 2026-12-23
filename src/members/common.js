// Shared helpers for checkout and the member area.
import { h } from '../html.js';
import { page } from '../layout.js';
import { LOCATIONS, AUDIENCES } from '../taxonomy.js';
import { outcodeOf } from '../data.js';

export const styles = ['/css/members.css'];
export const PREF_KEYS = ['area', 'outcode', 'trade', 'radius', 'project'];

// Keeps only recognised values, whatever the form or query string contained.
export function context(input) {
  const get = k => String((input instanceof URLSearchParams ? input.get(k) : input?.[k]) ?? '').trim();
  const out = {}, radius = Math.round(Number(get('radius')));
  if (Object.hasOwn(LOCATIONS, get('area'))) out.area = get('area');
  if (Object.hasOwn(AUDIENCES, get('trade'))) out.trade = get('trade');
  const code = outcodeOf(get('outcode')); if (code) out.outcode = code;
  if (radius >= 1 && radius <= 60) out.radius = radius;
  if (/^[a-z0-9-]{1,80}$/.test(get('project'))) out.project = get('project');
  return out;
}
export const query = ctx => new URLSearchParams(Object.entries(ctx).filter(([k]) => PREF_KEYS.includes(k))).toString();
export const hidden = values => Object.entries(values).map(([k, v]) => h`<input type="hidden" name="${k}" value="${v}">`);

const option = (value, label, current) => h`<option value="${value}"${String(value) === String(current ?? '') ? h` selected` : ''}>${label}</option>`;
export const select = (name, label, entries, current) => h`<div class="field"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${entries.map(([v, l]) => option(v, l, current))}</select></div>`;
export const prefFields = p => h`${select('trade', 'Your trade', [['', 'All construction work'], ...Object.entries(AUDIENCES).map(([k, a]) => [k, a.label])], p.trade)}
${select('area', 'Area', [['', 'All covered areas'], ...Object.entries(LOCATIONS).map(([k, l]) => [k, l.name])], p.area)}
<div class="field"><label for="f-outcode">Postcode district (optional, e.g. NG1)</label><input id="f-outcode" name="outcode" maxlength="8" value="${p.outcode || ''}"></div>
${select('radius', 'Radius from that district', [5, 10, 15, 25, 40, 60].map(n => [n, n + ' miles']), p.radius || 15)}`;

export const inApp = c => /FBAN|FBAV|Instagram|LinkedInApp|TikTok|musical_ly|Snapchat|Twitter|; wv\)/i.test(c.req.headers.get('User-Agent') || '');
export const browserAdvice = c => inApp(c) ? h`<p class="notice">You appear to be using a browser inside another app. Open this page in your usual browser (use the menu and choose "Open in browser") so that payment and sign-in work reliably.</p>` : '';

export const view = (c, title, body, opts = {}) => page(c, { title, noindex: true, styles, ...opts }, h`<section class="wrap section${opts.narrow ? ' narrow' : ''}">${body}</section>`);

const TABS = [['/dashboard', 'What is new'], ['/dashboard/saved', 'Saved'], ['/dashboard/alerts', 'Alerts'], ['/dashboard/reports', 'Reports'], ['/dashboard/settings', 'Settings'], ['/account/billing', 'Billing']];
export const dash = (c, title, body) => view(c, title, h`<nav class="tabs" aria-label="Member area">${TABS.map(([href, label]) => h`<a href="${href}"${c.url.pathname === href ? h` aria-current="page"` : ''}>${label}</a>`)}<form method="post" action="/logout"><button class="btn btn-ghost btn-small">Log out</button></form></nav><h1>${title}</h1>${body}`);
