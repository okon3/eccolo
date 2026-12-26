// On the published network: journeys that can really be made, and none better left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOTHER } from '../site/js/router.js';
import { clock, openNetwork, seconds } from './network.mjs';

const { router, network, name } = await openNetwork();
const count = network.stops.x.length;
const day = network.kinds.indexOf('S');
const plan = router.day(day);
let seed = 5;
const random = (n) => (seed = (seed * 16_807) % 2_147_483_647) % n;
const changes = (steps) => Math.max(0, steps.filter(({ line }) => line !== undefined).length - 1);
const walks = (steps) => steps.reduce((sum, { line, leaves, arrives }) => sum + (line === undefined ? arrives - leaves : 0), 0);
const cost = ({ arrives, steps }) => arrives + changes(steps) * BOTHER.change + walks(steps) * (BOTHER.walk - 1);

/** The same bus, from where you get on to where you get off, as the timetable has it. */
function exists({ line, from, to, leaves, arrives, links }) {
  for (let c = plan.begins[leaves]; plan.depart[c] === leaves; c++) {
    if (plan.from[c] !== from || plan.tripLine[plan.trip[c]] !== line) continue;
    const road = [];
    for (let at = c; at < plan.count && plan.depart[at] <= arrives; at++) {
      if (plan.trip[at] !== plan.trip[c]) continue;
      road.push(plan.link[at]);
      if (plan.to[at] === to && plan.arrive[at] === arrives && road.join() === links.join()) return true;
    }
  }
  return false;
}

test('three hundred trips across the city', () => {
  let made = 0, several = 0;
  for (let n = 0; n < 300; n++) {
    const [from, to, time] = [random(count), random(count), seconds('5:30') + random(18 * 3600)];
    const { ways, day: on } = router.ways(day, from, [to], time, { many: 5, days: 0 });
    const says = `da ${name(from)} a ${name(to)} alle ${clock(time)}`;
    if (from === to) continue;
    assert.equal(on, day);
    for (const { leaves, arrives, steps } of ways) {
      made++;
      assert.deepEqual([steps[0].from, steps.at(-1).to, steps[0].leaves, steps.at(-1).arrives], [from, to, leaves, arrives], says);
      assert.ok(leaves >= time, says);
      steps.forEach((step, i) => {
        assert.ok(step.arrives >= step.leaves);
        if (step.line !== undefined) assert.ok(exists(step), `${says}: questo autobus non c’è, ${JSON.stringify(step)}`);
        if (!i) return;
        assert.equal(step.from, steps[i - 1].to, says);
        const again = step.line !== undefined && steps.slice(0, i).some(({ line }) => line !== undefined);
        assert.ok(step.leaves >= steps[i - 1].arrives + (again ? 60 : 0), `${says}: coincidenza persa`);
      });
    }
    const buses = ways.filter(({ steps }) => steps.some(({ line }) => line !== undefined));
    if (buses.length > 1) several++;
    buses.slice(1).forEach((way, i) => {
      assert.ok(way.leaves >= buses[i].leaves && cost(way) > cost(buses[i]), `${says}: una delle due è inutile`);
    });
    // The quickest journey, worked out in another way, is not a better answer than the first of these.
    const quickest = router.journey(day, from, time, to, 5 * 3600);
    if (!quickest) continue;
    assert.ok(ways.length, `${says}: un percorso c’è`);
    assert.ok(Math.min(...ways.map(cost)) <= cost(quickest) + 60 * BOTHER.walk, `${says}: ${clock(ways[0].arrives)} invece di ${clock(quickest.arrives)}`);
    assert.ok(ways[0].arrives >= quickest.arrives, says);
  }
  assert.ok(made > 400 && several > 100, `${made} percorsi, ${several} volte più di uno`);
});

test('the board of forty stops is the timetable of the day', () => {
  for (let n = 0; n < 40; n++) {
    const [stop, time] = [random(count), seconds('5:00') + random(18 * 3600)];
    const { next, over, absent } = router.calls(day, stop, time);
    const mine = [], before = new Set();
    for (let c = 0; c < plan.count; c++) {
      if (plan.from[c] !== stop || plan.depart[c] < 4 * 3600 || plan.depart[c] >= 28 * 3600) continue;
      if (plan.depart[c] >= time) mine.push(plan.depart[c]);
      else before.add(plan.tripLine[plan.trip[c]]);
    }
    assert.deepEqual(next.flatMap(({ times }) => times).sort((a, b) => a - b), mine.sort((a, b) => a - b), name(stop));
    const coming = new Set(next.map(({ line }) => line));
    assert.deepEqual(over.map(({ line }) => line).sort(), [...before].filter((line) => !coming.has(line)).sort());
    assert.ok(absent.every(({ line, back }) => !coming.has(line) && !before.has(line) && back.day > day));
    // They really are back that day at that hour, and not before.
    for (const { line, back } of absent.slice(0, 3)) {
      const runs = (on, from) => router.calls(on, stop, from).next.filter((one) => one.line === line).flatMap(({ times }) => times);
      assert.equal(Math.min(...runs(back.day, 4 * 3600)), back.time);
      for (let on = day + 1; on < back.day; on++) assert.equal(runs(on, 4 * 3600).length, 0, `${name(stop)}: passa già il giorno ${on}`);
    }
  }
});
