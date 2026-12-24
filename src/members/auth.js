// Passwordless sign-in. Accounts are only created by verified payment, or for administrators.
import { h } from '../html.js';
import { redirect, form, rateLimit, sha256, token, email as cleanEmail } from '../http.js';
import { one, run, now } from '../db.js';
import { findOrCreateUser, startSession, endSession, isAdmin } from '../session.js';
import { queueEmail } from '../queue.js';
import { deliver } from '../email.js';
import { siteUrl } from '../stripe.js';
import { view, browserAdvice, hidden } from './common.js';

const MINUTES = 20;
export function safeNext(next) {
  const n = String(next || '');
  return n.length < 400 && /^\/(?![\/\\])[^\\\x00-\x20]*$/.test(n) ? n : '/dashboard';
}

export async function sendLoginLink(env, address, next, dedupe) {
  if (dedupe && await one(env, 'SELECT 1 FROM outbox WHERE dedupe=?', dedupe)) return;
  const t = token(), hash = await sha256(t);
  await run(env, 'INSERT INTO login_tokens(token_hash,email,expires,next) VALUES(?,?,?,?)', hash, address, new Date(Date.now() + MINUTES * 60000).toISOString(), safeNext(next));
  await queueEmail(env, { to: address, template: 'login', data: { link: siteUrl(env) + '/login/verify?t=' + t }, dedupe: dedupe || 'login:' + hash.slice(0, 32) });
}

const loginPage = (c, next, error) => view(c, 'Log in', h`<h1>Log in</h1>${browserAdvice(c)}<p>Enter your membership email address and we will send you a sign-in link. There is no password.</p>
${error ? h`<p class="notice notice-error" role="alert">${error}</p>` : ''}
<form method="post" action="/login">${hidden({ next })}<div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" required></div><button class="btn btn-block">Email me a sign-in link</button></form>`, { narrow: true, focused: true, status: error ? 400 : 200 });

const expired = c => view(c, 'Link expired', h`<h1>That link has expired or been used</h1><p>Sign-in links work once, for ${MINUTES} minutes.</p><p><a class="btn" href="/login">Send a new link</a></p>`, { narrow: true, focused: true, status: 400 });
const liveToken = async (c, t) => /^[a-f0-9]{64}$/.test(t) && one(c.env, 'SELECT * FROM login_tokens WHERE token_hash=? AND used IS NULL AND expires>?', await sha256(t), now());

export const routes = [
  ['GET', '/login', async c => c.user ? redirect(safeNext(c.url.searchParams.get('next'))) : loginPage(c, safeNext(c.url.searchParams.get('next')))],
  ['POST', '/login', async c => {
    await rateLimit(c.env, c.req, 'login', 5, 900);
    const input = await form(c.req), address = cleanEmail(input.email), next = safeNext(input.next);
    if (!address) return loginPage(c, next, 'Please enter a valid email address.');
    const known = await one(c.env, 'SELECT 1 FROM users WHERE email=?', address) || isAdmin(c.env, { email: address });
    // At most three live links per address, however many places the requests come from.
    if (known && (await one(c.env, 'SELECT COUNT(*) n FROM login_tokens WHERE email=? AND used IS NULL AND expires>?', address, now())).n < 3) {
      await sendLoginLink(c.env, address, next);
      // Send now; the scheduled Worker only has to retry failures.
      c.ctx.waitUntil?.(deliver(c.env, { limit: 2 }));
    }
    return view(c, 'Check your email', h`<h1>Check your email</h1><p>If that address has a membership, a sign-in link is on its way. It works once and lasts ${MINUTES} minutes. Check your spam folder too.</p>`, { narrow: true, focused: true });
  }],
  // GET only shows a button: email scanners that open links cannot use up the token.
  ['GET', '/login/verify', async c => {
    const t = c.url.searchParams.get('t') || '';
    if (!await liveToken(c, t)) return expired(c);
    return view(c, 'Confirm sign-in', h`<h1>Confirm sign-in</h1>${browserAdvice(c)}<form method="post" action="/login/verify">${hidden({ t })}<button class="btn btn-block">Sign me in</button></form>`, { narrow: true, focused: true });
  }],
  ['POST', '/login/verify', async c => {
    await rateLimit(c.env, c.req, 'verify', 20, 900);
    const row = await liveToken(c, String((await form(c.req)).t || ''));
    if (!row || !(await run(c.env, 'UPDATE login_tokens SET used=? WHERE token_hash=? AND used IS NULL', now(), row.token_hash)).changes) return expired(c);
    let user = await one(c.env, 'SELECT * FROM users WHERE email=?', row.email);
    if (!user && isAdmin(c.env, { email: row.email })) user = await findOrCreateUser(c.env, row.email);
    if (!user) return expired(c);
    return redirect(safeNext(row.next), { 'Set-Cookie': await startSession(c.env, user.id) });
  }],
  ['POST', '/logout', async c => redirect('/', { 'Set-Cookie': await endSession(c.env, c.req) })]
];
