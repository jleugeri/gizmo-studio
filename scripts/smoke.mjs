#!/usr/bin/env node
// Run Studio's smoke test (web/studio/smoke.html) in headless Chrome and print the results; exits
// non-zero when a check fails. No dependencies: it speaks Chrome's DevTools protocol over Node's
// WebSocket (built in from Node 22; Node 20 needs `--experimental-websocket`).
//
//   gizmo studio --port 4175 &                    # serve web/ (after scripts/build.sh)
//   node --experimental-websocket scripts/smoke.mjs [http://127.0.0.1:4175]
//
// CHROME=<path to the browser binary> picks the browser (default: Google Chrome's usual places).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = (process.argv[2] || 'http://127.0.0.1:4175').replace(/\/$/, '');
const TIMEOUT_MS = 240_000;
const PORT = 9300 + Math.floor(Math.random() * 600);

const chrome =
  process.env.CHROME ||
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((p) => existsSync(p));
if (!chrome) fail('no Chrome found (set CHROME)');
if (typeof WebSocket === 'undefined') fail('this Node has no WebSocket: run it with --experimental-websocket (Node 20) or use Node 22+');

function fail(msg) {
  console.error(`smoke: ${msg}`);
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), 'gizmo-smoke-'));
// On CI (GitHub's Ubuntu runners block the user namespaces Chrome's sandbox needs) Chrome runs
// without its sandbox; the page it opens is this Studio's own.
const ci = Boolean(process.env.CI);
const proc = spawn(chrome, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--window-size=1440,900', // a desktop's: Studio beside the log, its editors full size
  ...(ci ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
// Chrome's own messages, shown if it does not come up.
let chromeErr = '';
proc.stderr.on('data', (d) => (chromeErr = (chromeErr + d).slice(-4000)));
const cleanup = () => {
  proc.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
};
process.on('exit', cleanup);

// The DevTools endpoint, once Chrome is up.
let target;
// A busy CI runner can take well over 10 s to start Chrome.
for (let i = 0; i < 150 && !target; i++) {
  await wait(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((t) => t.type === 'page');
  } catch {}
}
if (!target) fail(`Chrome did not start${chromeErr ? `:\n${chromeErr}` : ''}`);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = () => j(new Error('no DevTools connection')))));
let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;

await send('Page.enable');
await send('Page.navigate', { url: `${base}/studio/smoke.html` });

const start = Date.now();
let result = null;
let shown = 0;
while (!result && Date.now() - start < TIMEOUT_MS) {
  await wait(1000);
  // Print each check as it finishes.
  const lines = (await evaluate(`[...document.querySelectorAll('#log > .pass, #log > .fail, #log > .info')].filter((d) => d.id !== 'summary').map((d) => d.textContent)`)) || [];
  for (const l of lines.slice(shown)) console.log(l);
  shown = lines.length;
  result = await evaluate('window.smokeResult || null');
}
ws.close();
if (!result) fail(`no result after ${TIMEOUT_MS / 1000} s`);
console.log(`\n${result.passed} passed, ${result.failed} failed`);
cleanup();
process.exit(result.failed ? 1 : 0);
