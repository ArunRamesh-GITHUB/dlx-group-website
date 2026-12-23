// Free briefing form and priority-access form. Both post to routes in pages/growth.js.
import { h } from '../html.js';
import { emailReady } from '../config.js';

export const OFFER = 'Get selected local construction projects delivered to your inbox every week.';
export const CONSENT = 'Email me the free DLX Intelligence briefing: a sample, a few short introductory emails including details of paid membership, and up to five selected opportunities weekly when enough matching data exists. I can unsubscribe at any time.';
export const PRIORITY_CONSENT = 'Email me when DLX Intelligence Pro membership opens. This address is used for that only.';

export const honeypot = () => h`<div style="position:absolute;left:-9999px" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label></div>`;
const hiddenFields = values => Object.entries(values).map(([k, v]) => v ? h`<input type="hidden" name="${k}" value="${v}">` : '');
// The stylesheet travels with the form, so pages need no extra setup.
const styles = h`<link rel="stylesheet" href="/css/signup.css">`;
const emailField = () => h`<label class="signup-email">Email<input name="email" type="email" autocomplete="email" required maxlength="200" placeholder="you@yourfirm.co.uk"></label>`;

export const signupForm = (c, { area = '', trade = '' } = {}) => h`${styles}<form method="post" action="/free" class="signup">
<p class="signup-offer"><strong>${OFFER}</strong></p>${hiddenFields({ area, trade })}${honeypot()}
<div class="signup-row">${emailField()}<button class="btn btn-primary" type="submit">Send me projects</button></div>
<label class="signup-consent"><input type="checkbox" name="consent" value="yes" required><span>${CONSENT} See our <a href="/privacy">privacy notice</a>.</span></label>
${emailReady(c.env) ? '' : h`<p class="fine">The briefing has not started yet. Nothing is sent until you confirm.</p>`}</form>`;

export const priorityForm = (c, { area = '', trade = '', outcode = '', radius = '' } = {}) => h`${styles}<form method="post" action="/priority" class="signup">
<p class="signup-offer"><strong>Priority access: be told when Pro membership opens.</strong></p>${hiddenFields({ area, trade, outcode, radius })}${honeypot()}
<div class="signup-row">${emailField()}<button class="btn btn-primary" type="submit">Register interest</button></div>
<p class="fine">We will only email you about membership opening. This does not sign you up to anything else, and you pay nothing now. <a href="/privacy">Privacy notice</a>.</p></form>`;
