// Browser check with headless Edge/Chrome over the DevTools protocol (no packages).
//   node scripts/check-pages.js <baseUrl> <outDir> [sessionCookie] [path,path...]
// Reports horizontal overflow, console errors and small touch targets; saves screenshots at 390 and 1440 px.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [base, out, cookie, list] = process.argv.slice(2);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium'].find(f => fs.existsSync(f));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dlx-check-'));
const browser = spawn(exe, ['--headless=new', '--remote-debugging-port=9333', '--user-data-dir=' + profile, '--hide-scrollbars', '--enable-unsafe-swiftshader', 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target; for (let i = 0; i < 50 && !target; i++) { await sleep(300); try { target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(t => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const wait = new Map(); let errors = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) return wait.get(m.id)?.(m.result); if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 120)); if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text.slice(0, 140)); };
const cdp = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
for (const d of ['Page', 'Runtime', 'Log', 'Network']) await cdp(d + '.enable');
if (cookie) await cdp('Network.setCookie', { name: 'dlx_s', value: cookie, url: base });
fs.mkdirSync(out, { recursive: true });
let problems = 0;
for (const p of list.split(',')) {
  for (const width of [360, 390, 430, 768, 1024, 1440]) {
    errors = [];
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
    await cdp('Page.navigate', { url: base + p }); await sleep(p.startsWith('/map') ? 6000 : 700);
    const r = (await cdp('Runtime.evaluate', { returnByValue: true, expression: `({w: document.documentElement.scrollWidth, title: document.title, small: [...document.querySelectorAll('.btn,select,input:not([type=hidden]):not([type=checkbox]):not([type=radio])')].filter(e => e.offsetParent && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().height < 30).length})` })).result.value;
    if (r.w > width || errors.length || r.small) { problems++; console.log(p, width, r.w > width ? 'OVERFLOW ' + r.w : '', r.small ? 'small targets ' + r.small : '', errors.slice(0, 2).join(' | ')); }
    if (width === 390 || width === 1440) {
      const shot = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(out, (p.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home') + '-' + width + '.png'), Buffer.from(shot.data, 'base64'));
    }
  }
}
console.log('checked', list.split(',').length, 'pages at 6 widths; problems:', problems);
browser.kill(); process.exit(0);
