// Commercial configuration. Anything here can be overridden from /admin/settings (settings.config).
import { one } from './db.js';
export const DEFAULTS = {
  plan: { name: 'DLX Intelligence Pro', pricePence: 999, interval: 'month' },
  samples: 3,
  minCurrentForSale: 10,
  exportRowsPerMonth: 2000,
  radiusMiles: 15,
  guaranteeEnabled: false,
  checkoutEnabled: true,
  headline: 'Find upcoming construction work in your area.',
  subheadline: 'Discover new developments and planning approvals that could require your services.',
  cta: 'Find opportunities',
  // {key:{enabled,variants:[{id,value,weight}]}}; see experiments.js. Only one can be enabled.
  experiments: Object.fromEntries(Object.entries({ primary: ['purchase', 'preview'], headline: ['inbox', 'before', 'weekly'], sticky: ['on', 'off'], proof: ['project', 'map'] })
    .map(([key, ids]) => [key, { enabled: false, variants: ids.map(id => ({ id, value: id, weight: 1 })) }]))
};
export const BRAND = {
  name: 'DLX Intelligence', email: 'support@dlxsolutions.co.uk',
  legal: 'DLX Intelligence is a trading name of DLX Solutions Group Limited, registered in England and Wales, company number 17033961. Not VAT registered. ICO registration ZC205474.'
};
// On the live site, anything that depends on email stays closed until email is switched on.
export const emailReady = env => env.ENVIRONMENT !== 'production' || env.EMAIL_MODE === 'live';
// Nothing is sold unless SALES="open". Otherwise every sign-up button just collects an email address.
export const selling = env => env.SALES === 'open';
// The buy button appears only where checkout can actually complete, in every environment.
// On the live site email must work too: buyers are owed a written confirmation and need it to sign in.
export const paymentsReady = env => emailReady(env) && !!(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID && env.STRIPE_WEBHOOK_SECRET)
  && !(/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY) && env.ALLOW_LIVE_BILLING !== 'true');

export async function config(env) {
  const row = env.DB && await one(env, "SELECT value FROM settings WHERE name='config'");
  const over = row ? JSON.parse(row.value) : {};
  return { ...DEFAULTS, ...over, plan: { ...DEFAULTS.plan, ...over.plan } };
}
export const price = c => '£' + (c.plan.pricePence / 100).toFixed(2);
