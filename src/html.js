// Auto-escaping HTML tagged template. Interpolated strings are always escaped; nest h`` for markup.
export class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const part = v => Array.isArray(v) ? v.map(part).join('') : v instanceof Html ? v.s : v === false || v == null ? '' : esc(v);
export const h = (strings, ...values) => new Html(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ''), ''));
export const raw = s => new Html(s);
