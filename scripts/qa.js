// Mobile QA and lab performance, using the installed Chromium-based Edge over CDP (no packages).
// node scripts/qa.js <base> <outDir> "/,/find" [--sizes=390x844,1440x900] [--perf] [--text=1.3] [--quiet]
// Lab figures only: they are not real-user field data, and emulation is not a physical phone.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2), flags = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const [base, out, list] = args.filter(a => !a.startsWith('--'));
const ALL = '320x568,360x640,375x667,390x844,393x852,412x915,430x932,844x390,768x1024,1024x768,1440x900,1920x1080';
const perf = 'perf' in flags, sizes = (flags.sizes || (perf ? '390x844' : ALL)).split(',').map(s => s.split('x').map(Number));
const port = 9400 + Math.floor(Math.random() * 300);
const edge = spawn(process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', '--remote-debugging-port=' + port, '--hide-scrollbars', '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'qa-')), 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target; for (let i = 0; i < 60 && !target; i++) { await sleep(300); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { /* not up yet */ } }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
let id = 0; const waiting = new Map(); let errors = [], bytes = 0;
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) return waiting.get(m.id)?.(m.result);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
  if (m.method === 'Network.loadingFinished') bytes += m.params.encodedDataLength;
};
const cdp = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
for (const d of ['Page', 'Runtime', 'Log', 'Network']) await cdp(d + '.enable');
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__v={lcp:0,cls:0};
new PerformanceObserver(l=>{for(const e of l.getEntries())__v.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});
new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)__v.cls+=e.value}).observe({type:'layout-shift',buffered:true});` });
if (perf) {
  // Roughly a mid-range phone on slow 4G.
  await cdp('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 90000 });
  await cdp('Emulation.setCPUThrottlingRate', { rate: 4 });
}

const AUDIT = `(() => {
  const vw = innerWidth, vh = innerHeight, seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden],.sr,.skip,details:not([open])>:not(summary)'); };
  const name = e => (e.tagName + ' ' + (e.textContent || e.name || e.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ')).slice(0, 50);
  const controls = [...document.querySelectorAll('button,summary,select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),a.btn,header a,footer a')].filter(seen);
  const small = controls.filter(e => { const r = e.getBoundingClientRect(); return vw < 700 && (r.height < 47.5 || r.width < 43.5); }).map(name);
  const clipped = [...document.querySelectorAll('h1,h2,h3,p,a,button,li,span,small,strong')].filter(e => seen(e) && ['hidden', 'clip'].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map(name);
  const offscreen = controls.filter(e => { const r = e.getBoundingClientRect(); return r.right > vw + 1 || r.left < -1; }).map(name);
  const texts = [...document.querySelectorAll('main p,main h2,main h3')].filter(seen).map(e => e.textContent.trim()).filter(t => t.length > 45);
  const duplicates = [...new Set(texts.filter((t, i) => texts.indexOf(t) !== i))].map(t => t.slice(0, 50));
  const broken = [...document.images].filter(i => i.complete && !i.naturalWidth).map(i => i.src);
  const primary = document.querySelector('main a.btn, main button.btn');
  return { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, small, clipped, offscreen, duplicates, broken,
    ctaBottom: primary ? Math.round(primary.getBoundingClientRect().bottom + scrollY) : null, vh };
})()`;

fs.mkdirSync(out, { recursive: true });
const results = []; let problems = 0;
for (const p of list.split(',')) {
  for (const [width, height] of sizes) {
    errors = []; bytes = 0;
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: perf ? 2 : 1, mobile: width < 900 });
    await cdp('Page.navigate', { url: base + p });
    for (let i = 0; i < 80; i++) { await sleep(250); if (await evaluate('document.readyState') === 'complete') break; }
    await sleep(perf ? 2500 : 500);
    const vitals = await evaluate('JSON.parse(JSON.stringify(window.__v))');
    const weight = Math.round(bytes / 1024);
    if (flags.text) await evaluate(`document.documentElement.style.fontSize='${Number(flags.text) * 100}%'`);
    await evaluate(`(async()=>{for(const i of document.images)i.loading='eager';await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));})()`);
    const r = await evaluate(AUDIT);
    const row = { page: p, size: `${width}x${height}`, ...r, errors: errors.slice(0, 3), lcpMs: Math.round(vitals.lcp), cls: Number(vitals.cls.toFixed(3)), kb: weight };
    results.push(row);
    const issues = [r.width > width && 'OVERFLOW ' + r.width, ...['small', 'clipped', 'offscreen', 'duplicates', 'broken'].map(k => r[k].length && `${k}: ${r[k].slice(0, 3).join(' / ')}`), errors.length && 'errors: ' + errors[0].slice(0, 120)].filter(Boolean);
    if (issues.length) problems++;
    if (perf) console.log(p, row.size, `LCP ${row.lcpMs}ms CLS ${row.cls} ${row.kb}KB page ${r.height}px`);
    else if (issues.length && !('quiet' in flags)) console.log(p, row.size, issues.join(' | '));
    if (!perf) {
      const slug = p.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';
      const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.min(r.height, 9000), scale: 1 } });
      fs.writeFileSync(path.join(out, `${slug}-${width}x${height}.jpg`), Buffer.from(shot.data, 'base64'));
    }
  }
}
fs.writeFileSync(path.join(out, perf ? 'perf.json' : 'qa.json'), JSON.stringify(results, null, 1));
console.log(`checked ${list.split(',').length} pages x ${sizes.length} sizes; with issues: ${problems}`);
ws.close(); edge.kill(); process.exit(0);
