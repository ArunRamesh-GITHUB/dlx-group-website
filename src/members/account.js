// Billing status, Stripe Customer Portal and account deletion requests.
import { h } from '../html.js';
import { redirect, form, rateLimit, HttpError } from '../http.js';
import { one, run, now } from '../db.js';
import { ukDate } from '../layout.js';
import { activeSubscription } from '../session.js';
import { api, siteUrl, syncSubscription } from '../stripe.js';
import { dash } from './common.js';

const LABELS = { active: 'Active', trialing: 'Trial', past_due: 'Payment overdue', unpaid: 'Unpaid', canceled: 'Cancelled', incomplete: 'Payment not completed', incomplete_expired: 'Payment not completed', paused: 'Paused' };
const current = async c => await activeSubscription(c.env, c.user.id) || one(c.env, 'SELECT * FROM subscriptions WHERE user_id=? ORDER BY updated DESC LIMIT 1', c.user.id);
const openDeletion = c => one(c.env, "SELECT 1 FROM requests WHERE kind='account-deletion' AND email=? AND status='open'", c.user.email);

async function coolingOff(c) {
  const row = await one(c.env, "SELECT created FROM checkouts WHERE user_id=? AND status='complete' ORDER BY created DESC LIMIT 1", c.user.id);
  return !!row && Date.now() - Date.parse(row.created) < 14 * 864e5;
}
const live = s => s && !['canceled', 'incomplete_expired'].includes(s.status);

async function cancelForm(c, s) {
  if (!live(s)) return '';
  const cooling = await coolingOff(c);
  if (s.cancel_at_end && !cooling) return '';
  return h`<h2>Cancel your subscription</h2>${s.cancel_at_end ? '' : h`<p>You keep access until the end of the paid period and are not charged again.</p><form method="post" action="/account/cancel"><button class="btn btn-ghost">Cancel subscription</button></form>`}
${cooling ? h`<p>You are within 14 days of joining. If you are a consumer you can cancel under your cooling-off right: access ends now and we will work out any refund due and email you.</p><form method="post" action="/account/cancel"><input type="hidden" name="cooling_off" value="yes"><button class="btn btn-ghost">Cancel now under the 14-day right</button></form>` : ''}`;
}

async function cancel(c) {
  await rateLimit(c.env, c.req, 'cancel', 10, 600);
  const s = await current(c), now_ = (await form(c.req)).cooling_off === 'yes' && await coolingOff(c);
  if (!live(s)) return redirect('/account/billing');
  const note = (kind, body) => run(c.env, 'INSERT INTO requests(kind,email,body,at) VALUES(?,?,?,?)', kind, c.user.email, body, now());
  // Recorded first, so the refund is reviewed even if the call below fails.
  if (now_) await note('cooling-off', `Cancelled within 14 days: ${s.id}. Work out any refund due.`);
  try {
    await api(c.env, now_ ? 'DELETE' : 'POST', 'subscriptions/' + encodeURIComponent(s.id), now_ ? undefined : { cancel_at_period_end: 'true' });
  } catch (e) {
    console.error(e.message);
    await note('cancellation', `Cancel ${s.id} by hand: the request could not reach Stripe.`);
    return redirect('/account/billing?requested=1');
  }
  try { await syncSubscription(c.env, s.id); } catch (e) { console.error(e.message); }
  return redirect('/account/billing');
}

async function billing(c) {
  const s = await current(c);
  const when = !s ? null : s.status === 'canceled' ? null : s.cancel_at_end ? ['Access ends', ukDate(s.period_end)] : s.status === 'past_due' ? ['Paid up to', ukDate(s.period_end)] : ['Renews', ukDate(s.period_end)];
  return dash(c, 'Billing', h`${c.url.searchParams.has('requested') ? h`<p class="notice notice-ok">We have received your cancellation request. We will complete it and confirm by email. You will not have to pay for any later period.</p>` : ''}<dl class="facts"><dt>Signed in as</dt><dd>${c.user.email}</dd><dt>Status</dt><dd>${s ? LABELS[s.status] || s.status : 'No subscription'}${s?.cancel_at_end && s.status !== 'canceled' ? ' (cancelling)' : ''}</dd>${when ? h`<dt>${when[0]}</dt><dd>${when[1]}</dd>` : ''}</dl>
${s?.status === 'past_due' ? h`<p class="notice notice-error">Your last payment did not go through. Please update your payment method.</p>` : ''}
${s ? h`<form method="post" action="/account/billing/portal"><button class="btn">Manage billing</button></form><p class="fine">Opens Stripe, where you can update your card, see invoices or cancel.</p>` : ''}
${await cancelForm(c, s)}
${c.member ? '' : h`<p><a class="btn" href="/checkout">Subscribe</a></p>`}
<h2>Delete your account</h2>${await openDeletion(c) ? h`<p class="notice notice-ok">We have your deletion request and will confirm by email when it is done.</p>` : h`<p>Ask us to delete your account and saved data. Cancel any subscription first using "Manage billing". We keep payment records where the law requires it.</p><form method="post" action="/account/delete-request"><button class="btn btn-ghost">Request account deletion</button></form>`}`);
}

async function portal(c) {
  await rateLimit(c.env, c.req, 'portal', 10, 600);
  const s = await current(c);
  if (!s) throw new HttpError(404, 'There is no billing account yet.');
  let url;
  try { url = (await api(c.env, 'POST', 'billing_portal/sessions', { customer: s.customer_id, return_url: siteUrl(c.env) + '/account/billing' })).url; }
  catch (e) { console.error(e.message); }
  if (!/^https:\/\/billing\.stripe\.com\//.test(url || '')) throw new HttpError(503, 'Billing management is unavailable at the moment. Please try again, or contact us to cancel.');
  return redirect(url);
}

async function deleteRequest(c) {
  await rateLimit(c.env, c.req, 'delete-request', 5, 3600);
  if (!await openDeletion(c)) await run(c.env, "INSERT INTO requests(kind,email,body,at) VALUES('account-deletion',?,?,?)", c.user.email, 'Requested from the billing page.', now());
  return redirect('/account/billing');
}

export const routes = [
  ['GET', '/account/billing', billing, { auth: true }],
  ['POST', '/account/cancel', cancel, { auth: true }],
  ['POST', '/account/billing/portal', portal, { auth: true }],
  ['POST', '/account/delete-request', deleteRequest, { auth: true }]
];
