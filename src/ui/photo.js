// Responsive illustrative photographs supplied by the owner (public/img/<name>-<width>.avif|webp).
import { h } from '../html.js';
const SETS = { housing: { widths: [480, 828, 1200], ratio: 1536 / 1024 }, tradesman: { widths: [480, 828], ratio: 1122 / 1402 }, dormer: { widths: [480, 828, 1200], ratio: 1536 / 1024 } };
export const PHOTOS = Object.keys(SETS);
export function photo(name, { alt = '', sizes = '(min-width: 900px) 560px, 100vw', eager = false, cls = '' } = {}) {
  const { widths, ratio } = SETS[name];
  const set = type => widths.map(w => `/img/${name}-${w}.${type} ${w}w`).join(', ');
  return h`<picture class="${cls}"><source type="image/avif" srcset="${set('avif')}" sizes="${sizes}"><img src="/img/${name}-828.webp" srcset="${set('webp')}" sizes="${sizes}" alt="${alt}" width="828" height="${Math.round(828 / ratio)}"${eager ? h` fetchpriority="high"` : h` loading="lazy"`} decoding="async"></picture>`;
}
