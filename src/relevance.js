// The best public examples for a trade and area. Only publicView data may leave here.
// examples(env, {trade, area, limit}) -> { total, items: [{ id, href, title, place, statusKey, status, month,
//   image, level: 'direct'|'inferred'|'possible'|'uncertain', levelLabel, why, work: [] }] }
import { search, publicView } from './data.js';
import { AUDIENCES } from './taxonomy.js';
import { present } from './present.js';
import { imageFor, place } from './ui/card.js';

// Short trade word for headings and labels ("Roofing named", "Roofing projects").
export const NOUNS = { roofers: 'Roofing', builders: 'Building', contractors: 'Construction', suppliers: 'Materials', groundworks: 'Groundworks', electricians: 'Electrical', plumbers: 'Plumbing', 'windows-doors': 'Window and door', kitchens: 'Kitchen', scaffolding: 'Scaffolding', 'brick-aggregate': 'Brick and aggregate', services: 'Construction', developers: 'Development', architects: 'Design', land: 'Land' };

// Words that name a trade's work outright: [pattern, strength 1-3].
const general = [[/(?:single|two|double|three|first floor)[ -](?:storey )?(?:\w+ ){0,2}extensions?/, 3], [/(?:erection|construction) of [^,.;]{0,30}?\b(?:dwellinghouses?|dwellings?|houses?|flats|building|fire station|hub|ward|annexe)\b/, 3], [/(?:loft|garage) conversion|demolition|conversion of/, 2], [/extensions?\b|refurbishment|renovation/, 1]];
const DIRECT = {
  roofers: [[/dormers?(?: extension)?|re-?roof(?:ing)?|hip[- ]to[- ]gable|increase in ridge(?: height)?|roof (?:alterations|replacement|tiles|covering)|(?:replacement|new) (?:(?!and )\w+ ){0,3}roof(?! ?light| ?space| terrace)|replacement of (?:the |existing )*roof(?! ?light)|slate roof/, 3], [/loft conversion|roof ?lights?|change of (?:\w+ )?roof (?:pitch|design)|(?:pitched|gabled?(?: ended)?) roof|roof extension/, 2], [/flat roof|roof slopes?|\broof\b/, 1]],
  builders: [[/brickwork|repointing|chimney|masonry/, 3], ...general],
  contractors: general, services: general,
  suppliers: [[/external materials|roof tiles|brick\w*|cladding/, 3], [/(?:external |internal )?wall insulation|render(?:ing)?\b/, 2]],
  groundworks: [[/drainage|foundations|excavat\w+|hard ?standing|raise the ground|access road/, 3], [/demoli\w+|(?:new )?vehicular access|car park\w*|parking spaces|driveway/, 2], [/landscaping/, 1]],
  electricians: [[/solar(?: pv)?(?: panels)?|photovoltaic|\bpv\b|electric vehicle|\bev charg\w+|substation|battery energy storage|lighting columns|floodlight\w*|electrical/, 3], [/cctv|\banpr\b|cameras|heat pumps?/, 2]],
  plumbers: [[/heat pumps?|bathrooms?|wet ?room|shower room|\bwc\b|boiler|plumbing/, 3], [/air handling|ventilation|extraction|flue/, 2], [/drainage/, 1]],
  'windows-doors': [[/(?:(?:replacement|new)(?: \w+){0,3} )?(?:windows?|\bdoors?\b)|sash|casement|bi-?fold|fenestration|glaz\w+/, 3], [/roof ?lights?|shop ?front|roller shutter/, 2]],
  kitchens: [[/(?<!-)\bkitchens?\b(?! classroom| extr)/, 3], [/dining room/, 2]],
  scaffolding: [[/scaffold\w*/, 3]],
  'brick-aggregate': [[/brick\w*|masonry|repointing|aggregates?/, 3], [/hard ?standing|paving|chimney/, 2]],
  developers: [[/(?:\d+|two|three|four|five|six)(?: \w+){0,3} (?:dwellings|dwellinghouses|apartments|flats|houses|residential units)|redevelopment/, 3], [/change of use|erection of [^,.;]{0,20}(?:dwelling|house)/, 2]],
  architects: general,
  land: [[/redevelopment|outline planning|vacant/, 3], [/demolition of (?:the )?(?:existing )?(?:vacant )?buildings?|former [a-z' ]{0,25}site/, 2]]
};
// Wording to quote when the match is our inference.
const EVIDENCE = [/(?:\d+|two|three|four|five|six|new)(?: no\.?)?(?: \w+){0,3} (?:dwellinghouses|dwellings?|apartments|flats|houses)/, /(?:(?:single|two|double|three|first floor)[ -](?:storey )?)?(?:(?:side|rear|front|and) ){0,3}extensions?/, /(?:erection|construction) of [^,.;]{0,40}/, /(?:loft|garage) conversion|change of use|conversion of [^,.;]{0,30}|(?:external |internal )?wall insulation|[^,.;]{0,20}annexe/];

const STOP = /^(?:and|with|of|the|a|an|to|for|at|in|on|proposed|proposal|erection|construction|installation|followed|by|site|provide)\s+/i;
// The record's own words around a match: up to three describing words before it, never across punctuation.
function quote(text, re) {
  const m = re.exec(text.toLowerCase()); if (!m) return '';
  // A counted phrase ("30 apartments") already stands on its own.
  const before = /^(?:\d|two |three |four |five |six )/.test(m[0]) || m.index && /\w/.test(text[m.index - 1]) ? '' : /(?:[A-Za-z0-9'-]+ ){0,3}$/.exec(text.slice(0, m.index))[0];
  let out = (before + text.slice(m.index, m.index + m[0].length)).trim();
  while (STOP.test(out)) out = out.replace(STOP, '');
  if (out.length > 60) out = out.slice(0, 60).replace(/\s\S*$/, '') + '…';
  return out === out.toUpperCase() ? out.toLowerCase() : out;
}

const IDLE_REASON = { conditions: 'it only sends in details for an existing permission', variation: 'it is a change to an existing permission', certificate: 'it is a lawful use request, so there may be no new work', brownfield: 'it is a register entry, not a live project' };
function assess(row, trade) {
  const v = publicView(row), p = present(v), noun = NOUNS[trade] || 'Building', wanted = AUDIENCES[trade]?.trades || [];
  const text = String(v.summary || ''), clean = text.replace(/rooftop [^,.;]*|guard rails[^,.;]*/gi, '');
  const hits = [];
  for (const [re, strength] of DIRECT[trade] || general) {
    const q = quote(clean, re);
    if (q && !hits.some(x => x.q.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(x.q.toLowerCase()))) hits.push({ q, strength });
  }
  const high = /two|three|first floor|render|wall insulation/i.test(text) && p.work.length > 0;
  const inferred = trade === 'scaffolding' && high ? true : !wanted.length ? p.work.length > 0 : trade === 'kitchens' && p.homes > 0 || p.trades.some(t => wanted.includes(t.trade));
  const level = p.idle ? (hits.length ? 'possible' : 'uncertain') : hits.length ? 'direct' : inferred && p.work.length ? 'inferred' : inferred || p.trades.some(t => wanted.includes(t.trade)) ? 'possible' : 'uncertain';
  const quoted = hits.slice(0, 2).map(x => `“${x.q}”`).join(' and ');
  const seen = EVIDENCE.map(re => quote(text, re)).find(Boolean);
  const need = noun.toLowerCase() + ' work';
  const why = level === 'direct' ? `The description names ${quoted}.`
    : p.idle ? (quoted ? `It mentions ${quoted}, but ${IDLE_REASON[v.kind] || IDLE_REASON.variation}.` : `No clear ${need}: ${IDLE_REASON[v.kind] || IDLE_REASON.variation}.`)
      : !seen ? `The description does not name any ${need}.`
        : level === 'inferred' ? `“${seen}” usually involves ${need}, though the record does not name it.`
          : `“${seen}” might involve ${need}, but the record does not say.`;
  return { row, v, p, level, why, hits, noun };
}

const LABEL = { direct: 'named', inferred: 'likely', possible: 'possible', uncertain: 'unclear' };
const BASE = { direct: 1000, inferred: 600, possible: 250, uncertain: 0 };
const STATUS = { approved: 120, pending: 90, unknown: 0, refused: -900, withdrawn: -900 };
const BIG = ['suppliers', 'contractors', 'developers', 'land', 'services', 'brick-aggregate'];
const monthNo = v => { const [y, m] = String(v.month || '').split('-').map(Number); return y ? y * 12 + (m || 1) : 0; };
const sizeOf = (p, v) => p.homes >= 10 || /building|station|hub|ward|drive-through/i.test(p.headline) ? 'large' : p.homes >= 2 || v.kind === 'change-of-use' || /two-storey|extensions/i.test(p.headline) ? 'medium' : 'small';

// Orders raw search rows for a trade. The first `top` also differ in size and street where the choice is close.
export function rank(rows, trade = '', top = 3) {
  const found = rows.map(row => assess(row, trade));
  const newest = Math.max(0, ...found.map(a => monthNo(a.v)));
  for (const a of found) {
    a.score = BASE[a.level] + (a.hits[0]?.strength || 0) * 70 + Math.max(a.hits.length - 1, 0) * 15 + (STATUS[a.v.status] || 0) + (trade === 'architects' && a.v.status === 'pending' ? 120 : 0)
      + Math.max(-150, (monthNo(a.v) - newest) * 25) + Math.min(a.p.homes, 30) * (BIG.includes(trade) ? 6 : 1)
      + (a.v.location_label && a.v.location_label !== a.v.authority ? 20 : 0) + (a.p.work.length ? 40 : 0) - (a.p.retrospective ? 200 : 0);
    a.size = sizeOf(a.p, a.v);
  }
  found.sort((a, b) => b.score - a.score);
  const chosen = [];
  while (chosen.length < top && found.length) {
    let best = 0, high = -Infinity;
    found.forEach((a, i) => {
      const s = a.score - chosen.reduce((n, c) => n + (c.size === a.size ? 160 : 0) + (c.v.location_label === a.v.location_label || c.p.headline === a.p.headline ? 1000 : 0), 0);
      if (s > high) { best = i; high = s; }
    });
    chosen.push(...found.splice(best, 1));
  }
  return [...chosen, ...found];
}

export const item = (a, trade = '') => ({
  id: a.v.id, href: '/projects/' + a.v.id + (AUDIENCES[trade] ? '?trade=' + trade : ''), title: a.p.headline, place: place(a.v), statusKey: a.v.status, status: a.p.status, month: a.v.month || '',
  image: imageFor(a.v, trade), level: a.level, levelLabel: `${a.noun} ${LABEL[a.level]}`, why: a.why, work: a.p.work
});
// One project's match, for its own page.
export const match = (row, trade = '') => item(assess(row, trade), trade);

// Illustrative photos only, so a short list never shows the same one twice.
export const distinct = items => {
  const used = new Set(), spare = ['dormer', 'extension', 'housing', 'roof', 'conversion', 'newbuild', 'site', 'street'];
  return items.map(i => {
    const image = used.has(i.image) ? spare.find(k => !used.has(k)) || i.image : i.image;
    used.add(image);
    return { ...i, image };
  });
};

export async function examples(env, { trade = '', area = '', limit = 3 } = {}) {
  const found = await search(env, { trade, area, trades: AUDIENCES[trade]?.trades.length ? AUDIENCES[trade].trades : undefined, limit: 1 });
  return { total: found.total, items: distinct(rank(found.all, trade, limit).slice(0, limit).map(a => item(a, trade))) };
}
