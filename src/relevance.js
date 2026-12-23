// CONTRACT (stub): the three best public examples for a trade and area. Only publicView data may leave here.
// examples(env, {trade, area, limit}) -> { total, items: [{ id, href, title, place, statusKey, status, month,
//   image, level: 'direct'|'inferred'|'possible'|'uncertain', levelLabel, why, work: [] }] }
import { search, publicView } from './data.js';
import { AUDIENCES } from './taxonomy.js';
import { present } from './present.js';
import { look, place } from './ui/card.js';

export async function examples(env, { trade = '', area = '', limit = 3 } = {}) {
  const found = await search(env, { trade, area, trades: AUDIENCES[trade]?.trades, limit });
  return {
    total: found.total,
    items: found.rows.map(publicView).map(v => { const p = present(v); return { id: v.id, href: '/projects/' + v.id, title: p.headline, place: place(v), statusKey: v.status, status: p.status, month: v.month || v.decided || '', image: look(p.image, v.id), level: 'inferred', levelLabel: 'Likely match', why: p.summary, work: p.work }; })
  };
}
