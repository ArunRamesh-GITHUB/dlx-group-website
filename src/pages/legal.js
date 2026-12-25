// DRAFTS for professional review. See memo/web/COMPLIANCE_REVIEW.md in the private repo for open points.
import { h } from '../html.js';
import { page } from '../layout.js';
import { redirect, setCookie, cookies } from '../http.js';
import { selling, BRAND } from '../config.js';
import { contract, keyInfo, cancellationForm, businessAddress, TERMS_VERSION } from '../subscription.js';

const UPDATED = '25 December 2026';
const doc = (title, body) => c => page(c, { title }, h`<article class="wrap narrow section"><h1>${title}</h1><p class="notice">Draft awaiting legal review. Last updated ${UPDATED}.</p>${body(c)}<p class="fine">${BRAND.legal} Contact: <a href="mailto:${BRAND.email}">${BRAND.email}</a></p></article>`);

const privacy = doc('Privacy policy', c => h`
<h2>Who we are</h2><p>DLX Solutions Group Limited, trading as DLX Intelligence (company number 17033961, ICO registration ZC205474), is the controller of the personal data described here. Contact us by email at ${BRAND.email}.</p>
<h2>What we collect and why</h2><div class="table-wrap"><table><thead><tr><th>Data</th><th>Why</th><th>Lawful basis</th></tr></thead><tbody>
<tr><td>Email address, search preferences, saved items and notes</td><td>To provide your account</td><td>Contract</td></tr>
${selling(c.env) ? h`<tr><td>Subscription status and payment references (card details are held by Stripe, not us)</td><td>Billing, refunds, accounting</td><td>Contract and legal obligation</td></tr>` : ''}
<tr><td>Email list address, any area or trade you chose, and consent record</td><td>To email you the news you asked for</td><td>Consent</td></tr>
<tr><td>Newsletter email, area, trade and consent record</td><td>To send the briefing you asked for</td><td>Consent</td></tr>
<tr><td>Cookieless usage statistics (a daily-changing identifier, page, campaign tag, button clicked, mobile or desktop)</td><td>To improve the service</td><td>Legitimate interests; you can object on the <a href="/cookies">cookies page</a></td></tr>
<tr><td>Enquiries, cancellations and correction requests</td><td>To respond and act on them</td><td>Legitimate interests, contract or legal obligation</td></tr>
${selling(c.env) ? h`<tr><td>Your acceptance of our terms (wording, version and time)</td><td>To show what was agreed</td><td>Contract and legitimate interests (handling disputes)</td></tr>` : ''}
<tr><td>A scrambled (hashed) form of your IP address, and sign-in records</td><td>To keep the service secure and stop abuse</td><td>Legitimate interests (security)</td></tr>
<tr><td>Planning records: site addresses and descriptions of proposed work</td><td>To help businesses find construction work</td><td>Legitimate interests (providing information from public registers)</td></tr></tbody></table></div>
<p>You do not have to give us any information${selling(c.env) ? h`, but we cannot provide a subscription without your email address and payment` : ''}. We make no decisions about you by automated means that have legal or similarly significant effects.</p>
<h2>Subcontract work list</h2><p>If you join the list on our <a href="/trades">subcontract work page</a>, we collect your trade, town or postcode area and email address and, only if you choose to add them, your first name, business name, phone number, travel distance, team size, public liability cover, qualifications or cards and availability. We also record which boxes you ticked and their wording, the date and time, and the campaign link you came from. We use this to contact you about subcontract work that fits your trade and area, and to send the weekly projects email if you ask for it. Our lawful basis is your consent. We will not share your details with another firm without asking you first. We keep them until you unsubscribe or ask us to remove them. To stop emails use the unsubscribe link; to have your record deleted, email ${BRAND.email}.</p>
<h2>Phone calls answered by our AI assistant</h2><p>When you phone one of our businesses, an AI assistant may answer. The call is transcribed automatically. We collect your phone number, your name, why you rang, when you would like a call back and the transcript, so that we can deal with your enquiry. Our lawful basis is our legitimate interest in answering enquiries, or taking steps you ask for before a contract. Please do not give card, bank or health details.</p><p>Twilio (calls and texts), OpenAI (speech and AI processing), Supabase (database) and Render (hosting) process this data for us, partly outside the UK, under UK adequacy regulations or contractual safeguards. We keep transcripts for 60 days, call records for 90 days and enquiry details for 180 days. These providers may keep their own logs for limited periods. Your rights and how to complain are set out below.</p>
<h2>Planning records</h2><p>We do not collect this information from the people concerned: it comes from publicly available council planning and brownfield registers, listed on our <a href="/data-sources">data sources page</a>. We publish information from public planning records under open licences. Addresses can relate to individuals. We remove records whose description appears to name a person, show only street level to non-subscribers (subscribers can see the fuller address where the source allows), and do not collect applicant names or contact details. To object or ask for removal, use the <a href="/corrections">correction and removal form</a>.</p>
<h2>Who processes data for us</h2><p>Cloudflare (hosting and database)${selling(c.env) ? ',' : ''}${selling(c.env) ? h` Stripe (payments; it also uses some data as a controller under its own privacy policy)` : ''} and Resend (email delivery). Subscribers receive planning records, which can include addresses. If you use a map, your browser loads map tiles from OpenFreeMap, which receives your IP address. A postcode district or place name you search for may be sent to postcodes.io. Some of these providers process data outside the UK, under UK adequacy regulations or contractual safeguards; ask us for details.</p>
<h2>How long we keep it</h2><ul>${selling(c.env) ? h`<li>Account data: while you subscribe and 12 months after, unless you ask us to delete it sooner.</li><li>Payment records: six years.</li>` : ''}<li>Email list and newsletter data: until you unsubscribe; we then keep only your address on a suppression list.</li><li>Usage statistics: 14 months.</li><li>Enquiries: 12 months.</li></ul>
<h2>Your rights</h2><p>You can ask to access, correct, delete, restrict or port your data, or object to its use, including use based on legitimate interests. Where we rely on consent you can withdraw it at any time, for example with the unsubscribe link. Email us.</p><h2>Complaints</h2><p>To complain about how we use your data, email ${BRAND.email}. We will acknowledge your complaint within 30 days, look into it without undue delay and tell you the outcome. You can also complain to the Information Commissioner's Office at ico.org.uk.</p>`);

// Used while nothing is on sale.
const freeTerms = doc('Terms of use', () => h`<p>DLX Intelligence is free to use at the moment. Nothing is on sale and we take no payments.</p>
<h2>What you get</h2><p>Planning records and public contract listings, and emails if you ask for them. A planning record is not a confirmed contract, tender or start date, and joining a list does not guarantee work. Records can be wrong, incomplete or out of date: check the original source before acting.</p>
<h2>Using the site</h2><p>Do not scrape or bulk copy it, or interfere with its security. You are responsible for how you contact anyone, including data protection and marketing law.</p>
<h2>Our responsibility</h2><p>Nothing here limits your legal rights, or our liability where the law does not allow it to be limited. The law of England and Wales applies.</p>`);

const terms = doc('Terms of service and subscription terms', c => h`<p>Version ${TERMS_VERSION}. We email these terms to each subscriber when they join. Keep that email.</p>
<h2>Key information</h2><ul>${keyInfo(c.cfg).map(x => h`<li>${x}</li>`)}</ul>
${contract(c.env, c.cfg).map(([title, ps]) => h`<h2>${title}</h2>${ps.map(p => h`<p>${p}</p>`)}`)}
<p>See also the <a href="/refund-policy">cancellation and refund policy</a> and cancellation form, the <a href="/data-sources">data sources</a> and the <a href="/privacy">privacy policy</a>.</p>`);

const refunds = doc('Cancellation and refund policy', c => {
  const address = businessAddress(c.env, c.cfg);
  const sections = contract(c.env, c.cfg).filter(([t]) => ['Cancelling', '14-day cancellation and refunds', 'Your legal rights if something is wrong'].includes(t));
  return h`${sections.map(([title, ps]) => h`<h2>${title}</h2>${ps.map(p => h`<p>${p}</p>`)}`)}
<h2>Cancellation form</h2><p>You do not have to use this form: any clear statement is enough. Copy it into an email to ${BRAND.email} if you wish.</p>
<div class="panel">${cancellationForm.map(x => h`<p>${x}</p>`)}</div>${address ? h`<p>Address: ${address}.</p>` : ''}
<p>These are part of the <a href="/terms">subscription terms</a>.</p>`;
});

const cookiePage = async c => {
  const off = !!cookies(c.req).dlx_optout;
  return doc('Cookie policy', () => h`<p>We use cookies to run the service, to remember your choices and, for our own statistics, to remember which campaign link brought you. There are no advertising or third-party tracking cookies.</p>
<div class="table-wrap"><table><thead><tr><th>Cookie</th><th>Purpose</th><th>Lasts</th></tr></thead><tbody>
<tr><td>dlx_s</td><td>Keeps you signed in</td><td>30 days</td></tr>${selling(c.env) ? h`<tr><td>dlx_co_…</td><td>Links your browser to your checkout</td><td>1 day</td></tr>` : ''}<tr><td>dlx_c</td><td>Remembers which campaign link brought you</td><td>7 days</td></tr><tr><td>dlx_optout</td><td>Remembers that you objected to statistics</td><td>1 year</td></tr></tbody></table></div>
<p>Visit counting itself does not use cookies; only the campaign cookie above is used for statistics. You can switch both off here.</p><form method="post" action="/cookies"><input type="hidden" name="optout" value="${off ? '0' : '1'}"><button class="btn btn-ghost" type="submit">${off ? 'Allow usage statistics again' : 'Do not count my visits'}</button></form>`)(c);
};
const cookieChoice = async c => {
  const on = (await c.req.formData()).get('optout') === '1';
  return redirect('/cookies', { 'Set-Cookie': on ? [setCookie(c.env, 'dlx_optout', '1', 31536000), setCookie(c.env, 'dlx_c', '', 0)] : setCookie(c.env, 'dlx_optout', '', 0) });
};

export const routes = [['GET', '/privacy', privacy], ['GET', '/terms', c => (selling(c.env) ? terms : freeTerms)(c)], ['GET', '/refund-policy', c => selling(c.env) ? refunds(c) : redirect('/terms')], ['GET', '/cookies', cookiePage], ['POST', '/cookies', cookieChoice]];
