// Automated render check for the token-radar dashboard (visual-only gate).
// Loads the generated dashboard in headless Chrome via CDP and FAILS if the
// rendered page shows any of the defects that once slipped past the data-only
// gates: empty odds bars ("×–"), NaN, undefined, an empty table, a zero-width
// bar, a cropped view (section taller than the 900px screenshot), or a missing
// Top 12 / watchlist row.
//
// Usage (from the repo root, after generating an output dir):
//   node scripts/render-check.mjs /tmp/radar-out/dashboard/index.html
// Exit code 0 = PASS, 1 = FAIL (one line per failed check).
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const [target] = process.argv.slice(2);
if (!target) {
  console.error('usage: node scripts/render-check.mjs <dashboard-index.html>');
  process.exit(2);
}
const url = target.startsWith('http') ? target : pathToFileURL(target).href;

const chrome = spawn('google-chrome-stable', [
  '--headless', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=9224', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws; let msgId = 0; const pending = new Map();
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
}

try {
  let targets;
  for (let i = 0; i < 30; i++) {
    try { targets = await (await fetch('http://127.0.0.1:9224/json/list')).json(); break; }
    catch { await sleep(500); }
  }
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  };
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(2500); // let data.js + app.js render synchronously
  const r = await send('Runtime.evaluate', {
    expression: `JSON.stringify((() => {
      const text = document.body.innerText;
      const tables = [...document.querySelectorAll('table')].map((t) => ({
        id: (t.closest('[id]') || {}).id || '?',
        rows: t.querySelectorAll('tbody tr').length,
      }));
      const bars = [...document.querySelectorAll('.bar i')].map((b) => Math.round(b.getBoundingClientRect().width));
      const views = ['radar', 'evidence', 'farm'].map((id) => ({
        id, h: Math.round(document.getElementById(id).getBoundingClientRect().height),
      }));
      return {
        hasData: !!window.RADAR,
        hasEmptyOdds: text.includes('×–'),
        hasNaN: text.includes('NaN'),
        hasUndefined: text.includes('undefined'),
        tables, bars, views,
        top12: document.querySelectorAll('#top12 tbody tr').length,
        watchlist: document.querySelectorAll('#watchlist tbody tr').length,
      };
    })())`,
    returnByValue: true,
  });
  const d = JSON.parse(r.result.value);
  check('data.js loaded (window.RADAR present)', d.hasData);
  check('no empty odds bars ("×–" in text)', !d.hasEmptyOdds);
  check('no "NaN" in text', !d.hasNaN);
  check('no "undefined" in text', !d.hasUndefined);
  check('every table has rows', d.tables.every((t) => t.rows > 0), d.tables.map((t) => `${t.id}:${t.rows}`).join(' '));
  check('no zero-width bar', d.bars.every((w) => w > 0), `min width ${Math.min(...d.bars)}px over ${d.bars.length} bars`);
  check('Top 12 shows all 12 rows', d.top12 === 12, `${d.top12} rows`);
  check('watchlist shows all 40 rows', d.watchlist === 40, `${d.watchlist} rows`);
  for (const v of d.views) check(`view #${v.id} fits 1440x900`, v.h <= 900, `${v.h}px`);
} catch (err) {
  console.error(`FAIL  render check crashed: ${err.message}`);
  failures.push('crash');
} finally {
  try { ws?.close(); } catch {}
  chrome.kill('SIGKILL');
}
if (failures.length > 0) {
  console.error(`render check: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log('render check: PASS');
