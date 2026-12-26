// What the satellites say, put together with the timetable.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { departures, pair } from '../site/js/departures.js';
import { read } from '../tools/hellobus.mjs';

const at = (text) => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 60;
const clock = (time) => `${Math.floor(time / 3600)}:${String(Math.floor(time / 60) % 60).padStart(2, '0')}`;

test('the answers of Hello Bus', () => {
  const xml = (text) => `<?xml version="1.0" encoding="utf-8"?>\r\n<string xmlns="https://hellobuswsweb.tper.it/web-services/hellobus.asmx">${text}</string>`;
  assert.deepEqual(read(xml('TperHellobus: 27B DaSatellite 09:16 (Bus6111 CON PEDANA), 27A Previsto 09:28')), [
    { line: '27B', h: 9, m: 16, satellite: true },
    { line: '27A', h: 9, m: 28, satellite: false },
  ]);
  assert.deepEqual(read(xml('TperHellobus: OGGI NESSUNA ALTRA CORSA DI 27 PER FERMATA 303')), []);
  assert.deepEqual(read(xml('HellobusHelp: LINEA 999 NON GESTITA')), []);
  assert.throws(() => read('<html><body>Service unavailable</body></html>'), /Service unavailable/);
});

test('each bus seen is one of those due: late more easily than early, and never overtaken', () => {
  const picks = (due, seen) => pair(due.map(at), seen.map(at)).picks;
  assert.deepEqual(picks(['9:00', '9:12', '9:24'], ['9:05', '9:12']), [0, 1]);
  assert.deepEqual(picks(['9:00', '9:12', '9:24'], ['9:16', '9:29']), [1, 2]);
  assert.deepEqual(picks(['9:00', '9:12', '9:24'], ['9:10']), [1], 'two minutes early, not ten late');
  assert.deepEqual(picks(['9:00', '9:12', '9:24'], ['9:07']), [0], 'seven late, not five early');
  assert.deepEqual(picks(['9:00'], ['9:01', '9:03']), [0, -1], 'one of them is an extra bus');
  assert.deepEqual(picks(['9:00', '11:00'], ['10:15']), [-1]);
  assert.deepEqual(picks([], ['9:00']), [-1]);
  assert.deepEqual(picks(['9:00'], []), []);
});

const board = (next, now, seen = {}) =>
  departures(next.map(([line, towards, ...times]) => ({ line, towards, times: times.map(at) })), {
    now: at(now),
    place: (stop) => stop,
    seen: (line) => seen[line]?.map(([time, satellite = true]) => ({ time: at(time), satellite })) ?? null,
  }).map(({ line, towards, buses }) => `${line} ${towards} ${buses.map(({ time, due, satellite }) => `${clock(time)}${satellite ? `(${clock(due)})` : ''}`).join(' ')}`);

test('without news the board is the timetable, from now on', () => {
  assert.deepEqual(board([[1, 'Nord', '8:50', '9:10', '9:30'], [2, 'Sud', '9:05']], '9:00'), ['2 Sud 9:05', '1 Nord 9:10 9:30']);
});

test('a late bus stays on the board, one that has gone early leaves it', () => {
  assert.deepEqual(board([[1, 'Nord', '8:50', '9:10', '9:30']], '9:00', { 1: [['9:04'], ['9:12']] }), ['1 Nord 9:04(8:50) 9:12(9:10) 9:30']);
  assert.deepEqual(board([[1, 'Nord', '9:02', '9:20', '9:40']], '9:00', { 1: [['9:21'], ['9:40', false]] }), ['1 Nord 9:21(9:20) 9:40'], 'the 9:02 is not among the next ones');
});

test('the service does not know the terminus: each bus finds its own by the hour', () => {
  assert.deepEqual(board([[1, 'Nord', '9:05', '9:25'], [1, 'Lago', '9:15']], '9:00', { 1: [['9:08'], ['9:17']] }), ['1 Nord 9:08(9:05) 9:25', '1 Lago 9:17(9:15)']);
});

test('a service with nothing to say does not empty the board', () => {
  assert.deepEqual(board([[1, 'Nord', '9:05']], '9:00', { 1: [] }), ['1 Nord 9:05']);
});
