// Numbers for the dashboard. Visitors are daily-rotating hashes, so a "visitor" is one person on one day.
// Money comes only from the payments table (verified webhooks). Small samples give no rate.
import { all, one } from '../db.js';

export const MIN_SAMPLE = 30;
export const rate = (n, d) => d >= MIN_SAMPLE ? (100 * n / d).toFixed(1) + '%' : 'not enough data';
const PAID = "status IN ('paid','succeeded','refunded','partially_refunded')";
const CONVERSIONS = "('newsletter_signup','priority_signup','checkout_started','payment_verified')";

export async function analytics(env, { days = 30, at = new Date() } = {}) {
  const since = new Date(at.getTime() - days * 864e5).toISOString();
  const q = (sql, ...a) => all(env, sql, ...a);
  const count = async (sql, ...a) => (await one(env, sql, ...a)).n || 0;
  const visitors = await count('SELECT COUNT(DISTINCT visitor) n FROM events WHERE at>=?', since);
  const sources = await q("SELECT COALESCE(source,'direct or unknown') label, COUNT(DISTINCT visitor) n FROM events WHERE at>=? GROUP BY 1 ORDER BY n DESC LIMIT 30", since);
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

  const experiments = (await q(`SELECT json_extract(l.meta,'$.exp') key, json_extract(l.meta,'$.v') variant, COUNT(DISTINCT l.visitor) n,
      COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.visitor=l.visitor AND e.name IN ${CONVERSIONS} AND e.at>=l.at) THEN l.visitor END) converted
    FROM events l WHERE l.name='landing_view' AND l.at>=? AND json_extract(l.meta,'$.exp') IS NOT NULL GROUP BY 1,2 ORDER BY 1,2 LIMIT 40`, since)).map(r => ({ ...r, rate: rate(r.converted, r.n) }));
  // Each payment counts for the campaign saved with that account's latest completed checkout.
  const campaignRevenue = await q(`SELECT COALESCE(json_extract(k.context,'$.attribution.campaign'),'no campaign') label, COUNT(DISTINCT p.customer_id) customers, SUM(p.amount-p.refunded) net
    FROM payments p LEFT JOIN checkouts k ON k.id=(SELECT id FROM checkouts WHERE user_id=p.user_id AND status='complete' ORDER BY created DESC LIMIT 1)
    WHERE p.${PAID} AND p.paid_at>=? GROUP BY 1 ORDER BY net DESC LIMIT 30`, since);

  const paying = await count(`SELECT COUNT(DISTINCT customer_id) n FROM payments WHERE ${PAID}`);
  return {
    days, visitors, sources, experiments, campaignRevenue, landingByPath: await landing('path'), landingByTrade: await landing('trade'), landingByArea: await landing('area'), funnel,
    freeToPaid: { confirmed, converted, rate: rate(converted, confirmed) },
    checkout: { started: checkouts, completed, rate: rate(completed, checkouts) },
    revenue: { gross: period.gross, refunded: period.refunded, net: period.gross - period.refunded, lifetimeNet: lifetime.gross - lifetime.refunded, perVisitor: visitors >= MIN_SAMPLE ? Math.round((period.gross - period.refunded) / visitors) : null, mrr },
    subscribers, members: { active, lost, churn: rate(lost, active + lost) },
    cohorts, zeroSearches: zero, unmet: Object.values(demand).sort((a, b) => b.searches + b.requests - a.searches - a.requests),
    paying, averagePerCustomer: paying >= MIN_SAMPLE ? Math.round((lifetime.gross - lifetime.refunded) / paying) : null
  };
}
