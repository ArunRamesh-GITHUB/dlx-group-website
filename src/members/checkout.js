// Checkout, return from Stripe, webhook and reconciliation endpoints.
import { h } from '../html.js';
import { redirect, json, form, rateLimit, setCookie, cookies, sha256, token, safeEqual, HttpError } from '../http.js';
import { one, run, now } from '../db.js';
import { price, BRAND } from '../config.js';
import { startSession, isAdmin } from '../session.js';
import { track, attribution } from '../track.js';
import { LOCATIONS, AUDIENCES } from '../taxonomy.js';
import { api, fulfil, handleEvent, reconcile, stripeReady, siteUrl, verifySignature } from '../stripe.js';
import { context, query, hidden, view, browserAdvice } from './common.js';
import { sendLoginLink } from './auth.js';
import { priorityForm } from '../ui/signup.js';

const CONSENT = 'Start my access now. For digital content, I understand I lose my 14-day right to cancel once access begins. For services, I will pay for the days used if I cancel.';
const open = c => c.cfg.checkoutEnabled && stripeReady(c.env);
const notOpen = c => view(c, 'Membership is not open yet', h`<h1>Membership is not open yet</h1><p>We are not taking payments at the moment. Search is free in the meantime.</p>
<div class="panel"><h2>${c.cfg.plan.name}</h2><p class="price">${price(c.cfg)} <small>per ${c.cfg.plan.interval}</small></p>
<ul class="ticks"><li>Every record in the covered area, with address, reference and source link where available</li><li>Map, filters and saved searches</li><li>Weekly alerts for your area and trade</li><li>Watchlist, notes and CSV export (up to ${c.cfg.exportRowsPerMonth} rows a month)</li></ul>
<p class="fine">A subscription that renews until you cancel. Not VAT registered, so no VAT is added. A planning record is not a confirmed contract, tender or start date.</p></div>
${priorityForm(c, context(c.url.searchParams))}<p><a href="/free">Get the free briefing</a> or <a href="/opportunities">search opportunities</a>.</p>`, { narrow: true, focused: true });

function summary(c, ctx, error) {
  const chosen = [ctx.trade && AUDIENCES[ctx.trade].label, ctx.area && LOCATIONS[ctx.area].name, ctx.outcode && `${ctx.radius || c.cfg.radiusMiles} miles of ${ctx.outcode}`].filter(Boolean).join(', ');
  const address = c.env.BUSINESS_ADDRESS || c.cfg.businessAddress;
  return view(c, 'Confirm your membership', h`<h1>Confirm your membership</h1>${browserAdvice(c)}
${error ? h`<p class="notice notice-error" role="alert">${error}</p>` : ''}
<div class="panel"><h2>${c.cfg.plan.name}</h2><p class="price">${price(c.cfg)} <small>per ${c.cfg.plan.interval}</small></p>
<dl class="facts">
<dt>What you get</dt><dd>Online access for one user to planning and development records for the covered East Midlands areas, saved projects, alerts, reports and CSV export (up to ${c.cfg.exportRowsPerMonth} rows a month)</dd>
<dt>Price</dt><dd>${price(c.cfg)} today, then ${price(c.cfg)} every ${c.cfg.plan.interval}. No other charges. Not VAT registered, so no VAT is added</dd>
<dt>Length</dt><dd>A subscription that renews automatically until you cancel. No minimum term. We send a reminder every six months</dd>
<dt>How to cancel</dt><dd>Online at any time from your <a href="/account/billing">billing page</a>, or by emailing ${BRAND.email}. No notice period: access continues to the end of the paid period and you are not charged again</dd>
<dt>14-day cooling-off</dt><dd>If you are a consumer you may cancel within 14 days of joining, from the billing page or by email. Because access starts immediately, this affects your refund as described in the box below</dd>
<dt>Who you are buying from</dt><dd>${BRAND.legal}${address ? h` Address: ${address}.` : ''}</dd>
<dt>Contact and complaints</dt><dd>${BRAND.email}</dd>
</dl>
<p>No account is needed first: your email address at payment becomes your login.</p>
${chosen ? h`<p>Your dashboard will start with: <strong>${chosen}</strong>. You can change this at any time.</p>` : ''}
<p>Full details: <a href="/refund-policy">refund and cancellation policy</a> and <a href="/terms">terms</a>. A planning record is not a confirmed contract, tender or start date.</p></div>
<form method="post" action="/checkout">${hidden(ctx)}<div class="field"><label class="consent"><input type="checkbox" name="consent_immediate" value="yes" required> <span>${CONSENT}</span></label></div>
<button class="btn btn-block">Subscribe and pay ${price(c.cfg)} per ${c.cfg.plan.interval}</button></form><p class="fine">Payment is handled by Stripe. We never see your card details.</p>`, { narrow: true, focused: true, status: error ? 400 : 200 });
}

async function showCheckout(c) {
  await track(c, 'cta_click', { trade: c.url.searchParams.get('trade'), area: c.url.searchParams.get('area') });
  if (c.member) return redirect('/account/billing');
  if (!open(c)) return notOpen(c);
  return summary(c, context(c.url.searchParams));
}

async function createCheckout(c) {
  await rateLimit(c.env, c.req, 'checkout', 10, 600);
  if (c.member) return redirect('/account/billing');
  if (!open(c)) return notOpen(c);
  const input = await form(c.req), ctx = context(input);
  if (!input.consent_immediate) return summary(c, ctx, 'Please tick the box to ask for immediate access before paying.');
  const id = token(16), nonce = token(), site = siteUrl(c.env);
  const stored = { ...ctx, consent_immediate_at: now(), consent_text: CONSENT, price_pence: c.cfg.plan.pricePence, attribution: attribution(c), ...(c.user && { user_id: c.user.id }) };
  await run(c.env, 'INSERT INTO checkouts(id,nonce_hash,context,created) VALUES(?,?,?,?)', id, await sha256(nonce), JSON.stringify(stored), now());
  const previous = c.user && await one(c.env, 'SELECT customer_id FROM subscriptions WHERE user_id=? ORDER BY updated DESC LIMIT 1', c.user.id);
  const params = {
    mode: 'subscription', 'line_items[0][price]': c.env.STRIPE_PRICE_ID, 'line_items[0][quantity]': '1',
    success_url: site + '/checkout/success?session_id={CHECKOUT_SESSION_ID}', cancel_url: site + '/checkout/cancel?' + query(ctx),
    client_reference_id: id, 'metadata[checkout_id]': id, 'subscription_data[metadata][checkout_id]': id,
    ...(previous ? { customer: previous.customer_id } : c.user ? { customer_email: c.user.email } : {})
  };
  let session;
  try { session = await api(c.env, 'POST', 'checkout/sessions', params, id); }
  catch (e) { console.error(e.message); return summary(c, ctx, 'We could not reach our payment provider. You have not been charged. Please try again shortly.'); }
  if (!/^https:\/\/checkout\.stripe\.com\//.test(session.url || '')) return summary(c, ctx, 'Payment is unavailable at the moment. You have not been charged.');
  await run(c.env, 'UPDATE checkouts SET stripe_session=? WHERE id=?', session.id, id);
  await track(c, 'checkout_started', { trade: ctx.trade, area: ctx.area });
  return redirect(session.url, { 'Set-Cookie': setCookie(c.env, 'dlx_co_' + id.slice(0, 8), nonce, 86400) });
}

const notice = (c, title, ...paragraphs) => view(c, title, h`<h1>${title}</h1>${browserAdvice(c)}${paragraphs}`, { narrow: true, focused: true });
const unconfirmed = c => notice(c, 'We cannot confirm your payment yet', h`<p>If you have paid, your membership will still be set up and we will email you. You can also refresh this page in a moment.</p>`, h`<p><a class="btn" href="/login">Log in</a> <a class="btn btn-ghost" href="/contact">Contact us</a></p>`);

async function success(c) {
  await rateLimit(c.env, c.req, 'checkout-success', 30, 600);
  const sid = c.url.searchParams.get('session_id') || '';
  const row = /^cs_[A-Za-z0-9_]{1,200}$/.test(sid) && await one(c.env, 'SELECT * FROM checkouts WHERE stripe_session=?', sid);
  if (!row) return notice(c, 'We could not find that checkout', h`<p>If you have paid, check your email for a welcome message, or <a href="/login">log in</a> with the address you used.</p>`);
  let result;
  try { result = await fulfil(c.env, await api(c.env, 'GET', 'checkout/sessions/' + encodeURIComponent(sid))); }
  catch (e) { console.error(e.message); return unconfirmed(c); }
  if (result?.pending) return notice(c, 'Your payment is still processing', h`<p>Some payment methods take a few days to clear. We will email you as soon as it does; there is no need to pay again.</p>`);
  if (!result?.user) return notice(c, 'Checkout not completed', h`<p>This checkout has not been paid.</p><p><a class="btn" href="/checkout?${query(JSON.parse(row.context))}">Return to checkout</a></p>`);
  const { user, isNew } = result;
  if (c.user?.id === user.id) return redirect('/dashboard?welcome=1');
  // Automatic sign-in needs all of: the same browser, first use, and an account this payment created.
  const cookie = 'dlx_co_' + row.id.slice(0, 8), nonce = cookies(c.req)[cookie];
  if (isNew && nonce && !isAdmin(c.env, user) && safeEqual(await sha256(nonce), row.nonce_hash) &&
      (await run(c.env, 'UPDATE checkouts SET claimed=? WHERE id=? AND claimed IS NULL', now(), row.id)).changes)
    return redirect('/dashboard?welcome=1', { 'Set-Cookie': [await startSession(c.env, user.id), setCookie(c.env, cookie, '', 0)] });
  await sendLoginLink(c.env, user.email, '/dashboard?welcome=1', 'login:checkout:' + row.id);
  return notice(c, 'Payment confirmed: check your email', h`<p>Your membership is active. For your security we have emailed a sign-in link to the address you used at payment.</p>`, h`<p><a class="btn" href="/login">Send another link</a></p>`);
}

async function cancelled(c) {
  const ctx = context(c.url.searchParams), q = query(ctx);
  return notice(c, 'Payment not taken', h`<p>You left checkout before paying, so you have not been charged. Your search is still here.</p>`,
    h`<p><a class="btn" href="/checkout?${q}">Return to checkout</a> <a class="btn btn-ghost" href="/opportunities?${q}">Back to your search</a></p>`,
    ctx.project ? h`<p><a href="/projects/${ctx.project}">Back to the project you were viewing</a></p>` : '');
}

async function webhook(c) {
  if (!c.env.STRIPE_WEBHOOK_SECRET) return json({ error: 'not configured' }, { status: 503 });
  const body = await c.req.text();
  if (body.length > 500000) throw new HttpError(413, 'Request too large');
  if (!await verifySignature(c.env.STRIPE_WEBHOOK_SECRET, c.req.headers.get('Stripe-Signature'), body)) return json({ error: 'bad signature' }, { status: 400 });
  let event;
  try { event = JSON.parse(body); } catch { return json({ error: 'bad body' }, { status: 400 }); }
  return json({ received: true, result: await handleEvent(c.env, event) });
}

async function cron(c) {
  if (!c.env.CRON_TOKEN || !safeEqual(c.req.headers.get('Authorization') || '', 'Bearer ' + c.env.CRON_TOKEN)) return json({ error: 'unauthorised' }, { status: 401 });
  return json(await reconcile(c.env));
}

export const routes = [
  ['GET', '/checkout', showCheckout],
  ['POST', '/checkout', createCheckout],
  ['GET', '/checkout/success', success],
  ['GET', '/checkout/cancel', cancelled],
  ['POST', '/api/stripe/webhook', webhook, { external: true }],
  ['POST', '/api/cron/reconcile', cron, { external: true }]
];
