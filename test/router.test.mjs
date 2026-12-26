// The rules, on a network small enough to work out on paper.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Reader } from '../site/js/bytes.js';
import { Router } from '../site/js/router.js';
import { Timetable } from '../site/js/timetable.js';
import { Writer } from '../tools/bytes.mjs';
import { seconds } from './network.mjs';

// Five stops in a row, 1 km apart, and F, 100 m from C: 104 seconds on foot.
const [A, B, C, D, E, F] = [0, 1, 2, 3, 4, 5];
const x = [0, 1000, 2000, 3000, 4000, 2000], y = [0, 0, 0, 0, 0, 100];
const pieces = [[A, B], [B, C], [C, D], [F, E], [D, C], [C, B], [B, A]];
const links = { count: pieces.length, from: Uint16Array.from(pieces, (p) => p[0]), to: Uint16Array.from(pieces, (p) => p[1]) };

/** Each trip: line, stops, times, and the dates it runs on (0, 1 or 2). */
function network(trips) {
  const table = new Writer();
  table.unsigned(3);
  table.unsigned(trips.length);
  for (const [, , , dates] of trips) table.raw([dates.reduce((bits, date) => bits | (1 << date), 0)]);
  table.unsigned(trips.length);
  trips.forEach(([line, stops, times], calendar) => {
    const at = times.map(seconds);
    table.unsigned(line);
    table.unsigned(stops.length);
    for (let i = 1; i < stops.length; i++) table.unsigned(pieces.findIndex(([a, b]) => a === stops[i - 1] && b === stops[i]));
    table.unsigned(1);
    at.forEach((t, i) => table.unsigned(i ? (t - at[i - 1]) * 2 : 0));
    table.unsigned(1);
    table.unsigned(at[0]);
    table.unsigned(calendar);
  });
  return new Router(new Timetable(table.finish()), links, x, y);
}
const minute = (router, day, from, time, to) => router.reach(day, from, seconds(time)).minutes[to];

test('numbers survive the trip to disk and back', () => {
  const writer = new Writer();
  const numbers = [0, 1, 127, 128, 300, 86_400, 4_000_000_000];
  for (const n of numbers) writer.unsigned(n);
  for (const n of [-1, 0, 1, -64, 5000, -5000]) writer.signed(n);
  const reader = new Reader(writer.finish());
  assert.deepEqual(numbers.map(() => reader.unsigned()), numbers);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => reader.signed()), [-1, 0, 1, -64, 5000, -5000]);
});

test('waiting for the bus counts, and a missed bus is missed', () => {
  const router = network([[1, [A, B, C], ['8:10', '8:15', '8:20'], [0]], [1, [A, B, C], ['8:40', '8:45', '8:50'], [0]]]);
  assert.equal(minute(router, 0, A, '8:00', C), 20);
  assert.equal(minute(router, 0, A, '8:10', C), 10);
  assert.equal(minute(router, 0, A, '8:11', C), 39);
  assert.equal(minute(router, 1, A, '8:00', C), Infinity);
});

test('while the day plays, the hour falls between one second and the next', () => {
  const router = network([[1, [A, B, C], ['8:10', '8:15', '8:20'], [0]]]);
  const time = seconds('8:00') + 0.4;
  assert.ok(Math.abs(router.reach(0, A, time).minutes[C] - 20) < 0.02);
  assert.ok(Math.abs(router.meet(0, [A, B], time).minutes[C] - 20) < 0.02);
  assert.equal(router.journey(0, A, time, C)?.arrives, seconds('8:20'));
  assert.equal(router.board(0, A, time).next.length, 1);
});

test('changing takes a minute on the spot, and the walk when the stop is another', () => {
  const tight = network([[1, [A, B, C], ['8:00', '8:05', '8:10'], [0]], [2, [C, D], ['8:10', '8:14'], [0]]]);
  assert.equal(minute(tight, 0, A, '8:00', D), Infinity);
  const enough = network([[1, [A, B, C], ['8:00', '8:05', '8:10'], [0]], [2, [C, D], ['8:11', '8:15'], [0]]]);
  assert.equal(minute(enough, 0, A, '8:00', D), 15);
  // On foot from C to F: 104 seconds, plus the minute. 8:12:44 is too late for 8:12, in time for 8:13.
  const late = network([[1, [A, B, C], ['8:00', '8:05', '8:10'], [0]], [2, [F, E], ['8:12', '8:20'], [0]]]);
  assert.equal(minute(late, 0, A, '8:00', E), Infinity);
  const inTime = network([[1, [A, B, C], ['8:00', '8:05', '8:10'], [0]], [2, [F, E], ['8:13', '8:20'], [0]]]);
  assert.equal(minute(inTime, 0, A, '8:00', E), 20);
  assert.ok(Math.abs(minute(inTime, 0, A, '8:00', F) - (10 + 104 / 60)) < 0.01);
});

test('the journey says which buses to take, and lights only the roads it uses', () => {
  const router = network([[1, [A, B, C, D], ['8:00', '8:05', '8:10', '8:30'], [0]], [2, [F, E], ['8:13', '8:20'], [0]]]);
  const { steps, arrives } = router.journey(0, A, seconds('8:00'), E);
  assert.equal(arrives, seconds('8:20'));
  assert.deepEqual(steps.map((s) => [s.line, s.from, s.to]), [[1, A, C], [undefined, C, F], [2, F, E]]);
  assert.deepEqual(steps[0].links, [0, 1]);
  const { enter, leave } = router.reach(0, A, seconds('8:00'));
  assert.deepEqual([enter[0], leave[0], enter[1], leave[1], enter[3], leave[3]], [0, 5, 5, 10, 13, 20]);
  assert.equal(enter[4], Infinity);
});

test('walking somewhere does not hide the bus that goes there', () => {
  // G and H are 300 m apart in a row after A: from A you walk to G, but only the bus brings you within a walk of H.
  const near = [0, 300, 600], pair = { count: 1, from: Uint16Array.of(0), to: Uint16Array.of(1) };
  const table = new Writer();
  for (const n of [1, 1]) table.unsigned(n);
  table.raw([1]);
  for (const n of [1, 1, 2, 0, 1, 0, 600 * 2, 1, seconds('8:00'), 0]) table.unsigned(n);
  const router = new Router(new Timetable(table.finish()), pair, near, [0, 0, 0]);
  const { minutes } = router.reach(0, 0, seconds('8:00'));
  assert.ok(Math.abs(minutes[1] - 312 / 60) < 0.01, 'on foot, sooner than the bus');
  assert.ok(Math.abs(minutes[2] - (10 + 312 / 60)) < 0.01, 'by bus, then on foot');
});

test('a night belongs to two dates', () => {
  // Leaves on date 0 at 23:50 and arrives at 24:10; on date 1 there is a trip at 0:30.
  const router = network([[1, [A, B, C], ['23:50', '24:00', '24:10'], [0]], [1, [A, B, C], ['0:30', '0:40', '0:50'], [1]]]);
  assert.equal(minute(router, 0, A, '23:50', C), 20);
  assert.equal(minute(router, 0, A, '24:00', C), 50, 'after midnight, the timetable of the next date');
  assert.equal(minute(router, 1, B, '0:00', C), 10, 'just after midnight, the bus of the evening before');
  assert.equal(minute(router, 2, A, '0:00', C), Infinity);
});

test('the last bus home', () => {
  const router = network([
    [1, [A, B, C], ['20:00', '20:05', '20:10'], [0]],
    [1, [A, B, C], ['23:00', '23:05', '23:10'], [0]],
    [2, [C, D], ['23:11', '23:15'], [0]],
    [2, [C, D], ['23:30', '23:35'], [0]],
  ]);
  const { latest } = router.home(0, D, seconds('28:00'));
  assert.equal(latest[A], seconds('23:00'));
  assert.equal(latest[C], seconds('23:30'));
  assert.equal(latest[F], seconds('23:30') - 104);
  assert.equal(latest[E], -1);
  assert.equal(latest[D], seconds('28:00'));
});

test('home by the hour you say', () => {
  const router = network([
    [1, [A, B, C], ['20:00', '20:05', '20:10'], [0]],
    [1, [A, B, C], ['23:00', '23:05', '23:10'], [0]],
    [2, [C, D], ['20:12', '20:16'], [0]],
    [2, [C, D], ['23:11', '23:15'], [0]],
    [2, [C, D], ['23:30', '23:35'], [0]],
  ]);
  const by = (hour) => router.home(0, D, seconds(hour));
  assert.deepEqual([A, B, C].map((stop) => by('23:20').latest[stop]), ['23:00', '23:05', '23:11'].map(seconds));
  assert.deepEqual([A, B, C].map((stop) => by('23:20').minutes[stop]), [20, 15, 9]);
  assert.equal(by('23:15').latest[A], seconds('23:00'), 'just in time');
  assert.equal(by('23:14').latest[A], seconds('20:00'), 'a minute less, and it is the bus of three hours before');
  assert.equal(by('20:15').latest[A], -1);
  // The roads of those journeys, and only those, counted back from the hour.
  const { enter, leave } = by('23:20');
  const lit = [...enter.keys()].filter((link) => enter[link] < Infinity).map((link) => [enter[link], leave[link]]);
  assert.deepEqual(lit.sort((a, b) => b[0] - a[0]), [[20, 15], [15, 10], [9, 5]]);
});

test('meeting where the last one arrives first', () => {
  const router = network([[1, [A, B, C, D], ['8:00', '8:05', '8:10', '8:15'], [0]], [2, [D, C, B, A], ['8:00', '8:06', '8:12', '8:18'], [0]]]);
  const { best, minutes, each } = router.meet(0, [A, D], seconds('8:00'));
  assert.equal(best, C);
  assert.equal(minutes[C], 10);
  assert.deepEqual([each[0][C], each[1][C]], [10, 6]);
});

const told = ({ day, ways }) => [day, ...ways.map(({ leaves, arrives, steps }) => [leaves, arrives].map((t) => `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}`).join('–') + ` ${steps.map(({ line }) => line ?? 'a piedi').join(', ')}`)];

test('the next journeys, without those that leave before another and get there after it', () => {
  const router = network([
    [1, [A, B, C], ['8:10', '8:15', '8:20'], [0]],
    [2, [A, B, C], ['8:05', '8:15', '8:25'], [0]],
    [1, [A, B, C], ['8:40', '8:45', '8:50'], [0]],
    [1, [A, B, C], ['9:10', '9:15', '9:20'], [0]],
  ]);
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:00'))), [0, '8:10–8:20 1', '8:40–8:50 1', '9:10–9:20 1']);
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:11'), { many: 1 })), [0, '8:40–8:50 1']);
});

test('nobody changes bus to save two minutes', () => {
  const direct = [1, [A, B, C, D], ['8:00', '8:05', '8:10', '8:20'], [0]], feeder = [2, [A, B, C], ['8:00', '8:04', '8:08'], [0]];
  const little = network([direct, feeder, [3, [C, D], ['8:12', '8:18'], [0]]]);
  assert.deepEqual(told(little.ways(0, A, [D], seconds('7:50'))), [0, '8:00–8:20 1']);
  const much = network([direct, feeder, [3, [C, D], ['8:10', '8:12'], [0]]]);
  assert.deepEqual(told(much.ways(0, A, [D], seconds('7:50'))), [0, '8:00–8:12 2, 3']);
});

test('on foot at both ends, and when it is close enough only on foot', () => {
  const router = network([[1, [A, B, C], ['8:10', '8:15', '8:20'], [0]], [2, [F, E], ['8:30', '8:40'], [0]]]);
  const { ways: [there] } = router.ways(0, A, [F], seconds('8:00'));
  assert.deepEqual(there.steps.map((s) => [s.line, s.from, s.to]), [[1, A, C], [undefined, C, F]]);
  assert.equal(there.arrives, seconds('8:20') + 104);
  const { ways: [from] } = router.ways(0, C, [E], seconds('8:00'));
  assert.deepEqual(from.steps.map((s) => [s.line, s.from, s.to]), [[undefined, C, F], [2, F, E]]);
  assert.equal(from.leaves, seconds('8:30') - 104, 'it leaves in time to walk there, no sooner');
  assert.deepEqual(told(router.ways(0, C, [F], seconds('8:00'))), [0, '8:00–8:01 a piedi']);
});

test('a bus that may be late comes before the others, and does not take their place', () => {
  const router = network([['8:00', '8:05', '8:10'], ['8:20', '8:25', '8:30'], ['8:40', '8:45', '8:50']].map((times, i) => [1, [A, B, C], times, i ? [0, 1] : [0]]));
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:03'), { many: 1 })), [0, '8:20–8:30 1']);
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:03'), { many: 1, late: 600 })), [0, '8:00–8:10 1', '8:20–8:30 1']);
  const { ways } = router.ways(0, A, [C], seconds('8:42'), { many: 1, late: 600 });
  assert.deepEqual(ways.map(({ day, leaves }) => [day, leaves]), [[0, seconds('8:40')], [1, seconds('8:20')]], 'the last of the day, then those of the next');
});

test('nothing more today: the first date there is, or nothing at all', () => {
  const router = network([[1, [A, B, C], ['8:10', '8:15', '8:20'], [0, 2]]]);
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:11'))), [2, '8:10–8:20 1']);
  assert.deepEqual(told(router.ways(0, A, [C], seconds('8:11'), { days: 1 })), [0]);
  assert.deepEqual(told(router.ways(0, C, [A], seconds('8:00'))), [0]);
});

test('the day of a stop: what comes, what has finished, what is for other days', () => {
  const router = network([
    [1, [A, B, C], ['8:00', '8:05', '8:10'], [0, 1, 2]],
    [1, [A, B], ['8:20', '8:25'], [0]],
    [1, [A, B, C], ['9:00', '9:05', '9:10'], [0]],
    [2, [A, B], ['7:00', '7:05'], [0, 2]],
    [3, [A, B], ['12:00', '12:05'], [2]],
    [4, [B, C], ['12:00', '12:05'], [0]],
    [5, [D, C, B, A], ['10:00', '10:05', '10:10', '10:15'], [0]],
  ]);
  const { next, over, absent } = router.calls(0, A, seconds('8:10'));
  assert.deepEqual(next, [{ line: 1, towards: B, times: [seconds('8:20')] }, { line: 1, towards: C, times: [seconds('9:00')] }]);
  assert.deepEqual(over, [{ line: 2, last: seconds('7:00'), back: { day: 2, time: seconds('7:00') } }]);
  assert.deepEqual(absent, [{ line: 3, back: { day: 2, time: seconds('12:00') } }], 'line 4 is not from here, line 5 ends here');
  assert.deepEqual(router.calls(0, A, seconds('8:10'), 900).next[0].times, [seconds('8:00'), seconds('9:00')], 'and what may be late');
  assert.deepEqual(router.calls(2, A, seconds('13:00')).over.map(({ line, back }) => [line, back]), [[3, null], [1, null], [2, null]]);
  assert.deepEqual(router.about(A), { lines: [1, 2, 3], ends: [B, C] });
  // Where it is worth going, when there is somebody to send to the closest stop.
  assert.deepEqual(router.waits(0, [A, E, B, D], seconds('9:03')), [{ next: -1, before: true }, { next: -1, before: false }, { next: seconds('9:05'), before: true }, { next: seconds('10:00'), before: false }]);
});
