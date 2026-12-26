// Where the buses take you, and when. The method is the Connection Scan Algorithm
// (Dibbelt, Pajor, Strasser, Wagner, 2013): every bus going from one stop to the next, in order of
// departure, read once. If you can be aboard, you can be at the next stop.

/** What we assume about people. Written on the site too: change both. */
export const WALK = {
  farthest: 400, // Metres in a straight line between two stops you would walk.
  detour: 1.3, // Streets are longer than straight lines.
  speed: 1.25, // Metres a second: 4.5 km/h.
  change: 60, // Seconds to get off one bus and onto the next.
};
export const HORIZON = 90 * 60; // Past an hour and a half, you are travelling rather than getting around.
/** What people would rather avoid, when they choose a journey. A change is worth four minutes, a minute on foot counts double. */
export const BOTHER = { change: 240, walk: 2 };
/** A day of buses goes from four to four. */
const BEGINS = 4 * 3600, ENDS = 28 * 3600;

/** Timetables are read by the second, but while the day plays the hour falls in between. */
const whole = Math.ceil;

const NEVER = 2 ** 30;

export class Router {
  constructor(timetable, links, stopX, stopY) {
    this.timetable = timetable;
    this.links = links;
    this.count = stopX.length;
    this.#pave(stopX, stopY);
    this.arrive = new Int32Array(this.count);
    this.ready = new Int32Array(this.count);
    this.rode = new Int32Array(this.count);
    this.arriveBy = new Int32Array(this.count);
    this.readyBy = new Int32Array(this.count);
  }

  /** Which stops are within walking distance of each other, and how many seconds apart. */
  #pave(x, y) {
    const cells = new Map();
    const side = WALK.farthest;
    const cell = (i, dx = 0, dy = 0) => (Math.floor(x[i] / side) + dx) * 100_003 + Math.floor(y[i] / side) + dy;
    for (let i = 0; i < this.count; i++) {
      if (!cells.has(cell(i))) cells.set(cell(i), []);
      cells.get(cell(i)).push(i);
    }
    const near = [], seconds = [];
    this.nearFrom = new Uint32Array(this.count + 1);
    for (let i = 0; i < this.count; i++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of cells.get(cell(i, dx, dy)) ?? []) {
            const metres = Math.hypot(x[i] - x[j], y[i] - y[j]);
            if (j === i || metres > side) continue;
            near.push(j);
            seconds.push(Math.round((metres * WALK.detour) / WALK.speed));
          }
        }
      }
      this.nearFrom[i + 1] = near.length;
    }
    this.near = Uint16Array.from(near);
    this.nearSeconds = Uint16Array.from(seconds);
  }

  day(day) {
    return this.timetable.day(day, this.links);
  }

  /**
   * Fills `arrive` with the earliest time at every stop, leaving `source` at `time`. `rode` is the same for
   * those who come by bus, `ready` is when you can board the next one.
   * `legs` remembers how: each leg is a ride or a walk, and points at the one before it.
   */
  #scan(plan, source, time, horizon) {
    const { arrive, ready, rode, arriveBy, readyBy } = this;
    const { nearFrom, near, nearSeconds } = this;
    const limit = time + horizon;
    arrive.fill(NEVER);
    ready.fill(NEVER);
    rode.fill(NEVER);
    arriveBy.fill(-1);
    readyBy.fill(-1);
    if (!this.boardedAt || this.boardedAt.length < plan.trips) {
      this.boardedAt = new Int32Array(plan.trips);
      this.boardedBy = new Int32Array(plan.trips);
    }
    const { boardedAt, boardedBy } = this;
    boardedAt.fill(-1);
    // A ride: enter and exit are connections. A walk: enter is -1 - (stop it starts from), exit the stop it ends at.
    const legs = (this.legs = { enter: [], exit: [], before: [] });
    const leg = (enter, exit, before) => (legs.exit.push(exit), legs.before.push(before), legs.enter.push(enter) - 1);

    arrive[source] = ready[source] = time;
    for (let k = nearFrom[source]; k < nearFrom[source + 1]; k++) {
      const stop = near[k];
      if (nearSeconds[k] > horizon) continue;
      arrive[stop] = ready[stop] = time + nearSeconds[k];
      arriveBy[stop] = readyBy[stop] = leg(-1 - source, stop, -1);
    }

    const { depart, from, to, trip, arrive: reaches } = plan;
    for (let c = plan.begins[Math.max(0, time)]; c < plan.count && depart[c] <= limit; c++) {
      const bus = trip[c];
      if (boardedAt[bus] < 0) {
        if (ready[from[c]] > depart[c]) continue;
        boardedAt[bus] = c;
        boardedBy[bus] = readyBy[from[c]];
      }
      const when = reaches[c], stop = to[c];
      // Compared with the other buses only. You may have walked here sooner, but nobody walks twice in a
      // row: a stop beyond this one is within reach only for those who come by bus.
      if (when >= rode[stop] || when > limit) continue;
      rode[stop] = when;
      const ride = leg(boardedAt[bus], c, boardedBy[bus]);
      if (when < arrive[stop]) {
        arrive[stop] = when;
        arriveBy[stop] = ride;
      }
      if (when + WALK.change < ready[stop]) {
        ready[stop] = when + WALK.change;
        readyBy[stop] = ride;
      }
      for (let k = nearFrom[stop]; k < nearFrom[stop + 1]; k++) {
        const next = near[k], there = when + nearSeconds[k];
        if (there > limit) continue;
        let walk = -1;
        if (there < arrive[next]) {
          arrive[next] = there;
          arriveBy[next] = walk = leg(-1 - stop, next, ride);
        }
        if (there + WALK.change < ready[next]) {
          ready[next] = there + WALK.change;
          readyBy[next] = walk < 0 ? leg(-1 - stop, next, ride) : walk;
        }
      }
    }
  }

  /**
   * Everything you reach from `source` leaving at `time` (seconds from midnight) within the horizon.
   * Minutes from the departure: for each stop when you are there, for each piece of road when the bus
   * that takes you enters and leaves it.
   */
  reach(day, source, time, horizon = HORIZON) {
    time = whole(time);
    const plan = this.day(day);
    this.#scan(plan, source, time, horizon);
    const minutes = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) minutes[i] = this.arrive[i] === NEVER ? Infinity : (this.arrive[i] - time) / 60;
    const enter = new Float32Array(this.links.count).fill(Infinity);
    const leave = new Float32Array(this.links.count).fill(Infinity);
    this.#light(plan, time, enter, leave);
    return { minutes, enter, leave };
  }

  /** Marks the roads of every best journey found by the last scan. */
  #light(plan, time, enter, leave) {
    const { legs, arriveBy } = this;
    if (!this.used || this.used.length < plan.count) this.used = new Uint8Array(plan.count);
    const { used } = this;
    const touched = [];
    const done = new Uint8Array(legs.enter.length);
    for (let i = 0; i < this.count; i++) {
      for (let at = arriveBy[i]; at >= 0 && !done[at]; at = legs.before[at]) {
        done[at] = 1;
        if (legs.enter[at] < 0) continue;
        for (let c = legs.exit[at]; c >= 0 && !used[c]; c = plan.before[c]) {
          used[c] = 1;
          touched.push(c);
          const link = plan.link[c], leaves = (plan.depart[c] - time) / 60;
          if (leaves < enter[link]) {
            enter[link] = leaves;
            leave[link] = (plan.arrive[c] - time) / 60;
          }
          if (c === legs.enter[at]) break;
        }
      }
    }
    for (const c of touched) used[c] = 0;
  }

  /** The best way from `source` to `target`: a list of walks and rides, or null. */
  journey(day, source, time, target, horizon = HORIZON) {
    time = whole(time);
    const plan = this.day(day);
    this.#scan(plan, source, time, horizon);
    if (this.arrive[target] === NEVER) return null;
    const { legs } = this;
    const steps = [];
    for (let at = this.arriveBy[target]; at >= 0; at = legs.before[at]) {
      const enter = legs.enter[at], exit = legs.exit[at];
      if (enter < 0) {
        steps.unshift({ from: -1 - enter, to: exit });
        continue;
      }
      steps.unshift(this.#ride(plan, enter, exit));
    }
    // Walks have no timetable: they start when you get there.
    let clock = time;
    for (const step of steps) {
      if (step.line === undefined) {
        step.leaves = clock;
        step.arrives = clock + this.#walk(step.from, step.to);
      }
      clock = step.arrives;
    }
    return { leaves: time, arrives: this.arrive[target], steps };
  }

  /** A bus from one connection to another, both included. */
  #ride(plan, enter, exit) {
    const links = [];
    for (let c = exit; c >= 0; c = plan.before[c]) {
      links.unshift(plan.link[c]);
      if (c === enter) break;
    }
    const bus = plan.trip[enter];
    return { from: plan.from[enter], to: plan.to[exit], line: plan.tripLine[bus], towards: plan.tripEnd[bus], leaves: plan.depart[enter], arrives: plan.arrive[exit], links };
  }

  /**
   * The next journeys from `source` to any of `targets`, in order of departure: each leaves later than the one
   * before and is worth waiting for. Unlike the others, this doesn't look for the earliest arrival whatever it
   * takes: a change or a walk has to be worth the trouble. If the day has none left, the days after are tried.
   * First come those that should have left in the last `late` seconds.
   */
  ways(day, source, targets, time, { many = 4, days = 7, late = 0 } = {}) {
    time = whole(time);
    const last = new Int32Array(this.count).fill(-1); // On foot from here to the nearest target.
    const target = new Uint16Array(this.count);
    for (const one of targets) {
      for (let k = this.nearFrom[one]; k < this.nearFrom[one + 1]; k++) {
        if (last[this.near[k]] >= 0 && last[this.near[k]] <= this.nearSeconds[k]) continue;
        last[this.near[k]] = this.nearSeconds[k];
        target[this.near[k]] = one;
      }
    }
    for (const one of targets) last[one] = 0;
    const onFoot = last[source];
    const walk = onFoot > 0 ? [{ leaves: time, arrives: time + onFoot, steps: [{ from: source, to: target[source], leaves: time, arrives: time + onFoot }] }] : [];
    let before = [];
    for (let on = day; on <= day + days && on < this.timetable.days; on++) {
      const plan = this.day(on), start = on === day ? time : BEGINS;
      const end = plan.begins.length - 2;
      let found = [];
      for (const span of [2.5 * 3600, 6 * 3600, end]) {
        const until = Math.min(start + span, end);
        found = this.#profile(plan, source, on === day ? Math.max(0, time - late) : BEGINS, start, until, last, target, many, onFoot > 0 ? onFoot * BOTHER.walk : NEVER);
        if (found.filter(({ leaves }) => leaves >= start).length >= many || until === end) break;
      }
      if (on === day) before = found.filter(({ leaves }) => leaves < time);
      const coming = [...walk, ...found.filter(({ leaves }) => leaves >= start)].slice(0, many);
      if (coming.length) return { day: on, ways: [...before.map((way) => ({ ...way, day })), ...coming.map((way) => ({ ...way, day: on }))] };
    }
    return { day, ways: before.map((way) => ({ ...way, day })) };
  }

  /**
   * The timetable read backwards from `until`. Each stop keeps its useful departures, the last one first: when it
   * leaves, and the arrival it leads to with what it costs in changes and walks. A bus is worth what you can do from
   * its next stops: get off for good, change, or stay.
   */
  #profile(plan, source, time, start, until, last, target, many, onFoot) {
    const { nearFrom, near, nearSeconds } = this;
    const { depart, arrive, from, to, trip } = plan;
    this.#scan(plan, source, time, until - time); // Buses that nobody can catch in time don't count.
    const { ready } = this;
    const useful = new Array(this.count);
    const worth = new Float64Array(plan.trips).fill(NEVER);
    const exit = new Int32Array(plan.trips);
    /** Among those that leave at `when` or later, the first is also the best. */
    const next = (stop, when) => {
      const all = useful[stop];
      if (!all) return null;
      let i = all.length - 1;
      while (i >= 0 && all[i].leaves < when) i--;
      return i < 0 ? null : all[i];
    };
    const add = (stop, leaves, cost, enter, off) => {
      const all = (useful[stop] ??= []);
      let i = all.length;
      while (i > 0 && all[i - 1].leaves < leaves) i--;
      if (i > 0 && all[i - 1].cost <= cost) return;
      if (i > 0 && all[i - 1].leaves === leaves) i--;
      let worse = i;
      while (worse < all.length && all[worse].cost >= cost) worse++;
      if (i === all.length) all.push({ leaves, cost, enter, exit: off });
      else all.splice(i, worse - i, { leaves, cost, enter, exit: off });
    };

    for (let c = plan.begins[until + 1] - 1; c >= plan.begins[time]; c--) {
      const bus = trip[c], stop = to[c], when = arrive[c];
      let best = worth[bus];
      if (last[stop] >= 0 && when + last[stop] * BOTHER.walk < best) {
        best = when + last[stop] * BOTHER.walk;
        exit[bus] = c;
      }
      const change = next(stop, when + WALK.change);
      if (change && change.cost + BOTHER.change < best) {
        best = change.cost + BOTHER.change;
        exit[bus] = c;
      }
      worth[bus] = best;
      const start = from[c], leaves = depart[c];
      if (best >= NEVER || ready[start] > leaves) continue;
      add(start, leaves, best, c, exit[bus]);
      for (let k = nearFrom[start]; k < nearFrom[start + 1]; k++) add(near[k], leaves - nearSeconds[k], best + nearSeconds[k] * (BOTHER.walk - 1), c, exit[bus]);
    }

    const whole_ = until === plan.begins.length - 2;
    // A journey that ends past `until` might have a better one just out of sight.
    const found = (useful[source] ?? []).filter(({ leaves, cost }) => leaves >= time && (whole_ || cost <= until) && cost < leaves + onFoot);
    // Two that leave in the same minute and get there together are one choice, not two.
    const twin = (one, i, all) => i && one.leaves - all[i - 1].leaves < 60 && one.cost - all[i - 1].cost < 60 * BOTHER.walk;
    return found.reverse().filter((one, i, all) => !twin(one, i, all)).filter(({ leaves }) => leaves < start || many-- > 0).map((first) => {
      const steps = [];
      let at = source, clock = first.leaves;
      for (let one = first; ; ) {
        if (from[one.enter] !== at) steps.push({ from: at, to: from[one.enter], leaves: clock, arrives: clock + this.#walk(at, from[one.enter]) });
        steps.push(this.#ride(plan, one.enter, one.exit));
        at = to[one.exit];
        clock = arrive[one.exit];
        const change = next(at, clock + WALK.change);
        if (last[at] >= 0 && !(change && change.cost + BOTHER.change < clock + last[at] * BOTHER.walk)) break;
        one = change;
      }
      if (last[at] > 0) steps.push({ from: at, to: target[at], leaves: clock, arrives: (clock += last[at]) });
      return { leaves: first.leaves, arrives: clock, steps };
    });
  }

  #walk(from, to) {
    for (let k = this.nearFrom[from]; k < this.nearFrom[from + 1]; k++) if (this.near[k] === to) return this.nearSeconds[k];
    return 0;
  }

  /** Several people leave at the same time: how long until all of them can be at each stop. */
  meet(day, sources, time, horizon = HORIZON) {
    time = whole(time);
    const plan = this.day(day);
    const each = [];
    const enter = new Float32Array(this.links.count).fill(Infinity);
    const leave = new Float32Array(this.links.count).fill(Infinity);
    const minutes = new Float32Array(this.count);
    const total = new Float32Array(this.count);
    for (const source of sources) {
      this.#scan(plan, source, time, horizon);
      this.#light(plan, time, enter, leave);
      const own = Float32Array.from(this.arrive, (when) => (when === NEVER ? Infinity : (when - time) / 60));
      for (let i = 0; i < this.count; i++) {
        minutes[i] = Math.max(minutes[i], own[i]);
        total[i] += own[i];
      }
      each.push(own);
    }
    // The best place is where the last one arrives first. On a tie, where people travel less overall.
    let best = -1;
    for (let i = 0; i < this.count; i++) {
      if (minutes[i] === Infinity) continue;
      if (best < 0 || minutes[i] < minutes[best] || (minutes[i] === minutes[best] && total[i] < total[best])) best = i;
    }
    return { minutes, enter, leave, each, best };
  }

  /**
   * The same scan, read backwards: the last moment you can leave each stop and be `home` by `until`, in seconds
   * from midnight, or -1. The minutes are counted back from `until`: how long before you have to leave each stop,
   * and when the buses of those last journeys enter and leave each piece of road.
   */
  home(day, home, until) {
    until = Math.floor(until);
    const plan = this.day(day);
    const { nearFrom, near, nearSeconds } = this;
    const latest = new Int32Array(this.count).fill(-1);
    const alight = new Int32Array(this.count).fill(-1); // The last moment to get off a bus here.
    const caught = new Uint8Array(plan.trips);
    const unlit = new Int32Array(plan.trips); // Of a bus that takes you home, the last piece of road not marked yet.
    const boarded = new Uint8Array(this.count);
    const enter = new Float32Array(this.links.count).fill(Infinity);
    const leave = new Float32Array(this.links.count).fill(Infinity);
    latest[home] = alight[home] = until;
    for (let k = nearFrom[home]; k < nearFrom[home + 1]; k++) latest[near[k]] = alight[near[k]] = until - nearSeconds[k];
    for (let c = plan.begins[Math.min(until, plan.begins.length - 1)] - 1; c >= 0; c--) {
      const bus = plan.trip[c];
      if (!caught[bus]) {
        if (plan.arrive[c] > alight[plan.to[c]]) continue;
        caught[bus] = 1;
        unlit[bus] = c;
      }
      const stop = plan.from[c], when = plan.depart[c];
      if (boarded[stop]) continue; // Reading backwards, the first bus found is the last one.
      boarded[stop] = 1;
      let useful = when > latest[stop];
      if (useful) latest[stop] = when;
      if (when - WALK.change > alight[stop]) alight[stop] = when - WALK.change;
      for (let k = nearFrom[stop]; k < nearFrom[stop + 1]; k++) {
        const near_ = near[k], sets = when - nearSeconds[k];
        if (sets > latest[near_]) {
          latest[near_] = sets;
          useful = true;
        }
        if (sets - WALK.change > alight[near_]) alight[near_] = sets - WALK.change;
      }
      if (!useful) continue; // Sooner on foot.
      for (let at = unlit[bus]; at >= c; at = plan.before[at]) {
        const link = plan.link[at], minutes = (until - plan.depart[at]) / 60;
        if (minutes < enter[link]) {
          enter[link] = minutes;
          leave[link] = (until - plan.arrive[at]) / 60;
        }
      }
      unlit[bus] = plan.before[c];
    }
    return { latest, minutes: Float32Array.from(latest, (when) => (when < 0 ? Infinity : (until - when) / 60)), enter, leave };
  }

  /** The next buses at a stop: one for each line and direction, within `span` seconds. */
  board(day, stop, time, span = 3600) {
    time = whole(time);
    const plan = this.day(day);
    const next = new Map();
    let passages = 0;
    for (let c = plan.begins[Math.max(0, time)]; c < plan.count && plan.depart[c] < time + span; c++) {
      if (plan.from[c] !== stop) continue;
      passages++;
      const line = plan.tripLine[plan.trip[c]];
      if (!next.has(line)) next.set(line, { line, leaves: plan.depart[c], towards: plan.tripEnd[plan.trip[c]], count: 0 });
      next.get(line).count++;
    }
    return { passages, next: [...next.values()] };
  }

  /**
   * The whole day of a stop. `next`: what leaves from `time` on, one entry for each line and terminus, and what should
   * have left in the last `late` seconds. `over`: the lines that have had their last bus. `absent`: those that stop
   * here on other days. Both say when they are `back`.
   */
  calls(day, stop, time, late = 0) {
    time = whole(time);
    const plan = this.day(day);
    const until = Math.max(ENDS, time + 7200);
    const next = new Map(), lastOf = new Map();
    for (let c = plan.begins[Math.min(BEGINS, time)]; c < plan.count && plan.depart[c] < until; c++) {
      if (plan.from[c] !== stop) continue;
      const bus = plan.trip[c], line = plan.tripLine[bus], towards = plan.tripEnd[bus];
      lastOf.set(line, plan.depart[c]);
      if (plan.depart[c] < time - late) continue;
      const key = line * 65_536 + towards;
      if (!next.has(key)) next.set(key, { line, towards, times: [] });
      next.get(key).times.push(plan.depart[c]);
    }
    const over = [], absent = [];
    for (const [line, runs] of this.timetable.serving(stop, this.links)) {
      const last = lastOf.get(line);
      if (last >= time) continue;
      const back = this.timetable.first(runs, day + 1, BEGINS);
      if (last !== undefined) over.push({ line, last, back });
      else if (back) absent.push({ line, back });
    }
    absent.sort((a, b) => a.back.day - b.back.day || a.back.time - b.back.time);
    return { next: [...next.values()], over: over.sort((a, b) => b.last - a.last), absent };
  }

  /** Of these stops, when the next bus of the day leaves (-1: there are no more) and whether there were any before. */
  waits(day, stops, time) {
    time = whole(time);
    const plan = this.day(day);
    const next = new Map(stops.map((stop) => [stop, { next: -1, before: false }]));
    let missing = next.size;
    for (let c = plan.begins[Math.min(BEGINS, time)]; c < plan.count && plan.depart[c] < ENDS && missing; c++) {
      const it = next.get(plan.from[c]);
      if (!it || it.next >= 0) continue;
      if (plan.depart[c] < time) it.before = true;
      else {
        it.next = plan.depart[c];
        missing--;
      }
    }
    return stops.map((stop) => next.get(stop));
  }

  /** What tells a stop from the one across the road: its lines, and where most of its buses go. */
  about(stop) {
    const ends = new Map(), lines = new Map();
    for (const [line, runs] of this.timetable.serving(stop, this.links)) {
      for (const { start, end } of runs) {
        ends.set(end, (ends.get(end) ?? 0) + start.length);
        lines.set(line, (lines.get(line) ?? 0) + start.length);
      }
    }
    const most = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([key]) => key);
    return { lines: most(lines), ends: most(ends).slice(0, 2) };
  }

  /** How many buses are on the road, every five minutes from midnight to the end of the night. */
  traffic(day, step = 300, until = 30 * 3600) {
    const plan = this.day(day);
    const change = new Int32Array(until / step + 2);
    for (let i = 0; i < plan.trips; i++) {
      const a = Math.max(0, Math.ceil(plan.tripStart[i] / step)), b = Math.min(until / step, Math.floor(plan.tripStop[i] / step));
      if (b < a) continue;
      change[a]++;
      change[b + 1]--;
    }
    let sum = 0;
    return Uint16Array.from({ length: until / step + 1 }, (_, i) => (sum += change[i]));
  }
}
