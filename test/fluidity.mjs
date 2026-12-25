// How smoothly it runs, in a real browser: node test/fluidity.mjs [address] [slowdown]
// Needs Chrome; `CHROME` says where it is if it isn't in the usual place. No other dependency.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const address = process.argv[2] ?? 'http://localhost:4290';
const slowdown = Number(process.argv[3] ?? 1);
const phone = slowdown > 1;
const chrome = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));
if (!chrome) throw new Error('Chrome non trovato: indica il percorso con CHROME=...');

const profile = mkdtempSync(join(tmpdir(), 'fermate-'));
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const endpoint = await new Promise((resolve, reject) => {
  let said = '';
  browser.stderr.on('data', (data) => {
    const found = (said += data).match(/ws:\/\/\S+/);
    if (found) resolve(found[0]);
  });
  setTimeout(() => reject(new Error('Chrome non risponde')), 15_000).unref();
});
const { host } = new URL(endpoint);
const [tab] = (await (await fetch(`http://${host}/json`)).json()).filter((target) => target.type === 'page');
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
const waiting = new Map();
let last = 0;
socket.addEventListener('message', ({ data }) => {
  const { id, result, error } = JSON.parse(data);
  waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
  waiting.delete(id);
});
const send = (method, params = {}) => new Promise((resolve) => (waiting.set(++last, resolve), socket.send(JSON.stringify({ id: last, method, params }))));
const run = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

const measure = (label, action, seconds) =>
  run(`(async () => {
    const gaps = [], { pulse } = fermate;
    Object.assign(pulse, { frames: 0, busy: 0, answers: [] });
    let on = true, before = performance.now(), n = 0;
    const act = ${action};
    await act?.(-1);
    await new Promise((done) => {
      const start = performance.now();
      requestAnimationFrame(function step(now) {
        gaps.push(now - before);
        before = now;
        act?.(n++);
        if (now - start < ${seconds * 1000}) requestAnimationFrame(step);
        else done();
      });
    });
    gaps.splice(0, 2);
    gaps.sort((a, b) => a - b);
    pulse.answers.sort((a, b) => a - b);
    const at = (list, part) => list[Math.floor(list.length * part)];
    return { label: ${JSON.stringify(label)}, lit: fermate.light.sorted.length, fps: 1000 / (gaps.reduce((a, b) => a + b) / gaps.length), slow: at(gaps, 0.95), late: gaps.filter((gap) => gap > 34).length, work: pulse.busy / Math.max(1, pulse.frames), answers: pulse.answers.length, answer: at(pulse.answers, 0.5), worst: at(pulse.answers, 0.95) };
  })()`);

try {
  if (phone) await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  else await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // Always the same hour, the busiest: a school day at half past seven.
  const { first, kinds } = await (await fetch(`${address}/data/network.json`)).json();
  const day = new Date(Date.parse(first) + kinds.indexOf('S') * 86_400_000).toISOString().slice(0, 10);
  await send('Page.navigate', { url: `${address}/#giorno=${day}&ora=7:30` });
  await run(`new Promise((resolve) => { const look = () => globalThis.fermate?.light.result ? resolve() : setTimeout(look, 100); look(); })`);
  if (slowdown > 1) await send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await new Promise((resolve) => setTimeout(resolve, 4000));
  const mode = (name) => `document.querySelector('[data-mode=${name}]').click()`;
  // The mouse goes round the city and never stops: a different stop almost every frame.
  const circle = `(n) => { const a = n / 23, r = 60 + 120 * Math.abs(Math.sin(n / 71)); const x = fermate.camera.centre.x + Math.cos(a) * r, y = fermate.camera.centre.y + Math.sin(a) * r; document.querySelector('#map').dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true })); }`;
  const results = [];
  results.push(await measure('Luce che si propaga', `(n) => { if (n % 150 === 0) document.querySelector('#legend button').click(), fermate.light.clock = 0 }`, 5));
  if (!phone) results.push(await measure('Mouse sempre in movimento', circle, 6));
  results.push(await measure('Il tempo scorre', `(n) => { if (n < 0 || n === 550) document.querySelector('#play').click() }`, 5));
  results.push(await measure('La mappa si deforma', `(n) => { if (n < 0) ${mode('tempo')}; if (n === 180) ${mode('arrivo')} }`, 5));
  results.push(await measure('La città che respira', `(n) => { if (n < 0) { ${mode('tempo')}; document.querySelector('#play').click(); } }`, 6));
  results.push(await measure('Una giornata, ora di punta', `(n) => { if (n < 0) ${mode('giornata')} }`, 9));
  console.log(`${phone ? `Telefono simulato 390×844, 3x, processore ${slowdown} volte più lento` : 'Schermo 1440×900'}`);
  for (const r of results) console.log(`${r.label.padEnd(28)} ${r.fps.toFixed(0).padStart(3)} fps, 95% dei fotogrammi sotto ${r.slow.toFixed(1)} ms, ${r.late} oltre 34 ms, lavoro ${r.work.toFixed(1)} ms${r.answers ? `; ${r.answers} ricalcoli, risposta in ${r.answer.toFixed(1)} ms (95% sotto ${r.worst.toFixed(1)}), ${r.lit} fermate accese alla fine` : ''}`);
} finally {
  await send('Browser.close').catch(() => {});
  await new Promise((resolve) => (browser.exitCode === null ? browser.once('exit', resolve) : resolve()));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(0);
