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
      const links = [];
      for (let c = exit; c >= 0; c = plan.before[c]) {
        links.unshift(plan.link[c]);
        if (c === enter) break;
      }
      const bus = plan.trip[enter];
      steps.unshift({ from: plan.from[enter], to: plan.to[exit], line: plan.tripLine[bus], towards: plan.tripEnd[bus], leaves: plan.depart[enter], arrives: plan.arrive[exit], links });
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
