// Audiences and areas. Trade names match the BIG DLX scoring list in rules.js.
const all = ['Demolition', 'Groundworks', 'Scaffolding', 'Roofing', 'Bricklaying', 'Structural steel', 'Electrical installation', 'Plumbing', 'HVAC', 'Solar installation', 'Windows and doors', 'Kitchens', 'Bathrooms', 'Flooring', 'Landscaping', 'Fencing', 'Commercial cleaning', 'Security', 'Civil engineering', 'Shopfitting', 'Building materials', 'Plant hire'];
export const TRADES = all;
const a = (label, plural, trades, noun, headline) => ({ label, plural, trades, noun, headline });
export const AUDIENCES = {
  roofers: a('Roofing contractor', 'Roofers', ['Roofing'], 'roofing', 'Find upcoming roofing opportunities'),
  builders: a('Builder', 'Builders', ['Bricklaying', 'Groundworks', 'Roofing'], 'building work', 'Find upcoming building work'),
  contractors: a('General contractor', 'General contractors', [], 'construction work', 'Find upcoming construction work'),
  suppliers: a('Building material supplier', 'Material suppliers', ['Building materials'], 'building materials', 'Discover local developments that could require your building materials'),
  groundworks: a('Groundworks contractor', 'Groundworks contractors', ['Groundworks', 'Civil engineering', 'Demolition'], 'groundworks', 'Find sites that may need groundworks'),
  electricians: a('Electrician', 'Electricians', ['Electrical installation', 'Solar installation'], 'electrical work', 'Find developments that may need electrical work'),
  plumbers: a('Plumber', 'Plumbers', ['Plumbing', 'HVAC', 'Bathrooms'], 'plumbing and heating work', 'Find developments that may need plumbing and heating'),
  'windows-doors': a('Window and door supplier', 'Window and door suppliers', ['Windows and doors'], 'windows and doors', 'Find projects that may need windows and doors'),
  kitchens: a('Kitchen supplier', 'Kitchen suppliers', ['Kitchens'], 'kitchens', 'Find projects that may need new kitchens'),
  scaffolding: a('Scaffolding company', 'Scaffolders', ['Scaffolding'], 'scaffolding', 'Find projects that may need scaffolding'),
  'brick-aggregate': a('Brick and aggregate supplier', 'Brick and aggregate suppliers', ['Building materials', 'Bricklaying'], 'brick and aggregate supply', 'Find developments that may need brick and aggregates'),
  services: a('Construction service provider', 'Construction service providers', [], 'construction services', 'Find developments that may need your services'),
  developers: a('Property developer', 'Property developers', [], 'development activity', 'See what is being proposed and approved'),
  architects: a('Architect', 'Architects', [], 'design opportunities', 'See new development proposals'),
  land: a('Land acquisition professional', 'Land professionals', [], 'land and sites', 'Find sites and register entries worth a closer look')
};
const derbys = ['Amber Valley', 'Bolsover', 'Chesterfield', 'Derby', 'Derbyshire Dales', 'Erewash', 'High Peak', 'North East Derbyshire', 'South Derbyshire'];
const notts = ['Ashfield', 'Bassetlaw', 'Broxtowe', 'Gedling', 'Mansfield', 'Newark and Sherwood', 'Nottingham', 'Rushcliffe'];
export const slugify = s => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const LOCATIONS = {
  'east-midlands': { name: 'the East Midlands covered area', authorities: [...derbys, ...notts] },
  derbyshire: { name: 'Derbyshire', authorities: derbys },
  nottinghamshire: { name: 'Nottinghamshire', authorities: notts },
  ...Object.fromEntries([...derbys, ...notts].map(n => [slugify(n), { name: n, authorities: [n] }]))
};
export const STATUSES = { pending: 'Awaiting decision', approved: 'Approved', refused: 'Refused', withdrawn: 'Withdrawn', unknown: 'Status not recorded' };
export const KINDS = { 'new-build': 'New development', householder: 'Home alterations', 'change-of-use': 'Change of use', conditions: 'Pre-start conditions', variation: 'Changes to a permission', listed: 'Listed building work', demolition: 'Demolition', certificate: 'Lawful development', brownfield: 'Brownfield register site', minor: 'Trees, signs and telecoms', other: 'Other application' };
