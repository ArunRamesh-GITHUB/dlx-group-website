// Templates and outbox delivery. Queueing is in queue.js, scheduling in growth/schedule.js.
// Project facts come only from search()+publicView (memberView only for current members).
import { all, one, run, now } from './db.js';
import { search, publicView, memberView } from './data.js';
import { BRAND, config, emailReady, selling, price as planPrice } from './config.js';
import { LOCATIONS, AUDIENCES, STATUSES } from './taxonomy.js';
import { isMember } from './session.js';
import { emailSettings } from './growth/schedule.js';
import { signedLink, unsubscribeLink, preferencesLink } from './growth/links.js';
import { OFFER, LATER_OFFER } from './ui/signup.js';
import { contractText } from './subscription.js';
import { weeklyReady } from './sales.js';

const site = env => env.SITE_URL || '';
const areaName = a => (LOCATIONS[a] || LOCATIONS['east-midlands']).name;
const matching = (env, d, limit = 100) => search(env, { area: LOCATIONS[d.area] ? d.area : 'east-midlands', trades: AUDIENCES[d.trade]?.trades || [], limit });
const line = (env, v) => [`- ${v.title}`, `  ${v.location_label} (${v.authority}). ${STATUSES[v.status] || v.status}, ${v.type_label}.${v.month ? ' ' + v.month + '.' : ''}`,
  v.summary ? `  ${v.summary.slice(0, 200)}` : '', `  ${site(env)}/projects/${v.id}`].filter(Boolean).join('\n');
const credits = rows => [...new Set(rows.map(r => r.attribution).filter(Boolean))].join('; ');
const examples = (env, rows) => rows.length
  ? `${rows.map(v => line(env, v)).join('\n\n')}\n\nData: ${credits(rows)}\nA planning record is not a confirmed contract, tender or start date.`
  : 'We do not have a current record matching your choices to show today, so we have not included any examples.';
// Best local examples first: featured, approved, described, larger, then newest. Refused and withdrawn are left out.
const score = p => [p.featured ? 1 : 0, p.status === 'approved' ? 1 : 0, p.public_summary ? 1 : 0, p.units || 0, p.decided || p.submitted || ''];
const better = (a, b) => { const x = score(a), y = score(b), i = x.findIndex((v, n) => v !== y[n]); return i < 0 ? 0 : x[i] < y[i] ? 1 : -1; };
const best = async (env, d) => (await matching(env, d)).all.filter(p => !['refused', 'withdrawn'].includes(p.status)).sort(better);
// skip lets later emails show different records; with too few, the best are repeated.
const pick = async (env, d, n, skip = 0) => { const rows = await best(env, d); return rows.slice(rows.length > skip ? skip : 0).slice(0, n).map(publicView); };
const forWhat = d => `${AUDIENCES[d.trade] ? AUDIENCES[d.trade].plural.toLowerCase() + ' in ' : ''}${areaName(d.area)}`;
const mail = (subject, ...paragraphs) => ({ subject, text: paragraphs.filter(Boolean).join('\n\n') });

const GUIDE = [
  'Reading a planning record for your trade:',
  '- "Awaiting decision" means nothing is permitted yet. Useful for an early introduction, not for pricing.',
  '- "Approved" means permission was granted. It does not mean work has been let, funded or started.',
  '- Conditions applications can suggest someone is preparing to build, but they do not prove it.',
  '- Think about timing: groundworks come early, roofing and windows follow the structure, kitchens and flooring come late.',
  '- Check the original record before you contact anyone. Do not send marketing email or texts to private householders without consent, and screen calls against the Telephone Preference Service.'
].join('\n');

export const templates = {
  'owner-notice': async (d, env) => d.kind === 'priority' ? mail('Website: new email list sign-up', `${d.from} joined the email list.`, 'The full list is under Requests in the admin area.') : mail(`Website: new ${d.kind || 'sign-up or message'}`, `${d.from || 'Someone'} sent a ${d.kind || 'sign-up or message'} on the website.`, 'Full details are under Requests in the admin area.'),
  confirm: async (d, env) => mail('Confirm your free briefing', 'Someone (we hope you) asked for the free DLX Intelligence briefing using this address.', weeklyReady(env) ? OFFER : LATER_OFFER, `Confirm here:\n${d.link}`, 'The link lasts 7 days. If this was not you, ignore this email and you will not get the briefing.', d.off && `Remove this address:\n${d.off}`, BRAND.legal),
  sample: async (d, env) => mail(`Your first local projects: ${forWhat(d)}`, 'You are on. Here are some of the strongest current records we hold for your choices.', examples(env, await pick(env, d, 3))),
  day2: async (d, env) => mail(`One to look at: ${forWhat(d)}`, 'Open the record, check the council source, then decide whether an introduction is worthwhile.', examples(env, await pick(env, d, 1, 3))),
  day4: async (d, env) => mail('How to turn planning records into work', GUIDE, `Search current records: ${site(env)}/opportunities`),
  day7: async (d, env) => mail(`Project roundup: ${forWhat(d)}`, 'The strongest records matching your choices.', examples(env, await pick(env, d, 5))),
  day10: async (d, env) => {
    if (!selling(env)) return { subject: '', text: '', skip: true };
    const cfg = await config(env);
    return mail(`What ${cfg.plan.name} adds to your week`, `Membership costs ${planPrice(cfg)} per ${cfg.plan.interval}. It adds the fuller record (including address, reference and source link where available), saved searches with alerts, project tracking and CSV export.`, 'Examples of records, in the free view:', examples(env, await pick(env, d, 3)), `Details: ${site(env)}/pricing`);
  },
  day14: async (d, env) => {
    const cfg = await config(env), r = await matching(env, d, 1), enough = r.total >= cfg.minCurrentForSale;
    return mail(`Your summary: ${forWhat(d)}`, r.total ? `We currently hold ${r.total} current record${r.total === 1 ? '' : 's'} for ${forWhat(d)}.\n${Object.entries(r.stages).map(([k, n]) => `- ${STATUSES[k] || k}: ${n}`).join('\n')}` : `We do not currently hold a current record for ${forWhat(d)}.`,
      enough ? `If that is useful, membership details are here: ${site(env)}/pricing` : 'That is limited coverage, so we would not suggest paying for it yet.');
  },
  weekly: async (d, env) => {
    const seen = new Set(d.seen || []), rows = (await best(env, d)).filter(p => !seen.has(p.id)).slice(0, 5).map(publicView);
    return { ...mail(`This week: ${forWhat(d)}`, `${rows.length} selected opportunit${rows.length === 1 ? 'y' : 'ies'} for you.`, examples(env, rows)), skip: !rows.length, ids: rows.map(r => r.id) };
  },
  'new-coverage': async (d, env) => {
    const r = await matching(env, d, 3);
    return { ...mail(`Coverage update: ${areaName(d.area)}`, `You asked us to tell you about ${forWhat(d)}. We now hold ${r.total} current record${r.total === 1 ? '' : 's'}.`, examples(env, await pick(env, d, 3))), skip: !r.total };
  },
  alert: async (d, env) => {
    const user = d.userId && await one(env, 'SELECT * FROM users WHERE id=?', d.userId), member = await isMember(env, user), rows = [];
    const ids = (d.ids || []).slice(0, 10);
    if (ids.length) rows.push(...await all(env, `SELECT * FROM projects WHERE state='published' AND commercial_reuse=1 AND id IN (${ids.map(() => '?')})`, ...ids));
    const body = member
      ? rows.map(memberView).map(v => `${line(env, { ...v, month: (v.decided || v.submitted || '').slice(0, 7) })}${v.address ? `\n  Address: ${v.address}` : ''}${v.ref ? `\n  Reference: ${v.ref}` : ''}`).join('\n\n') + `\n\nData: ${credits(rows)}`
      : examples(env, rows.map(publicView));
    return { ...mail(`New matches: ${String(d.name || 'your saved search').slice(0, 80)}`, body, `Manage or turn off alerts: ${site(env)}/dashboard`, BRAND.legal), skip: !member || !rows.length };
  },
  login: async d => mail('Your login link', `Log in to DLX Intelligence:\n${d.link}`, 'If you did not ask for this, ignore this email.', BRAND.legal),
  welcome: async (d, env) => mail('Welcome to DLX Intelligence: your subscription confirmation and terms', `Your membership is active${d.price ? ` at ${d.price} a month` : ''}${d.joined ? `. You joined on ${d.joined}` : ''}.`, `Get started:\n${d.link}`,
    d.consent ? `Confirmation of what you agreed when joining:\n"${d.consent}"` : '',
    `How to cancel: at any time from your Billing page (${site(env)}/account/billing) or by emailing ${BRAND.email}. To cancel within 14 days after the day you joined and get a full refund, use the same page or email us.`,
    'Keep this email. The full terms of your subscription follow.', contractText(env, await config(env)), BRAND.legal),
  'renewal-reminder': async (d, env) => mail(`Reminder: your DLX Intelligence subscription renews${d.date ? ` on ${d.date}` : ' soon'}`,
    `Unless you cancel first, you will be charged ${d.amount || 'your subscription price'}${d.date ? ` on ${d.date}` : ''}.${d.last ? ` Your previous payment was ${d.last}.` : ''}`,
    `After that you will keep being charged ${d.price || 'every month'}, with the next payment one month later, until you cancel. If you do not cancel, the minimum you will pay is this renewal payment.`,
    `To stop the payment, cancel before the renewal date: sign in and press "Cancel subscription" here:\n${d.link || site(env) + '/account/billing'}`, `Or email ${BRAND.email}.`, BRAND.legal),
  'payment-failed': async d => mail('Your payment did not go through', d.first ? `You have not been charged and your membership has not started. Try again here:\n${d.link}` : `We could not take your subscription payment. Update your payment details here:\n${d.link}`, BRAND.legal),
  cancelled: async d => mail('Your subscription is cancelled: end of contract notice', d.until ? `Your subscription ends on ${d.until}. You keep access until then and will not be charged again.` : `Your subscription ${d.on ? `ended on ${d.on}` : 'has ended'}. You will not be charged again.`,
    'If you cancelled within 14 days after the day you joined, we refund what you paid within 14 days of your cancellation, to the payment method you used.', `Questions: ${BRAND.email}`, BRAND.legal),
  'trade-confirm': async d => mail('Confirm your place on the subcontract work list', 'Someone (we hope you) joined the DLX Intelligence subcontract work list with this address.', `Confirm here:\n${d.link || ''}`, 'The link lasts 7 days. If this was not you, ignore this email.', d.off && `Unsubscribe from everything:\n${d.off}`, BRAND.legal),
};

const SEQUENCE = ['sample', 'day2', 'day4', 'day7', 'day10', 'day14'];
const NEEDS_CONFIRMED = [...SEQUENCE, 'weekly'];
const MAX_ATTEMPTS = 5;
export const redact = s => String(s || '').replace(/([?&#](?:token|t|s|key|code|nonce)=)[\w.%-]+/gi, '$1[hidden]').replace(/(\/login\/)[\w.-]{16,}/g, '$1[hidden]');

// Builds the message for an outbox row, without sending. Returns {subject,text,headers,skip,data}.
export async function render(env, row) {
  let data = JSON.parse(row.data || '{}');
  if (NEEDS_CONFIRMED.includes(row.template)) {
    const sub = await one(env, 'SELECT prefs FROM subscribers WHERE email=?', row.email);
    data = { ...data, ...JSON.parse(sub?.prefs || '{}') };
    if (row.template === 'weekly') data.seen = (await all(env, "SELECT data FROM outbox WHERE email=? AND template='weekly' AND id<>? ORDER BY id DESC LIMIT 12", row.email, row.id || 0)).flatMap(r => JSON.parse(r.data).ids || []);
  }
  let x;
  if (row.template === 'confirm' && data.at) {
    // Signed now, not at sign-up. Reused for a day so that a retry sends the provider an identical message.
    x = Number(data.x) > Date.now() + 6 * 864e5 ? data.x : String(Date.now() + 7 * 864e5);
    data.link = await signedLink(env, '/free/confirm', 'confirm', row.email, { area: data.area || '', trade: data.trade || '', at: data.at, x });
    data.off = await unsubscribeLink(env, row.email);
  }
  if (row.template === 'trade-confirm') {
    x = Number(data.x) > Date.now() + 6 * 864e5 ? data.x : String(Date.now() + 7 * 864e5);
    data.link = await signedLink(env, '/trades/confirm', 'trade-confirm', row.email, { at: data.at, x });
    data.off = await unsubscribeLink(env, row.email);
  }
  if (!templates[row.template]) throw new Error('unknown template ' + row.template);
  const m = await templates[row.template](data, env), headers = {};
  let text = m.text;
  if (row.kind === 'marketing') {
    const off = await unsubscribeLink(env, row.email);
    const prefs = NEEDS_CONFIRMED.includes(row.template) ? `\nChange your preferences: ${await preferencesLink(env, row.email)}` : '';
    text += `\n\n--\n${BRAND.legal}\nContact: ${BRAND.email}${prefs}\nUnsubscribe: ${off}`;
    headers['List-Unsubscribe'] = `<${off}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }
  return { subject: m.subject, text, headers, skip: m.skip, ids: m.ids, x };
}

// Why a row must not be sent now, or null.
async function blocked(env, row) {
  const s = await one(env, 'SELECT reason FROM suppressions WHERE email=?', row.email);
  if (s && (row.kind === 'marketing' || s.reason === 'bounce' || (s.reason === 'complaint' && ['confirm', 'trade-confirm', 'alert'].includes(row.template)))) return 'suppressed: ' + s.reason;
  if (NEEDS_CONFIRMED.includes(row.template) && !await one(env, "SELECT 1 FROM subscribers WHERE email=? AND status='confirmed'", row.email)) return 'not subscribed';
  if (SEQUENCE.includes(row.template)) {
    const u = await one(env, 'SELECT * FROM users WHERE email=?', row.email);
    if (await isMember(env, u)) return 'already a member';
  }
  return null;
}
const testRecipient = (env, to) => {
  const address = to.toLowerCase(), domain = String(env.EMAIL_TEST_DOMAIN || '').toLowerCase().replace(/^@/, '');
  return (domain && address.endsWith('@' + domain)) || String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).includes(address);
};
const sentSince = async (env, since) => (await one(env, "SELECT COUNT(*) n FROM outbox WHERE status='sent' AND sent_at>=?", since)).n;

// The default batch keeps one request within the D1 free-plan limit of 50 queries (about 12 per message).
export async function deliver(env, { limit = 3 } = {}) {
  const mode = ['test', 'live'].includes(env.EMAIL_MODE) ? env.EMAIL_MODE : 'preview';
  const result = { mode, sent: 0, preview: 0, skipped: 0, retry: 0, failed: 0, capped: 0 };
  // On the live site a preview run would use up mail that is waiting for email to be switched on.
  if (mode === 'preview' && !emailReady(env)) return { ...result, held: true };
  if (mode !== 'preview' && !(env.RESEND_API_KEY && env.EMAIL_FROM)) return { ...result, error: 'email provider not configured' };
  const settings = await emailSettings(env), t = now();
  let day = await sentSince(env, t.slice(0, 10)), month = await sentSince(env, t.slice(0, 7));
  // 'sending' rows whose lease expired are retried; the Idempotency-Key stops the provider sending twice.
  const rows = await all(env, "SELECT * FROM outbox WHERE status IN ('queued','sending') AND send_after<=? ORDER BY (kind='transactional' AND template<>'alert') DESC, send_after, id LIMIT ?", t, Math.min(Math.max(Number(limit) || 0, 0), 100));
  for (const row of rows) {
    // Marketing stops short of the cap so that login and billing mail can still go out.
    const reserve = row.kind === 'marketing' || row.template === 'alert' ? settings.transactionalReserve : 0;
    if (mode !== 'preview' && (day >= settings.dailyCap - reserve || month >= settings.monthlyCap - reserve)) { result.capped++; continue; }
    const claim = await run(env, "UPDATE outbox SET status='sending',attempts=attempts+1,send_after=? WHERE id=? AND status=? AND attempts=?", new Date(Date.now() + 6e5).toISOString(), row.id, row.status, row.attempts);
    if (!claim.changes) continue;
    const attempts = row.attempts + 1;
    const finish = (status, error = null) => run(env, 'UPDATE outbox SET status=?,error=? WHERE id=?', status, error, row.id);
    try {
      const why = await blocked(env, row);
      if (why) { await finish('cancelled', why); result.skipped++; continue; }
      const m = await render(env, row);
      if (m.skip) { await finish('skipped', 'nothing to send'); result.skipped++; continue; }
      if (m.ids || m.x) await run(env, 'UPDATE outbox SET data=? WHERE id=?', JSON.stringify({ ...JSON.parse(row.data), ...(m.ids && { ids: m.ids }), ...(m.x && { x: m.x }) }), row.id);
      await run(env, 'UPDATE outbox SET subject=?,body=? WHERE id=?', m.subject, m.text, row.id);
      // Test mode on the live site: real people's mail waits for live mode.
      if (mode === 'test' && !emailReady(env) && !testRecipient(env, row.email)) {
        await run(env, "UPDATE outbox SET status='queued',attempts=?,send_after=? WHERE id=?", row.attempts, new Date(Date.now() + 864e5).toISOString(), row.id);
        result.skipped++; continue;
      }
      if (mode === 'preview' || (mode === 'test' && !testRecipient(env, row.email))) { await finish('preview', mode === 'test' ? 'not a test recipient' : null); result.preview++; continue; }
      const res = await (env.fetch || fetch)('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'outbox-' + row.id },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [row.email], reply_to: BRAND.email, subject: m.subject, text: m.text, headers: m.headers })
      });
      if (!res.ok) throw Object.assign(new Error('provider returned ' + res.status), { permanent: res.status >= 400 && res.status < 500 && res.status !== 429 });
      const id = (await res.json().catch(() => ({}))).id ?? null;
      // Sent mail does not need its login or billing links kept.
      const keep = row.kind === 'marketing' || row.template === 'alert';
      await run(env, "UPDATE outbox SET status='sent',sent_at=?,provider_id=?,error=NULL,body=?,data=CASE WHEN ? THEN data ELSE '{}' END WHERE id=?", now(), id, keep ? m.text : redact(m.text), keep ? 1 : 0, row.id);
      result.sent++; day++; month++;
    } catch (e) {
      const final = e.permanent || attempts >= MAX_ATTEMPTS;
      await run(env, 'UPDATE outbox SET status=?,error=?,send_after=? WHERE id=?', final ? 'failed' : 'queued', String(e.message).slice(0, 200), new Date(Date.now() + 3e5 * 4 ** (attempts - 1)).toISOString(), row.id);
      result[final ? 'failed' : 'retry']++;
    }
  }
  return result;
}
