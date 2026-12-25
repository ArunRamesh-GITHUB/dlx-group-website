// The one place that decides what may be sold and what the buttons say. Every page asks here.
// States: live (checkout works), prelaunch (priority list, no money), unsupported (coverage too thin), member.
import { paymentsReady, price, selling } from './config.js';
import { AUDIENCES, LOCATIONS } from './taxonomy.js';

export const STATES = ['live', 'prelaunch', 'unsupported', 'member'];
// Weekly claims need both a working weekly email and a scheduled data refresh. Set only when both run.
export const weeklyReady = env => env.WEEKLY_BRIEFING === 'live';

// current: number of current records matching the visitor's area. Omit where coverage does not apply.
export function sales(c, { current = Infinity, area = '', trade = '' } = {}) {
  // Outside production a reviewer can view any state with ?state=; see app.js. It never enables payment.
  const forced = c.env.ENVIRONMENT !== 'production' ? c.previewState : '';
  const open = selling(c.env);
  let state = forced || (c.member ? 'member' : current < c.cfg.minCurrentForSale ? 'unsupported' : paymentsReady(c.env) ? 'live' : 'prelaunch');
  if (!open && state === 'live') state = 'prelaunch';
  const weekly = forced === 'live' || weeklyReady(c.env);
  const monthly = price(c.cfg) + '/month';
  const q = new URLSearchParams(Object.entries({ area: Object.hasOwn(LOCATIONS, area) ? area : '', trade: Object.hasOwn(AUDIENCES, trade) ? trade : '' }).filter(([, v]) => v)).toString();
  const withQ = path => path + (q ? '?' + q : '');
  const copy = {
    live: { href: withQ('/checkout'), cta: `Get full access — ${monthly}`, offer: `Subscribe for ${monthly}`, unlock: `Unlock all projects — ${monthly}`, note: 'Renews monthly. Cancel online anytime.' },
    prelaunch: { href: withQ('/checkout'), cta: 'Join priority access — free', offer: 'Join priority access', unlock: 'Join priority access — free', note: `Not on sale yet. No payment is taken. Pro will be ${monthly}.` },
    unsupported: { href: withQ('/coverage'), cta: 'Tell me when it’s ready', offer: 'Tell me when it’s ready', unlock: 'Tell me when it’s ready', note: 'Free. We will not charge for an area we do not cover well enough.' },
    member: { href: '/dashboard', cta: 'Open my dashboard', offer: 'Open my dashboard', unlock: 'Open my dashboard', note: 'You are a Pro member.' }
  }[state];
  if (!open && state === 'prelaunch') Object.assign(copy, { href: withQ('/priority'), cta: 'Join the email list', offer: 'Join the email list', unlock: 'Join the email list', note: 'Free. All we ask for is your email address.' });
  if (!open && state === 'unsupported') copy.note = 'Free. We will email you when we cover your area.';
  return { state, weekly, price: price(c.cfg), monthly, sellable: state === 'live' || state === 'prelaunch', ...copy };
}
