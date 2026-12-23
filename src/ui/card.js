// Customer-facing project cards. v is a publicView or memberView row, so nothing premium can appear for free viewers.
import { h } from '../html.js';
import { ukDate } from '../layout.js';
import { present } from '../present.js';
import { AUDIENCES, STATUSES } from '../taxonomy.js';
import { photo, PHOTOS } from './photo.js';

// The one place that turns an image key into a URL. Owner photographs come in widths; the rest are single files.
export const imgSrc = (key, width = 828) => PHOTOS.includes(key) ? `/img/${key}-${width}.webp` : `/img/${key}.webp`;
export const picture = (key, cls = 'pcard-media', lazy = true, over = '') => h`<figure class="${cls}">${PHOTOS.includes(key) ? photo(key, { alt: 'Illustrative image, not this site', eager: !lazy })
  : h`<img src="${imgSrc(key)}" alt="Illustrative image, not this site" width="800" height="500"${lazy ? h` loading="lazy"` : ''}>`}${over}<figcaption>Illustrative image</figcaption></figure>`;
export const badge = status => h`<span class="badge badge-${status}">${STATUSES[status] || STATUSES.unknown}</span>`;
// Cards show a short place name; the full location stays on the project page.
export const place = v => {
  const parts = String(v.address || v.location_label).trim().split(',').map(s => s.trim()).filter(s => s && s !== 'Nottingham City');
  let first = parts[0].replace(/^(land|site)( at| of| to)?( the)?( junction of| rear of| former)? /i, '');
  if (first.length > 46) first = first.slice(0, 46).replace(/\s\S*$/, '') + '…';
  return first.toLowerCase().includes(v.authority.toLowerCase()) ? first : `${first}, ${v.authority}`;
};
// Vary the illustrative photo so neighbouring cards of one type do not look identical.
const LOOKS = { newbuild: ['newbuild', 'street', 'site'], extension: ['extension', 'site'], conversion: ['conversion', 'street'], street: ['street', 'conversion'], site: ['site', 'extension'], roof: ['roof'] };
export const look = (key, id) => { const set = LOOKS[key] || [key]; return set[[...String(id)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % set.length]; };
// Dormer photo for roofing and loft work, housing for new homes, otherwise the general set.
export const imageFor = (v, trade = '', p = present(v)) => trade === 'roofers' || p.image === 'roof' || /dormer|loft conversion/i.test(v.summary || '') ? 'dormer' : p.image === 'newbuild' ? 'housing' : look(p.image, v.id);
export const monthOf = v => (v.month || v.decided || v.submitted || '').slice(0, 7);

// trade: an audience key (e.g. "roofers") or a trade name; matching trades are shown first.
export const projectCard = (v, { trade = '', image = '' } = {}) => {
  const p = present(v), wanted = AUDIENCES[trade]?.trades || [trade];
  const trades = [...p.trades].sort((a, b) => wanted.includes(b.trade) - wanted.includes(a.trade)).slice(0, 3);
  const month = monthOf(v);
  return h`<article class="pcard">${picture(image || imageFor(v, trade, p))}<div class="pcard-body">
<p class="pcard-tags">${badge(v.status)} ${v.current ? '' : h`<span class="badge">Older record</span>`}</p>
<h3 class="pcard-title"><a href="/projects/${v.id}">${p.headline}</a></h3>
<p class="pcard-meta">${place(v)}${month ? h` · ${ukDate(month)}` : ''}${v.miles != null ? h` · ${v.miles.toFixed(1)} miles` : ''}</p>
${p.summary ? h`<p>${p.summary}</p>` : ''}
${trades.length ? h`<p class="chips">${trades.map(t => h`<span class="chip${t.basis === 'likely' ? ' chip-likely' : ''}">${t.trade}${t.basis === 'likely' ? ' (likely)' : ''}</span> `)}</p>` : ''}
<p class="pcard-more"><a href="/projects/${v.id}">View project<span class="sr"> ${p.headline}</span></a></p></div></article>`;
};

// Premium preview: type, month and authority only. No link, headline or place detail.
export const lockedCard = v => h`<article class="pcard pcard-locked"><div class="pcard-body">
<p class="pcard-lock"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4"/></svg> <span>Members only</span></p>
<h3 class="pcard-title">${v.type_label}</h3><p class="pcard-meta">${v.authority} area${v.month ? h` · ${ukDate(v.month)}` : ''}</p></div></article>`;

// A row of cards never repeats a photograph.
export const projectCards = (rows, opts = {}) => {
  const used = new Set();
  return rows.map(v => {
    const p = present(v), first = imageFor(v, opts.trade, p);
    const wanted = [first, ...(LOOKS[p.image] || []), 'extension', 'conversion', 'newbuild', 'site', 'street', 'roof'];
    const image = PHOTOS.includes(first) && !used.has(first) ? first : wanted.find(k => !used.has(k)) || wanted[0];
    used.add(image); if (used.size >= 6) used.clear();
    return projectCard(v, { ...opts, image });
  });
};
