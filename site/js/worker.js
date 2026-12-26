// Does the sums away from the page, so the map never waits for them.
import { load } from './bytes.js';
import { Router } from './router.js';
import { Timetable } from './timetable.js';

const table = load(new URL('../data/timetable.pack', import.meta.url));
let router;

const answers = {
  reach({ day, stop, time }) {
    const { minutes, enter, leave } = router.reach(day, stop, time);
    return { minutes, enter, leave, board: router.board(day, stop, time) };
  },
  meet: ({ day, stops, time }) => router.meet(day, stops, time),
  home: ({ day, stop, time }) => router.home(day, stop, time),
  journey: ({ day, from, to, time, horizon }) => ({ journey: router.journey(day, from, time, to, horizon) }),
  /** From one stop, the last journey that is home in time. */
  last: ({ day, from, home, latest, time }) => ({ journey: router.journey(day, from, latest, home, Math.floor(time) - latest) }),
  /** What the first view asks: how to get there, or what stops here. */
  ways: ({ day, from, to, time, many, days, late }) => router.ways(day, from, to, time, { many, days, late }),
  calls: ({ day, stop, time, late }) => router.calls(day, stop, time, late),
  waits: ({ day, stops, time }) => ({ waits: router.waits(day, stops, time) }),
  about: ({ stops }) => ({ stops: stops.map((stop) => router.about(stop)) }),
  board: ({ day, stop, time }) => router.board(day, stop, time),
  traffic: ({ day }) => ({ buses: router.traffic(day) }),
  /** Every movement of a date, for the film of the day. A bus stays at a stop until it leaves again. */
  film({ day }) {
    const plan = router.day(day);
    const until = plan.arrive.slice();
    for (let c = 0; c < plan.count; c++) if (plan.before[c] >= 0) until[plan.before[c]] = Math.max(until[plan.before[c]], plan.depart[c]);
    return { depart: plan.depart.slice(), arrive: plan.arrive.slice(), until, link: plan.link.slice() };
  },
};

addEventListener('message', async ({ data: { id, kind, ...question } }) => {
  try {
    if (kind === 'open') {
      router = new Router(new Timetable(await table), question.links, question.x, question.y);
      return postMessage({ id, result: true });
    }
    const start = performance.now();
    const result = answers[kind](question);
    result.took = performance.now() - start;
    postMessage({ id, result }, Object.values(result).flatMap((value) => (ArrayBuffer.isView(value) ? [value.buffer] : [])));
  } catch (error) {
    postMessage({ id, error: error.message });
  }
});
