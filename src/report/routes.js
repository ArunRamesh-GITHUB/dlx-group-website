import { selling } from '../config.js';
// The free sample report, as a mobile page and a downloadable PDF. Both show the same public three.
import { h } from '../html.js';
import { page, ukDate } from '../layout.js';
import { send, rateLimit } from '../http.js';
import { sales } from '../sales.js';
import { track } from '../track.js';
import { BRAND } from '../config.js';
import { AUDIENCES, LOCATIONS } from '../taxonomy.js';
import { weekly, reportHead, reportRow, reportPath, nextAction, areaLabel, tradeLabel } from './weekly.js';
import { pdf } from './pdf.js';

const DISCLAIMER = 'A planning record is not a confirmed contract, tender or start date. Match level and possible work are our reading of each planning description.';
async function load(c) {
  const { area, trade } = c.params;
  if (!Object.hasOwn(LOCATIONS, area) || !Object.hasOwn(AUDIENCES, trade)) return null;
  await rateLimit(c.env, c.req, 'report', 90, 600);
  const data = await weekly(c.env, { area, trade });
  return { ...data, items: data.items.slice(0, 3), offer: sales(c, { current: data.total, area, trade }), open: selling(c.env) };
}
const moreText = ({ total, items, offer, open }) => {
  const rest = total - items.length, many = `${rest} more current project${rest === 1 ? '' : 's'}`;
  if (!total) return 'We hold no current matches for this area and trade yet.';
  if (rest <= 0) return 'This sample shows every current match we hold for this area and trade.';
  if (!open && offer.state !== 'member') return `We hold ${many} here.`;
  if (offer.state === 'unsupported') return `We hold ${many} here, but coverage is not yet good enough to charge for.`;
  return offer.state === 'member' ? `Your dashboard has ${many}.` : `Pro members ${offer.state === 'live' ? 'get' : 'will get'} ${many}.`;
};

async function html(c) {
  const data = await load(c); if (!data) return null;
  const { offer } = data, title = `${tradeLabel(data.trade)} shortlist, ${areaLabel(data.area)}`;
  await track(c, 'sample_report_view', { area: data.area, trade: data.trade });
  return page(c, { title, path: reportPath(data), noindex: data.total < c.cfg.minCurrentForSale, styles: ['/css/report.css'], description: `Free sample of current planning projects for ${tradeLabel(data.trade).toLowerCase()} in ${areaLabel(data.area)}.` }, h`<section class="rp-page">
<h1>Your local shortlist</h1><div class="report">${reportHead(data)}
${data.items.length ? h`<ol class="rp-list">${data.items.map((i, n) => reportRow(i, n, true))}</ol>` : ''}</div>
<div class="rp-cta"><p><strong>${moreText(data)}</strong></p><a class="btn btn-block" href="${offer.href}">${offer.cta}</a><p class="fine">${offer.note}</p></div>
${data.items.length ? h`<p class="rp-pdf"><a href="${reportPath(data)}.pdf" download>Download this sample (PDF)</a></p>` : ''}
<p class="fine">${DISCLAIMER}</p>${data.credits.map(x => h`<p class="fine">${x.attribution} <a href="${x.url || '/data-sources'}">${x.licence}</a></p>`)}</section>`);
}

async function download(c) {
  const data = await load(c); if (!data) return null;
  const site = c.env.SITE_URL || c.url.origin;
  const rows = data.items.flatMap((i, n) => [
    { text: `${n + 1}. ${i.title}`, size: 13, bold: true, gap: 14 },
    { text: [i.place, i.status, i.levelLabel, i.marker].filter(Boolean).join(' | ') },
    ...(i.why ? [{ text: i.why, gap: 3 }] : []),
    ...((i.work || []).some(w => typeof w === 'string') ? [{ text: 'Possible work (our reading): ' + i.work.filter(w => typeof w === 'string').join(', '), gap: 3 }] : []),
    { text: 'Next: ' + nextAction(i), bold: true, gap: 3 },
    { text: site + i.href, size: 9 }
  ]);
  const file = pdf([
    { text: BRAND.name, size: 10 }, { text: 'Your local shortlist', size: 20, bold: true, gap: 6 },
    { text: `${tradeLabel(data.trade)} | ${areaLabel(data.area)} | Report date ${ukDate(data.date)}` }, ...rows,
    { text: moreText(data), bold: true, gap: 18 }, { text: `${data.offer.cta}: ${site}${data.offer.href}` }, { text: data.offer.note, size: 9 },
    { text: DISCLAIMER, size: 9, gap: 14 }, ...data.credits.map(x => ({ text: `${x.attribution} ${x.licence}`, size: 9 })),
    { text: BRAND.email, size: 9 }, { text: BRAND.legal, size: 9 }
  ]);
  await track(c, 'sample_report_view', { area: data.area, trade: data.trade, meta: { format: 'pdf' } });
  return send(file, { type: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename="dlx-shortlist-${data.area}-${data.trade}-${data.date}.pdf"`, 'X-Robots-Tag': 'noindex' } });
}

// The PDF route comes first: ':trade' alone would also swallow the extension.
export const routes = [['GET', '/report/:area/:trade\\.pdf', download], ['GET', '/report/:area/:trade', html]];
