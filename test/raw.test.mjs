// The same answers from TPER's original files, with a method that shares nothing with the site:
// no packed files, no order of departure, just trying every trip again until nothing improves.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readTable, unzip } from '../tools/files.mjs';
import { hasRaw, openNetwork, seconds } from './network.mjs';

const CASES = [
  ['20261216', 1, '8:30'],
  ['20261216', 600935, '7:10'],
  ['20261216', 120101, '17:45'],
  ['20261219', 100, '23:40'],
  ['20261225', 9242, '10:00'],
  ['20261213', 4001, '18:20'],
];
// To the metre, like the site: otherwise two stops 400.3 m apart are within reach here and not there.
const toMetres = (lat, lon) => [Math.round((lon - 11.34302) * 111_320 * Math.cos((44.6 * Math.PI) / 180)), Math.round((lat - 44.49381) * 111_130)];
const nextTo = (date, shift) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6) + shift)).toISOString().slice(0, 10).replaceAll('-', '');
const DATES = [...new Set(CASES.flatMap(([date]) => [-1, 0, 1].map((shift) => nextTo(date, shift))))];

test('gli stessi tempi rifatti dai file originali', { skip: hasRaw ? false : 'prima npm run dati' }, async () => {
  const { router, stop, network, date } = await openNetwork();
  const trips = new Map(), where = new Map();
  for (const feed of ['gommagtfsbo', 'gommagtfsfe', 'gtfsmex']) {
    const files = unzip(readFileSync(new URL(`../raw/${feed}.zip`, import.meta.url)));
    const read = (file, columns, visit) => files.has(file) && readTable(files.get(file), columns, visit);
    const active = new Map();
    const names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    read('calendar.txt', ['service_id', 'start_date', 'end_date', ...names], ([id, a, b, ...week]) => {
      active.set(id, new Set(DATES.filter((d) => d >= a && d <= b && week[new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`).getUTCDay()] === '1')));
    });
    read('calendar_dates.txt', ['service_id', 'date', 'exception_type'], ([id, d, type]) => {
      if (!active.has(id)) active.set(id, new Set());
      active.get(id)[type === '1' ? 'add' : 'delete'](d);
    });
    read('stops.txt', ['stop_id', 'stop_lat', 'stop_lon'], ([id, lat, lon]) => where.has(id) || where.set(id, toMetres(+lat, +lon))); // Bologna's position wins, as on the site.
    const free = new Set(), asked = new Set(), call = new Set(feed === 'gommagtfsbo' ? ['432', '437'] : []), notes = new Map();
    read('notes.txt', ['note_id', 'description'], ([id, text]) => notes.set(id, text));
    read('note_links.txt', ['note_id', 'trip_ids'], ([note, id]) => {
      if (/senza prenotazione/i.test(notes.get(note))) free.add(id);
      if (/necessario prenotare/i.test(notes.get(note))) asked.add(id);
    });
    const list = [];
    read('trips.txt', ['trip_id', 'route_id', 'service_id'], ([id, route, service]) => {
      if (free.has(id)) call.add(route);
      list.push([id, route, service]);
    });
    for (const [id, route, service] of list) {
      const dates = active.get(service);
      if (asked.has(id) || (call.has(route) && !free.has(id)) || !dates?.size) continue;
      trips.set(`${feed}/${id}`, { dates, stops: [] });
    }
    read('stop_times.txt', ['trip_id', 'arrival_time', 'departure_time', 'stop_id'], ([id, a, d, s]) => trips.get(`${feed}/${id}`)?.stops.push([s, seconds(a), seconds(d)]));
  }

  const around = new Map();
  const near = (at) => {
    if (!around.has(at)) {
      const [x, y] = where.get(at);
      const metres = (other) => Math.hypot(where.get(other)[0] - x, where.get(other)[1] - y);
      around.set(at, network.stops.code.filter((other) => other !== at && metres(other) <= 400).map((other) => [other, Math.round((metres(other) * 1.3) / 1.25)]));
    }
    return around.get(at);
  };
  for (const [day, from, time] of CASES) {
    // On the clock of this date: its own trips, last night's still running, the first of tomorrow.
    const today = [-1, 0, 1].flatMap((shift) =>
      [...trips.values()].filter((trip) => trip.dates.has(nextTo(day, shift))).map((trip) => trip.stops.map(([s, a, d]) => [s, a + shift * 86_400, d + shift * 86_400])),
    ).filter((stops) => stops.at(-1)[1] >= seconds(time) && stops[0][2] <= seconds(time) + 5400);
    const start = seconds(time), end = start + 5400;
    const arrive = new Map([[String(from), start]]), ready = new Map([[String(from), start]]);
    const rode = new Map();
    const better = (map, key, value) => value < (map.get(key) ?? Infinity) && (map.set(key, value), true);
    const onFoot = (at, when, change) => {
      for (const [next, walk] of near(at)) {
        const there = when + walk;
        if (there <= end) better(arrive, next, there);
        if (there <= end) better(ready, next, there + change);
      }
    };
    onFoot(String(from), start, 0);
    for (let again = true; again; ) {
      again = false;
      for (const stops of today) {
        let aboard = false;
        for (const [at, comes, leaves] of stops) {
          if (aboard && comes <= end && better(rode, at, comes)) {
            again = true;
            better(arrive, at, comes);
            better(ready, at, comes + 60);
            onFoot(at, comes, 60);
          }
          if (leaves <= end && (ready.get(at) ?? Infinity) <= leaves) aboard = true;
        }
      }
    }
    const { minutes } = router.reach(date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`), stop(from), start);
    let different = 0, reached = 0, sample = '';
    network.stops.code.forEach((code, i) => {
      const expected = arrive.has(code) ? (arrive.get(code) - start) / 60 : Infinity;
      if (expected < Infinity) reached++;
      if (expected === minutes[i] || Math.abs(expected - minutes[i]) < 0.001) return; // Same second.
      different++;
      sample ||= `${code}: ${expected} invece di ${minutes[i]}`;
    });
    assert.ok(reached > 50, `da ${from} si raggiungono solo ${reached} fermate`);
    assert.equal(different, 0, `${day} da ${from} alle ${time}: ${different} fermate diverse su ${reached}, per esempio ${sample}`);
  }
});
