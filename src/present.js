// Turns a planning description into plain English. Rule-based and deterministic.
// Works only on the text in the view it is given: publicView().summary for free viewers, summary for members.
// headline/summary restate the description; work and 'likely' trades are our inference and must be labelled as such.

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUM = '(?:\\d+|' + Object.keys(WORDS).join('|') + ')';
const num = s => WORDS[s] || Number(s);

const normalise = s => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
  .replace(/\bstor(y|ies)\b/g, 'storey').replace(/\b(single|one)\s*(\/|or)\s*(two|double)\b/g, 'two')
  .replace(/\b(double|2)[ -]?storey/g, 'two storey').replace(/\b(single|two|three|four|first|ground)-(storey|floor)/g, '$1 $2')
  .replace(/\b(1|one)[ -]storey/g, 'single storey').replace(/wrap[ -]?around/g, 'wraparound').trim();

const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const plural = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

// New or converted dwellings stated as a count.
function homesIn(text) {
  const re = new RegExp(`\\b(${NUM})\\s*(?:\\.?\\s*no\\b\\.?|n°|number\\b|x\\b)?\\s*(?:(?:x\\s*)?${NUM}[ -]?(?:and ${NUM}[ -]?)?bed(?:room)?s?\\s+)?(?:(?:new|self[- ]contained|residential|student|accommodation|luxury|duplex|affordable|detached|semi[- ]detached|terraced)\\s+)*(dwellings?|dwellinghouses?|houses|apartments|flats|homes|studios|bungalows|residential units)\\b(?!\\s+(?:in multiple|to \\d))`, 'g');
  const cut = [...text.matchAll(/\b(?:into|to provide|to create|to form)\b/g)].at(-1);
  let found = cut ? [...text.slice(cut.index).matchAll(re)] : [];
  if (!found.length) found = [...text.matchAll(re)];
  const kinds = {};
  for (const m of found) {
    const noun = /flat|apartment/.test(m[2]) ? 'flat' : /house|bungalow/.test(m[2]) && !/dwelling/.test(m[2]) ? 'house' : /studio/.test(m[2]) ? 'studio flat' : 'home';
    kinds[noun] = (kinds[noun] || 0) + num(m[1]);
  }
  return { total: Object.values(kinds).reduce((a, b) => a + b, 0), label: list(Object.entries(kinds).map(([k, n]) => plural(n, k))) };
}

// "two storey side and single storey rear extension" -> [{storey:'two',side:'side'},{storey:'single',side:'rear'}]
function extensionsIn(text) {
  text = text.replace(/extensions? (?:of|to) (?:the )?(?:driveway|time)/g, '').replace(/dormers? extensions?/g, 'dormer').replace(/porch extension/g, 'porch');
  if (!/\bexten(sion|sions|d)\b/.test(text)) return null;
  const pairs = [], storeys = new Set(), sides = new Set();
  const clauses = text.split(/\b(?:extensions?)\b/);
  for (let i = 0; i < clauses.length - 1; i++) {
    const before = clauses[i].split(/\b(?:with|together|following|demolition of|demolish|removal of|to the existing)\b|[.;:]/).at(-1);
    const after = /^\s*(?:to|at) (?:the )?((?:front|side|rear)(?:(?:,| and|\/) ?(?:the )?(?:front|side|rear))*)/.exec(clauses[i + 1])?.[1] || '';
    let storey = '';
    for (const [token] of (before + ' ' + after).matchAll(/\b(single storey|two storey|three storey|first floor|ground floor|side|rear|front|wraparound|porch|dormer|roof)\b/g)) {
      if (/storey|floor/.test(token)) { storey = token === 'ground floor' ? '' : token.replace(' storey', '-storey').replace('first floor', 'first-floor'); if (storey) storeys.add(storey); }
      else if (/side|rear|front|wraparound/.test(token)) { sides.add(token); if (!pairs.some(p => p.side === token && p.storey === storey)) pairs.push({ storey, side: token }); }
    }
  }
  const tall = storeys.has('two-storey') || storeys.has('three-storey') || storeys.has('first-floor');
  const many = pairs.length > 1 || /\bextensions\b/.test(text);
  const noun = many ? 'extensions' : 'extension';
  const groups = new Map();
  for (const p of pairs) groups.set(p.storey, [...new Set([...(groups.get(p.storey) || []), p.side])]);
  const order = ['two-storey', 'three-storey', 'single-storey', 'first-floor'].filter(x => storeys.has(x));
  const simple = groups.size === 1 || groups.size === 2 && !groups.has('') && [...groups.values()].every(x => x.length === 1);
  let phrase;
  if (sides.has('wraparound') && storeys.size < 2) phrase = [order[0], 'wraparound', noun].filter(Boolean).join(' ');
  else if (simple) phrase = [...groups].map(([st, x]) => [st, list(x)].filter(Boolean).join(' ')).join(' and ') + ' ' + noun;
  else phrase = order.length ? list(order.slice(0, 2)) + ' ' + noun : sides.size ? list([...sides].slice(0, 3)) + ' ' + noun : noun === 'extension' ? 'building extension' : noun;
  return { phrase, tall, many, sides: [...sides] };
}

// What a change of use (or lawful use) is to, and from.
function useIn(text) {
  const turn = /\b(?:from|of)\b(.{0,120}?)\b(?:to|into|as)\b(.*)/.exec(text);
  const target = turn ? turn[2] : text, source = turn ? turn[1] : '';
  const people = t => [...t.matchAll(new RegExp(`\\b(${NUM})[ -]?(?:person|people|bed(?:room)?|residents?|occupiers?|occupants)\\b`, 'g'))].at(-1);
  const match = t => {
    if (/catering/.test(t)) return { noun: 'home-based catering business' };
    if (/children'?s? (?:care )?home|residential children|childrens? home/.test(t)) return { noun: "children's home" };
    if (/care home|residential care/.test(t)) return { noun: 'residential care home' };
    if (/supported living/.test(t)) return { noun: 'supported living home' };
    if (/\bhmos?\b|multiple occupation|multiple occupancy/.test(t)) return { noun: 'shared house (HMO)', hmo: true };
    if (/\bmot\b/.test(t)) return { noun: 'MOT test centre' };
    if (/take[- ]?away/.test(t)) return { noun: 'hot food takeaway' };
    if (/restaurant|hospitality venue/.test(t)) return { noun: 'restaurant' };
    if (/\bbar\b|entertainment venue|public house/.test(t) && !/former public house/.test(t)) return { noun: 'bar or entertainment venue' };
    if (/launderette|dry cleaner/.test(t)) return { noun: 'launderette' };
    if (/amusement|arcade/.test(t)) return { noun: 'amusement arcade' };
    if (/dog grooming/.test(t)) return { noun: 'dog grooming business' };
    if (/hotel/.test(t)) return { noun: 'hotel' };
    if (/short[- ]term|serviced accommodation/.test(t)) return { noun: 'short-stay accommodation' };
    if (/\bb8\b|storage/.test(t)) return { noun: 'storage use' };
    if (/retail|\bshop\b|class e\b/.test(t)) return { noun: 'shop or commercial unit' };
    if (/\bapartments\b|\bflats\b/.test(t)) return { noun: 'flats' };
    if (/residential (?:unit|use|accommodation)|dwelling|\bc3\b/.test(t)) return { noun: 'home' };
    return null;
  };
  const to = match(target) || match(text);
  if (!to || to.noun === 'home' && /dwelling|\bc3\b/.test(source)) return null;
  if (to.hmo) { const p = people(target) || people(text); if (p) to.noun = `${num(p[1])}-person shared house (HMO)`; }
  const from = /car ?(?:sales?|showroom)/.test(source) ? 'Car showroom' : /office/.test(source) ? 'Office' : /\bbank\b/.test(source) ? 'Former bank' : /retail|shop/.test(source) ? 'Shop' : /storage/.test(source) ? 'Storage unit' : /outbuilding/.test(source) ? 'Outbuilding' : /dwelling|\bc3\b|house(?! in multiple)/.test(source) && !/multiple occupation|hmo/.test(source) ? 'House' : '';
  return { to: to.noun, from };
}

// key, pattern, phrase (headline and sentence), weight, trades it mentions
const ITEMS = [
  ['drivethru', /drive[- ]?through/, 'drive-through café', 'new drive-through café', 90],
  ['fire', /new .{0,30}fire station/, 'fire station', 'new fire station', 92],
  ['hub', /community hub/, 'community hub', 'new community hub', 91],
  ['ward', /replacement .{0,30}ward|new .{0,20}ward\b/, 'hospital ward', 'replacement hospital ward', 91],
  ['school', /sen school|new school|school building/, 'school', 'school building works', 89],
  ['golf', /golf.{0,40}facility/, 'golf practice facility', 'new golf practice facility', 75],
  ['substation', /substation/, 'electricity substation', 'new electricity substation', 70],
  ['battery', /battery energy storage/, 'battery storage', 'battery energy storage system', 72],
  ['annexe', /\bannexe?\b/, 'annexe', 'residential annexe', 66],
  ['loft', /loft conversion|conversion of (?:the )?(?:loft|roof ?space)|hip[- ]to[- ]gable/, 'loft conversion', 'loft conversion', 62, 'Roofing'],
  ['dormer', /dormers?\b/, 'dormer', 'new dormer', 58, 'Roofing'],
  ['garageconv', /garage conversion|conversion of (?:the |existing )?(?:attached |integral )?garage|car ?port conversion|conversion of (?:existing )?car ?port/, 'garage conversion', 'garage conversion', 56],
  ['solar', /solar|photovoltaic|\bpv\b/, 'solar panels', 'solar panels', 54, 'Solar installation'],
  ['heatpump', /heat pumps?/, 'heat pumps', 'air source heat pumps', 53, 'HVAC'],
  ['insulation', /(?:external|internal) wall insulation|external insulation/, 'wall insulation', 'wall insulation', 52],
  ['roofworks', /new (?:\w+ ){0,3}roof(?!\s*light)|replacement (?:of )?(?:the |existing )?(?:\w+ )?roof(?!\s*light)|roof (?:tiles|alterations|design)|re-?roof|slate roof|increase in ridge/, 'roof works', 'roof works', 50, 'Roofing'],
  ['shopfront', /shop ?front/, 'shopfront', 'shopfront alterations', 48, 'Shopfitting'],
  ['windows', /(?:replacement|replace|new|installation) .{0,40}\bwindows?\b|windows? .{0,20}(?:replace|doors)|replacement of .{0,40}(?:sash|frames)|shutter doors|fenestration/, 'windows and doors', 'new or replacement windows and doors', 46, 'Windows and doors'],
  ['render', /\brender(?:ing)?\b/, 'render', 'new render', 40],
  ['garage', /(?:detached|new|replacement|enlarged)[^.,]{0,20}garage(?! conversion)|construction of (?:a )?(?:detached )?garage/, 'garage', 'new garage', 44],
  ['outbuilding', /(?:erection|construction|detached|proposed)[^.,]{0,40}outbuilding|outbuilding for/, 'outbuilding', 'new outbuilding', 38],
  ['porch', /porch/, 'porch', 'new porch', 34],
  ['canopy', /canopy/, 'canopy', 'canopy works', 30],
  ['deck', /decking|raised .{0,12}deck|timber deck/, 'decking', 'raised decking', 32],
  ['steel', /steel (?:frame|purlin|gutter)/, 'steelwork', 'steelwork repairs', 36, 'Structural steel'],
  ['mri', /\bmri\b/, 'MRI unit', 'new MRI unit', 68],
  ['plant', /plant (?:area|room|within|enclosure)|air handling|extraction (?:flue|hood)|install flue|installation of plant|air discharge/, 'building plant', 'ventilation or plant equipment', 37, 'HVAC'],
  ['carpark', /car park|parking spaces|hard ?standing|vehicular access|driveway(?! gate)/, 'parking', 'parking or driveway works', 28, 'Civil engineering'],
  ['cctv', /\banpr\b|cctv|cameras/, 'cameras', 'camera installation', 26, 'Security'],
  ['fence', /fenc(?:e|ing)|\bgates?\b|boundary wall/, 'fencing', 'fencing or gate works', 22, 'Fencing'],
  ['escape', /fire escape/, 'fire escape', 'new fire escape', 42, 'Structural steel'],
  ['stairs', /external staircase/, 'staircase', 'external staircase', 25],
  ['telecom', /antenna|telecommunications|street hub|broadband/, 'telecoms equipment', 'telecoms equipment', 24],
  ['signs', /signage|\bsigns?\b|advertisement/, 'signs', 'new signs', 14],
  ['lights', /lighting columns|floodlight/, 'lighting', 'external lighting', 23, 'Electrical installation'],
  ['containers', /containers?\b|\bcabin\b|open storage/, 'storage units', 'storage units or cabins', 27],
  ['landscaping', /landscap/, 'landscaping', 'landscaping', 12, 'Landscaping'],
  ['internal', /internal (?:alterations|reconfiguration|layouts?|fit[- ]?out|partition)/, 'internal alterations', 'internal alterations', 16]
];
// Words in the description that directly name a trade's work.
const NAMED = [
  [/\broof|dormer|slate|loft/, 'Roofing', 'roof, loft or dormer work'], [/\bwindows?\b|glazing|glazed|rooflight|patio doors|double doors/, 'Windows and doors', 'windows, doors or glazing'],
  [/solar|photovoltaic|\bpv\b/, 'Solar installation', 'solar panels'], [/heat pump|air handling|extraction|ventilation/, 'HVAC', 'heating or ventilation equipment'],
  [/demoli/, 'Demolition', 'demolition'], [/\bkitchen(?! classroom)/, 'Kitchens', 'a kitchen'], [/bathroom|wet ?room|shower|\bwc\b/, 'Bathrooms', 'bathroom or WC work'],
  [/landscap/, 'Landscaping', 'landscaping'], [/fenc(?:e|ing)|\bgates?\b/, 'Fencing', 'fencing or gates'], [/drainage/, 'Groundworks', 'drainage'],
  [/brick|masonry|pointing|chimney/, 'Bricklaying', 'brickwork or masonry'], [/steel/, 'Structural steel', 'steelwork'], [/security|cctv|\banpr\b/, 'Security', 'security equipment'],
  [/shop ?front|fit[- ]?out/, 'Shopfitting', 'a shopfront or fit-out'], [/lighting|floodlight|\bsubstation|\bev\b|electric vehicle/, 'Electrical installation', 'electrical equipment']
];
const CONDITION_TOPICS = [
  [/drainage|surface water/, 'drainage'], [/materials/, 'materials'], [/landscap/, 'landscaping'], [/windows/, 'windows'], [/contamination|remediation|verification report/, 'ground contamination checks'],
  [/construction (?:and environmental )?management|\bcemp\b|\bctmp\b/, 'construction management'], [/biodiversity|\bbats?\b|ecolog|arboricultural|gain plan|hmmp/, 'ecology and trees'],
  [/noise|sound insulation/, 'noise'], [/ventilation/, 'ventilation'], [/bin|cycle/, 'bin and cycle storage'], [/shop ?front/, 'shopfront'], [/access|highway|parking/, 'access and parking'],
  [/historic|schedule of works/, 'heritage recording'], [/sustainab|water efficiency/, 'sustainability']
];

const WORK = {
  build: ['Site clearance and foundations', 'Brickwork and structure', 'Roof construction', 'Windows and external doors', 'Electrics, plumbing and heating', 'Plastering and interior fit-out'],
  extension: ['Foundations', 'Walls and structure', 'Roof covering', 'Windows and doors', 'Electrics, plastering and finishes'],
  conversion: ['Internal alterations', 'Electrics and fire safety upgrades', 'Plumbing and heating', 'Kitchen or bathroom fitting', 'Decorating and flooring']
};
const LIKELY = {
  build: ['Groundworks', 'Bricklaying', 'Roofing', 'Scaffolding', 'Windows and doors', 'Electrical installation', 'Plumbing', 'Building materials'],
  extension: ['Groundworks', 'Bricklaying', 'Roofing', 'Electrical installation', 'Building materials'],
  conversion: ['Electrical installation', 'Plumbing', 'Bathrooms', 'Flooring']
};

export const PLAIN_STATUS = { pending: 'Waiting for a council decision', approved: 'Approved by the council', refused: 'Refused by the council', withdrawn: 'Withdrawn by the applicant', unknown: 'Decision not recorded' };

function read(v) {
  const original = String(v.summary || '');
  const text = normalise(original.replace(/an earlier application|planning (?:ref(?:erence)?\.?:?)/gi, ' '));
  const kind = v.kind || 'other';
  const conditions = kind === 'conditions' || /(?:discharge|comply with|approval (?:as required )?(?:of|by)) .{0,20}conditions? /.test(text) && kind !== 'variation';
  const variation = kind === 'variation' || /non[- ]material amendment|variation of condition/.test(text);
  const certificate = kind === 'certificate';
  const homes = homesIn(text);
  const oneHome = !homes.total && /\b(?:new(?: build)?|erection of|construction of|construct)\b(?: an?)?(?: \d[ -]bed(?:room)?)?(?: new)?(?: detached| semi-detached)?(?: build)? (?:dwelling|house|bungalow)(?:house)?\b(?! in multiple|hold)(?!.{0,4}extension)/.exec(text);
  const newHomes = !homes.total && /\b(?:erection|construction) of new (?:dwellings|houses)\b/.test(text);
  const changing = !conditions && !variation && (kind === 'change-of-use' || certificate || /change (?:of use|a \d)|convert|conversion of (?!.{0,30}(?:garage|loft|roof|car ?port))|use of .{0,60} as\b|subdivision/.test(text));
  const use = changing && (certificate || /change|use|convert|conversion|subdivision/.test(text)) ? useIn(text) : null;
  const ext = extensionsIn(text);
  const items = ITEMS.filter(([, re]) => re.test(text)).map(([key, , noun, phrase, weight, trade]) => ({ key, noun, phrase, weight, trade }));
  const has = k => items.some(i => i.key === k);
  if (ext) items.push({ key: 'extension', phrase: ext.phrase, weight: 80 });
  const converting = use && (!certificate) && !ext?.sides.length && (kind === 'change-of-use' || /change of use|convert|conversion/.test(text));
  if (homes.total) items.push({ key: 'homes', weight: 100, phrase: converting || /convert|conversion|change of use|subdivision/.test(text) ? `conversion into ${homes.label}` : homes.label.replace(/^(\d+) /, '$1 new ') });
  else if (oneHome) items.push({ key: 'homes', weight: 100, phrase: /detached/.test(oneHome[0]) ? 'new detached house' : 'new home' });
  else if (newHomes) items.push({ key: 'homes', weight: 100, phrase: 'new homes' });
  else if (use && (converting || kind === 'change-of-use')) items.push({ key: 'use', weight: 85, phrase: use.from ? `${use.from.toLowerCase()} to ${use.to}` : `change of use to ${/accommodation|storage use|flats/.test(use.to) ? '' : /^(?:[aeio]|8|11|MOT)/.test(use.to) ? 'an ' : 'a '}${use.to}` });
  const block = /(?:construction|erection) of (?:a |an )?(?:new )?(two|three|four|five|six) storey (?:\w+ )?building/.exec(text);
  if (block) items.push({ key: 'building', weight: 93, phrase: `new ${block[1]}-storey building` });
  if (/demoli/.test(text)) items.push({ key: 'demolition', weight: 18, phrase: /demoli\w+ (?:of )?(?:the |an? )?existing (?:attached |detached )?(?:garage|outbuilding|conservatory|shed|sunroom)|two sheds/.test(text) ? 'removal of an outbuilding, garage or similar' : 'demolition of existing buildings' });
  items.sort((a, b) => b.weight - a.weight);
  return { text, original, kind, conditions, variation, certificate, homes: homes.total || (oneHome ? 1 : newHomes ? 2 : 0), use, ext, items, has, retrospective: /retrospective|as[- ]built|retention of/.test(text), existing: /existing use|has been (?:continuous|an hmo)|use has|has continued/.test(text) };
}

function headlineFor(v, f) {
  const fallback = v.type_label || 'Planning application';
  if (v.kind === 'brownfield') return v.units ? `Brownfield site listed for about ${plural(v.units, 'home')}` : f.homes > 1 ? `Brownfield site with housing potential: ${plural(f.homes, 'home')}` : 'Brownfield site listed for possible housing';
  if (f.conditions) {
    const topics = CONDITION_TOPICS.filter(([re]) => re.test(f.text)).map(t => t[1]);
    return topics.length ? `Approved scheme: conditions on ${list(topics.slice(0, 2))}` : 'Approved scheme: planning condition details sent in';
  }
  const top = f.items.filter(i => i.key !== 'internal' && i.key !== 'landscaping');
  if (f.variation) {
    if (f.homes > 1) return `Change to an approved scheme for ${plural(f.homes, 'home')}`;
    return top.length ? `Change to an approved scheme: ${top[0].phrase.replace(/^new /, '')}` : 'Change to an approved scheme';
  }
  if (f.certificate) {
    if (/shared house/.test(f.use?.to || '')) return `Lawful use check: ${f.use.to}`;
    if (/home$/.test(f.use?.to || '') && f.use.to !== 'home') return `Lawful use check: ${f.use.to}`;
    if (/flats/.test(f.text)) return 'Lawful use check: flats';
    return top.length && top[0].key !== 'use' ? `Lawful development check: ${top[0].phrase.replace(/^new /, '')}` : 'Lawful development certificate';
  }
  if (!top.length) return f.items[0] ? cap(f.items[0].phrase) : v.kind === 'demolition' ? 'Demolition of existing buildings' : fallback;
  const first = top[0];
  // A large scheme speaks for itself; smaller jobs name up to two parts.
  if (['homes', 'building', 'drivethru', 'fire', 'hub', 'ward', 'school', 'golf'].includes(first.key)) return cap(first.phrase);
  if (first.key === 'demolition') return cap(first.phrase);
  const second = top.slice(1).find(i => i.key !== 'demolition' && i.weight >= 22 && !(first.key === 'loft' && i.key === 'roofworks'));
  if (!second) return cap(first.phrase);
  if (first.key === 'loft' && second.key === 'dormer') return 'Loft conversion with new dormer';
  return cap(`${first.phrase} and ${second.phrase}`);
}

function sentences(v, f, headline) {
  if (v.kind === 'brownfield') return 'This site is on a council register of previously developed land. An entry is not a live project.';
  if (f.conditions) return 'Planning permission already exists and the applicant has sent in details the council asked for. This can happen before or during work, but does not prove a start.';
  if (f.variation) return 'The applicant wants to change something in a scheme that was already permitted. The wider scheme may be further along than a new application.';
  if (f.certificate) return 'This asks the council to confirm that a use or building work is lawful.' + (f.existing ? ' It describes something already in place, so there may be no new work.' : ' It may or may not lead to building work.');
  // Only say what the headline has not already said.
  const said = headline.toLowerCase(), extra = f.items.map(i => i.phrase).filter(x => !said.includes(x.toLowerCase().replace(/^new /, ''))).slice(0, 3);
  const first = !f.items.length ? 'The description does not say clearly what building work is involved.' : extra.length ? `It also covers ${list(extra)}.` : '';
  return [first, f.retrospective ? 'It is partly or wholly retrospective, so some work may already be done.' : ''].filter(Boolean).join(' ');
}

function tradesFor(v, f, group) {
  const out = new Map();
  if (v.kind === 'brownfield' || f.certificate && f.existing) return [];
  for (const [re, trade, thing] of NAMED) if (re.test(f.text)) out.set(trade, { trade, basis: 'mentioned', why: `The description mentions ${thing}.` });
  const why = { build: 'A new building usually needs this trade.', extension: 'Building an extension usually involves this trade.', conversion: 'Converting a building often involves this trade.' };
  const likely = group ? [...LIKELY[group]] : [];
  if (group === 'extension' && f.ext?.tall) likely.push('Scaffolding');
  for (const trade of likely) if (!out.has(trade)) out.set(trade, { trade, basis: 'likely', why: why[group] });
  return [...out.values()];
}

export function present(v) {
  const f = read(v);
  const headline = headlineFor(v, f);
  const idle = v.kind === 'brownfield' || f.conditions || f.variation || f.certificate;
  const group = idle ? '' : f.items.some(i => i.key === 'homes' && !i.phrase.startsWith('conversion') || ['building', 'fire', 'hub', 'ward', 'drivethru'].includes(i.key)) ? 'build'
    : f.ext || f.has('annexe') ? 'extension' : f.items.some(i => i.key === 'use' || i.key === 'homes') || f.has('loft') || f.has('garageconv') ? 'conversion' : '';
  const work = group ? WORK[group] : idle ? [] : f.items.filter(i => i.key !== 'demolition').slice(0, 4).map(i => cap(i.phrase));
  const image = v.kind === 'brownfield' || f.conditions || v.kind === 'demolition' && !f.homes ? 'site'
    : group === 'build' ? 'newbuild' : group === 'conversion' || f.certificate && f.use ? 'conversion'
      : f.ext ? 'extension' : ['loft', 'dormer', 'roofworks', 'solar'].some(f.has) ? 'roof' : v.kind === 'new-build' ? 'newbuild' : v.kind === 'change-of-use' ? 'conversion' : 'street';
  const nextStep = v.kind === 'brownfield' ? 'Check the council register and planning search to see whether a current application exists for this site.'
    : v.status === 'refused' || v.status === 'withdrawn' ? 'Do not treat this as going ahead. Watch for a revised application on the same site.'
      : v.status === 'pending' ? 'Note it and check the council decision before making contact. It may be changed or refused.'
        : f.certificate ? 'Read the council record to see whether any physical work is involved before spending time on it.'
          : 'Check the council record to confirm the status and who is named, then make a short, relevant introduction. Do not email or text private householders without consent.';
  return {
    headline, summary: sentences(v, f, headline), idle: !!idle, homes: f.homes, work, trades: tradesFor(v, f, group), nextStep, image,
    status: PLAIN_STATUS[v.status] || PLAIN_STATUS.unknown, retrospective: f.retrospective
  };
}

// Commercial usefulness, higher first. Callers pass a row; only the public wording is used so order reveals nothing more.
const BASE = { 'new-build': 80, demolition: 55, 'change-of-use': 50, brownfield: 40, householder: 40, other: 35, listed: 30, conditions: 15, variation: 8, certificate: 4, minor: 0 };
export function score(p) {
  const f = read({ kind: p.kind, summary: p.public_summary ?? p.summary });
  let s = BASE[p.kind] ?? 30;
  const homes = Math.max(p.units || 0, f.homes);
  if (f.conditions) return s + (homes >= 5 || (f.text.match(/drainage|landscap|contamination|management|biodiversity|materials/g) || []).length >= 3 ? 25 : 0);
  if (!f.variation && !f.certificate) {
    if (homes) s = Math.max(s, 70) + Math.min(homes, 30);
    if (f.items.some(i => ['building', 'fire', 'hub', 'ward', 'drivethru', 'school'].includes(i.key))) s += 40;
    if (f.ext) s += f.ext.tall || f.ext.many ? 18 : 8;
    if (f.has('loft') || f.has('annexe')) s += 8;
    if (!f.items.some(i => i.weight >= 45)) s -= 15;
    if (f.retrospective) s -= 15;
  }
  if (p.status === 'refused' || p.status === 'withdrawn') s -= 40;
  if (p.current === 0) s -= 60;
  return s;
}
