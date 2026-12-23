import { HttpError, send, redirect, setCookie } from './http.js';
import { STATES } from './sales.js';
import { currentUser, isMember, isAdmin } from './session.js';
import { config, emailReady, BRAND } from './config.js';
import { message } from './layout.js';
import { modules } from './routes.js';

// Signing in cannot work until email is live. Every other form stores what it is given and says so.
const NEEDS_EMAIL = /^\/login(\/|$)/;

// Preview deployments only: ?state=live|prelaunch|unsupported|member|off remembers a sales state to review.
function previewState(c) {
  if (c.env.ENVIRONMENT === 'production') return;
  const asked = c.url.searchParams.get('state');
  const saved = /(?:^|;\s*)dlx_state=([a-z]+)/.exec(c.req.headers.get('Cookie') || '')?.[1];
  c.previewState = STATES.includes(asked || saved) && asked !== 'off' ? asked || saved : '';
  if (asked) c.setState = setCookie(c.env, 'dlx_state', c.previewState, c.previewState ? 86400 : 0);
}

const compile = path => new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$');
const table = modules.flatMap(m => m.routes).map(([method, path, handler, opts]) => ({ method, re: compile(path), handler, opts: opts || {} }));

export async function handle(req, env, ctx = {}) {
  const url = new URL(req.url);
  const c = { req, env, url, ctx, params: {}, user: null, member: false, admin: false, cfg: null };
  try {
    if (!env.DB) return send('<!doctype html><title>DLX Intelligence</title><h1>DLX Intelligence</h1><p>This preview has no database configured yet.</p>', { status: 503 });
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    let match;
    for (const r of table) { const m = r.method === method && r.re.exec(url.pathname); if (m) { match = r; c.params = m.groups || {}; break; } }
    // Cross-site form posts are refused. Signature-checked webhooks and token APIs opt out with {external:true}.
    if (method === 'POST' && !match?.opts.external) {
      const origin = req.headers.get('Origin');
      if (origin ? origin !== url.origin : req.headers.get('Sec-Fetch-Site') === 'cross-site') throw new HttpError(403, 'This request came from another site.');
    }
    c.cfg = await config(env);
    c.user = await currentUser(env, req);
    c.member = await isMember(env, c.user);
    previewState(c);
    c.admin = isAdmin(env, c.user);
    if (match?.opts.auth && !c.user) return redirect('/login?next=' + encodeURIComponent(url.pathname));
    if (match?.opts.admin && !c.admin) return message(c, 'Page not found', 'That page does not exist.', 404);
    if (!emailReady(env) && NEEDS_EMAIL.test(url.pathname)) return message(c, 'Log in is not open yet', `Sign-in links are sent by email, which is not switched on yet. For help, email ${BRAND.email}.`);
    const res = match && await match.handler(c);
    const out = res || message(c, 'Page not found', 'That page does not exist or has moved.', 404);
    if (c.setState) out.headers.append('Set-Cookie', c.setState);
    return out;
  } catch (e) {
    if (e instanceof HttpError) return message(c, 'Something went wrong', e.message, e.status);
    console.error(url.pathname, e?.stack || e);
    return send('<!doctype html><title>Error</title><h1>Something went wrong</h1><p>Please try again shortly.</p>', { status: 500 });
  }
}
