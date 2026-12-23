// Numbers for the dashboard. Visitors are daily-rotating hashes, so a "visitor" is one person on one day.
// Money comes only from the payments table (verified webhooks). Small samples give no rate.
import { all, one } from '../db.js';

export const MIN_SAMPLE = 30;
export const rate = (n, d) => d >= MIN_SAMPLE ? (100 * n / d).toFixed(1) + '%' : 'not enough data';
const PAID = "status IN ('paid','succeeded','refunded','partially_refunded')";
const CONVERSIONS = "('newsletter_signup','priority_signup','checkout_started','payment_verified')";

// Winner rule, per experiment: every variant needs MIN_ARM eligible visitors and MIN_PURCHASES verified purchasers,
// and the best purchase rate must beat each other one at 95% confidence without earning less per visitor. Clicks never count.
export const MIN_ARM = 200, MIN_PURCHASES = 10;
export function verdict(arms) {
  if (arms.length < 2 || arms.some(a => a.n < MIN_ARM || a.purchases < MIN_PURCHASES)) return 'not enough data';
  const [best, ...rest] = [...arms].sort((a, b) => b.purchases / b.n - a.purchases / a.n);
  const clear = rest.every(o => {
    const p = (best.purchases + o.purchases) / (best.n + o.n);
    const z = (best.purchases / best.n - o.purchases / o.n) / Math.sqrt(p * (1 - p) * (1 / best.n + 1 / o.n));
    return z >= (arms.length > 2 ? 2.24 : 1.96) && best.net / best.n >= o.net / o.n;
  });
  return clear ? 'winner: ' + best.variant : 'no clear difference';
}

// Events written by Stripe webhooks, not by a visitor's browser.
const SERVER = "('payment_verified','membership_activated','renewal','refund','payment_failed','subscription_cancelled')";
const DIMENSIONS = [['variant', 'Experiment variant'], ['campaign', 'Campaign'], ['source', 'Source'], ['trade', 'Trade'], ['area', 'Area'], ['device', 'Mobile or desktop']];

// One row per eligible visitor (first landing view, or first view carrying a variant), with what they did afterwards.
async function outcomes(env, since, at) {
  const seen = await all(env, `WITH seen AS (SELECT COALESCE(MIN(CASE WHEN json_extract(meta,'$.exp') IS NOT NULL THEN id END), MIN(id)) id FROM events
      WHERE at>=?1 AND (name='landing_view' OR (name='finder_start' AND json_extract(meta,'$.exp')='finder')) GROUP BY visitor)
    SELECT l.visitor, l.source, l.campaign, l.trade, l.area, json_extract(l.meta,'$.d') device, json_extract(l.meta,'$.exp') key, json_extract(l.meta,'$.v') arm,
      MAX(e.name='cta') clicked, MAX(e.name IN ('free_project_view','sample_report_view')) engaged, MAX(e.name='newsletter_signup') free,
      MAX(e.name='checkout_started') checkout, MAX(e.name IN ${CONVERSIONS}) converted
    FROM seen s JOIN events l ON l.id=s.id JOIN events e ON e.visitor=l.visitor AND e.id>=l.id GROUP BY l.id LIMIT 20000`, since);
  // Each account counts once, for the visitor who started its first completed checkout in the period.
  const bought = await all(env, `SELECT b.visitor, COUNT(*) payments, SUM(p.amount-p.refunded) net, SUM(p.refunded) refunded, MIN(p.paid_at) first,
      EXISTS(SELECT 1 FROM subscriptions s WHERE s.user_id=b.user_id AND s.status IN ('active','trialing','past_due')) active
    FROM (SELECT e.visitor, k.user_id, MIN(k.created) created FROM events e JOIN checkouts k ON json_extract(k.context,'$.attribution.ref')=json_extract(e.meta,'$.ref')
      WHERE e.name='checkout_started' AND e.at>=? AND k.status='complete' GROUP BY k.user_id) b
    JOIN payments p ON p.user_id=b.user_id AND p.paid_at>=b.created AND p.${PAID} AND p.amount>0 GROUP BY b.user_id`, since);
  const buys = Map.groupBy(bought, b => b.visitor);
  // A monthly plan can only have renewed once the first payment is over 35 days old.
  const due = new Date(at.getTime() - 35 * 864e5).toISOString();

  const groups = new Map();
  for (const v of seen) {
    const labels = { variant: v.key && `${v.key}: ${v.arm}`, campaign: v.campaign || 'no campaign', source: v.source || 'direct or unknown', trade: v.trade || 'not set', area: v.area || 'not set', device: v.device || 'not recorded' };
    for (const [dim] of DIMENSIONS) {
      if (!labels[dim]) continue;
      const id = dim + '|' + labels[dim];
      let g = groups.get(id);
      if (!g) groups.set(id, g = { dim, label: labels[dim], key: v.key, variant: v.arm, n: 0, clicked: 0, engaged: 0, free: 0, checkout: 0, converted: 0, purchases: 0, net: 0, refunds: 0, due: 0, renewed: 0, retained: 0 });
      g.n++;
      for (const k of ['clicked', 'engaged', 'free', 'checkout', 'converted']) g[k] += v[k];
      for (const b of buys.get(v.visitor) || []) {
        g.purchases++; g.net += b.net; g.refunds += b.refunded > 0 ? 1 : 0;
        if (b.first < due) { g.due++; g.renewed += b.payments > 1 ? 1 : 0; g.retained += b.active; }
      }
    }
  }
  const rows = [...groups.values()].sort((a, b) => b.n - a.n);
  const arms = rows.filter(r => r.dim === 'variant').sort((a, b) => a.label.localeCompare(b.label));
  return {
    breakdowns: DIMENSIONS.map(([dim, title]) => ({ dim, title, rows: (dim === 'variant' ? arms : rows.filter(r => r.dim === dim).slice(0, 20)) })),
    experiments: arms.map(a => ({ key: a.key, variant: a.variant, n: a.n, converted: a.converted, rate: rate(a.converted, a.n) })),
    verdicts: [...Map.groupBy(arms, a => a.key)].map(([key, list]) => ({ key, verdict: verdict(list) }))
  };
}

export async function analytics(env, { days = 30, at = new Date() } = {}) {
  const since = new Date(at.getTime() - days * 864e5).toISOString();
  const q = (sql, ...a) => all(env, sql, ...a);
  const count = async (sql, ...a) => (await one(env, sql, ...a)).n || 0;
  const visitors = await count(`SELECT COUNT(DISTINCT visitor) n FROM events WHERE at>=? AND name NOT IN ${SERVER}`, since);
  const sources = await q("SELECT COALESCE(source,'direct or unknown') label, COUNT(DISTINCT visitor) n FROM events WHERE at>=? AND name NOT IN ('payment_verified','membership_activated','renewal','refund','payment_failed','subscription_cancelled') GROUP BY 1 ORDER BY n DESC LIMIT 30", since);
  const landing = async column => (await q(`SELECT COALESCE(l.${column},'not set') label, COUNT(DISTINCT l.visitor) n,
      COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.visitor=l.visitor AND e.name IN ${CONVERSIONS} AND e.at>=l.at) THEN l.visitor END) converted
    FROM events l WHERE l.name='landing_view' AND l.at>=? GROUP BY 1 ORDER BY n DESC LIMIT 30`, since)).map(r => ({ ...r, rate: rate(r.converted, r.n) }));

  const step = name => count('SELECT COUNT(DISTINCT visitor) n FROM events WHERE name=? AND at>=?', name, since);
  const payers = await count(`SELECT COUNT(DISTINCT customer_id) n FROM payments WHERE ${PAID} AND paid_at>=?`, since);
  const funnel = [['Visitors', visitors], ['Landing page', await step('landing_view')], ['Finder started', await step('finder_start')], ['Finder completed', await step('finder_complete')], ['Priority access requests', await step('priority_signup')], ['Pricing page', await step('pricing_view')], ['Checkout started', await step('checkout_started')], ['Verified payment (customers)', payers]];

  const confirmed = await count("SELECT COUNT(*) n FROM subscribers WHERE status='confirmed'");
  const converted = await count(`SELECT COUNT(*) n FROM subscribers s WHERE s.status='confirmed' AND EXISTS(SELECT 1 FROM users u JOIN payments p ON p.user_id=u.id WHERE u.email=s.email AND ${PAID})`);
  const checkouts = await count('SELECT COUNT(*) n FROM checkouts WHERE created>=?', since);
  const completed = await count("SELECT COUNT(*) n FROM checkouts WHERE created>=? AND status='complete'", since);

  const money = async from => one(env, `SELECT COALESCE(SUM(amount),0) gross, COALESCE(SUM(refunded),0) refunded FROM payments WHERE ${PAID} AND paid_at>=?`, from);
  const period = await money(since), lifetime = await money('');
  // MRR: the latest amount actually paid by each customer whose subscription is active.
  const mrr = (await q(`SELECT (SELECT amount FROM payments p WHERE p.customer_id=s.customer_id AND ${PAID} ORDER BY paid_at DESC LIMIT 1) amount FROM subscriptions s WHERE s.status='active' GROUP BY s.customer_id`)).reduce((t, r) => t + (r.amount || 0), 0);

  const subscribers = await q('SELECT status label, COUNT(*) n FROM subscribers GROUP BY status');
  const active = await count("SELECT COUNT(DISTINCT customer_id) n FROM subscriptions WHERE status IN ('active','trialing','past_due')");
  const lost = await count("SELECT COUNT(DISTINCT customer_id) n FROM subscriptions WHERE status IN ('canceled','cancelled') AND updated>=?", since);
  const cohorts = (await q(`SELECT substr(first,1,7) month, COUNT(*) customers, SUM(CASE WHEN EXISTS(SELECT 1 FROM subscriptions s WHERE s.customer_id=c.customer_id AND s.status IN ('active','trialing','past_due')) THEN 1 ELSE 0 END) active
    FROM (SELECT customer_id, MIN(paid_at) first FROM payments WHERE ${PAID} GROUP BY customer_id) c GROUP BY 1 ORDER BY 1 DESC LIMIT 12`)).map(r => ({ ...r, retained: rate(r.active, r.customers) }));

  const zero = await q("SELECT COALESCE(area,'not set') area, COALESCE(trade,'not set') trade, COUNT(*) n FROM events WHERE name='search' AND value=0 AND at>=? GROUP BY 1,2 ORDER BY n DESC LIMIT 30", since);
  const demand = {};
  for (const r of zero) (demand[r.area] ||= { area: r.area, searches: 0, requests: 0 }).searches += r.n;
  for (const r of await q("SELECT body FROM requests WHERE kind='coverage' AND at>=?", since)) {
    let area; try { const d = JSON.parse(r.body); area = d.area || d.place; } catch { continue; }
    (demand[area] ||= { area, searches: 0, requests: 0 }).requests++;
  }

  // Each payment counts for the campaign saved with that account's latest completed checkout.
  const campaignRevenue = await q(`SELECT COALESCE(json_extract(k.context,'$.attribution.campaign'),'no campaign') label, COUNT(DISTINCT p.customer_id) customers, SUM(p.amount-p.refunded) net
    FROM payments p LEFT JOIN checkouts k ON k.id=(SELECT id FROM checkouts WHERE user_id=p.user_id AND status='complete' ORDER BY created DESC LIMIT 1)
    WHERE p.${PAID} AND p.paid_at>=? GROUP BY 1 ORDER BY net DESC LIMIT 30`, since);

  const paying = await count(`SELECT COUNT(DISTINCT customer_id) n FROM payments WHERE ${PAID}`);
  return {
    days, visitors, sources, ...await outcomes(env, since, at), campaignRevenue, landingByPath: await landing('path'), landingByTrade: await landing('trade'), landingByArea: await landing('area'), funnel,
    freeToPaid: { confirmed, converted, rate: rate(converted, confirmed) },
    checkout: { started: checkouts, completed, rate: rate(completed, checkouts) },
    revenue: { gross: period.gross, refunded: period.refunded, net: period.gross - period.refunded, lifetimeNet: lifetime.gross - lifetime.refunded, perVisitor: visitors >= MIN_SAMPLE ? Math.round((period.gross - period.refunded) / visitors) : null, mrr },
    subscribers, members: { active, lost, churn: rate(lost, active + lost) },
    cohorts, zeroSearches: zero, unmet: Object.values(demand).sort((a, b) => b.searches + b.requests - a.searches - a.requests),
    paying, averagePerCustomer: paying >= MIN_SAMPLE ? Math.round((lifetime.gross - lifetime.refunded) / paying) : null
  };
}
