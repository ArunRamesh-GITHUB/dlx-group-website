// DRAFTS for professional review. See memo/web/COMPLIANCE_REVIEW.md in the private repo for open points.
import { h } from '../html.js';
import { page } from '../layout.js';
import { redirect, setCookie, cookies } from '../http.js';
import { BRAND, price } from '../config.js';

const UPDATED = '23 December 2026';
const doc = (title, body) => c => page(c, { title }, h`<article class="wrap narrow section"><h1>${title}</h1><p class="notice">Draft awaiting legal review. Last updated ${UPDATED}.</p>${body(c)}<p class="fine">${BRAND.legal} Contact: <a href="mailto:${BRAND.email}">${BRAND.email}</a></p></article>`);

const privacy = doc('Privacy policy', () => h`
<h2>Who we are</h2><p>DLX Solutions Group Limited, trading as DLX Intelligence, is the controller of the personal data described here.</p>
<h2>What we collect and why</h2><div class="table-wrap"><table><thead><tr><th>Data</th><th>Why</th><th>Lawful basis</th></tr></thead><tbody>
<tr><td>Email address, search preferences, saved items and notes</td><td>To provide your account</td><td>Contract</td></tr>
<tr><td>Subscription status and payment references (card details are held by Stripe, not us)</td><td>Billing, refunds, accounting</td><td>Contract and legal obligation</td></tr>
<tr><td>Newsletter email, area, trade and consent record</td><td>To send the briefing you asked for</td><td>Consent</td></tr>
<tr><td>Cookieless usage statistics (a daily-changing identifier, page, campaign tag, button clicked, mobile or desktop)</td><td>To improve the service</td><td>Legitimate interests; you can object on the <a href="/cookies">cookies page</a></td></tr>
<tr><td>Enquiries and correction requests</td><td>To respond</td><td>Legitimate interests or legal obligation</td></tr></tbody></table></div>
<h2>Planning records</h2><p>We publish information from public planning records under open licences. Addresses can relate to individuals. We remove records whose description appears to name a person, show only street level to non-subscribers, and do not collect applicant names or contact details. To object or ask for removal, use the <a href="/corrections">correction and removal form</a>.</p>
<h2>Who processes data for us</h2><p>Cloudflare (hosting and database), Stripe (payments) and our email delivery provider. Some process data outside the UK under recognised safeguards.</p>
<h2>How long we keep it</h2><ul><li>Account data: while you subscribe and 12 months after, unless you ask us to delete it sooner.</li><li>Payment records: six years.</li><li>Newsletter data: until you unsubscribe; we then keep only your address on a suppression list.</li><li>Usage statistics: 14 months.</li><li>Enquiries: 12 months.</li></ul>
<h2>Your rights</h2><p>You can ask to access, correct, delete, restrict or port your data, or object to its use. Email us. You can complain to the Information Commissioner's Office at ico.org.uk.</p>`);

const terms = doc('Terms of service and subscription terms', c => h`
<h2>The service</h2><p>DLX Intelligence is a subscription to a searchable collection of planning and development records with our own classification. A record is not a confirmed contract, tender, buyer, start date or requirement for any goods or services. Coverage varies by area and is shown on the <a href="/data-sources">data sources page</a>.</p>
<h2>Subscription</h2><p>${c.cfg.plan.name} costs ${price(c.cfg)} a month, charged when you join and then monthly until you cancel. We are not VAT registered. We will tell you before any price change takes effect.</p>
<h2>Cancellation</h2><p>Cancel online from Account, then Billing, at any time. Access continues to the end of the paid period. Your cancellation and refund rights are in the <a href="/refund-policy">refund policy</a>.</p>
<h2>Acceptable use</h2><ul><li>One person per account. Do not share logins.</li><li>Do not scrape, bulk copy, resell or republish the service or its exports.</li><li>Follow data protection and marketing law when contacting anyone. Do not send marketing email or texts to private individuals without their consent, and screen calls against the Telephone Preference Service.</li><li>Do not use records to harass, discriminate or cause distress.</li></ul>
<h2>Data licensing</h2><p>Source records are published under their stated licences, shown with each record, and remain subject to them. Our classification, presentation and software are ours.</p>
<h2>Accuracy and liability</h2><p>Sources can be wrong or out of date. Check the council record before acting. We do not exclude liability that cannot be excluded by law, including your statutory rights as a consumer. Otherwise our total liability is limited to the fees you paid in the previous 12 months.</p>
<h2>Law</h2><p>The law of England and Wales applies.</p>`);

const refunds = doc('Cancellation and refund policy', c => h`
<h2>Cancel any time</h2><p>Use Account, then Billing, or email us. No phone call or form is needed. You keep access to the end of the period you have paid for.</p>
<h2>14-day cooling-off for consumers</h2><p>If you buy mainly for personal rather than business reasons, you have a right to cancel within 14 days. When you join you can ask for access to start immediately. If you then cancel within 14 days, we may keep a proportionate amount for the days used, or, where the law treats the service as digital content and you gave express consent, the right may end when access begins. Email us and we will confirm what applies.</p>
<h2>Faulty service</h2><p>If the service is not as described or not provided with reasonable care, you may be entitled to a repeat of the service or a refund.</p>
${c.cfg.guaranteeEnabled ? h`<h2>14-day money-back guarantee</h2><p>If the service is not useful to your business, tell us within 14 days of your first payment and we will refund it. Once per customer.</p>` : ''}
<h2>How to request</h2><p>Email ${BRAND.email} from your account address, or use the <a href="/contact">contact form</a>. Approved refunds return to the original payment method.</p>`);

const cookiePage = async c => {
  const off = !!cookies(c.req).dlx_optout;
  return doc('Cookie policy', () => h`<p>We use only the cookies needed to run the service and remember your choices. There are no advertising or third-party tracking cookies.</p>
<div class="table-wrap"><table><thead><tr><th>Cookie</th><th>Purpose</th><th>Lasts</th></tr></thead><tbody>
<tr><td>dlx_s</td><td>Keeps you signed in</td><td>30 days</td></tr><tr><td>dlx_co_…</td><td>Links your browser to your checkout</td><td>1 day</td></tr><tr><td>dlx_c</td><td>Remembers which campaign link brought you</td><td>7 days</td></tr><tr><td>dlx_optout</td><td>Remembers that you objected to statistics</td><td>1 year</td></tr></tbody></table></div>
<p>Our statistics do not use cookies.</p><form method="post" action="/cookies"><input type="hidden" name="optout" value="${off ? '0' : '1'}"><button class="btn btn-ghost" type="submit">${off ? 'Allow usage statistics again' : 'Do not count my visits'}</button></form>`)(c);
};
const cookieChoice = async c => {
  const on = (await c.req.formData()).get('optout') === '1';
  return redirect('/cookies', { 'Set-Cookie': on ? [setCookie(c.env, 'dlx_optout', '1', 31536000), setCookie(c.env, 'dlx_c', '', 0)] : setCookie(c.env, 'dlx_optout', '', 0) });
};

export const routes = [['GET', '/privacy', privacy], ['GET', '/terms', terms], ['GET', '/refund-policy', refunds], ['GET', '/cookies', cookiePage], ['POST', '/cookies', cookieChoice]];
