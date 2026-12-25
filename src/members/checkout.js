// Checkout, return from Stripe, webhook and reconciliation endpoints.
import { h } from '../html.js';
import { redirect, json, form, rateLimit, setCookie, cookies, sha256, token, safeEqual, HttpError } from '../http.js';
import { one, run, now } from '../db.js';
import { price, BRAND, selling } from '../config.js';
import { CONSENT, TERMS_VERSION, keyInfo, businessAddress } from '../subscription.js';
import { startSession, isAdmin } from '../session.js';
import { track, attribution } from '../track.js';
import { LOCATIONS, AUDIENCES } from '../taxonomy.js';
import { search } from '../data.js';
import { sales } from '../sales.js';
import { api, fulfil, handleEvent, reconcile, stripeReady, siteUrl, verifySignature } from '../stripe.js';
import { context, query, hidden, view, styles } from './common.js';
import { sendLoginLink } from './auth.js';
import { priorityForm } from '../ui/signup.js';

const open = c => c.cfg.checkoutEnabled && stripeReady(c.env);
const screen = (c, title, body, opts) => view(c, title, h`<div class="checkout"><h1>${title}</h1>${body}</div>`, { narrow: true, focused: true, styles: [...styles, '/css/signup.css'], ...opts });
// Social apps' built-in browsers can lose the session or hide wallet buttons.
const appHint = c => /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|BytedanceWebview/i.test(c.req.headers.get('User-Agent') || '')
  ? h`<p class="fine app-hint"><strong>Open in your browser</strong> (use this app's menu) if payment or sign-in does not work here.</p>` : '';

// Current records for the visitor's search, counted the same way as the landing pages. No choice, no coverage test.
export const currentFor = async (c, { area, trade }) => area || trade ? (await search(c.env, { area, trades: AUDIENCES[trade]?.trades, limit: 1 })).total : Infinity;

const memberScreen = c => screen(c, 'You are a Pro member', h`<p><a class="btn btn-block" href="/dashboard">Open my dashboard</a></p><p class="fine"><a href="/account/billing">Billing</a></p>`);
const notOpen = (c, ctx) => screen(c, 'Membership is not open yet', h`<p>No payment is taken. Pro will be ${price(c.cfg)} a ${c.cfg.plan.interval}.</p>${priorityForm(c, ctx)}`);

// Answers every case in which nothing may be sold. Returns null when a real checkout can start.
async function instead(c, ctx) {
  const current = await currentFor(c, ctx), s = sales(c, { current, ...ctx });
  if (s.state === 'member' || c.member) return memberScreen(c);
  // An unpaid subscription is fixed in billing. A second one would charge twice.
  if (c.user && await one(c.env, "SELECT 1 FROM subscriptions WHERE user_id=? AND status IN ('past_due','unpaid','paused')", c.user.id)) return redirect('/account/billing');
  if (s.state === 'live' && !stripeReady(c.env)) return screen(c, 'Sandbox checkout is not connected on this preview', h`<p>Nothing can be bought or charged here.</p>`);
  // A preview override changes what is shown, never what can be bought.
  if (s.state === 'unsupported' || current < c.cfg.minCurrentForSale) {
    const q = query({ area: ctx.area, trade: ctx.trade });
    return screen(c, 'Not enough coverage yet', h`<p>We will not charge for an area we do not cover well enough.</p><p><a class="btn btn-block" href="/coverage${q ? '?' + q : ''}">Tell me when it’s ready</a></p>`);
  }
  return s.state === 'live' && open(c) ? null : notOpen(c, ctx);
}

function summary(c, ctx, error) {
  const chosen = [ctx.trade && AUDIENCES[ctx.trade].label, ctx.area && LOCATIONS[ctx.area].name, ctx.outcode && `${ctx.radius || c.cfg.radiusMiles} miles of ${ctx.outcode}`].filter(Boolean).join(', ');
  const address = businessAddress(c.env, c.cfg), each = c.cfg.plan.interval;
  // The form carries the campaign, so it survives even when no campaign cookie was set.
  const utm = new URLSearchParams(Object.entries(attribution(c)).filter(([, v]) => v).map(([k, v]) => ['utm_' + k, v])).toString();
  return screen(c, 'Get full access', h`${appHint(c)}${error ? h`<p class="notice notice-error" role="alert">${error}</p>` : ''}
<p><strong>${c.cfg.plan.name}</strong>: local planning projects, alerts and CSV export${chosen ? h`, set up for <strong>${chosen}</strong>` : ''}.</p>
<p class="price">${price(c.cfg)} <small>per ${each}</small></p>
<p>${price(c.cfg)} today, then every ${each} until you cancel. Cancel online anytime. 14-day cooling-off with a full refund. Not VAT registered.</p>
<div class="panel"><h2>Before you pay</h2><ul>${keyInfo(c.cfg).map(x => h`<li>${x}</li>`)}</ul></div>
<p>Read the <a href="/terms">terms of service and subscription terms</a>, <a href="/refund-policy">cancellation and refund policy</a> and <a href="/privacy">privacy policy</a>.</p>
<form method="post" action="/checkout${utm ? '?' + utm : ''}">${hidden(ctx)}<div class="field"><label class="consent"><input type="checkbox" name="consent_immediate" value="yes" required> <span>${CONSENT}</span></label></div>
<button class="btn btn-primary btn-block">Subscribe and pay ${price(c.cfg)} per ${each}</button></form>
<p class="fine">Secure payment by Stripe. No account needed first: your payment email is your login.</p>
<details class="fine"><summary>Seller and full details</summary><p>Online access for one user to records for the covered East Midlands areas, with saved projects, alerts, reports and CSV export (up to ${c.cfg.exportRowsPerMonth} rows a month). Access starts once payment is confirmed; you need a web browser and your email. A planning record is not a confirmed contract, tender or start date. You have legal rights under the Consumer Rights Act 2015 if the service is faulty or not as described.</p>
<p>${BRAND.legal}${address ? h` Address: ${address}.` : ''} Contact and complaints: ${BRAND.email}</p></details>`, { status: error ? 400 : 200 });
}

async function showCheckout(c) {
  if (!selling(c.env) && !c.member) return redirect('/priority' + c.url.search);
  await track(c, 'cta_click', { trade: c.url.searchParams.get('trade'), area: c.url.searchParams.get('area') });
  const ctx = context(c.url.searchParams);
  return await instead(c, ctx) || summary(c, ctx);
}

async function createCheckout(c) {
  if (!selling(c.env) && !c.member) return redirect('/priority');
  await rateLimit(c.env, c.req, 'checkout', 10, 600);
  const input = await form(c.req), ctx = context(input), other = await instead(c, ctx);
  if (other) return other;
  if (!input.consent_immediate) return summary(c, ctx, 'Please tick the box to agree to the terms and ask for access to start before paying.');
  const id = token(16), nonce = token(), site = siteUrl(c.env);
  const stored = { ...ctx, consent_immediate_at: now(), consent_text: CONSENT, terms_version: TERMS_VERSION, key_info: keyInfo(c.cfg), price_pence: c.cfg.plan.pricePence, attribution: attribution(c), ...(c.user && { user_id: c.user.id }) };
  await run(c.env, 'INSERT INTO checkouts(id,nonce_hash,context,created) VALUES(?,?,?,?)', id, await sha256(nonce), JSON.stringify(stored), now());
  const previous = c.user && await one(c.env, 'SELECT customer_id FROM subscriptions WHERE user_id=? ORDER BY updated DESC LIMIT 1', c.user.id);
  // payment_method_types is deliberately omitted: cards, Apple Pay, Google Pay and Link follow the Stripe Dashboard settings.
  const tags = Object.entries({ area: ctx.area, trade: ctx.trade, campaign: stored.attribution.campaign }).filter(([, v]) => v);
  const params = {
    ...Object.fromEntries(tags.flatMap(([k, v]) => [[`metadata[${k}]`, v], [`subscription_data[metadata][${k}]`, v]])),
    'metadata[terms_version]': TERMS_VERSION, 'subscription_data[metadata][terms_version]': TERMS_VERSION,
    // The order is placed on Stripe's page, so the obligation to pay is repeated next to its button.
    'custom_text[submit][message]': `By pressing the button you place an order with an obligation to pay ${price(c.cfg)} now and every ${c.cfg.plan.interval} until you cancel.`,
    locale: 'en-GB', mode: 'subscription', 'line_items[0][price]': c.env.STRIPE_PRICE_ID, 'line_items[0][quantity]': '1',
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

const notice = (c, title, ...paragraphs) => screen(c, title, h`${appHint(c)}${paragraphs}`);
const unconfirmed = c => notice(c, 'We cannot confirm your payment yet', h`<p>If you have paid, your membership will still be set up and we will email you. You can also refresh this page in a moment.</p>`, h`<p><a class="btn" href="/login">Log in</a> <a class="btn btn-ghost" href="/contact">Contact us</a></p>`);

async function success(c) {
  await rateLimit(c.env, c.req, 'checkout-success', 30, 600);
  const sid = c.url.searchParams.get('session_id') || '';
  const row = /^cs_[A-Za-z0-9_]{1,200}$/.test(sid) && await one(c.env, 'SELECT * FROM checkouts WHERE stripe_session=?', sid);
  if (!row) return notice(c, 'We could not find that checkout', h`<p>If you have paid, check your email for a welcome message, or <a href="/login">log in</a> with the address you used.</p>`);
  let result;
  try { result = await fulfil(c.env, await api(c.env, 'GET', 'checkout/sessions/' + encodeURIComponent(sid))); }
  catch (e) { console.error(e.message); return unconfirmed(c); }
  if (result?.pending && result.row.status === 'failed') return notice(c, 'Your payment did not go through', h`<p>You have not been charged and membership has not started.</p>`, h`<p><a class="btn" href="/checkout?${query(JSON.parse(row.context))}">Try again</a></p>`);
  if (result?.pending) return notice(c, 'Your payment is still processing', h`<p>Some payment methods take a few days to clear. We will email you as soon as it does; there is no need to pay again.</p>`);
  if (!result) return unconfirmed(c);
  if (!result.user) return notice(c, 'Checkout not completed', h`<p>This checkout has not been paid.</p><p><a class="btn" href="/checkout?${query(JSON.parse(row.context))}">Return to checkout</a></p>`);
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
