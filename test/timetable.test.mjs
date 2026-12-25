// Real journeys, checked by hand against the rows TPER publishes. They belong to one edition of the
// timetable: when `npm run dati` brings a new one, these are skipped until somebody checks new ones.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, openNetwork, seconds } from './network.mjs';

const { router, stop, line, date, network } = await openNetwork();
const { gommagtfsbo, gommagtfsfe, gtfsmex } = network.versions;
const known = gommagtfsbo === '20261201' && gommagtfsfe === '20261105' && gtfsmex === '20260421';
const skip = known ? false : 'orari cambiati: casi da rifare';
const journey = (day, from, time, to) => router.journey(date(day), stop(from), seconds(time), stop(to));
const rides = (found) => found.steps.filter((step) => step.line !== undefined).map((step) => [line(step.line), clock(step.leaves), clock(step.arrives)]);

test('People Mover: ogni 7 minuti e mezzo, 7 e mezzo di viaggio', { skip }, () => {
  // stop_times.txt: BFS 08:57:30, LAZ 09:01:15, BLQ 09:05:00.
  assert.equal(journey('2026-12-16', 'BFS', '8:57:30', 'BLQ').arrives, seconds('9:05:00'));
  assert.equal(journey('2026-12-16', 'BFS', '8:57:31', 'BLQ').arrives, seconds('9:12:30'));
  assert.equal(journey('2026-12-16', 'BFS', '8:55', 'LAZ').arrives, seconds('9:01:15'));
});

test('da Piazza Maggiore all’aeroporto con un cambio', { skip }, () => {
  // Line A leaves stop 108 at 08:33:00 and is at 4401 at 08:47:48; the People Mover leaves at 08:57:30.
  const found = journey('2027-01-13', 100, '8:30', 'BLQ');
  assert.deepEqual(rides(found), [['A', '8:33', '8:47'], ['MEX', '8:57', '9:05']]);
});

test('linea 25 dalla stazione', { skip }, () => {
  // Trip 1822_12591028: stop 1 at 08:29:00, stop 1405 at 09:03:00.
  const plan = router.day(date('2027-01-13'));
  const bus = [...Array(plan.count).keys()].find((c) => plan.from[c] === stop(1) && plan.depart[c] === seconds('8:29'));
  assert.equal(line(plan.tripLine[plan.trip[bus]]), '25');
  const last = [...Array(plan.count).keys()].findLast((c) => plan.trip[c] === plan.trip[bus]);
  assert.deepEqual([plan.to[last], plan.arrive[last]], [stop(1405), seconds('9:03')]);
  assert.ok(journey('2027-01-13', 1, '8:29', 1405).arrives <= seconds('9:03'));
});

test('dopo mezzanotte vale l’orario della sera prima', { skip }, () => {
  // Trip 1822_11081973, line 11 on Saturday 16 January: 3345 at 24:45:00, 466 at 24:58:24.
  const evening = journey('2027-01-16', 3345, '24:45', 466);
  assert.equal(evening.arrives, seconds('24:58:24'));
  // The same bus, asked for as Sunday 17 January at 0:45.
  assert.equal(journey('2027-01-17', 3345, '0:45', 466).arrives, seconds('0:58:24'));
});

test('da Bologna a Imola di domenica con il 101', { skip }, () => {
  // Line 101 leaves the bus station (500) at 09:15:00 and is at Imola (120101) at 10:20:00.
  assert.deepEqual(rides(journey('2027-01-17', 1, '9:00', 120104)), [['101', '9:15', '10:20']]);
});

test('le corse su prenotazione non ci sono', { skip }, () => {
  const plan = router.day(date('2027-01-13'));
  const running = new Set(Array.from(plan.tripLine, line));
  assert.ok(!running.has('432') && !running.has('437'));
  assert.ok(running.has('434'), 'il 434 ha corse senza prenotazione');
});

test('l’ultimo per casa: partendo a quell’ora si arriva, un minuto dopo no', () => {
  const day = date('2027-01-16');
  for (const [code, end] of [[9242, 28], [100, 20], [100, 8.5], [120104, 20], [600935, 24.25], [100, 28]].map(([code, hour]) => [code, hour * 3600])) {
    const home = stop(code);
    const { latest } = router.home(day, home, end);
    let checked = 0;
    for (let i = home % 97; i < latest.length; i += 397) {
      if (latest[i] < 0 || i === home) continue;
      const time = latest[i], left = end - time;
      const last = router.journey(day, i, time, home, left);
      assert.ok(last && last.arrives <= end, `fermata ${network.stops.code[i]} alle ${clock(time)}`);
      assert.equal(router.journey(day, i, time + 60, home, left - 60), null, `fermata ${network.stops.code[i]} dopo le ${clock(time)}`);
      checked++;
    }
    assert.ok(checked > 3);
  }
});
