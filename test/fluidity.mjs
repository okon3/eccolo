// How smoothly it runs, in a real browser: node test/fluidity.mjs [address] [slowdown]
import { openChrome, pause } from './chrome.mjs';

const address = process.argv[2] ?? 'http://localhost:4290';
const slowdown = Number(process.argv[3] ?? 1);
const phone = slowdown > 1;
const chrome = await openChrome();

const measure = (label, action, seconds) =>
  tab.run(`(async () => {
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

let tab;
try {
  // Always the same hour, the busiest: a school day at half past seven.
  const { first, kinds } = await (await fetch(`${address}/data/network.json`)).json();
  const day = new Date(Date.parse(first) + kinds.indexOf('S') * 86_400_000).toISOString().slice(0, 10);
  tab = await chrome.tab(`${address}/#giorno=${day}&ora=7:30`, phone ? { width: 390, height: 844, scale: 3, phone, slowdown } : {});
  await tab.until('globalThis.fermate?.light.result', 30_000);
  await pause(4000);
  const mode = (name) => `document.querySelector('[data-mode=${name}]').click()`;
  // The mouse goes round the city and never stops: a different stop almost every frame.
  const circle = `(n) => { const a = n / 23, r = 60 + 120 * Math.abs(Math.sin(n / 71)); const x = fermate.camera.centre.x + Math.cos(a) * r, y = fermate.camera.centre.y + Math.sin(a) * r; document.querySelector('#map').dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true })); }`;
  const results = [];
  results.push(await measure('Luce che si propaga', `(n) => { if (n % 150 === 0) document.querySelector('#legend button').click(), fermate.light.clock = 0 }`, 5));
  if (!phone) results.push(await measure('Mouse sempre in movimento', circle, 6));
  results.push(await measure('Il tempo scorre', `(n) => { if (n < 0 || n === 550) document.querySelector('#play').click() }`, 5));
  results.push(await measure('La mappa si deforma', `(n) => { if (n < 0) ${mode('tempo')}; if (n === 180) ${mode('arrivo')} }`, 5));
  results.push(await measure('La città che respira', `(n) => { if (n < 0) { ${mode('tempo')}; document.querySelector('#play').click(); } }`, 6));
  results.push(await measure('Verso casa, il tempo scorre', `(n) => { if (n < 0) { ${mode('casa')}; document.querySelector('.pole').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' })); document.querySelector('#play').click(); } }`, 6));
  results.push(await measure('Una giornata, ora di punta', `(n) => { if (n < 0) ${mode('giornata')} }`, 9));
  // From via Irnerio to another part of the city, with a change.
  await tab.run(`location.hash = '#vista=arrivo&fermata=303&a=8019&giorno=${day}&ora=7:30'`);
  await pause(500);
  await tab.until('globalThis.fermate?.trip.ways.length', 30_000);
  await pause(4000);
  results.push(await measure('Percorso, si sposta la mappa', `(n) => { const { goal } = fermate.camera; fermate.camera.go({ x: goal.x + Math.cos(n / 40) * 25, y: goal.y + Math.sin(n / 40) * 25, scale: goal.scale * (1 + Math.sin(n / 60) / 200) }, true); document.querySelector('#map').dispatchEvent(new PointerEvent('pointermove', { clientX: 700, clientY: 400, pointerType: 'mouse', bubbles: true })); }`, 5));
  results.push(await measure('Percorso, il tempo scorre', `(n) => { if (n < 0) document.querySelector('#play').click() }`, 5));
  console.log(`${phone ? `Telefono simulato 390×844, 3x, processore ${slowdown} volte più lento` : 'Schermo 1440×900'}`);
  for (const r of results) console.log(`${r.label.padEnd(28)} ${r.fps.toFixed(0).padStart(3)} fps, 95% dei fotogrammi sotto ${r.slow.toFixed(1)} ms, ${r.late} oltre 34 ms, lavoro ${r.work.toFixed(1)} ms${r.answers ? `; ${r.answers} ricalcoli, risposta in ${r.answer.toFixed(1)} ms (95% sotto ${r.worst.toFixed(1)}), ${r.lit} fermate accese alla fine` : ''}`);
} finally {
  await chrome.close();
}
