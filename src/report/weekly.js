// CONTRACT (stub): the weekly shortlist. reportPreview() is the compact phone-first block used on the landing page.
import { h } from '../html.js';
import { examples } from '../relevance.js';

export async function weekly(env, { trade = '', area = '' } = {}) {
  const e = await examples(env, { trade, area, limit: 5 });
  return { date: new Date().toISOString().slice(0, 10), total: e.total, items: e.items };
}
export const reportPreview = (c, data) => h`<div class="report"><ol>${data.items.slice(0, 3).map(i => h`<li><a href="${i.href}">${i.title}</a> · ${i.place}</li>`)}</ol></div>`;
