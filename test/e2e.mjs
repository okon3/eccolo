// Everything the site does, tried in a real browser: npm run prova
// What the page says is compared with the same router run here, on the same timetable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openChrome, pause } from './chrome.mjs';
import { openNetwork } from './network.mjs';

const PORT = 4391, SITE = `http://localhost:${PORT}/`;
const STEPS = [10, 20, 30, 45, 60, 90];
const { network, router, links, stop: stopOf, name: nameOf } = await openNetwork();
const count = network.stops.x.length;
const iso = (day) => new Date(Date.parse(network.first) + day * 86_400_000).toISOString().slice(0, 10);
const school = network.kinds.indexOf('S');
const said = (iso_) => new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(iso_));
const clock = (seconds) => `${Math.floor(seconds / 3600 + 1e-9) % 24}:${String(Math.floor(seconds / 60 + 1e-6) % 60).padStart(2, '0')}`;
const HOUR = 8.5 * 3600;
const hash = (parts) => `#${Object.entries({ vista: 'arrivo', ora: '8:30', entro: 45, ...parts }).filter(([, value]) => value !== undefined).map((part) => part.join('=')).join('&')}`;

/** How many stops the sentence should count. */
const within = (stop, limit, time = HOUR, day = school) => router.reach(day, stop, time).minutes.reduce((sum, minutes) => sum + (minutes <= limit), 0) - 1;
const digits = (text) => Number(text.replaceAll('.', ''));

// What the tests need to know about the page.
const HELP = `globalThis.prova = {
  text: (selector) => (document.querySelector(selector)?.checkVisibility() ? document.querySelector(selector).innerText.replace(/\\s+/g, ' ').trim() : ''),
  title: () => document.querySelector('h1').textContent.replaceAll('\u00a0', ' ').trim(),
  at: (i) => fermate.camera.toScreen(fermate.stage.x[i], fermate.stage.y[i]).map(Math.round),
  middle(selector, n = 0) { const box = document.querySelectorAll(selector)[n].getClientRects()[0]; return [box.left + box.width / 2, box.top + box.height / 2]; },
  // Stops that can be pointed at without doubt: on the free part of the map, with nobody else around.
  pick(gap = 8, reachable = true) {
    const { stops, light, state, stage } = fermate, out = [];
    const boxes = [...document.querySelectorAll('[data-words], .tools, #strip')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
    // On a phone the words are a band as wide as the page, and beside them the map isn't there.
    if (innerWidth < 832) for (const box of boxes) box.x = 0, box.width = innerWidth;
    const all = [...Array(stops.count).keys()].map((i) => prova.at(i));
    for (let i = 0; i < stops.count; i++) {
      const [x, y] = all[i];
      if (x < 20 || y < 20 || x > innerWidth - 20 || y > innerHeight - 20 || i === state.stop || state.others.includes(i)) continue;
      if (reachable && !(light.minutes[i] > 5 && light.minutes[i] < 80)) continue;
      if (boxes.some((b) => x > b.left - 30 && x < b.right + 30 && y > b.top - 30 && y < b.bottom + 30)) continue;
      if (all.some(([a, b], j) => j !== i && Math.hypot(a - x, b - y) < gap)) continue;
      out.push(i);
    }
    return out;
  },
  settled: () => { const { now, goal } = fermate.camera; return Math.abs(now.scale / goal.scale - 1) < 1e-3 && Math.hypot(now.x - goal.x, now.y - goal.y) * now.scale < 0.5; },
  lit: () => (fermate.light.result?.stop ?? fermate.state.stop) === fermate.state.stop && fermate.light.clock > 1e4 && prova.settled(),
};
// What is shared or copied stops here.
navigator.share = async ({ url }) => { prova.sent = ['share', url]; };
navigator.clipboard.writeText = async (url) => { prova.sent = ['copy', url]; };`;

/** The page believes it is another moment. `later`, in the page, is how many minutes have gone by since. */
const fake = (date) => `{ globalThis.later = 0; const Real = Date, gap = Real.parse('${date}') - Real.now(), now = () => Real.now() + gap + later * 60_000; globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } }; }`;

/** Nobody to ask where the buses are. Our server remembers its answers for a while: what this test asks would be there for the next. */
const TIMETABLE = `{ const real = fetch; globalThis.fetch = (what, ...rest) => (String(what).startsWith('passaggi') ? Promise.resolve(new Response('', { status: 404 })) : real(what, ...rest)); }`;

let chrome, server;
/** The page always shows today. With an address, today is `day`: one with school, if nobody says otherwise. */
const opened = async (address, { day = school, before = '', ...options } = {}) => {
  const clocked = !address || before.includes('globalThis.later');
  const tab = await chrome.tab(SITE + address, { ...options, before: (clocked ? '' : fake(`${iso(day)}T08:10:00+01:00`)) + before });
  await tab.until(`globalThis.fermate && (fermate.light.result || fermate.state.mode === 'giornata')`, 15_000);
  await tab.run(HELP);
  tab.title = () => tab.run('prova.title()');
  tab.text = (selector) => tab.run(`prova.text(${JSON.stringify(selector)})`);
  tab.state = (key) => tab.run(`fermate.state.${key}`);
  tab.lit = () => tab.until('prova.lit()', 12_000);
  tab.press = async (selector, n) => tab.click(...(await tab.run(`prova.middle(${JSON.stringify(selector)}, ${n ?? 0})`)));
  tab.touch = async (selector, n) => tab.tap(...(await tab.run(`prova.middle(${JSON.stringify(selector)}, ${n ?? 0})`)));
  tab.share = async () => {
    await tab.run('prova.sent = null');
    await tab.press('#share');
    return tab.until('prova.sent');
  };
  tab.point = async (stop) => tab.move(...(await tab.run(`prova.at(${stop})`)));
  tab.done = async () => {
    assert.deepEqual(tab.errors, []);
    await tab.close();
  };
  return tab;
};
/** Some, spread out, always the same ones. */
const some = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);

// ---- For the first view ----

const lineOf = (line) => network.lines[line][0];
const apart = (a, b, metres = 0) => Math.hypot(network.stops.x[a] - network.stops.x[b], network.stops.y[a] - network.stops.y[b] - metres);
const twinsOf = (stop) => [...Array(count).keys()].filter((i) => i !== stop && network.stops.name[i] === network.stops.name[stop] && apart(i, stop) < 300);
/** The stops closest to a point so many metres north of one. */
const around = (stop, metres = 0) => [...Array(count).keys()].sort((a, b) => apart(a, stop, metres) - apart(b, stop, metres));
/** To any pole of that name, or to that very one: the one touched on the map. */
const waysOf = (from, to, time = HOUR, day = school, exact = false) => router.ways(day, from, exact || twinsOf(to).includes(from) ? [to] : [to, ...twinsOf(to)], time, { many: 5 });
const waysTo = (from, to) => waysOf(from, to, HOUR, school, true);
const ridesOf = (way) => way?.steps.filter(({ line }) => line !== undefined) ?? [];
/** What the panel should list: one row for each journey. */
const summary = (way) => `${clock(way.leaves)}–${clock(way.arrives)} ${ridesOf(way).map(({ line }) => lineOf(line)).join(' ')}`.trim();
// A Wednesday with school, a few minutes after eight.
const NOW = '2027-01-13T08:10:20+01:00', wednesday = Math.round((Date.parse('2027-01-13') - Date.parse(network.first)) / 86_400_000), at = 8 * 3600 + 620;
// Looked for now: while this process thinks, the browser waits for it, and the clock of the tests goes on.
const cases = (() => {
  const source = stopOf(303), { minutes } = router.reach(school, source, HOUR);
  const never = some([...Array(count).keys()].filter((i) => minutes[i] === Infinity), 80).find((i) => !router.ways(school, source, [i], HOUR, { many: 1, days: 0 }).ways.length && !waysOf(source, i).ways.length);
  // A journey with a change where six minutes late are too many, on a line that goes to one place only.
  const changes = [];
  const busy = [...Array(count).keys()].sort((a, b) => network.stops.passages[b] - network.stops.passages[a]).slice(0, 300);
  for (const from of busy.filter((_, i) => i % 5 === 2)) {
    const { next } = router.calls(wednesday, from, at), near = router.reach(wednesday, from, at).minutes;
    for (const to of some([...near.keys()].filter((i) => near[i] > 20 && near[i] < 50), 12)) {
      const { ways, day } = waysOf(from, to, at, wednesday), [one, two, more] = ridesOf(ways[0]);
      if (day !== wednesday || !two || more || ways.length < 3 || ways[0].steps[0] !== one || one.leaves < at + 120 || one.leaves > at + 1200 || two.leaves - one.arrives > 300) continue;
      const calls = next.filter(({ line }) => line === one.line);
      if (calls.length > 1 || !(calls[0].times.find((time) => time > one.leaves) > one.leaves + 600) || [one, two].some(({ line }) => !/^\d+$/.test(lineOf(line)))) continue;
      changes.push({ from, to, one, two, times: calls[0].times });
      break;
    }
    if (changes.length === 2) break;
  }
  return { never, changes };
})();

// Hello Bus, as we want it to answer: for each "stop|line", what it says after "TperHellobus: ". Nobody asks the real one.
const HELLO = PORT + 1, seen = new Map(), questions = [];
const hello = createServer((request, response) => {
  const asked = new URL(request.url, 'http://localhost').searchParams, key = `${asked.get('fermata')}|${asked.get('linea')}`;
  questions.push(key);
  response.end(`<?xml version="1.0"?><string>TperHellobus: ${seen.get(key) ?? 'OGGI NESSUNA ALTRA CORSA'}</string>`);
});

before(async () => {
  await new Promise((resolve) => hello.listen(HELLO, 'localhost', resolve));
  server = spawn(process.execPath, [fileURLToPath(new URL('../tools/serve.mjs', import.meta.url))], { env: { ...process.env, PORT, HELLOBUS: `http://localhost:${HELLO}/` } });
  await new Promise((resolve, reject) => (server.stdout.once('data', resolve), server.stderr.once('data', (text) => reject(new Error(text)))));
  chrome = await openChrome();
});
after(async () => {
  await chrome?.close();
  server?.kill();
  hello.close();
  hello.closeAllConnections();
});

describe('il sito', { concurrency: 8 }, () => {
  it('si apre su adesso, e "Torna ad adesso" ci riporta da ogni vista', async () => {
    const tab = await opened('');
    const now = () => clock(((Date.now() / 1000 + 3600 * (new Date().getTimezoneOffset() / -60)) % 86_400));
    assert.match(await tab.title(), new RegExp(`alle ${now()},`));
    assert.equal(await tab.text('#now'), '');
    assert.deepEqual(await tab.share(), ['copy', SITE], 'niente di scelto, niente da dire nel link');
    for (const mode of ['arrivo', 'tempo', 'incontro', 'giornata']) {
      await tab.press(`[data-mode=${mode}]`);
      await pause(200);
      if (mode === 'giornata') await tab.until(`document.querySelector('#play').ariaPressed === 'true'`);
      await tab.run(`document.querySelector('.pole').focus()`);
      await tab.key('PageDown', 2);
      await tab.until(`prova.text('#now') === 'Torna ad adesso'`);
      await tab.press('#now');
      await pause(150);
      assert.match(await tab.title(), new RegExp(`(alle|Sono le) ${now()}\\b`), mode);
      assert.equal(await tab.text('#now'), '', mode);
      assert.equal(await tab.state('live'), true, mode);
    }
    await tab.done();
  });

  for (const [width, height, phone] of [[1440, 900], [390, 844, true], [844, 390, true]]) {
    it(`"Torna ad adesso" va e viene senza spostare niente, ${width}×${height}`, async () => {
      const tab = await opened(phone ? '#vista=tempo' : '', { width, height, phone }); // On a phone the first view has no strip.
      const places = () => tab.run(`JSON.stringify(['h1', '#about', '#reach', '#strip'].map((s) => { const { x, y, height } = document.querySelector(s).getBoundingClientRect(); return [s, x, y, s === 'h1' ? 0 : height].map((v) => (v.toFixed ? +v.toFixed(1) : v)); }))`);
      await pause(300);
      const before = await places();
      await tab.run(`document.querySelector('.pole').focus()`);
      await tab.key('PageDown');
      await tab.until(`prova.text('#now')`);
      assert.equal(await places(), before);
      await tab.press('#now');
      await tab.until(`!prova.text('#now')`);
      assert.equal(await places(), before);
      await tab.done();
    });
  }

  it('prossimo autobus: il mouse accende, il clic fissa, sotto il mouse c’è come arrivarci', async () => {
    const tab = await opened(hash({}));
    await tab.lit();
    const picks = some(await tab.run('prova.pick()'), 7);
    assert.ok(picks.length >= 7, 'troppo poche fermate da puntare');
    for (const stop of picks) {
      await tab.point(stop);
      await tab.until(`fermate.state.stop === ${stop} && prova.lit()`);
      const title = await tab.title();
      assert.ok(title.startsWith(`Da ${nameOf(stop)} alle 8:30, in 45 minuti`), title);
      assert.equal(digits(title.match(/arrivi a ([\d.]+) fermat/)[1]), within(stop, 45), title);
      assert.ok((await tab.text('#sign')).startsWith(nameOf(stop)));
    }
    const source = picks.at(-1);
    await tab.click(...(await tab.run(`prova.at(${source})`)));
    assert.equal(await tab.state('pinned'), true);
    const { minutes } = router.reach(school, source, HOUR);
    for (const target of picks.slice(0, 5)) {
      await tab.point(target);
      if (minutes[target] === Infinity) continue;
      await tab.until(`fermate.state.target === ${target} && fermate.trip.hover?.to === ${target}`);
      assert.equal(await tab.state('stop'), source, 'la partenza non deve cambiare');
      const { ways: [way] } = router.ways(school, source, [target], HOUR, { many: 1, days: 0 });
      const sign = await tab.until(`prova.text('#sign .note') && prova.text('#sign')`);
      assert.ok(sign.startsWith(nameOf(target)) && sign.includes(`${clock(way.leaves)}–${clock(way.arrives)}`), `${sign} / ${clock(way.leaves)}–${clock(way.arrives)}`);
      assert.ok(sign.includes(way.steps.filter(({ line }) => line !== undefined).map(({ line }) => network.lines[line][0]).join(' ')), sign);
      assert.match(await tab.text('#steps h2'), /^Prossimi autobus dalle 8:30$/, 'l’elenco della fermata resta');
    }
    await tab.click(...(await tab.run(`prova.at(${source})`)));
    assert.equal(await tab.state('pinned'), false, 'un clic sulla partenza la libera');
    await tab.done();
  });

  it('i minuti: ogni pulsante, il trascinamento e la frase', async () => {
    const tab = await opened(hash({}));
    await tab.lit();
    const source = stopOf(100);
    const check = async (limit) => {
      await tab.until(`fermate.state.limit === ${limit}`);
      const title = await tab.title();
      assert.ok(title.includes(`in ${limit} minuti arrivi`), title);
      assert.equal(digits(title.match(/arrivi a ([\d.]+) fermat/)[1]), within(source, limit), title);
    };
    for (const i of [0, 1, 2, 4, 5, 3]) {
      await tab.press('#legend button span', i);
      await check(STEPS[i]);
    }
    const centres = await tab.run(`STEPS_ = [0,1,2,3,4,5].map((i) => prova.middle('#legend button span', i))`);
    await tab.drag([centres[3], centres[4], centres[5]].map(([x, y]) => [x, y - 24]));
    await check(90);
    await tab.press('h1 .choice', 2);
    const rows = await tab.until(`prova.text('#long')`);
    for (const limit of STEPS) assert.ok(rows.includes(`${limit} minuti ${within(source, limit).toLocaleString('it-IT', { useGrouping: 'always' })} fermate`), rows);
    await tab.press('#long button', 1);
    await check(20);
    assert.equal(await tab.text('#long'), '');
    await tab.done();
  });

  for (const mode of ['arrivo', 'tempo', 'incontro', 'casa']) {
    it(`il play in "${mode}": la mappa resta accesa e in pausa i conti tornano`, async () => {
      const tab = await opened(hash({ vista: mode, fermata: 100, con: mode === 'incontro' ? '1,1263' : undefined }));
      await tab.lit();
      await tab.press('#play');
      for (let i = 0; i < 6; i++) {
        await pause(250);
        const lit = await tab.run(`fermate.light.minutes.reduce((sum, m) => sum + (m < 1e6), 0)`);
        assert.ok(lit > 1000, `accese durante il play: ${lit}`);
      }
      await tab.press('#play');
      await pause(300);
      const time = await tab.state('time');
      assert.ok(time > HOUR + 600 && time % 60 === 0, `ora in pausa: ${time}`);
      const mine = mode === 'casa' ? router.home(school, stopOf(100), time).minutes : mode === 'incontro' ? router.meet(school, [100, 1, 1263].map(stopOf), time).minutes : router.reach(school, stopOf(100), time).minutes;
      const theirs = await tab.run(`[...fermate.light.minutes]`);
      for (let i = 0; i < count; i++) assert.ok(mine[i] === Infinity ? theirs[i] === 1e6 : Math.abs(mine[i] - theirs[i]) < 0.01, `${nameOf(i)}: ${mine[i]} e ${theirs[i]}`);
      await tab.done();
    });
  }

  it('il play colora anche dove i conti sono lenti', async () => {
    const late = `{ const Real = Worker; globalThis.Worker = class extends Real { addEventListener(type, run, ...rest) { super.addEventListener(type, type === 'message' ? (event) => setTimeout(() => run({ data: event.data }), 60) : run, ...rest); } }; }`;
    const tab = await opened(hash({ fermata: 100 }), { before: late });
    await tab.lit();
    await tab.press('#play');
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      await pause(150);
      seen.add(await tab.run(`[1, 500, 900, 1500, 2500].map((i) => fermate.light.minutes[i]).join()`));
    }
    assert.ok(seen.size >= 6, `la luce è cambiata ${seen.size} volte in due secondi`);
    await tab.done();
  });

  for (const [mode, asks, verb] of [['arrivo', 'A che ora parti?', 'Parti alle '], ['tempo', 'A che ora parti?', 'Parti alle '], ['incontro', 'A che ora partite?', 'Partite alle '], ['casa', 'A che ora vuoi essere a casa?', 'A casa alle '], ['giornata', 'Che ora vuoi vedere?', '']]) {
    it(`l’ora si sceglie dalla frase, in "${mode}"`, async () => {
      const tab = await opened(hash({ vista: mode, fermata: 100, ora: '18:30', con: mode === 'incontro' ? '1,1263' : undefined }));
      const at = { arrivo: 1, tempo: 2, incontro: 0, casa: 1, giornata: 0 }[mode];
      const open = async () => {
        await tab.press('h1 .choice', at);
        assert.ok((await tab.until(`prova.text('#hour')`)).startsWith(asks), await tab.text('#hour'));
        await tab.until(`document.activeElement.type === 'time'`);
      };
      const shows = async (hour) => {
        await tab.until(`document.querySelectorAll('h1 .choice')[${at}].textContent === '${hour}'`);
        assert.equal(await tab.text('.pole span'), verb + hour);
      };
      await open();
      for (const digit of '2240') await tab.key(digit);
      await shows('22:40');
      await tab.key('Enter');
      assert.equal(await tab.text('#hour'), '');
      assert.equal(await tab.state('time'), 22 * 3600 + 2400);
      await open();
      await tab.run(`(() => { const i = document.querySelector('#hour input'); i.value = '00:20'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await shows('0:20');
      assert.equal(await tab.state('time'), 24 * 3600 + 1200, 'mezzanotte e venti è ancora la stessa notte');
      assert.equal(await tab.state('day'), school);
      await tab.key('Escape');
      assert.equal(await tab.text('#hour'), '');
      await open();
      await tab.press('#hour .kinds button', 0);
      if (mode === 'casa') await shows('13:00');
      else await tab.until('fermate.state.live');
      assert.equal(await tab.text('#now'), '');
      await tab.done();
    });
  }

  it('troviamoci: niente minuti da scegliere, e la mappa mostra tutti i posti in cui ci si può trovare', async () => {
    const tab = await opened(hash({ vista: 'incontro', fermata: 100, con: '1,1263', entro: 20 }));
    await tab.lit();
    assert.equal(await tab.text('#ask'), 'Tra quanti minuti siete tutti lì');
    assert.equal(await tab.text('#legend'), '0 10 20 30 45 oltre 60');
    assert.equal(await tab.run(`document.querySelectorAll('#legend button').length`), 0);
    assert.doesNotMatch((await tab.share())[1], /entro=/);
    await tab.press('[data-mode=arrivo]');
    await tab.until(`document.querySelectorAll('#legend button').length === 6`);
    assert.equal(await tab.run(`document.querySelector('#legend [aria-pressed=true]').ariaLabel`), 'Entro 20 minuti', 'i minuti scelti altrove restano');
    await tab.done();
  });

  it('la striscia del tempo: clic, trascinamento, tasti, fine della giornata', async () => {
    const tab = await opened(hash({ fermata: 100 }));
    const [left, top, width] = await tab.run(`(() => { const b = document.querySelector('.day canvas').getBoundingClientRect(); return [b.left, b.top + 20, b.width]; })()`);
    const hour = () => tab.run(`document.querySelector('.pole').ariaValueText ?? document.querySelector('.pole').getAttribute('aria-valuetext')`);
    await tab.click(left + width / 2, top);
    assert.equal(await hour(), '16:00');
    await tab.drag([[left + width / 2, top], [left + width * 0.75, top], [left + width * 0.875, top]]);
    assert.equal(await hour(), '1:00');
    assert.match(await tab.title(), / alle 1:00/);
    assert.equal(await tab.state('day'), school, 'dopo mezzanotte è ancora la stessa notte');
    await tab.drag([[left + 50, top], [2, top]]);
    assert.equal(await hour(), '4:00');
    await tab.key('ArrowRight', 3);
    assert.equal(await hour(), '4:15');
    await tab.key('End');
    assert.equal(await hour(), '3:59');
    await tab.press('#play');
    await pause(500);
    assert.match(await hour(), /^4:/, 'dalla fine riparte dall’inizio');
    await tab.press('#play');
    await tab.key('End');
    await tab.run(`document.querySelector('.pole').focus()`);
    await tab.key('End');
    await tab.key('ArrowLeft', 2);
    await tab.press('#play');
    await tab.until(`document.querySelector('#play').ariaPressed === 'false'`);
    assert.equal(await hour(), '3:59', 'il play si ferma alla fine');
    await tab.done();
  });

  it('il giorno è sempre oggi: un vecchio link non lo cambia, e se passa la notte cambia da solo', async () => {
    const tab = await opened('#fermata=303&giorno=2027-03-03&ora=8:30');
    await tab.until(`prova.text('.board')`);
    assert.equal(await tab.state('day'), school);
    assert.equal(await tab.title(), `Da ${nameOf(stopOf(303))} alle 8:30. Dove vai?`);
    await tab.done();
    const night = await opened('#fermata=303&ora=22:00', { before: fake('2027-01-13T23:50:00+01:00') + TIMETABLE });
    assert.equal(await night.state('day'), wednesday);
    await night.run('globalThis.later = 300');
    await night.until(`fermate.state.day === ${wednesday + 1}`);
    assert.equal(await night.state('time'), 22 * 3600, 'l’ora scelta resta');
    await night.done();
  });

  it('la ricerca: nome, codice, accenti, niente, tasti e clic', async () => {
    const tab = await opened(hash({ fermata: 100 }));
    const open = async () => {
      await tab.run(`document.querySelector('h1 .choice').focus()`);
      await tab.key('Enter');
      await tab.until(`document.activeElement.id === 'search'`);
    };
    const first = () => tab.run(`document.querySelector('#found li').innerText`);
    await open();
    await tab.type('stazione centr');
    assert.match(await first(), /^Stazione Centrale/);
    await tab.key('Enter');
    await tab.until(`fermate.stops.name(fermate.state.stop) === 'Stazione Centrale' && prova.lit()`);
    const [x, y] = await tab.run(`prova.at(fermate.state.stop)`), centre = await tab.run(`[fermate.camera.centre.x, fermate.camera.centre.y]`);
    assert.ok(Math.hypot(x - centre[0], y - centre[1]) < 3, 'la mappa va sulla fermata');
    await open();
    await tab.type('1263');
    assert.match(await first(), /^Pomponazzi/);
    await tab.key('Escape');
    assert.equal(await tab.text('#find'), '');
    assert.equal(await tab.run(`fermate.stops.name(fermate.state.stop)`), 'Stazione Centrale');
    await open();
    await tab.type('contrapo');
    assert.match(await first(), /^Contrapò/);
    await tab.key('ArrowDown');
    await tab.key('ArrowUp');
    await tab.press('#found li', 0);
    await tab.until(`fermate.stops.name(fermate.state.stop).startsWith('Contrapò')`);
    await open();
    await tab.type('qwertyuiop');
    assert.match(await first(), /^Nessuna fermata/);
    await tab.key('Enter');
    await tab.key('ArrowDown');
    await tab.press('#found li', 0);
    assert.match(await tab.run(`fermate.stops.name(fermate.state.stop)`), /^Contrapò/);
    await tab.done();
  });

  it('la mappa del tempo: la distanza è il tempo, e al ritorno le strade tornano al loro posto', async () => {
    const tab = await opened(hash({ fermata: 100 }));
    await tab.lit();
    const before = await tab.run(`({ ...fermate.camera.goal })`);
    await tab.press('[data-mode=tempo]');
    const distances = async (label) => {
      await tab.until(`prova.settled()`);
      await pause(1800);
      const wrong = await tab.run(`(() => { const { stops, stage, light, state } = fermate; let worst = 0; for (let i = 0; i < stops.count; i++) { if (light.minutes[i] >= 1e6 || i === state.stop) continue; const far = Math.hypot(stage.x[i] - stops.x[state.stop], stage.y[i] - stops.y[state.stop]); if (Math.hypot(stops.x[i] - stops.x[state.stop], stops.y[i] - stops.y[state.stop]) > 1) worst = Math.max(worst, Math.abs(far / 250 - light.minutes[i])); } return worst; })()`);
      assert.ok(wrong < 0.2, `${label}: sbaglia di ${wrong} minuti`);
    };
    await distances('dal centro');
    const [target] = some(await tab.run('prova.pick()'), 1);
    await tab.point(target);
    await tab.until(`fermate.state.target === ${target} && prova.text('#sign')`);
    assert.match(await tab.text('#sign'), /\d+ min.*, alle \d+:\d\d/);
    await pause(400);
    assert.equal(await tab.text('#steps'), '', 'nessun percorso a coprire i cerchi');
    await tab.click(...(await tab.run(`prova.at(${target})`)));
    await tab.until(`fermate.state.stop === ${target}`);
    await distances('dopo un clic');
    const scale = await tab.run(`fermate.camera.goal.scale`);
    await tab.press('#legend button span', 2);
    await pause(100);
    assert.ok(Math.abs((await tab.run(`fermate.camera.goal.scale`)) / scale - 1.5) < 0.01, 'trenta minuti riempiono la pagina come prima quarantacinque');
    await tab.press('[data-mode=arrivo]');
    await pause(2200);
    assert.ok((await tab.run(`fermate.stage.x.reduce((worst, x, i) => Math.max(worst, Math.hypot(x - fermate.stops.x[i], fermate.stage.y[i] - fermate.stops.y[i])), 0)`)) < 5);
    assert.ok(Math.abs((await tab.run(`fermate.camera.goal.scale`)) - before.scale) < 1e-6);
    await tab.done();
  });

  it('troviamoci: da due a cinque persone, la sesta no, e si tolgono', async () => {
    const tab = await opened(hash({ vista: 'incontro', fermata: 100 }));
    assert.match(await tab.title(), /^Una persona parte da Piazza Maggiore.*E l’altra\?$/);
    await tab.until('prova.settled()');
    const people = [stopOf(100)];
    for (let n = 0; n < 5; n++) {
      await tab.until('prova.settled()');
      const picks = await tab.run('prova.pick(8, false)');
      const next = picks[Math.floor(picks.length * (0.15 + n * 0.17))];
      await tab.click(...(await tab.run(`prova.at(${next})`)));
      if (n < 4) people.push(next);
      await tab.until(`[fermate.state.stop, ...fermate.state.others].join() === '${people}' && fermate.light.result?.each?.length === ${people.length}`);
      await pause(150);
      const { best, minutes } = router.meet(school, people, HOUR);
      const title = await tab.title();
      if (best < 0) assert.match(title, /non c’è un posto/);
      else assert.ok(title.includes(`trovarsi è ${nameOf(best)}, alle ${clock(HOUR + minutes[best] * 60)}.`), `${title} / ${nameOf(best)}`);
      assert.ok(title.includes(['due', 'tre', 'quattro', 'cinque'][people.length - 2]), title);
    }
    assert.equal(await tab.run(`document.querySelectorAll('#steps .remove').length`), 5);
    const target = (await tab.run('prova.pick()'))[3];
    await tab.point(target);
    const heading = await tab.until(`fermate.state.target === ${target} && prova.text('#steps h2')`);
    const { minutes } = router.meet(school, people, HOUR);
    assert.equal(heading, `${nameOf(target)}: ${minutes[target] === Infinity ? 'qualcuno non ci arriva' : `tutti lì alle ${clock(HOUR + minutes[target] * 60)}`}`);
    while (people.length > 1) {
      await tab.move(...(await tab.run(`prova.middle('h1')`))); // Off the stop, the list takes its place back.
      await tab.until(`fermate.state.target === -1`);
      await pause(100);
      await tab.press('#steps .remove', 0);
      people.shift();
      await tab.until(`[fermate.state.stop, ...fermate.state.others].join() === '${people}'`);
      await pause(150);
    }
    assert.ok((await tab.title()).startsWith(`Una persona parte da ${nameOf(people[0])}`));
    assert.equal(await tab.text('#steps'), '');
    await tab.done();
  });

  for (const [ora, by] of [['20:00', 20], ['8:30', 8.5], ['0:15', 24.25]]) {
    it(`ultimo per casa: per esserci alle ${ora}, da ogni fermata l’ultima partenza che arriva in tempo`, async () => {
      const tab = await opened(hash({ vista: 'casa', fermata: 1263, ora }), { before: fake(`${iso(school)}T05:00:00+01:00`) }); // Early enough: no departure is in the past.
      await tab.lit();
      const home = stopOf(1263), until = by * 3600;
      const { latest, minutes } = router.home(school, home, until);
      assert.equal(await tab.title(), `Vuoi essere a casa, vicino a Pomponazzi, alle ${ora}. Da dove parti?`);
      assert.equal(await tab.text('#legend'), ['prima', ...[60, 45, 30, 20, 10].map((before) => clock(until - before * 60))].join(' '));
      const theirs = await tab.run(`[...fermate.light.minutes]`);
      for (let i = 0; i < count; i++) assert.ok(minutes[i] === Infinity ? theirs[i] === 1e6 : Math.abs(minutes[i] - theirs[i]) < 0.01, nameOf(i));
      let trips = 0;
      for (const stop of some(await tab.run('prova.pick(8, false)'), 8)) {
        await tab.point(stop);
        await tab.until(`fermate.state.target === ${stop}`);
        await pause(120);
        const note = await tab.text('#sign .note');
        if (latest[stop] < 0) assert.equal(note, 'Da qui non arrivi in tempo');
        else {
          trips++;
          assert.equal(note, `Ultima partenza alle ${clock(latest[stop])}`);
          assert.equal(await tab.text('#steps h2'), `Da ${nameOf(stop)} l’ultima partenza è alle ${clock(latest[stop])}`);
          const { arrives } = router.journey(school, stop, latest[stop], home, until - latest[stop]);
          assert.ok(arrives <= until);
          assert.ok((await tab.text('#steps ol')).endsWith(`${clock(arrives)} arrivo`), await tab.text('#steps ol'));
          assert.equal(router.journey(school, stop, latest[stop] + 60, home, until - latest[stop] - 60), null, 'un minuto dopo è tardi');
        }
      }
      assert.ok(trips >= 4, `solo ${trips} viaggi`);
      await tab.done();
    });
  }

  it('ultimo per casa: propone un’ora sensata, la tiene per sé, e dice se è già tardi', async () => {
    const tab = await opened('', { before: fake('2027-01-13T18:20:00+01:00') });
    await tab.press('[data-mode=casa]');
    await tab.until(`fermate.light.result?.latest`);
    assert.match(await tab.title(), /, alle 20:00\. Da dove parti\?$/);
    assert.doesNotMatch((await tab.share())[1], /ora=/);
    await tab.press('h1 .choice', 1);
    await tab.until(`document.activeElement.type === 'time'`);
    for (const digit of '1830') await tab.key(digit);
    await tab.key('Enter');
    await tab.until(`fermate.state.time === ${18.5 * 3600} && fermate.light.result.time === fermate.state.time`);
    assert.equal(await tab.text('#now'), '', 'nessuno deve essere a casa adesso');
    const { latest } = router.home(await tab.state('day'), stopOf(100), 18.5 * 3600);
    await tab.until('prova.settled()');
    const late = (await tab.run('prova.pick()')).find((i) => latest[i] > 0 && latest[i] < 18.3 * 3600);
    await tab.point(late);
    await tab.until(`prova.text('#steps h2') === ${JSON.stringify(`Da ${nameOf(late)} l’ultima partenza era alle ${clock(latest[late])}`)}`);
    await tab.press('[data-mode=arrivo]');
    assert.match(await tab.title(), / alle 18:2\d\. Dove vai\?$/);
    assert.equal(await tab.state('live'), true);
    await tab.press('[data-mode=casa]');
    assert.match(await tab.title(), /alle 18:30\. Da dove/);
    await tab.done();
  });

  it('una giornata: parte da sola, conta gli autobus, mostra i prossimi', async () => {
    const tab = await opened(hash({ vista: 'giornata', ora: '7:00' }));
    await tab.until(`document.querySelector('#play').ariaPressed === 'true'`);
    await pause(800);
    await tab.press('#play');
    await pause(150);
    const time = await tab.state('time');
    assert.ok(time > 7 * 3600 + 300);
    const buses = Number((await tab.title()).match(/ci sono (\d+) mezzi/)[1]);
    const plan = router.day(school);
    let mine = 0;
    for (let i = 0; i < plan.trips; i++) mine += plan.tripStart[i] <= time && plan.tripStop[i] > time;
    assert.ok(Math.abs(buses - mine) <= 2, `${buses} mezzi, dall’orario ${mine}`);
    const stop = (await tab.run('prova.pick(8, false)')).find((i) => router.board(school, i, time).next.length);
    await tab.point(stop);
    const sign = await tab.until(`fermate.state.target === ${stop} && prova.text('#sign .next')`);
    const { line, leaves } = router.board(school, stop, time).next[0];
    assert.ok(sign.startsWith(`${network.lines[line][0]} ${clock(leaves)}`), sign);
    const rest = await opened(hash({ vista: 'giornata', ora: '9:00' }), { day: network.kinds.indexOf('D') });
    await rest.until(`document.querySelector('#play').ariaPressed === 'true'`);
    await rest.press('#play');
    await rest.run(`(() => { const i = document.querySelector('#hour input'); i.value = '${clock(time).padStart(5, '0')}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pause(700);
    const sunday = Number((await rest.title()).match(/ci sono (\d+) mezzi/)[1]);
    await rest.done();
    assert.ok(sunday < buses / 2, `di festa ${sunday}, feriale ${buses}`);
    await tab.done();
  });

  for (const address of [hash({ fermata: 1263, entro: 20 }), hash({ vista: 'tempo', fermata: 1 }), hash({ vista: 'incontro', fermata: 100, con: '1,1263', ora: '18:30' }), hash({ vista: 'casa', fermata: 1, ora: '1:15', entro: undefined }), hash({ vista: 'giornata', ora: '9:00', entro: undefined })]) {
    it(`un link si ricarica dov’era: ${address}`, async () => {
      const tab = await opened(address);
      if (address.includes('giornata')) await tab.press('#play');
      await pause(800);
      const [title, there] = [await tab.title(), await tab.run('location.hash')];
      await tab.send('Page.reload');
      await pause(300);
      await tab.until(`globalThis.fermate && (fermate.light.result || fermate.state.mode === 'giornata')`, 15_000);
      await tab.run(HELP);
      if (!address.includes('giornata')) {
        assert.equal(there, address, 'finché non si tocca niente il link resta');
        await tab.lit();
        assert.equal((await tab.title()).replace(/ [\d.]+ fermate/, ''), title.replace(/ [\d.]+ fermate/, ''), there);
      }
      await tab.done();
    });
  }
  it('quello che si sceglie non finisce nell’indirizzo: ricaricando si riparte da capo', async () => {
    const tab = await opened(hash({ fermata: 303, a: 2020 }), { before: fake(NOW) + TIMETABLE });
    await tab.until(`document.querySelector('.legs')`);
    assert.notEqual(await tab.run('location.hash'), '');
    await tab.press('#acts button', 0);
    await tab.until(`fermate.trip.from === ${stopOf(2020)} && document.querySelector('.legs')`);
    assert.equal(await tab.run('location.href'), SITE, 'del link di prima non resta niente');
    await tab.press('[data-mode=tempo]');
    await tab.press('#legend button', 1);
    await tab.until('fermate.state.limit === 20');
    assert.equal(await tab.run('location.href'), SITE);
    await tab.send('Page.reload');
    await pause(300);
    await tab.until('globalThis.fermate?.light.result', 15_000);
    assert.deepEqual(await tab.run('[fermate.state.mode, fermate.state.pinned, fermate.state.goal, fermate.state.live, fermate.state.limit]'), ['arrivo', false, -1, true, 45]);
    await tab.done();
  });
  it('condividi: il link apre quello che si vede, in ogni vista, e il tasto lo dice', async () => {
    const views = [
      [{ fermata: 303, a: 2020, palo: 'esatto', entro: 45 }, `fermata=303&a=2020&palo=esatto&ora=8:30`],
      [{ fermata: 303, entro: 20 }, `fermata=303&ora=8:30&entro=20`],
      [{ vista: 'tempo', fermata: 1, entro: 60 }, `vista=tempo&fermata=1&ora=8:30&entro=60`],
      [{ vista: 'incontro', fermata: 100, con: '1,1263', ora: '18:30' }, `vista=incontro&fermata=100&con=1,1263&ora=18:30`],
      [{ vista: 'casa', fermata: 1, ora: '1:15' }, `vista=casa&fermata=1&ora=1:15`],
      [{ vista: 'giornata', ora: '9:00' }, null],
    ];
    const what = `(({ mode, stop, others, goal, exact, day, time, live, limit }) => [mode, stop, others, goal, exact, day, time, live, limit])(fermate.state)`;
    for (const [i, [parts, said_]] of views.entries()) {
      const phone = i % 2 ? { width: 393, height: 660, scale: 2, phone: true } : {};
      const tab = await opened(hash(parts), phone);
      if (parts.vista === 'giornata') await tab.press('#play'); // It moves by itself.
      const [way, link] = await tab.share(), seen = await tab.run(what);
      assert.equal(way, phone.phone ? 'share' : 'copy');
      if (said_) assert.equal(link, `${SITE}#${said_}`);
      if (!phone.phone) {
        await tab.until(`prova.text('#share') === 'Link copiato'`);
        await tab.until(`prova.text('#share') === 'Condividi'`, 4000);
      }
      await tab.done();
      const theirs = await opened(link.slice(SITE.length));
      const [mine, other] = [seen, await theirs.run(what)];
      if (parts.vista === 'giornata') for (const all of [mine, other]) all.splice(1, 1), (all[5] = Math.floor(all[5] / 600)); // The film goes on. Its stop is nobody's.
      assert.deepEqual(other, mine, link);
      await theirs.done();
    }
  });
  it('un indirizzo sbagliato non rompe, un link incollato si apre', async () => {
    const tab = await opened('#vista=boh&fermata=abc&giorno=boh&ora=99:99&entro=7&con=x,1');
    assert.match(await tab.title(), /^Da Piazza Maggiore/);
    await tab.run(`location.hash = '${hash({ fermata: 1263, entro: 30 })}'`);
    await tab.until(`globalThis.fermate?.stops.name(fermate.state.stop) === 'Pomponazzi' && fermate.state.limit === 30`, 8000);
    await tab.done();
  });

  it('se manca qualcosa lo dice', async () => {
    const without = async (options) => {
      const tab = await chrome.tab(SITE, options);
      const title = await tab.until(`!document.querySelector('h1').textContent.startsWith('Carico') && !globalThis.fermate?.light.result && document.querySelector('h1').textContent`);
      await pause(300);
      const shown = [await tab.run(`document.querySelector('h1').textContent`), await tab.run(`document.querySelector('#hint').textContent`), await tab.run(`document.querySelector('footer').checkVisibility()`)];
      await tab.close();
      return [title, ...shown];
    };
    for (const [options, expected] of [[{ block: ['*network.json'] }, /caricare le fermate/], [{ before: `const Real = Worker; globalThis.Worker = class extends Real { constructor(url, options) { const deaf = "const real = fetch; globalThis.fetch = (what, ...rest) => (String(what).includes('timetable') ? Promise.reject(new Error('giù')) : real(what, ...rest));"; super(URL.createObjectURL(new Blob(['import ' + JSON.stringify('data:text/javascript,' + encodeURIComponent(deaf)) + '; import ' + JSON.stringify(String(url)) + ';'], { type: 'text/javascript' })), options); } };` }, /caricare gli orari/], [{ before: `const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : real.call(this, kind, ...rest); };` }, /WebGL 2/]]) {
      const [, title, hint, footer] = await without(options);
      assert.match(title, expected);
      assert.ok(hint.length > 20);
      assert.equal(footer, false);
    }
  });

  it('di notte vale la sera prima; a orari scaduti non finge che sia oggi', async () => {
    const night = await opened('', { before: fake('2027-02-13T02:10:00+01:00') });
    await night.lit();
    const title = await night.title();
    assert.ok(title.includes(' alle 2:10'), title);
    assert.equal(iso(await night.state('day')), '2027-02-12');
    await night.done();
    const summer = await opened('', { before: fake('2027-05-12T10:20:00+02:00') });
    assert.ok((await summer.title()).includes(' alle 10:20'), await summer.title());
    await summer.done();
    const late = await opened('', { before: fake('2027-09-20T10:20:00+02:00') });
    assert.equal(await late.state('live'), false);
    assert.equal(await late.text('#now'), '');
    const shows = await late.state('day');
    assert.ok(network.kinds[shows] === 'S' && (await late.title()).includes(`, ${said(iso(shows))} alle 10:20`), 'dice di che giorno sono gli orari');
    await late.done();
  });

  it('il telefono: tocchi, pizzico, trascinamenti, pannelli, rotazione', async () => {
    const tab = await opened(hash({}), { width: 390, height: 844, scale: 2, phone: true });
    await tab.lit();
    const free = async (gap = 10) => some(await tab.run(`prova.pick(${gap})`), 3);
    const opens = async (button, panel, n) => {
      await tab.touch(button, n);
      await tab.until(`prova.text('${panel}')`);
      const box = await tab.run(`(() => { const b = document.querySelector('${panel}').getBoundingClientRect(); return [b.left, b.top, innerWidth - b.right, innerHeight - b.bottom]; })()`);
      assert.ok(box.every((edge) => edge >= 0), `${panel} esce dallo schermo: ${box}`);
      await tab.run(`document.querySelector('${panel}').hidePopover()`);
    };
    const [source, target] = await free();
    await tab.tap(...(await tab.run(`prova.at(${source})`)));
    await tab.until(`fermate.state.stop === ${source} && fermate.state.pinned && prova.lit()`);
    await tab.tap(...(await tab.run(`prova.at(${target})`)));
    await tab.until(`fermate.state.goal === ${target} && document.querySelectorAll('.ways button').length`);
    assert.equal(await tab.state('stop'), source, 'la partenza resta');
    assert.equal(await tab.run(`document.querySelectorAll('.cross')[1].ariaLabel`), `Togli la destinazione, ${nameOf(target)}`);
    await tab.touch('.cross', 1);
    await tab.until(`fermate.state.goal === -1 && prova.text('.board')`);
    await tab.lit();
    const scale = await tab.run('fermate.camera.goal.scale');
    await tab.fingers([0, 1, 2, 3, 4, 5].map((i) => [[180 - i * 10, 400 - i * 10], [220 + i * 10, 440 + i * 10]]));
    assert.ok((await tab.run('fermate.camera.goal.scale')) > scale * 1.8, 'il pizzico ingrandisce');
    const [x] = await tab.run('[fermate.camera.goal.x]');
    await tab.fingers([0, 1, 2, 3, 4, 5].map((i) => [[150 + i * 20, 420]]));
    assert.ok((await tab.run('fermate.camera.goal.x')) < x - 80 / (await tab.run('fermate.camera.goal.scale')), 'un dito sposta');
    assert.deepEqual([await tab.state('stop'), await tab.state('goal')], [source, -1], 'spostare non sceglie');
    for (const [panel, n] of [['#find', 0], ['#hour', 1], ['#find', 2]]) await opens('h1 .choice', panel, n);
    await tab.touch('[data-mode=tempo]');
    await tab.until(`fermate.state.mode === 'tempo' && prova.settled()`);
    const [left, top, width] = await tab.run(`(() => { const b = document.querySelector('.day canvas').getBoundingClientRect(); return [b.left, b.top + 20, b.width]; })()`);
    await tab.fingers([0.3, 0.4, 0.5].map((part) => [[left + width * part, top]]));
    assert.equal(await tab.run(`document.querySelector('.pole').getAttribute('aria-valuetext')`), '16:00');
    const ends = await tab.run(`[2, 3, 4].map((i) => prova.middle('#legend button span', i))`);
    await tab.fingers(ends.map(([a, b]) => [[a, b - 22]]));
    assert.equal(await tab.state('limit'), 60);
    for (const [panel, n] of [['#long', 0], ['#find', 1], ['#hour', 2]]) await opens('h1 .choice', panel, n);
    await opens('#about', '#facts');
    for (const mode of ['incontro', 'casa', 'giornata', 'arrivo']) {
      await tab.run(`document.querySelector('[data-mode=${mode}]').scrollIntoView({ inline: 'center' })`);
      await pause(100);
      await tab.touch(`[data-mode=${mode}]`);
      await tab.until(`fermate.state.mode === '${mode}'`);
      await pause(300);
      assert.equal(await tab.run('document.documentElement.scrollWidth'), 390);
    }
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await pause(500);
    assert.equal(await tab.run(`document.querySelector('#map').width`), 844 * 2);
    await tab.done();
  });

  for (const [where, shift] of [['#map', 420], ['.day canvas', 15], ['#legend', 10]]) {
    it(`il telefono: dopo un colpo di dito veloce su ${where}, il tocco che segue vale`, async () => {
      const map = where === '#map'; // The strip and the line of minutes are not in the first view.
      const tab = await opened(hash({ vista: map ? 'arrivo' : 'tempo', fermata: 100 }), { width: 390, height: 844, scale: 2, phone: true });
      await tab.until('prova.settled()');
      const top = shift + (await tab.run(`document.querySelector('${where}').getBoundingClientRect().top`));
      for (let i = 0; i < 3; i++) {
        await tab.fingers([90, 150, 210, 270, 330].map((x) => [[x, top]]), 8);
        await pause(250);
        await tab.touch('h1 .choice', map ? 0 : 1);
        await tab.until(`prova.text('#find')`, 1500);
        await tab.run(`document.querySelector('#find').hidePopover()`);
        await pause(350);
      }
      await tab.done();
    });
  }

  it('con un dito solo: due tocchi e il secondo scorre per ingrandire, e nessuna fermata viene scelta', async () => {
    const tab = await opened(hash({}), { width: 390, height: 844, scale: 2, phone: true });
    await tab.lit();
    const [stop] = some(await tab.run('prova.pick(14)'), 1), at = (one) => tab.run(`prova.at(${one})`);
    const scale = () => tab.run('fermate.camera.goal.scale'), chosen = () => tab.run('[fermate.state.pinned, fermate.state.goal]');
    const slide = async (by) => {
      const [x, y] = await at(stop);
      await tab.tap(x, y);
      await pause(60);
      await tab.fingers([0, 0.2, 0.5, 0.8, 1].map((part) => [[x + 3, y + by * part]]));
      const now = await at(stop);
      assert.ok(Math.hypot(now[0] - x, now[1] - y) < 4, `la fermata toccata resta sotto il dito: ${[x, y]} e ${now}`);
    };
    const before = await scale();
    await slide(110);
    assert.ok(Math.abs((await scale()) / before - 2) < 0.1, 'in giù ingrandisce');
    await slide(-110);
    assert.ok(Math.abs((await scale()) / before - 1) < 0.1, 'in su rimpicciolisce');
    await pause(400);
    assert.deepEqual(await chosen(), [false, -1]);
    // Without sliding, one step closer.
    const [x, y] = await at(stop);
    await tab.tap(x, y);
    await tab.tap(x, y);
    await tab.until('prova.settled()');
    assert.ok(Math.abs((await scale()) / before - 2) < 0.1, 'due tocchi fermi ingrandiscono');
    await pause(400);
    assert.deepEqual(await chosen(), [false, -1]);
    // A finger that comes back later moves the map, as ever. And two quick taps on two stops are two choices.
    await tab.tap(...(await at(stop)));
    await tab.until(`fermate.state.pinned && fermate.state.stop === ${stop}`);
    await tab.until('prova.settled()');
    const [was, [px, py]] = [await scale(), await at(stop)];
    await tab.fingers([0, 20, 40, 60].map((d) => [[px + d, py]]), 16, 120);
    assert.equal(await scale(), was);
    assert.ok(Math.abs((await at(stop))[0] - px - 60) < 8, 'un dito sposta');
    await tab.press('.cross', 0);
    await tab.until('!fermate.state.pinned && prova.settled()');
    // The first one is low, where the list will be: the map moves to show it, but not before the second has been touched.
    const free = await tab.run(`prova.pick(14).sort((a, b) => prova.at(b)[1] - prova.at(a)[1])`);
    const [one, two] = [await at(free[0]), await at(free.at(-1))];
    assert.ok(Math.hypot(one[0] - two[0], one[1] - two[1]) > 60, 'servono due fermate lontane');
    await tab.tap(...one);
    await tab.fingers([0, 1, 2, 3, 4, 5, 6].map(() => [two]));
    await tab.until(`fermate.state.stop === ${free[0]} && fermate.state.goal === ${free.at(-1)}`);
    await tab.done();
  });

  it('lasciata in movimento, la mappa prosegue da sola e rallenta; un dito la ferma, senza scegliere niente', async () => {
    const phone = { width: 390, height: 844, scale: 2, phone: true };
    const [tab, calm] = await Promise.all([opened(hash({}), phone), opened(hash({}), { ...phone, reduced: true })]);
    await Promise.all([tab.lit(), calm.lit()]);
    const [stop] = some(await tab.run('prova.pick(14)'), 1), spot = (from = tab) => from.run(`prova.at(${stop})`);
    // Every frame, from now on.
    const film = (from = tab) => from.run(`(globalThis.film = [], requestAnimationFrame(function one(now) { film.push([now, ...prova.at(${stop})]); requestAnimationFrame(one); }), 0)`);
    const line = (dx, dy, n = 6) => Array.from({ length: n }, (_, i) => [[200 + dx * i, 420 + dy * i]]);
    // 750 pixels per second to the right, 375 up: it goes on for about a third of that, the same way.
    await Promise.all([film(), film(calm)]);
    const at = await spot();
    await Promise.all([tab.fingers(line(12, -6)), calm.fingers(line(12, -6))]);
    await Promise.all([tab.until('prova.settled()'), pause(300)]);
    const [x, y] = await spot(), [on, up] = [x - at[0] - 60, at[1] - y - 30];
    assert.ok(on > 200 && on < 270 && Math.abs(on / up - 2) < 0.15, `prosegue di ${on} e ${up}`);
    const frames = await tab.run('film');
    assert.ok(frames.every(([, one], i) => !i || one >= frames[i - 1][1] - 0.01), 'sempre avanti');
    // The first half of the way takes less than half as long as what comes after, up to nine tenths.
    const [set, half, most] = [0, 0.5, 0.9].map((part) => frames.find(([, one]) => one > x - on * (1 - part))[0]);
    assert.ok(most - half > 1.5 * (half - set) && most - set < 1500, `rallenta: ${half - set} ms e ${most - half} ms`);
    // Who has asked for less movement gets none.
    const [still] = await spot(calm);
    assert.ok(Math.abs(still - at[0] - 60) < 8, `con meno animazioni si ferma con il dito: ${still - at[0]}`);

    // A finger that stops before it leaves, stops the map.
    const before = await spot();
    await tab.fingers(line(-12, 6), 16, 120);
    await pause(200);
    assert.ok(Math.abs((await spot())[0] - before[0] + 60) < 8, 'dito fermo, mappa ferma');
    // Two fingers that leave one after the other: nothing runs on.
    const wide = await tab.run('fermate.camera.now.scale');
    await tab.fingers([0, 1, 2, 3].map((i) => (i < 3 ? [[180 - i * 10, 400], [220 + i * 10, 440]] : [[150, 400]])));
    await pause(60);
    const left = await tab.run('[fermate.camera.goal.x, fermate.camera.now.x, fermate.camera.now.scale]');
    assert.ok(left[2] > wide * 1.2 && Math.abs(left[0] - left[1]) * left[2] < 1, 'dopo un pizzico resta dov’è');

    // Running, a finger stops it and that is all. The next one chooses.
    await tab.run(`fermate.camera.go({ x: fermate.stops.x[${stop}], y: fermate.stops.y[${stop}], scale: 0.04 }, true)`);
    await tab.fingers(line(0, 40, 5));
    await pause(60);
    await tab.tap(200, 420);
    const [one, two] = [await spot(), (await pause(400), await spot())];
    assert.ok(Math.hypot(one[0] - two[0], one[1] - two[1]) < 1, 'il dito la ferma');
    assert.deepEqual(await tab.run('[fermate.state.pinned, fermate.state.goal]'), [false, -1]);
    const [next] = some(await tab.run('prova.pick(14)'), 1);
    await tab.tap(...(await tab.run(`prova.at(${next})`)));
    await tab.until(`fermate.state.pinned && fermate.state.stop === ${next}`);

    // However hard you throw it, the middle of the page stays where there are stops.
    await tab.until('prova.settled()');
    const north = Math.max(...network.stops.y);
    await tab.run(`fermate.camera.go({ y: ${north - 12_000}, scale: 0.04 }, true)`);
    await tab.fingers(line(0, 45, 5));
    await tab.until('prova.settled()');
    assert.ok(Math.abs((await tab.run('fermate.camera.now.y')) - north) < 20, 'si ferma all’ultima fermata');
    await Promise.all([tab.done(), calm.done()]);
  });

  it('la × non si divide mai tra due righe, comunque si chiami la fermata', async () => {
    const long = [...Array(count).keys()].sort((a, b) => nameOf(b).length - nameOf(a).length), picked = [...some(long.slice(0, 400), 5), stopOf(303)];
    for (const options of [{ width: 2000, height: 1128 }, { width: 1100, height: 800 }, { width: 390, height: 844, scale: 2, phone: true }]) {
      const tab = await opened(hash({ fermata: network.stops.code[picked[0]], a: network.stops.code[picked[1]] }), options);
      for (const stop of picked) for (const width of [0, 20, 40, 60, 80]) {
        const cut = await tab.run(`(() => { const s = fermate.state; s.stop = ${stop}; const h = document.querySelector('h1'); h.style.maxWidth = (h.parentElement.clientWidth - ${width}) + 'px'; document.querySelectorAll('h1 .choice:not(.cross)')[0].textContent = fermate.stops.name(${stop}); return [...document.querySelectorAll('.cross')].map((cross) => { const [box, ...more] = cross.getClientRects(), name = [...cross.previousElementSibling.getClientRects()].at(-1); return [more.length, Math.abs(name.right - box.left) > 14 || box.top > name.bottom]; }); })()`);
        assert.deepEqual(cut, [[0, false], [0, false]], `${nameOf(stop)}, ${options.width - width}`);
      }
      await tab.done();
    }
  });

  it('a tastiera: tutto si raggiunge, ha un nome e si vede dov’è', async () => {
    const tab = await opened(hash({ fermata: 100 }));
    const seen = [];
    for (let i = 0; i < 26; i++) {
      await tab.key('Tab');
      const it_ = await tab.run(`(() => { const e = document.activeElement; if (e === document.body) return null; const s = getComputedStyle(e); return { name: (e.ariaLabel || e.textContent).replaceAll('\u00a0', ' ').trim().slice(0, 40), ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 }; })()`);
      if (!it_) break;
      assert.ok(it_.name, `senza nome: ${JSON.stringify(it_)}`);
      assert.ok(it_.ring, `fuoco invisibile: ${it_.name}`);
      seen.push(it_.name);
    }
    for (const name of ['Prossimo autobus', 'Una giornata', 'Piazza Maggiore', '8:30', 'Dove vai?', 'Dove sono', 'Dall’altro lato', 'Entro 90 minuti', 'Torna ad adesso', 'Orari TPER', 'Fai scorrere', 'Ora di partenza']) assert.ok(seen.some((s) => s.startsWith(name)), `${name} non si raggiunge: ${seen.join(', ')}`);
    await tab.done();
  });

  it('con le animazioni ridotte non si muove niente da solo', async () => {
    const tab = await opened(hash({ fermata: 100 }), { reduced: true });
    await pause(600);
    const frames = await tab.run('fermate.pulse.frames');
    await pause(500);
    assert.equal(await tab.run('fermate.pulse.frames'), frames);
    await tab.press('[data-mode=giornata]');
    await pause(800);
    assert.equal(await tab.run(`document.querySelector('#play').ariaPressed`), 'false');
    assert.match(await tab.title(), /^Sono le 8:00.*ci sono [1-9]\d* mezzi/);
    await tab.done();
  });

  // Words that cover each other are the easiest thing to break and the hardest to notice.
  for (const [width, height, phone] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [820, 1180], [390, 844, true], [360, 640, true], [844, 390, true]]) {
    it(`${width}×${height}: niente si copre, niente esce, il gruppo si vede`, async () => {
      const problems = [];
      const far = { fermata: 100, ora: '18:30', entro: 90 };
      let tab = await opened(hash(far), { width, height, phone });
      const look = async (label) => {
        await pause(350);
        problems.push(...(await tab.run(`(() => {
          const parts = ['nav', 'h1', '#hint', '#acts', '#steps', '#ask', '#legend', '.tools', '#strip'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e.checkVisibility() && e.textContent.trim());
          const boxes = parts.map(([s, e]) => { const r = document.createRange(); r.selectNodeContents(e); const all = r.getBoundingClientRect(), own = e.getBoundingClientRect(); return [s, s === '#strip' || s === '.tools' ? own : s === '#steps' ? new DOMRect(all.x, all.y, all.width, Math.min(all.bottom, own.bottom) - all.y) : all]; }).filter(([, b]) => b.width && b.height);
          const out = [], steps = document.querySelector('#steps');
          // Under a mouse the journey can't be scrolled: it has to be all there. Under a finger, enough to see that it goes on. The list of the first view scrolls everywhere.
          const first = fermate.state.mode === 'arrivo';
          if (steps.checkVisibility() && steps.scrollHeight > steps.clientHeight + 1 && (first ? steps.clientHeight < 150 : ${!phone} || steps.clientHeight < 84)) out.push(${JSON.stringify(label)} + ': #steps mostra ' + steps.clientHeight + ' px su ' + steps.scrollHeight);
          for (const [s, b] of boxes) if (s !== 'nav' && (b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1)) out.push(${JSON.stringify(label)} + ': ' + s + ' esce');
          boxes.forEach(([s, a], i) => boxes.slice(i + 1).forEach(([z, b]) => { if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) out.push(${JSON.stringify(label)} + ': ' + s + ' e ' + z + ' di ' + Math.round(Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) + ' px'); }));
          return out;
        })()`)));
      };
      await look('arrivo');
      // The longest journey there is on the page.
      const time = 18.5 * 3600;
      const { minutes } = router.reach(school, stopOf(100), time);
      const long = [...minutes.keys()].filter((i) => minutes[i] < 88 && i % 9 === 0).map((i) => [router.journey(school, stopOf(100), time, i).steps.length, i]).sort((a, b) => b[0] - a[0])[0];
      await tab.close();
      tab = await opened(hash({ ...far, a: network.stops.code[long[1]] }), { width, height, phone });
      await tab.until(`document.querySelector('.legs') && prova.settled()`);
      await look(`percorso di ${long[0]} tratti`);
      if (process.env.FOTO) await tab.shot(`${process.env.FOTO}/${width}x${height}-percorso.png`);
      // From where you leave to where you arrive, the journey is on the free part of the map.
      problems.push(...(await tab.run(`(() => {
        const boxes = ['nav', 'h1', '#acts', '#steps', '.tools', '#strip'].map((s) => document.querySelector(s)).filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
        return fermate.trip.ways[fermate.trip.open].steps.flatMap(({ from, to }) => [from, to]).filter((i) => { const [x, y] = prova.at(i); return x < 0 || y < 0 || x > innerWidth || y > innerHeight || boxes.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom); }).map((i) => 'nel percorso non si vede ' + fermate.stops.name(i));
      })()`)));
      await tab.close();
      tab = await opened(hash({ ...far, vista: 'incontro', con: '1,1263,5714,2020' }), { width, height, phone });
      await tab.until(`document.querySelectorAll('#steps .remove').length === 5`);
      if (process.env.FOTO) await tab.shot(`${process.env.FOTO}/${width}x${height}-cinque.png`);
      await look('cinque persone');
      await tab.until('prova.settled()');
      problems.push(...(await tab.run(`(() => {
        const boxes = ['nav', 'h1', '#steps', '#reach', '.tools', '#strip'].map((s) => document.querySelector(s)).filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect());
        return [fermate.state.stop, ...fermate.state.others, fermate.light.result.best].filter((i) => { const [x, y] = prova.at(i); return x < 0 || y < 0 || x > innerWidth || y > innerHeight || boxes.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom); }).map((i) => 'non si vede ' + fermate.stops.name(i));
      })()`)));
      for (const mode of ['tempo', 'casa', 'giornata']) {
        await tab.run(`document.querySelector('[data-mode=${mode}]').click()`);
        await look(mode);
        // The hour, written on its pole, doesn't touch what is above it, wherever it is.
        problems.push(...(await tab.run(`(() => { const out = [], pole = document.querySelector('.pole'); for (const key of ['Home', ...Array(23).fill('PageUp'), 'End']) { pole.dispatchEvent(new KeyboardEvent('keydown', { key })); const a = pole.firstElementChild.getBoundingClientRect(); if (a.left < 0 || a.right > innerWidth) out.push('${mode}: il palo esce alle ' + pole.textContent); for (const s of ['#legend', '.tools', '#play']) { const e = document.querySelector(s), b = e.getBoundingClientRect(); if (e.checkVisibility() && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0) out.push('${mode}: il palo tocca ' + s + ' alle ' + pole.textContent); } } return out; })()`)));
        // Every panel stays on the page.
        for (const [n, panel] of (await tab.run(`[...document.querySelectorAll('h1 .choice')].map((e, i) => { e.click(); const p = document.querySelector(':popover-open'), b = p.getBoundingClientRect(); p.hidePopover(); return [i, [p.id, b.left, b.top, innerWidth - b.right, innerHeight - b.bottom]]; })`))) if (panel.slice(1).some((edge) => edge < 0)) problems.push(`${mode}, ${n}: esce il pannello ${panel}`);
      }
      await tab.close();
      assert.deepEqual(problems, []);
    });
  }

  // ---- The first view: the next bus, and how to get there ----

  const listed = (tab) => tab.run(`[...document.querySelectorAll('.ways button')].map((b) => [b.querySelector('b').textContent, ...[...b.querySelectorAll('.plate')].map((p) => p.textContent)].join(' '))`);

  it('partenza e destinazione: la prima resta, il percorso è in mappa con i colori delle linee, i cambi nell’elenco', async () => {
    const tab = await opened(hash({}));
    await tab.lit();
    const source = stopOf(303);
    const clicks = async (stop) => {
      await tab.until('prova.settled()');
      await tab.click(...(await tab.run(`prova.at(${stop})`)));
    };
    await clicks(source);
    await tab.until(`fermate.state.pinned && fermate.state.stop === ${source} && prova.text('.board')`);
    assert.match(await tab.title(), /Dove vai\?$/);
    // Two that need a change, one after the other.
    let second = -1;
    for (const n of [0, 1]) {
      await tab.until('prova.settled()');
      const goal = some(await tab.run('prova.pick(9)'), 40).find((i) => i !== second && ridesOf(waysTo(source, i).ways[0]).length === 2);
      assert.ok(goal, `nessuna fermata adatta, ${n}`);
      second = goal;
      await clicks(goal);
      await tab.until(`fermate.trip.to === ${goal} && document.querySelector('.legs')`);
      assert.equal(await tab.state('stop'), source, 'la partenza resta');
      assert.equal(await tab.title(), `Da ${nameOf(source)} a ${nameOf(goal)} alle 8:30.`);
      const { ways } = waysTo(source, goal);
      assert.deepEqual(await listed(tab), ways.map(summary));
      const legs = await tab.text('.legs'), rides = ridesOf(ways[0]);
      for (const { line, from, to, leaves, arrives, links: road } of rides) for (const part of [nameOf(from), nameOf(to), `${clock(leaves)} ${lineOf(line)} verso `, clock(arrives), road.length === 1 ? '1 fermata' : `${road.length} fermate`]) assert.ok(legs.includes(part), `${part}: ${legs}`);
      assert.ok(legs.includes(`Scendi e prendi il ${lineOf(rides[1].line)}`), legs);
      assert.equal(await tab.text('#steps h2'), `${lineOf(rides[0].line)} passa alle ${clock(rides[0].leaves)}${rides[0].from === source ? '' : ` ${nameOf(rides[0].from) === nameOf(source) ? 'all’altra fermata' : 'da'} ${nameOf(rides[0].from)}`}`);
      await tab.until('prova.settled()');
      await tab.move(5, 5);
      await pause(400);
      const colours = [...new Set(rides.map(({ line }) => network.lines[line][1]))], pixels = await tab.pixels(colours);
      pixels.forEach((n, i) => assert.ok(n > 900, `${nameOf(goal)}: della linea ${colours[i]} si vedono ${n} pixel`));
    }
    // Another of the journeys: the map follows.
    const { ways } = waysTo(source, second);
    await tab.run(`document.querySelectorAll('.ways button')[1].scrollIntoView({ block: 'nearest' })`);
    await tab.press('.ways button', 1);
    await tab.until('fermate.trip.open === 1');
    assert.equal(await tab.run(`document.querySelectorAll('.ways button')[1].ariaExpanded`), 'true');
    assert.ok((await tab.text('.legs')).includes(clock(ways[1].steps.at(-1).arrives)));
    const link = (await tab.share())[1].slice(SITE.length);
    assert.ok(link.includes(`fermata=303&a=${network.stops.code[second]}&palo=esatto`), link);
    // Back to front, and out.
    await tab.press('#acts button', 0);
    await tab.until(`fermate.trip.from === ${second} && fermate.trip.to === ${source} && document.querySelector('.legs')`);
    assert.deepEqual(await listed(tab), waysOf(second, source).ways.map(summary));
    await clicks(await tab.run('fermate.trip.ways[fermate.trip.open].steps.at(-1).to'));
    await tab.until(`fermate.state.goal === -1 && prova.text('.board')`);
    assert.equal(await tab.state('stop'), second, 'un clic sulla destinazione toglie solo quella');
    await clicks(source);
    await tab.until(`fermate.state.goal === ${source}`);
    await tab.key('Escape');
    await tab.until('fermate.state.goal === -1');
    assert.equal(await tab.state('pinned'), true, 'il primo Esc toglie la destinazione');
    await tab.key('Escape');
    assert.equal(await tab.state('pinned'), false, 'il secondo la partenza');
    // Either end is taken away by its cross, or by a click on it, and the other stays.
    for (const away of [() => clicks(source), () => tab.press('.cross', 0)]) {
      await clicks(source);
      await tab.until(`fermate.state.stop === ${source} && fermate.state.pinned`);
      await clicks(second);
      await tab.until(`fermate.trip.to === ${second} && document.querySelector('.legs')`);
      await away();
      await tab.until('!fermate.state.pinned');
      assert.equal(await tab.title(), `Per andare a ${nameOf(second)}, da dove parti?`);
      assert.equal(await tab.state('goal'), second, 'la destinazione resta');
      await tab.press('.cross', 0);
      await tab.until('fermate.state.goal === -1');
    }
    await tab.done();
    const again = await opened(link);
    await again.until(`document.querySelector('.legs')`);
    assert.deepEqual([await again.state('stop'), await again.state('goal')], [source, second], 'il link riporta al viaggio');
    assert.deepEqual(await listed(again), ways.map(summary));
    await again.done();
  });

  it('sulle linee del percorso le frecce vanno dove va l’autobus', async () => {
    // Every line drawn on the canvas of the names, as lists of points: an arrow is one of three.
    const spy = `{ const pen = CanvasRenderingContext2D.prototype; globalThis.drawn = []; for (const [name, run] of [['clearRect', () => (drawn = [])], ['moveTo', (x, y) => drawn.push([[x, y]])], ['lineTo', (x, y) => drawn.at(-1)?.push([x, y])]]) { const real = pen[name]; pen[name] = function (...all) { if (this.canvas.id === 'names') run(...all); return real.apply(this, all); }; } }`;
    const [from, to] = [303, 2020].map(stopOf);
    for (const options of [{}, { width: 393, height: 660, scale: 2, phone: true }]) {
      const tab = await opened(hash({ fermata: 303, a: 2020, palo: 'esatto', ora: '14:30' }), { before: spy, ...options });
      await tab.until('fermate.trip.ways.length && prova.settled()', 12_000);
      await pause(500);
      const way = waysOf(from, to, 14.5 * 3600, school, true).ways[0];
      const road = ridesOf(way).flatMap((ride) => ride.links).flatMap((link) => Array.from({ length: links.first[link + 1] - links.first[link] - 1 }, (_, k) => [...links.points.slice((links.first[link] + k) * 2, (links.first[link] + k) * 2 + 4)]));
      const bits = await tab.run(`${JSON.stringify(road)}.map(([a, b, c, d]) => [...fermate.camera.toScreen(a, b), ...fermate.camera.toScreen(c, d)])`);
      const all = (await tab.run('drawn')).filter((points) => points.length === 3);
      assert.ok(all.length >= (options.phone ? 3 : 8), `${all.length} frecce`);
      for (const [[ax, ay], [x, y], [bx, by]] of all) {
        const east = x - (ax + bx) / 2, south = y - (ay + by) / 2;
        const near = bits.filter(([px, py, qx, qy]) => {
          const long = (qx - px) ** 2 + (qy - py) ** 2 || 1, part = Math.max(0, Math.min(1, ((x - px) * (qx - px) + (y - py) * (qy - py)) / long));
          return Math.hypot(px + (qx - px) * part - x, py + (qy - py) * part - y) < 5;
        });
        assert.ok(near.some(([px, py, qx, qy]) => (qx - px) * east + (qy - py) * south > 0.7 * Math.hypot(qx - px, qy - py) * Math.hypot(east, south)), `freccia a ${Math.round(x)}, ${Math.round(y)}: ${near.length ? 'al contrario' : 'fuori strada'}`);
      }
      await tab.done();
    }
  });

  it('la destinazione si cerca per nome, l’ora si cambia dalla frase, e se di giorno in giorno non c’è niente lo dice', async () => {
    const tab = await opened(hash({ fermata: 303 }));
    await tab.press('h1 .choice', 2);
    await tab.until(`document.activeElement.id === 'search'`);
    assert.ok((await tab.text('#find')).startsWith('Dove vai?'));
    await tab.type('ospedale maggiore');
    await tab.key('Enter');
    await tab.until(`document.querySelector('.legs')`);
    const source = stopOf(303), goal = await tab.state('goal');
    assert.equal(nameOf(goal), 'Ospedale Maggiore');
    await tab.press('h1 .choice', 2);
    await tab.until(`document.activeElement.type === 'time'`);
    for (const digit of '2350') await tab.key(digit);
    await tab.key('Enter');
    const time = 23 * 3600 + 3000, late = waysOf(source, goal, time);
    await tab.until(`fermate.state.time === ${time} && document.querySelector('.ways button b').textContent === '${summary(late.ways[0]).split(' ')[0]}'`);
    assert.deepEqual(await listed(tab), late.ways.map(summary));
    await tab.done();
    assert.ok(cases.never >= 0, 'nessuna fermata irraggiungibile');
    const nothing = await opened(hash({ fermata: 303, a: network.stops.code[cases.never] }));
    assert.match(await nothing.until(`prova.text('#steps p')`), /non c’è un percorso in autobus, né oggi né nei prossimi sette giorni/);
    await nothing.done();
  });

  it('i prossimi autobus sono quelli dell’orario, e in fondo c’è chi oggi non passa e quando torna', async () => {
    const sunday = network.kinds.indexOf('D');
    await Promise.all([[303, school, 8.5], [1, sunday, 21], [100, school, 25.5], [1263, sunday, 9], [4001, school, 13]].filter(([code]) => stopOf(code) !== undefined).map(async ([code, day, hour]) => {
      const time = hour * 3600, stop = stopOf(code);
      const tab = await opened(hash({ fermata: code, ora: clock(time) }), { day });
      await tab.until(`prova.text('#steps h2')`);
      const { next, over, absent } = router.calls(day, stop, time);
      const shown = await tab.run(`[...document.querySelectorAll('.board li')].map((li) => ({ line: li.querySelector('.plate').textContent, times: [li.querySelector('.wait b').textContent, ...[...li.querySelectorAll('.wait time')].map((t) => t.textContent)] }))`);
      const rows = new Map(); // Two poles of the same terminus are one place.
      for (const { line, towards, times } of next) {
        const key = [line, network.stops.name[towards], network.stops.town[towards]].join();
        rows.set(key, { line, times: [...(rows.get(key)?.times ?? []), ...times].sort((a, b) => a - b) });
      }
      assert.equal(shown.length, rows.size, nameOf(stop));
      const left = [...rows.values()].map(({ line, times }) => `${lineOf(line)} ${times.slice(0, 4).map(clock).join(' ')}`);
      for (const { line, times } of shown) assert.ok(left.some((row) => row.startsWith(`${line} ${times.join(' ')}`)), `${nameOf(stop)}: ${line} ${times}`);
      const first = shown.map(({ times: [one] }) => one.split(':').map(Number)).map(([h, m]) => (h < 4 ? h + 24 : h) * 60 + m);
      assert.deepEqual(first, [...first].sort((a, b) => a - b), 'prima chi passa prima');
      const coming = new Set(next.map(({ line }) => line));
      const greyed = await tab.run(`[...document.querySelectorAll('.gone li')].map((li) => [li.querySelector('.plate').textContent, li.lastChild.textContent])`);
      assert.deepEqual(greyed.map(([line]) => line), [...over.filter(({ line }) => !coming.has(line)), ...absent].map(({ line }) => lineOf(line)));
      for (const [, words] of greyed) assert.match(words, /^(Ultima alle \d+:\d\d, torna |Ultima alle \d+:\d\d, non torna|Torna )/);
      const titles = await tab.run(`[...document.querySelectorAll('#steps h3')].map((h) => h.textContent)`);
      if (absent.length) assert.equal(titles.at(-1), 'Oggi non passano');
      assert.match(await tab.text('#steps .source'), /^Orari programmati/);
      await tab.done();
    }));
  });

  // Close to the stop 303, and with room to move.
  const place = (stop, metres = 0) => [44.49381 + (network.stops.y[stop] + metres) / 111_130, 11.34302 + network.stops.x[stop] / (111_320 * Math.cos((44.49381 * Math.PI) / 180))];
  const closestTo = (stop, metres) => around(stop, metres)[0];

  it('alla fermata con il telefono: si apre dove sei, e un tocco dopo sa dove vai', async () => {
    const stop = stopOf(303), phone = { width: 390, height: 664, scale: 2, phone: true };
    const tab = await opened('', { ...phone, before: fake(NOW) + TIMETABLE, place: [...place(stop, 6), 60] });
    await tab.until(`fermate.state.pinned && fermate.state.stop === ${closestTo(stop, 6)} && prova.text('.board')`);
    assert.match(await tab.title(), new RegExp(`^Da ${nameOf(closestTo(stop, 6))} alle \\d+:\\d\\d\\. Dove vai\\?$`));
    assert.equal(await tab.run('location.hash'), '');
    assert.deepEqual(await tab.share(), ['share', `${SITE}#fermata=${network.stops.code[closestTo(stop, 6)]}`], 'chi condivide manda la fermata che vede');
    // A better fix, in the first seconds, may change the stop.
    const [other, ...more] = twinsOf(closestTo(stop, 6));
    assert.ok(other !== undefined && !more.length, 'qui serve una fermata con un’altra di fronte');
    await tab.stand([...place(other), 8]);
    await tab.until(`fermate.state.stop === ${other}`);
    // Chosen by hand, it stays: only the dot moves.
    for (const side of [twinsOf(other)[0], other, twinsOf(other)[0]]) {
      await tab.touch('#acts button', 1);
      await tab.until(`fermate.state.stop === ${side}`);
    }
    await tab.stand([...place(stop, 700), 5]);
    await tab.until(`Math.abs(fermate.here.place.y - ${network.stops.y[stop] + 700}) < 5`);
    assert.equal(await tab.state('stop'), twinsOf(other)[0]);
    // And back to where you are, with the button.
    await tab.stand([...place(stop, 700), 5]);
    await tab.touch('#here');
    await tab.until(`fermate.state.stop === ${closestTo(stop, 700)}`);
    await tab.done();
  });

  // The 26th of December is a holiday: half of the stops have no buses.
  it('la fermata più vicina oggi non ha autobus: "Dove sono" passa alla prima che ne ha, e lo dice', async () => {
    const date = Math.round((Date.parse('2026-12-26') - Date.parse(network.first)) / 86_400_000), time = 10 * 3600 + 2820;
    const waits = (list, when = time) => router.waits(date, list, when);
    const tell = async (metres, stop, hour, expected, words) => {
      const tab = await opened('', { width: 390, height: 664, scale: 2, phone: true, before: fake(`2026-12-26T${hour}:10+01:00`), place: [...place(stop, metres), 10] });
      await tab.until(`fermate.state.pinned && prova.text('#steps')`);
      assert.equal(nameOf(await tab.state('stop')), nameOf(expected), `da ${nameOf(stop)} alle ${hour}`);
      assert.equal(await tab.state('stop'), expected);
      assert.match(await tab.text('#hint'), words);
      await tab.until('prova.settled()');
      const free = await tab.run(`[document.querySelector('#acts').getBoundingClientRect().bottom, document.querySelector('#fold').getBoundingClientRect().top]`);
      for (const [x, y] of await tab.run(`[prova.at(${expected}), fermate.camera.toScreen(fermate.here.place.x, fermate.here.place.y)]`)) assert.ok(x > 0 && x < 390 && y > free[0] && y < free[1], `fuori dalla mappa libera: ${x}, ${y} (${free})`);
      await tab.done();
    };
    const without = stopOf(3355), served = around(without, 30).find((stop) => waits([stop])[0].next >= 0);
    assert.deepEqual([nameOf(without), waits([without])[0]], ['Ferravilla', { next: -1, before: false }]);
    // Late in the evening, a stop that has finished next to one that has not.
    const late = 22.5 * 3600, busy = [...Array(count).keys()].filter((i) => network.stops.passages[i] > 60);
    const over = busy.find((stop) => { const [first, second] = around(stop, 0).slice(0, 2), [a, b] = waits([first, second], late); return first === stop && a.before && a.next < 0 && b.next >= 0 && b.next < late + 7200 && apart(second, stop) > 30; });
    // And one in the middle of nowhere.
    const nobody = busy.concat([...Array(count).keys()]).find((stop) => { const near = around(stop, 0).slice(0, 120).filter((i) => apart(i, stop) <= 1000); return near.length > 1 && waits(near).every(({ next, before }) => next < 0 && !before); });
    await Promise.all([
      tell(30, without, '10:47', served, /^Ferravilla è più vicina, ma oggi non ha autobus\. Questa è a \d+0 metri da te\.$/),
      tell(0, over, '22:30', around(over)[1], / è più vicina, ma per oggi ha finito\. Questa è a \d+0 metri da te\.$/),
      tell(0, nobody, '10:47', nobody, /^Qui intorno oggi non passano autobus\.$/),
    ]);
  });

  it('due fermate con lo stesso nome: si va a quella che si tocca', async () => {
    const phone = { width: 390, height: 664, scale: 2, phone: true };
    const from = stopOf(3355), poles = [stopOf(3011), stopOf(3014)];
    assert.deepEqual(poles.map(nameOf), ['Sirenella', 'Sirenella']);
    const tab = await opened('#vista=arrivo&fermata=3355', { ...phone, before: fake('2026-12-26T10:47:10+01:00') });
    await tab.until(`prova.text('#steps')`);
    await tab.run(`fermate.camera.go({ x: ${network.stops.x[from] + 150}, y: ${network.stops.y[from] - 40}, scale: 0.3 }, true)`);
    for (const pole of [...poles, ...poles]) {
      await tab.until('prova.settled()');
      await tab.tap(...(await tab.run(`prova.at(${pole})`)));
      await tab.until(`fermate.trip.to === ${pole} && document.querySelector('.legs')`);
      assert.equal(await tab.run('fermate.trip.ways[fermate.trip.open].steps.at(-1).to'), pole, 'il percorso finisce lì');
    }
    // On foot you leave when you like: the minutes go by, and it hasn't left.
    await tab.run('later = 3');
    await tab.until(`prova.text('.ways button b').startsWith('10:50')`, 4000);
    assert.doesNotMatch(await tab.text('#steps'), /partito/);
    assert.equal(await tab.run(`[...document.querySelectorAll('.ways .sum')].filter((sum) => sum.textContent.startsWith('a piedi')).length`), 1);
    // By name, the first pole you get to is as good.
    const named = await opened(`#vista=arrivo&fermata=3355&a=3011`, { ...phone, before: fake('2026-12-26T10:47:10+01:00') });
    await named.until(`document.querySelector('.legs')`);
    assert.equal(await named.run('fermate.trip.ways[0].steps.at(-1).to'), poles[1]);
    await tab.done();
    await named.done();
  });

  it('il telefono: le viste scorrono, l’elenco si riduce e si riapre, la partenza si cambia dalla mappa', async () => {
    const tab = await opened(hash({ fermata: 303 }), { width: 390, height: 664, scale: 2, phone: true });
    await tab.until(`prova.text('.board')`);
    // Safari slides only what feels the finger itself.
    assert.deepEqual(await tab.run(`(({ overflowX, pointerEvents }) => [overflowX, pointerEvents])(getComputedStyle(document.querySelector('nav')))`), ['auto', 'auto']);
    // An arrow says on which side there are others.
    const arrows = () => tab.run(`[...document.querySelectorAll('.more')].map((e) => e.checkVisibility({ visibilityProperty: true }))`);
    const last = `(() => { const b = document.querySelector('[data-mode=giornata]').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth; })()`;
    assert.deepEqual(await arrows(), [false, true]);
    for (let i = 0; i < 2; i++) {
      await tab.fingers([340, 300, 240, 170, 90].map((x) => [[x, 24]]));
      await pause(250);
    }
    await tab.until(last);
    await pause(300);
    assert.deepEqual(await arrows(), [true, false]);
    for (let i = 0; i < 2 && (await arrows())[0]; i++) {
      await tab.touch('.more', 0);
      await pause(700);
    }
    assert.deepEqual([await arrows(), await tab.run(`document.querySelector('nav').scrollLeft`)], [[false, true], 0]);
    for (let i = 0; i < 2 && (await arrows())[1]; i++) {
      await tab.touch('.more', 1);
      await pause(700);
    }
    assert.ok(await tab.run(last));
    await pause(400);
    assert.equal(await tab.state('mode'), 'arrivo', 'scorrere non sceglie');

    const open = () => tab.run(`document.querySelector('#fold').getBoundingClientRect().top`);
    const rows = () => tab.run(`[...document.querySelectorAll('#steps li')].filter((li) => li.checkVisibility()).length`);
    const grip = async () => (await tab.run(`prova.middle('#fold')`)).map(Math.round);
    const drag = async (by) => { const [x, y] = await grip(); await tab.fingers([0, 0.1, 0.3, 0.6, 1].map((part) => [[x, y + by * part]])); await tab.until('prova.settled()'); };
    // It opens folded: the next bus, and the map.
    assert.deepEqual([await rows(), await tab.run(`document.querySelector('#fold').ariaExpanded`), await tab.run(`document.querySelector('#fold').ariaLabel`)], [1, 'false', 'Apri l’elenco']);
    await tab.touch('#fold');
    await tab.until(`document.querySelector('#fold').ariaExpanded === 'true'`);
    await pause(100);
    const [top, all] = [await open(), await rows()];
    assert.ok(all > 3);
    const folded = async (yes, how) => {
      await tab.until(`document.querySelector('#fold').ariaExpanded === '${!yes}'`);
      await pause(100);
      assert.equal(await rows(), yes ? 1 : all, how);
      assert.ok(yes ? (await open()) > top + 90 : Math.abs((await open()) - top) < 2, `${how}: ${await open()} e ${top}`);
      assert.equal(await tab.run(`document.querySelector('#fold').ariaLabel`), yes ? 'Apri l’elenco' : 'Riduci l’elenco');
    };
    await tab.touch('#fold');
    await folded(true, 'un tocco lo riduce');
    assert.match(await tab.text('#steps'), /^Prossimi autobus /);
    await tab.touch('#fold');
    await folded(false, 'un altro lo riapre');
    await drag(160);
    await folded(true, 'trascinato in giù');
    await drag(-160);
    await folded(false, 'trascinato in su');
    await drag(9);
    await folded(false, 'un’incertezza non lo muove');
    // Open, the list still scrolls.
    const [x, y] = await grip();
    await tab.fingers([200, 170, 130, 90, 50].map((d) => [[x, y + d]]));
    await tab.until(`document.querySelector('#steps').scrollTop > 40`);
    await tab.touch('#fold');
    await folded(true, 'da metà elenco');
    await tab.touch('#steps .board li', 0);
    await folded(false, 'toccare quello che resta lo riapre');
    for (const yes of [true, false, true]) {
      await tab.run(`document.querySelector('#fold').focus()`);
      await tab.key('Enter');
      await folded(yes, 'da tastiera');
    }

    // Folded it stays, whatever you choose.
    await tab.until('prova.settled()');
    const [goal] = some(await tab.run('prova.pick(9)'), 1);
    assert.ok(goal, 'nessuna fermata da toccare');
    await tab.tap(...(await tab.run(`prova.at(${goal})`)));
    await tab.until(`fermate.trip.to === ${goal} && prova.text('.ways button')`);
    assert.equal(await tab.run(`document.querySelector('.legs').checkVisibility()`), false);
    assert.equal(await rows(), 1);
    // Another place to leave from: touched on the map, and where you are going stays.
    await pause(400); // The map sets off to show the journey once the words are in place.
    await tab.until('prova.settled()');
    await tab.tap(...(await tab.run(`prova.at(${stopOf(303)})`)));
    await tab.until('!fermate.state.pinned');
    assert.equal(await tab.title(), `Per andare a ${nameOf(goal)}, da dove parti?`);
    await tab.until('prova.settled()');
    const [other] = some((await tab.run('prova.pick(9)')).filter((i) => apart(i, goal) > 500), 1);
    assert.ok(other, 'nessun’altra fermata da toccare');
    await tab.tap(...(await tab.run(`prova.at(${other})`)));
    await tab.until(`fermate.trip.from === ${other} && fermate.trip.to === ${goal} && prova.text('.ways button')`);
    await tab.touch('.cross', 0);
    await tab.until('!fermate.state.pinned');
    assert.equal(await tab.state('goal'), goal);
    await tab.done();
  });

  it('un altro percorso scelto in fondo all’elenco si vede sulla mappa', async () => {
    const from = stopOf(3355), goal = [...Array(count).keys()].filter((i) => nameOf(i) === 'Mercato San Donato');
    const now = '2026-12-26T11:14:10+01:00';
    for (const size of [{ width: 393, height: 660, scale: 1, phone: true }, { width: 1280, height: 720 }]) {
      const tab = await opened(`#vista=arrivo&fermata=3355&a=${network.stops.code[goal[0]]}&palo=esatto`, { ...size, before: fake(now) + TIMETABLE });
      await tab.until(`document.querySelectorAll('.ways button').length > 3`);
      if (size.phone) await tab.touch('#fold');
      await pause(400);
      const keys = await tab.run(`[...document.querySelectorAll('.ways button')].map((b) => b.dataset.key)`);
      for (const key of keys.slice(1)) {
        const i = await tab.run(`[...document.querySelectorAll('.ways button')].findIndex((b) => b.dataset.key === '${key}')`);
        await tab.until('prova.settled()');
        await tab.run(`document.querySelectorAll('.ways button')[${i}].scrollIntoView({ block: 'end' })`);
        await (size.phone ? tab.touch : tab.press)('.ways button', i);
        await tab.until(`document.querySelector('.ways [aria-expanded=true]').dataset.key === '${key}'`);
        await pause(500);
        await tab.until('prova.settled()');
        // Every stop where you get on or off is on the free part of the map, and its line is there in its colour.
        const off = await tab.run(`(() => {
          const top = document.querySelector('#acts').getBoundingClientRect().bottom, narrow = innerWidth < 832;
          const bottom = document.querySelector(narrow ? '#fold' : '#strip').getBoundingClientRect().top;
          return fermate.trip.ways[fermate.trip.open].steps.flatMap(({ from, to }) => [from, to]).map((stop) => [fermate.stops.name(stop), ...prova.at(stop)]).filter(([, x, y]) => x < 0 || x > innerWidth || y > bottom || (narrow ? y < top : y < 0));
        })()`);
        assert.deepEqual(off, [], `${size.width}, percorso ${i}`);
        const ride = (await tab.run(`fermate.trip.ways[fermate.trip.open].steps.find(({ line }) => line !== undefined).line`));
        const [pixels] = await tab.pixels([network.lines[ride][1]]);
        assert.ok(pixels > 700, `${size.width}, percorso ${i}: della linea ${lineOf(ride)} si vedono ${pixels} pixel`);
      }
      await tab.done();
    }
    assert.equal(nameOf(from), 'Ferravilla');
  });

  it('posizione negata, lontana o approssimativa: lo dice, e si sceglie a mano', async () => {
    const cases = [
      [null, /^Il browser non mi dice dove sei/, false],
      [[45.4642, 9.19, 20], /^La fermata più vicina è .*, a \d+ km da te/, false],
      [[...place(stopOf(303), 3), 900], /^La posizione è approssimativa/, true],
    ];
    await Promise.all(cases.flatMap(([where, words, pinned]) => [{ width: 390, height: 664, phone: true }, { width: 1366, height: 700 }, { width: 780, height: 360, phone: true }].map(async (size) => {
      const tab = await opened(hash({}), { ...size, place: where });
      if (!where) await tab.run(`document.querySelector('#here').click()`);
      assert.match(await tab.until(`prova.text('#hint').match(/^(Il browser|La )/) && prova.text('#hint')`), words);
      assert.equal(await tab.state('pinned'), pinned);
      assert.equal(await tab.text('#here'), 'Dove sono');
      await tab.done();
      if (where) return;
      // With a stop chosen by hand too, the answer is there.
      const again = await opened(hash({ fermata: 303 }), { ...size, place: where });
      await again.until(`prova.text('.board')`);
      await again.run(`document.querySelector('#here').click()`);
      assert.match(await again.until(`prova.text('#hint').startsWith('Il browser') && prova.text('#hint')`), words);
      assert.equal(await again.state('stop'), stopOf(303));
      await again.done();
    })));
  });

  const satellite = (line, ...times) => times.map((time) => `${line} DaSatellite ${clock(time).padStart(5, '0')} (Bus5512 CON PEDANA)`).join(', ');

  it('in tempo reale: ritardi, anticipi, chi non risulta, e se il servizio tace restano gli orari', async () => {
    const stop = stopOf(303), { next } = router.calls(wednesday, stop, at);
    // A line for each case: with one terminus and two buses to come, to know which is which.
    const lines = next.filter(({ line, times }) => next.filter((one) => one.line === line).length === 1 && times.length > 2 && times[1] - times[0] > 420 && times[0] < at + 2400 && /^\d+$/.test(lineOf(line)));
    assert.ok(lines.length >= 1, 'nessuna linea adatta');
    const [late, silent] = lines;
    seen.set(`303|${lineOf(late.line)}`, satellite(lineOf(late.line), late.times[0] + 360, late.times[1]));
    const tab = await opened('#vista=arrivo&fermata=303', { before: fake(NOW) });
    const row = (line) => `[...document.querySelectorAll('.board li')].find((li) => li.querySelector('.plate').textContent === '${lineOf(line)}')?.innerText.replace(/\\s+/g, ' ')`;
    const text = await tab.until(`(${row(late.line)})?.includes('ritardo') && ${row(late.line)}`);
    assert.ok(text.includes('6 minuti di ritardo'), text);
    const wait = Math.floor((late.times[0] + 360) / 60) - Math.floor(at / 60);
    assert.ok(text.includes(wait < 60 ? `${wait} min` : clock(late.times[0] + 360)), `${text} / ${wait}`);
    assert.match(await tab.text('#steps .source'), /^Visto dal satellite di TPER/);
    if (silent) assert.doesNotMatch(await tab.run(row(silent.line)), /ritardo|anticipo|orario/, 'di chi non risponde resta l’orario');
    // At another hour there is no satellite.
    await tab.run(`document.querySelector('.pole').focus()`);
    await tab.key('PageDown', 2);
    await tab.until(`prova.text('#steps .source').startsWith('Orari programmati')`);
    await tab.done();
    // Where there is nobody to ask, as on a simple web host, it goes on with the timetable.
    const alone = await opened('#vista=arrivo&fermata=303', { before: `${fake(NOW)} { const real = fetch; globalThis.asked = 0; globalThis.fetch = (what, ...rest) => (String(what).startsWith('passaggi') ? (asked++, Promise.resolve(new Response('', { status: 404 }))) : real(what, ...rest)); }` });
    await alone.until(`prova.text('.board')`);
    await pause(2500);
    assert.match(await alone.text('#steps .source'), /^Orari programmati/);
    assert.ok((await alone.run('asked')) <= 8, 'dopo il primo no non chiede più');
    await alone.done();
  });

  it('in viaggio: il ritardo si porta dietro la coincidenza, l’autobus preso resta, chi non arriva si salta', async () => {
    assert.equal(cases.changes.length, 2, 'mancano percorsi adatti');
    const [{ from, to, one, two }, other] = cases.changes;
    const address = ({ from, to }) => `#vista=arrivo&fermata=${network.stops.code[from]}&a=${network.stops.code[to]}`;
    const saw = ({ from, one }, ...times) => seen.set(`${network.stops.code[from]}|${lineOf(one.line)}`, satellite(lineOf(one.line), ...times));
    // Six minutes late: the list says it, and so does the change.
    saw(cases.changes[0], one.leaves + 360);
    const tab = await opened(address({ from, to }), { before: fake(NOW), width: 390, height: 664, scale: 2, phone: true });
    const note = await tab.until(`prova.text('#steps p.late')`);
    assert.ok(note.startsWith(`Con questo ritardo rischi di perdere il ${lineOf(two.line)} a ${nameOf(two.from)}`), note);
    await tab.touch('#fold');
    await tab.until(`prova.text('.legs')`);
    assert.ok((await tab.text('.legs')).includes('6 minuti di ritardo'));
    assert.match(await tab.text('#steps h2'), new RegExp(`^${lineOf(one.line)} passa tra ${Math.floor((one.leaves + 360) / 60) - Math.floor(at / 60)} minuti`));
    // On board: the list goes on, this journey stays on show, and says where to get off.
    const past = (minutes) => `later = ${Math.ceil((one.leaves - at) / 60) + minutes}`;
    await tab.run(past(3));
    await pause(1500);
    assert.doesNotMatch(await tab.text('.ways button'), /partito/, 'è l’ora sua, ma lui deve ancora arrivare');
    await tab.run(past(7));
    await tab.until(`prova.text('.ways button').includes('partito')`);
    assert.equal(await tab.text('#steps h2'), `Se sei a bordo, scendi a ${nameOf(one.to)} alle ${clock(one.arrives - one.leaves + Math.floor(one.leaves / 60) * 60 + 360)}`, 'con il ritardo che aveva');
    await tab.done();
    // Who opens the page when it should have gone finds it all the same, first of all.
    const meanwhile = await opened(address({ from, to }), { before: fake(new Date(Date.parse(NOW) + (Math.ceil((one.leaves - at) / 60) + 3) * 60_000).toISOString()) });
    await meanwhile.until(`prova.text('.legs').includes('6 minuti di ritardo')`);
    assert.ok((await meanwhile.text('.ways button')).startsWith(clock(one.leaves + 360)), await meanwhile.text('.ways button'));
    assert.match(await meanwhile.text('#steps h2'), new RegExp(`^${lineOf(one.line)} passa tra [23] minuti`));
    await meanwhile.done();
    // It has gone by early: the next journey is the one to look at, and this one says why not.
    saw(other, other.times.find((time) => time > other.one.leaves));
    const gone = await opened(address(other), { before: fake(NOW) });
    await gone.until(`prova.text('.ways button').includes('non risulta') && fermate.trip.open > 0`);
    await gone.press('.ways button', 0);
    assert.match(await gone.until(`prova.text('#steps p.late')`), /non risulta in arrivo: forse è già passato, o non passa/);
    await gone.done();
  });

  it('le fermate vicine e l’altro lato della strada', async () => {
    const tab = await opened(hash({ fermata: 303 }), { width: 390, height: 664, phone: true });
    await tab.until(`prova.text('.board')`);
    const others = twinsOf(stopOf(303));
    const label = await tab.text('#acts button:nth-child(2)');
    assert.equal(label, others.length === 1 ? 'Dall’altro lato' : 'Fermate vicine');
    await tab.touch('h1 .choice', 0);
    const rows = await tab.until(`document.querySelectorAll('#found .plates').length === 8 && [...document.querySelectorAll('#found li')].map((li) => li.innerText.replace(/\\s+/g, ' '))`);
    const near = around(stopOf(303)).slice(1, 9);
    rows.forEach((row, i) => assert.ok(row.startsWith(nameOf(near[i])) && row.includes(`codice ${network.stops.code[near[i]]}`) && row.includes('verso '), `${row} / ${nameOf(near[i])}`));
    assert.notEqual(await tab.run('document.activeElement.id'), 'search', 'la tastiera del telefono non copre l’elenco');
    await tab.touch('#found li', 0);
    await tab.until(`fermate.state.stop === ${near[0]}`);
    await tab.done();
  });

  for (const [phone, first] of [[false, 3], [false, 11], [true, 7], [true, 19]]) {
    it(`cento gesti a caso ${phone ? 'sul telefono' : 'con il mouse'} (${first}), senza errori`, async () => {
      const tab = await opened(hash({}), { ...(phone && { width: 390, height: 844, scale: 1, phone }), place: [44.4985, 11.3512, 18] });
      let seed = first;
      const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
      const [w, h] = phone ? [390, 844] : [1440, 900];
      const done = [];
      for (let i = 0; i < 100; i++) {
        const dice = random(), x = random() * w, y = random() * h;
        const [label, act] =
          dice < 0.35 ? [`tocco ${x | 0},${y | 0}`, () => (phone ? tab.tap(x, y) : tab.click(x, y))]
          : dice < 0.5 ? [`vista`, () => tab.run(`document.querySelectorAll('[data-mode]')[${Math.floor(random() * 5)}].click()`)]
          : dice < 0.6 ? ['play', () => tab.run(`document.querySelector('#play').click()`)]
          : dice < 0.7 ? ['striscia', () => tab.run(`document.querySelector('.pole').focus()`).then(() => tab.key(['PageUp', 'PageDown', 'End', 'Home'][Math.floor(random() * 4)]))]
          : dice < 0.73 ? ['adesso', () => tab.run(`document.querySelector('#now').click()`)]
          : dice < 0.79 ? ['pulsante', () => tab.run(`(() => { const all = document.querySelectorAll('#acts button, .ways button'); all[Math.floor(${random()} * all.length)]?.click(); })()`)]
          : dice < 0.85 ? ['Esc', () => tab.key('Escape')]
          : phone ? ['pizzico', () => tab.fingers([0, 1, 2].map((k) => [[150 - k * 9, 400], [240 + k * 9, 420]]))]
          : dice < 0.92 ? ['rotella', () => tab.wheel(x, y, random() < 0.5 ? 240 : -240)] : ['trascina', () => tab.drag([[x, y], [x + 60, y + 40], [x + 120, y - 30]])];
        done.push(label);
        await act();
        await pause(20);
        assert.deepEqual(tab.errors, [], done.slice(-5).join(', '));
      }
      await pause(500);
      await tab.run(`document.querySelectorAll(':popover-open').forEach((p) => p.hidePopover()); if (document.querySelector('#play').ariaPressed === 'true') document.querySelector('#play').click(); document.querySelector('[data-mode=arrivo]').click()`);
      await tab.key('Escape');
      await tab.key('Escape');
      await tab.until('!fermate.state.pinned');
      await tab.until('prova.lit()', 12_000);
      const [stop, day, time, limit] = await tab.run('[fermate.state.stop, fermate.state.day, fermate.state.time, fermate.state.limit]');
      assert.equal(await tab.run('fermate.light.minutes.reduce((sum, minutes) => sum + (minutes <= fermate.state.limit), 0) - 1'), within(stop, limit, time, day), `dopo tutto questo i conti tornano ancora: ${await tab.title()}`);
      await tab.done();
    });
  }
});
