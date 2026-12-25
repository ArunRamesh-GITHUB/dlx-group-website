import { ASSETS } from '../layout.js';
// Free briefing form and priority-access form. Both post to routes in pages/growth.js.
import { h } from '../html.js';
import { BRAND, emailReady, selling } from '../config.js';
import { weeklyReady } from '../sales.js';

export const OFFER = 'Get selected local construction projects delivered to your inbox every week.';
export const CONSENT = 'Email me the free DLX Intelligence briefing: a sample, a few short introductory emails including details of paid membership, and up to five selected opportunities weekly when enough matching data exists. I can unsubscribe at any time.';
// Used until a weekly send is really running: nothing here promises one.
export const LATER_OFFER = 'Get selected local construction projects by email.';
const LATER_CONSENT = 'Email me the free DLX Intelligence briefing when it starts: a sample, a few short introductory emails including details of paid membership, and selected opportunities when enough matching data exists, never more often than weekly. I can unsubscribe at any time.';
const weeklyFor = c => weeklyReady(c.env) || (c.env.ENVIRONMENT !== 'production' && c.previewState === 'live');
export const briefing = c => weeklyFor(c) ? { offer: OFFER, consent: CONSENT, note: emailReady(c.env) ? '' : 'The briefing has not started yet. Nothing is sent until you confirm.' }
  : { offer: LATER_OFFER, consent: LATER_CONSENT, note: 'It starts when email goes live. Nothing is sent until you confirm.' };
export const PRIORITY_CONSENT = 'Email me when DLX Intelligence Pro membership opens. This address is used for that only.';

export const LIST_CONSENT = `Email me DLX Intelligence news, including local building projects and when new features open. I can unsubscribe at any time by emailing ${BRAND.email}.`;

export const honeypot = () => h`<div style="position:absolute;left:-9999px" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>`;
const hiddenFields = values => Object.entries(values).map(([k, v]) => v ? h`<input type="hidden" name="${k}" value="${v}">` : '');
// The stylesheet travels with the form, so pages need no extra setup.
export const styles = h`<link rel="stylesheet" href="/css/signup.css?v=${ASSETS}">`;
const emailField = () => h`<label class="signup-email">Email<input name="email" type="email" autocomplete="email" required maxlength="200" placeholder="you@yourfirm.co.uk"></label>`;

export const signupForm = (c, { area = '', trade = '' } = {}) => {
  if (!selling(c.env)) return priorityForm(c, { area, trade });
  const b = briefing(c);
  return h`${styles}<form method="post" action="/free" class="signup">
<p class="signup-offer"><strong>${b.offer}</strong></p>${hiddenFields({ area, trade })}${honeypot()}
<div class="signup-row">${emailField()}<button class="btn btn-primary" type="submit">Send me projects</button></div>
<label class="signup-consent"><input type="checkbox" name="consent" value="yes" required><span>${b.consent} See our <a href="/privacy">privacy notice</a>.</span></label>
${b.note ? h`<p class="fine">${b.note}</p>` : ''}</form>`;
};

export const priorityForm = (c, { area = '', trade = '', outcode = '', radius = '' } = {}) => !selling(c.env) ? h`${styles}<form method="post" action="/priority" class="signup">
<p class="signup-offer"><strong>Get DLX Intelligence news by email.</strong></p>${hiddenFields({ area, trade, outcode, radius })}${honeypot()}
<div class="signup-row">${emailField()}<button class="btn btn-primary" type="submit">Join the list</button></div>
<p class="fine">${LIST_CONSENT} <a href="/privacy">Privacy notice</a>.</p></form>` : h`${styles}<form method="post" action="/priority" class="signup">
<p class="signup-offer"><strong>Priority access: be told when Pro membership opens.</strong></p>${hiddenFields({ area, trade, outcode, radius })}${honeypot()}
<div class="signup-row">${emailField()}<button class="btn btn-primary" type="submit">Register interest</button></div>
<p class="fine">We will only email you about membership opening. This does not sign you up to anything else, and you pay nothing now. <a href="/privacy">Privacy notice</a>.</p></form>`;
