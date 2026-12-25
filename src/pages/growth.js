// Newsletter, unsubscribe, contact forms, cron and webhook endpoints, publishing API.
import { h } from '../html.js';
import { page, message } from '../layout.js';
import { json, redirect, form, email, rateLimit, safeEqual, sha256, HttpError } from '../http.js';
import { all, one, run, now } from '../db.js';
import { queueEmail } from '../queue.js';
import { track, attribution } from '../track.js';
import { BRAND, emailReady, paymentsReady, selling } from '../config.js';
import { reconcile } from '../stripe.js';
import { LOCATIONS, AUDIENCES, slugify } from '../taxonomy.js';
import { context } from '../members/common.js';
import { CONSENT, PRIORITY_CONSENT, LIST_CONSENT, honeypot, priorityForm, briefing, styles as formStyles } from '../ui/signup.js';
import { sales } from '../sales.js';
import { currentFor } from '../members/checkout.js';
import { ingest, publishedKeys, FIELDS, BATCH } from '../ingest.js';
import { project, publicView } from '../data.js';
import { deliver } from '../email.js';
import { scheduleDue, startSequence } from '../growth/schedule.js';
import { signedLink, verifyLink, unsubscribeLink } from '../growth/links.js';

export { CONSENT };
const COVERAGE_CONSENT = 'Email me when DLX Intelligence has coverage for this area. I can unsubscribe at any time.';

const select = (name, label, options, selected, blank) => h`<div class="field"><label for="${name}">${label}</label><select id="${name}" name="${name}"><option value="">${blank}</option>${options.map(([v, t]) => h`<option value="${v}"${v === selected ? h` selected` : ''}>${t}</option>`)}</select></div>`;
const areaSelect = v => select('area', 'Area (optional)', Object.entries(LOCATIONS).map(([k, l]) => [k, l.name]), v, 'Any covered area');
const tradeSelect = v => select('trade', 'Your trade (optional)', Object.entries(AUDIENCES).map(([k, a]) => [k, a.label]), v, 'All construction work');
const emailField = () => h`<div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="200"></div>`;
const consentBox = text => h`<div class="field"><label class="signup-consent"><input type="checkbox" name="consent" value="yes" required><span>${text} See our <a href="/privacy">privacy notice</a>.</span></label></div>`;
const shell = (c, opts, title, ...body) => page(c, { title, ...opts }, h`<section class="wrap narrow section"><h1>${title}</h1>${body}</section>`);
const area = v => LOCATIONS[v] ? v : '', trade = v => Object.hasOwn(AUDIENCES, v) ? v : '';
// Never claim something was sent while email is not live.
const inbox = c => emailReady(c.env)
  ? message(c, 'Check your inbox', 'If that address can receive our briefing, we have sent a confirmation link. It may take a few minutes. Nothing else is sent until you confirm.')
  : message(c, "You're on the list", "We'll send a confirmation link when the briefing starts; nothing is sent until you confirm.");
const thanks = c => message(c, 'Thank you', `We have saved your message. We do not send an automatic reply. For anything urgent, including removal requests, email ${BRAND.email}.`);
// Honeypot hits get the normal success page and nothing is stored.
async function submission(c, name, max = 5) {
  const f = await form(c.req);
  await rateLimit(c.env, c.req, name, max, 3600);
  return f.website ? null : f;
}
const needEmail = v => { const e = email(v); if (!e) throw new HttpError(400, 'Please enter a valid email address.'); return e; };
const needConsent = v => { if (v !== 'yes') throw new HttpError(400, 'Please tick the consent box.'); };

const dashboardButton = () => h`<p><a class="btn btn-block" href="/dashboard">Open my dashboard</a></p>`;
const isMember = c => sales(c).state === 'member';
const freeForm = c => {
  // One list while nothing is on sale.
  if (!selling(c.env)) return redirect('/priority' + c.url.search);
  const b = briefing(c), q = c.url.searchParams, opts = { description: b.offer, path: '/free' };
  if (isMember(c)) return shell(c, opts, 'You are a Pro member', formStyles, dashboardButton());
  return shell(c, opts, 'Free opportunity briefing', formStyles,
    h`<p>${b.offer} ${b.note}</p>
<form method="post" action="/free" class="panel signup">${emailField()}${areaSelect(q.get('area'))}${tradeSelect(q.get('trade'))}${honeypot()}${consentBox(b.consent)}<button class="btn btn-primary btn-block" type="submit">Join the briefing</button></form>`);
};

async function subscribe(c) {
  const f = await submission(c, 'free'); if (!f) return inbox(c);
  const to = needEmail(f.email); needConsent(f.consent);
  const at = now(), prefs = { area: area(f.area), trade: trade(f.trade) }, a = attribution(c);
  // A confirmed subscriber is left untouched until the new link is clicked. Bounced and complained addresses stay marked.
  await run(c.env, `INSERT INTO subscribers(email,status,prefs,consent_text,consent_at,source,created) VALUES(?,'pending',?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET status=CASE WHEN subscribers.status='unsubscribed' THEN 'pending' ELSE subscribers.status END,prefs=excluded.prefs,consent_text=excluded.consent_text,consent_at=excluded.consent_at WHERE subscribers.status<>'confirmed'`, to, JSON.stringify(prefs), briefing(c).consent, at, a.source, at);
  // The emailed link is signed again when the message is sent, so a held confirmation cannot arrive expired.
  const data = { area: prefs.area, trade: prefs.trade, at };
  if (c.env.APP_SECRET) data.link = await signedLink(c.env, '/free/confirm', 'confirm', to, { ...data, x: String(Date.now() + 7 * 864e5) });
  // One waiting confirmation per address, and at most one new one a day.
  const waiting = await run(c.env, "UPDATE outbox SET data=? WHERE email=? AND template='confirm' AND status='queued' AND attempts=0", JSON.stringify(data), to);
  if (!waiting.changes) {
    const dedupe = `confirm:${to}:${at.slice(0, 10)}`;
    if (!await queueEmail(c.env, { to, template: 'confirm', data, dedupe }))
      await run(c.env, "UPDATE outbox SET status='queued',attempts=0,error=NULL,data=?,send_after=? WHERE dedupe=? AND status='cancelled'", JSON.stringify(data), at, dedupe);
  }
  await track(c, 'newsletter_signup', prefs);
  c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
  return inbox(c);
}

const confirmParams = async c => {
  const q = await verifyLink(c.env, c.url, 'confirm', ['area', 'trade', 'at', 'x']);
  return q && Number(q.x) > Date.now() ? q : null;
};
const badLink = c => message(c, 'Link not valid', 'That link is incomplete or has expired. You can sign up again from the free briefing page.', 400);

async function confirm(c) {
  const q = await confirmParams(c); if (!q) return badLink(c);
  // An unsubscribe after the link was issued wins over an old link.
  const off = await one(c.env, "SELECT at FROM suppressions WHERE email=? AND reason='unsubscribe'", q.e);
  if (off && off.at >= q.at) return badLink(c);
  await run(c.env, "DELETE FROM suppressions WHERE email=? AND reason='unsubscribe'", q.e);
  const agreed = (await one(c.env, 'SELECT consent_text FROM subscribers WHERE email=?', q.e))?.consent_text || CONSENT;
  await run(c.env, `INSERT INTO subscribers(email,status,prefs,consent_text,consent_at,confirmed_at,created) VALUES(?,'confirmed',?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET status='confirmed',prefs=excluded.prefs,consent_text=excluded.consent_text,consent_at=excluded.consent_at,confirmed_at=excluded.confirmed_at`, q.e, JSON.stringify({ area: q.area, trade: q.trade }), agreed, q.at, now(), now());
  const first = !await one(c.env, 'SELECT 1 FROM outbox WHERE dedupe=?', `seq:sample:${q.e}`);
  await startSequence(c.env, q.e);
  if (first) await tellOwner(c, 'briefing', q.e);
  c.ctx.waitUntil?.(deliver(c.env, { limit: 3 }));
  return message(c, 'You are confirmed', (first ? 'Your sample is on its way. ' : 'Your choices are saved. ') + 'Every marketing email has an unsubscribe link.');
}

export async function unsubscribe(env, address, reason = 'unsubscribe') {
  // A bounce or complaint is never downgraded to a plain unsubscribe.
  await run(env, "INSERT INTO suppressions(email,reason,at) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET reason=CASE WHEN excluded.reason='unsubscribe' AND reason<>'unsubscribe' THEN reason ELSE excluded.reason END, at=excluded.at", address, reason, now());
  await run(env, 'UPDATE trade_signups SET wants_work=0,wants_weekly=0,unsubscribed_at=? WHERE email=?', now(), address);
  await run(env, 'UPDATE subscribers SET status=? WHERE email=?', reason === 'unsubscribe' ? 'unsubscribed' : reason === 'bounce' ? 'bounced' : 'complained', address);
  await run(env, "UPDATE outbox SET status='cancelled',error=? WHERE email=? AND status='queued' AND (kind='marketing' OR template IN ('confirm','trade-confirm') OR ?<>'unsubscribe')", reason, address, reason);
}

async function preferences(c) {
  const q = await verifyLink(c.env, c.url, 'preferences'); if (!q) return badLink(c);
  const sub = await one(c.env, 'SELECT prefs FROM subscribers WHERE email=?', q.e), p = JSON.parse(sub?.prefs || '{}');
  const here = c.url.pathname + c.url.search;
  if (c.req.method === 'POST') {
    const f = await form(c.req);
    await run(c.env, 'UPDATE subscribers SET prefs=? WHERE email=?', JSON.stringify({ area: area(f.area), trade: trade(f.trade) }), q.e);
    return redirect(here + '&saved=1');
  }
  return shell(c, { noindex: true }, 'Email preferences', c.url.searchParams.has('saved') ? h`<p class="notice notice-ok">Preferences saved.</p>` : '',
    h`<form method="post" action="${here}" class="panel">${areaSelect(p.area)}${tradeSelect(p.trade)}<button class="btn">Save</button></form>
<p><a href="${await unsubscribeLink(c.env, q.e)}">Unsubscribe from all marketing email</a></p>`);
}

// Stored messages are only seen in admin, which needs email to log in. Until then, send people to the inbox.
const emailOnly = (c, title, intro) => shell(c, { path: c.url.pathname }, title, h`<p>${intro}</p><p class="panel">Email <a href="mailto:${BRAND.email}">${BRAND.email}</a>.</p>`);
const requestForm = (c, o) => !emailReady(c.env) ? emailOnly(c, o.title, o.intro) : shell(c, { path: c.url.pathname }, o.title, h`<p>${o.intro}</p><form method="post" action="${c.url.pathname}" class="panel">${emailField()}${o.fields}${honeypot()}<button class="btn">Send</button></form>
<p class="fine">You can also email <a href="mailto:${BRAND.email}">${BRAND.email}</a>.</p>`);
const messageField = label => h`<div class="field"><label for="message">${label}</label><textarea id="message" name="message" rows="6" maxlength="4000" required></textarea></div>`;
// Tells the owner's inbox about new sign-ups and messages. Held in the outbox until email is switched on.
const tellOwner = (c, kind, from) => queueEmail(c.env, { to: BRAND.email, template: 'owner-notice', data: { kind, from }, dedupe: `owner:${kind}:${from}:${now().slice(0, 10)}` });
async function store(c, kind, to, body, projectId = null) {
  await run(c.env, 'INSERT INTO requests(kind,email,body,project_id,at) VALUES(?,?,?,?,?)', kind, to, body, projectId, now());
  await tellOwner(c, kind, to);
  c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
}
function sendRequest(kindOf) {
  return async c => {
    if (!emailReady(c.env)) return emailOnly(c, 'Please email us', 'This form cannot take messages yet, so yours was not saved.');
    const f = await submission(c, 'request'); if (!f) return thanks(c);
    const to = needEmail(f.email), text = String(f.message || '').trim().slice(0, 4000);
    if (!text) throw new HttpError(400, 'Please enter a message.');
    const id = f.project && await project(c.env, String(f.project));
    await store(c, kindOf(f), to, text, id ? id.id : null);
    return thanks(c);
  };
}
const contact = c => requestForm(c, { title: 'Contact us', intro: 'Questions, support and refund requests.', fields: h`${select('topic', 'Topic', [['refund', 'Refund or cancellation']], '', 'General question')}${messageField('Message')}` });
const enterprise = c => requestForm(c, { title: 'Enterprise enquiry', intro: 'Tell us about your team, the areas you cover and what you need.', fields: messageField('Your requirements') });
async function corrections(c) {
  const p = c.url.searchParams.get('project') && await project(c.env, c.url.searchParams.get('project'));
  return requestForm(c, { title: 'Correct or remove data', intro: 'Tell us what is wrong, or what you want removed and why. We will review it.', fields: h`${p ? h`<p class="panel">About: ${publicView(p).title}, ${p.location_label}</p><input type="hidden" name="project" value="${p.id}">` : ''}${messageField('Details')}` });
}
const placeText = v => String(v || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const coverage = c => {
  const q = c.url.searchParams;
  return shell(c, { path: '/coverage' }, 'Tell me about new coverage', formStyles, isMember(c) ? dashboardButton() : '', h`<p>Tell us where you work. It is free and shows us which areas to add next.</p>
<form method="post" action="/coverage" class="panel signup">${emailField()}<div class="field"><label for="place">Town or postcode district</label><input id="place" name="place" maxlength="80" value="${q.get('place') || q.get('where') || ''}"></div>${areaSelect(q.get('area'))}${tradeSelect(q.get('trade'))}${honeypot()}${consentBox(COVERAGE_CONSENT)}<button class="btn btn-primary btn-block">Notify me</button></form>
<p class="fine">You can also email <a href="mailto:${BRAND.email}">${BRAND.email}</a>.</p>`);
};
// One open row per address and key, so repeat submissions do not pile up.
async function storeOnce(c, kind, to, value, key) {
  const rows = await all(c.env, "SELECT id,body FROM requests WHERE kind=? AND email=? AND status='open' ORDER BY id DESC LIMIT 20", kind, to);
  const old = rows.find(r => key(JSON.parse(r.body)) === key(value));
  if (old) {
    await run(c.env, 'UPDATE requests SET body=?,at=? WHERE id=?', JSON.stringify(value), now(), old.id);
    await tellOwner(c, kind, to);
    c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
  }
  else await store(c, kind, to, JSON.stringify(value));
}
async function sendCoverage(c) {
  const f = await submission(c, 'request'); if (!f) return thanks(c);
  const to = needEmail(f.email); needConsent(f.consent);
  const place = placeText(f.place), slug = area(f.area) || area(slugify(place));
  if (!slug && !place) throw new HttpError(400, 'Please enter a town or postcode, or choose an area.');
  await storeOnce(c, 'coverage', to, { area: slug, place, trade: trade(f.trade), consent: COVERAGE_CONSENT, consentAt: now() }, d => `${d.area}|${String(d.place || '').toLowerCase()}`);
  return message(c, 'Request saved', `We have recorded your interest in ${place || LOCATIONS[slug].name}. ${emailReady(c.env) ? 'We will email you when we have coverage there.' : `We cannot send email yet. We will write when we have coverage there and email is switched on. You can also email ${BRAND.email}.`}`);
}

// Priority access is its own list: it gives no permission for the briefing or any other marketing.
async function priorityPage(c) {
  const ctx = context(c.url.searchParams), s = sales(c, { current: await currentFor(c, ctx), ...ctx });
  const opts = { path: '/priority', description: selling(c.env) ? 'Register interest in DLX Intelligence Pro.' : 'Join the DLX Intelligence email list.' }, go = h`<p><a class="btn btn-block" href="${s.href}">${s.cta}</a></p>`;
  if (s.state === 'member') return shell(c, opts, 'You are a Pro member', formStyles, go);
  if (s.state === 'unsupported') return shell(c, opts, 'Not enough coverage yet', formStyles, h`<p>${s.note}</p>`, go);
  if (s.state === 'live') return shell(c, opts, 'Membership is open', formStyles, h`<p>${s.note}</p>`, go);
  return shell(c, opts, selling(c.env) ? 'Priority access' : 'Join the email list', h`<p>${s.note}</p>`, priorityForm(c, ctx));
}
async function priority(c) {
  const done = () => !selling(c.env) ? message(c, "You're on the list", `Thanks. We have saved your email address. Questions: ${BRAND.email}.`) : message(c, "You're on the priority list", `We will email you when membership opens, and for nothing else. ${emailReady(c.env) ? '' : 'We cannot send email yet, so nothing will arrive for now. '}Questions: ${BRAND.email}.`);
  const f = await submission(c, 'priority'); if (!f) return done();
  const to = needEmail(f.email), chosen = context(f);
  delete chosen.project;
  await storeOnce(c, 'priority', to, { ...chosen, consent: selling(c.env) ? PRIORITY_CONSENT : LIST_CONSENT, consentAt: now() }, () => 'one');
  await track(c, 'priority_signup', chosen);
  return done();
}

// Bearer APIs. Hashing first gives a constant-time comparison whatever the lengths. Only failures are rate limited.
async function bearer(c, secret) {
  const given = /^Bearer (.+)$/.exec(c.req.headers.get('Authorization') || '')?.[1];
  if (secret && given && safeEqual(await sha256(given), await sha256(secret))) return true;
  await rateLimit(c.env, c.req, 'bearer', 20, 900);
  return false;
}
const denied = () => json({ error: 'unauthorised' }, { status: 401 });
const LIMIT = 2 * 1024 * 1024;
async function readBody(req, limit) {
  if (Number(req.headers.get('Content-Length') || 0) > limit) return null;
  const chunks = []; let size = 0;
  for await (const chunk of req.body || []) { size += chunk.length; if (size > limit) return null; chunks.push(chunk); }
  return new Blob(chunks).text();
}
const primitive = v => v == null || ['string', 'number', 'boolean'].includes(typeof v);
const validRecord = r => r && typeof r === 'object' && FIELDS.every(k => primitive(r[k])) && (r.trades == null || (Array.isArray(r.trades) && r.trades.every(t => t && typeof t === 'object')));
// Records an administrator has withdrawn must not come back through publishing.
export const adminWithdrawn = async env => JSON.parse((await one(env, "SELECT value FROM settings WHERE name='admin_withdrawn'"))?.value || '[]');

async function publish(c) {
  if (!await bearer(c, c.env.INGEST_TOKEN)) return denied();
  const text = await readBody(c.req, LIMIT);
  if (text === null) return json({ error: 'body over 2MB' }, { status: 413 });
  let body; try { body = JSON.parse(text); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const { records = [], withdraw = [], dry = false, review = false } = body || {};
  if (!Array.isArray(records) || !Array.isArray(withdraw) || !records.every(validRecord) || !withdraw.every(x => typeof x === 'string') || typeof dry !== 'boolean' || typeof review !== 'boolean') return json({ error: 'invalid records, withdraw or dry' }, { status: 400 });
  if (records.length > BATCH || withdraw.length > BATCH) return json({ error: `send at most ${BATCH} records and ${BATCH} withdrawals per request` }, { status: 413 });
  const held = new Set(await adminWithdrawn(c.env));
  const result = await ingest(c.env, { records: records.filter(r => !held.has(r.ext_id)), withdraw, dry, review });
  result.rejected.push(...records.filter(r => held.has(r.ext_id)).map(r => ({ ext_id: r.ext_id, why: 'withdrawn by administrator' })));
  return json(result);
}

// ?step=schedule or ?step=deliver gives each part its own request budget.
async function cron(c) {
  if (!await bearer(c, c.env.CRON_TOKEN)) return denied();
  const step = c.url.searchParams.get('step'), out = {};
  if (step !== 'deliver') out.scheduled = await scheduleDue(c.env);
  if (step !== 'schedule') out.delivered = await deliver(c.env);
  return json(out);
}

const b64 = s => Uint8Array.from(atob(s), x => x.charCodeAt(0));
// Resend signs webhooks the Svix way: base64 HMAC-SHA256 of "id.timestamp.body".
async function verified(env, headers, body) {
  const id = headers.get('svix-id'), ts = headers.get('svix-timestamp'), given = headers.get('svix-signature');
  if (!env.EMAIL_WEBHOOK_SECRET || !id || !ts || !given || !(Math.abs(Date.now() / 1000 - Number(ts)) <= 300)) return false;
  const key = await crypto.subtle.importKey('raw', b64(env.EMAIL_WEBHOOK_SECRET.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)))));
  return given.split(' ').some(part => safeEqual(part.split(',')[1] || '', want));
}
async function webhook(c) {
  const body = await readBody(c.req, 100000);
  if (body === null) return json({ error: 'too large' }, { status: 413 });
  if (!await verified(c.env, c.req.headers, body)) return json({ error: 'bad signature' }, { status: 401 });
  let event; try { event = JSON.parse(body); } catch { return json({ error: 'invalid JSON' }, { status: 400 }); }
  const reason = event.type === 'email.complained' ? 'complaint' : event.type === 'email.bounced' && event.data?.bounce?.type !== 'Transient' ? 'bounce' : null;
  if (reason) for (const to of [event.data?.to].flat()) { const e = email(to); if (e) await unsubscribe(c.env, e, reason); }
  return json({ ok: true });
}

// The scheduled Worker calls this. It needs no token: it only does work that is already due, one step per call,
// and at most once every four minutes however often it is called.
async function tick(c) {
  const at = Date.now();
  const claim = await run(c.env, "INSERT INTO settings(name,value) VALUES('tick',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value WHERE CAST(settings.value AS INTEGER)<=?", String(at), at - 240000);
  if (!claim.changes) return json({ ok: true, waited: true });
  const step = Math.floor(at / 300000) % 3;
  if (step === 0) await scheduleDue(c.env);
  else if (step === 1 || !paymentsReady(c.env)) await deliver(c.env);
  else await reconcile(c.env);
  return json({ ok: true });
}

export const routes = [
  ['GET', '/priority', priorityPage],
  ['POST', '/priority', priority],
  ['GET', '/free', freeForm],
  ['POST', '/free', subscribe],
  ['GET', '/free/confirm', async c => await confirmParams(c) ? shell(c, { noindex: true, focused: true }, 'Confirm your briefing', h`<form method="post" action="${c.url.pathname + c.url.search}"><button class="btn">Yes, confirm my subscription</button></form>`) : badLink(c)],
  ['POST', '/free/confirm', confirm],
  ['GET', '/unsubscribe', async c => await verifyLink(c.env, c.url, 'unsubscribe') ? shell(c, { noindex: true, focused: true }, 'Unsubscribe', h`<p>Stop all marketing email from us to this address.</p><form method="post" action="${c.url.pathname + c.url.search}"><button class="btn">Unsubscribe</button></form>`) : badLink(c)],
  // external: mail providers post here for one-click unsubscribe; the signature is the authority.
  ['POST', '/unsubscribe', async c => { const q = await verifyLink(c.env, c.url, 'unsubscribe'); if (!q) return badLink(c); await unsubscribe(c.env, q.e); return message(c, 'You are unsubscribed', 'We will not send you any more marketing email.'); }, { external: true }],
  ['GET', '/preferences', preferences],
  ['POST', '/preferences', preferences],
  ['GET', '/contact', contact],
  ['POST', '/contact', sendRequest(f => f.topic === 'refund' ? 'refund' : 'contact')],
  ['GET', '/enterprise', enterprise],
  ['POST', '/enterprise', sendRequest(() => 'enterprise')],
  ['GET', '/corrections', corrections],
  ['POST', '/corrections', sendRequest(() => 'correction')],
  ['GET', '/coverage', coverage],
  ['POST', '/coverage', sendCoverage],
  ['GET', '/api/ingest', async c => await bearer(c, c.env.INGEST_TOKEN) ? json(await publishedKeys(c.env)) : denied(), { external: true }],
  ['POST', '/api/ingest', publish, { external: true }],
  ['POST', '/api/cron/email', cron, { external: true }],
  ['POST', '/api/tick', tick, { external: true }],
  ['POST', '/api/email/webhook', webhook, { external: true }]
];
