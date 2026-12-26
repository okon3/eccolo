import { Reader } from './bytes.js';

const DAY = 86_400;
const DAWN = 6 * 3600; // How much of the next morning belongs to a night.
const SECONDS = DAY + DAWN + 4 * 3600;

/** Every trip of the season, still packed by pattern. `day(n)` spreads out one date. */
export class Timetable {
  #days = new Map();

  constructor(bytes) {
    const reader = new Reader(bytes);
    this.days = reader.unsigned();
    const width = Math.ceil(this.days / 8);
    this.calendars = Array.from({ length: reader.unsigned() }, () => reader.raw(width));
    this.patterns = Array.from({ length: reader.unsigned() }, () => {
      const line = reader.unsigned();
      const size = reader.unsigned();
      const links = Uint16Array.from({ length: size - 1 }, () => reader.unsigned());
      const profiles = Array.from({ length: reader.unsigned() }, () => {
        const arrive = new Int32Array(size), depart = new Int32Array(size);
        let clock = 0;
        for (let i = 0; i < size; i++) {
          const step = reader.unsigned();
          arrive[i] = clock += step >> 1;
          depart[i] = clock += step & 1 ? reader.unsigned() : 0;
        }
        const count = reader.unsigned();
        const start = new Int32Array(count), calendar = new Uint16Array(count);
        let hour = 0;
        for (let i = 0; i < count; i++) {
          start[i] = hour += reader.unsigned();
          calendar[i] = reader.unsigned();
        }
        return { arrive, depart, start, calendar };
      });
      return { line, links, profiles };
    });
  }

  runs(calendar, day) {
    return day >= 0 && day < this.days && (this.calendars[calendar][day >> 3] >> (day & 7)) & 1;
  }

  /** The trips of the season that leave from a stop, line by line, each with how long after its start it is here. */
  serving(stop, links) {
    const lines = new Map();
    for (const { line, links: route, profiles } of this.patterns) {
      for (let i = 0; i < route.length; i++) {
        if (links.from[route[i]] !== stop) continue;
        if (!lines.has(line)) lines.set(line, []);
        for (const { depart, start, calendar } of profiles) lines.get(line).push({ start, calendar, after: depart[i], end: links.to[route.at(-1)] });
      }
    }
    return lines;
  }

  /** The first of these trips from `day` on. A day goes from `begins` to the same hour of the morning after. */
  first(runs, day, begins) {
    for (let on = day; on < this.days; on++) {
      let time = Infinity;
      for (const { start, calendar, after } of runs) {
        for (let i = 0; i < start.length; i++) {
          const at = start[i] + after;
          if (at >= begins && at < time && this.runs(calendar[i], on)) time = at;
          if (at < begins && at + DAY < time && this.runs(calendar[i], on + 1)) time = at + DAY;
        }
      }
      if (time < begins + DAY) return { day: on, time };
    }
    return null;
  }

  /**
   * One date as a list of connections, each a bus going from one stop to the next, in order of departure.
   * Times are seconds from midnight. The list starts with the buses of the evening before that are still
   * running, and ends with the first ones of the morning after.
   */
  day(day, links) {
    if (this.#days.has(day)) return this.#days.get(day);
    const runs = [];
    let size = 0;
    for (const { line, links: route, profiles } of this.patterns) {
      for (const { arrive, depart, start, calendar } of profiles) {
        const long = arrive[route.length];
        for (let i = 0; i < start.length; i++) {
          for (const shift of [0, -1, 1]) {
            if (!this.runs(calendar[i], day + shift)) continue;
            // shift -1: yesterday's trips, on the clock of today. shift 1: tomorrow's.
            const begin = start[i] + shift * DAY;
            if (shift < 0 && begin + long <= 0) continue;
            if (shift > 0 && start[i] >= DAWN) continue;
            runs.push({ line, route, arrive, depart, begin });
            size += route.length;
          }
        }
      }
    }

    const at = new Int32Array(SECONDS + 1);
    for (const { route, depart, begin } of runs) for (let i = 0; i < route.length; i++) if (begin + depart[i] >= 0) at[begin + depart[i] + 1]++;
    for (let i = 0; i < SECONDS; i++) at[i + 1] += at[i];
    const count = at[SECONDS];
    const begins = at.slice(); // begins[t]: the first connection that leaves at t or later.

    const plan = {
      count,
      begins,
      depart: new Int32Array(count),
      arrive: new Int32Array(count),
      from: new Uint16Array(count),
      to: new Uint16Array(count),
      link: new Uint16Array(count),
      trip: new Uint16Array(count),
      before: new Int32Array(count).fill(-1), // The same bus, one stop earlier.
      trips: runs.length,
      tripLine: Uint16Array.from(runs, (run) => run.line),
      tripEnd: Uint16Array.from(runs, (run) => links.to[run.route.at(-1)]),
      tripStart: Int32Array.from(runs, (run) => run.begin),
      tripStop: Int32Array.from(runs, (run) => run.begin + run.arrive[run.route.length]),
    };
    runs.forEach(({ route, arrive, depart, begin }, trip) => {
      let last = -1;
      for (let i = 0; i < route.length; i++) {
        const leaves = begin + depart[i];
        if (leaves < 0) continue;
        const c = at[leaves]++;
        plan.depart[c] = leaves;
        plan.arrive[c] = begin + arrive[i + 1];
        plan.link[c] = route[i];
        plan.from[c] = links.from[route[i]];
        plan.to[c] = links.to[route[i]];
        plan.trip[c] = trip;
        plan.before[c] = last;
        last = c;
      }
    });
    if (this.#days.size > 3) this.#days.delete(this.#days.keys().next().value);
    this.#days.set(day, plan);
    return plan;
  }
}
