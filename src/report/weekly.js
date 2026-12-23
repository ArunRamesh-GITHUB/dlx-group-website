// The weekly shortlist. reportPreview() is the compact phone-first block used on the landing page (needs /css/report.css).
// Project content comes only from examples() (publicView). The two week markers are bare flags from our own
// first-published date and status history; no old status, date or other record detail leaves here.
import { h } from '../html.js';
import { examples } from '../relevance.js';
import { all, one } from '../db.js';
import { AUDIENCES, LOCATIONS } from '../taxonomy.js';
import { ukDate } from '../layout.js';

const NEXT = { approved: 'Check the council record, then make a short introduction', pending: 'Watch for the council decision', refused: 'Watch for a revised application', withdrawn: 'Watch for a revised application' };
export const nextAction = i => NEXT[i.statusKey] || 'Check the council record first';
export const areaLabel = a => a === 'east-midlands' || !LOCATIONS[a] ? 'East Midlands' : LOCATIONS[a].name;
export const tradeLabel = t => AUDIENCES[t]?.plural || 'All trades';
export const reportPath = ({ area, trade }) => `/report/${LOCATIONS[area] ? area : 'east-midlands'}/${AUDIENCES[trade] ? trade : 'contractors'}`;

export async function weekly(env, { trade = '', area = '' } = {}) {
  const e = await examples(env, { trade, area, limit: 5 });
  const ids = e.items.map(i => i.id), marks = ids.map(() => '?'), since = new Date(Date.now() - 7 * 864e5).toISOString();
  let rows = [], changed = [], baseline = false;
  if (ids.length) {
    rows = await all(env, `SELECT id,first_published,attribution,licence,licence_url FROM projects WHERE id IN (${marks})`, ...ids);
    // Only a status change from the publisher counts. Editor re-publishing does not.
    changed = await all(env, `SELECT DISTINCT project_id FROM project_history WHERE at>? AND change LIKE 'Status changed %' AND project_id IN (${marks})`, since, ...ids);
    // "New" means nothing unless we were already publishing a week ago (otherwise the first import is all "new").
    baseline = !!await one(env, 'SELECT 1 x FROM projects WHERE first_published<=? LIMIT 1', since);
  }
  const fresh = new Set(baseline ? rows.filter(r => r.first_published > since).map(r => r.id) : []), moved = new Set(changed.map(r => r.project_id));
  const credits = [...new Map(rows.map(r => [r.attribution + r.licence, { attribution: r.attribution, licence: r.licence, url: r.licence_url }])).values()];
  return {
    date: new Date().toISOString().slice(0, 10), total: e.total, area, trade, credits,
    items: e.items.map(i => ({ ...i, marker: fresh.has(i.id) ? 'New this week' : moved.has(i.id) ? 'Status changed this week' : '' }))
  };
}

export const reportHead = data => h`<header class="rp-head"><p class="rp-kicker">Report date ${ukDate(data.date)}</p><p class="rp-scope"><strong>${tradeLabel(data.trade)}</strong> · ${areaLabel(data.area)}</p></header>`;
// full adds the reason and our reading of the potential work.
export const reportRow = (i, n, full = false) => {
  const work = full ? (i.work || []).filter(w => typeof w === 'string') : [];
  return h`<li class="rp-row"><span class="rp-rank">${n + 1}</span><div class="rp-body">
${i.marker ? h`<p class="rp-marker">${i.marker}</p>` : ''}<h3><a href="${i.href}">${i.title}</a></h3><p class="rp-place">${i.place}</p>
<p class="rp-tags"><span class="rp-tag">${i.status}</span> <span class="rp-tag rp-${i.level}">${i.levelLabel}</span></p>
${full && i.why ? h`<p>${i.why}</p>` : ''}${work.length ? h`<p class="rp-label">Possible work (our reading)</p><ul>${work.map(w => h`<li>${w}</li>`)}</ul>` : ''}
<p class="rp-next"><strong>Next:</strong> ${nextAction(i)}</p></div></li>`;
};
export const reportPreview = (c, data) => h`<div class="report">${reportHead(data)}
${data.items.length ? h`<ol class="rp-list">${data.items.slice(0, 3).map((i, n) => reportRow(i, n))}</ol>` : h`<p class="rp-empty">No current matches for this area and trade yet.</p>`}
<p class="rp-more"><a href="${reportPath(data)}">Open the full sample</a></p></div>`;
