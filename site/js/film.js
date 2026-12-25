// A whole day of buses. At any moment: where each one is, and which roads still glow behind them.
export const GLOW = 540; // Seconds for the light on a road to fade to a third.
const NEVER = -1e7;

export function makeFilm(links, times) {
  // How far along its road each corner is, to move buses at an even pace.
  const along = new Float32Array(links.points.length / 2);
  for (let i = 0; i < links.count; i++) {
    for (let k = links.first[i] + 1; k < links.first[i + 1]; k++) {
      along[k] = along[k - 1] + Math.hypot(links.points[k * 2] - links.points[k * 2 - 2], links.points[k * 2 + 1] - links.points[k * 2 - 1]);
    }
    along[links.first[i]] = 0;
  }
  let plan = null, next = 0, now = 0, running = [];

  function forward(time) {
    for (; next < plan.depart.length && plan.depart[next] <= time; next++) {
      const o = plan.link[next] * 4, leaves = plan.depart[next];
      const left = Math.exp((times[o] - leaves) / GLOW);
      times[o + 2] = Math.min(0.9, left + times[o + 2] * left);
      times[o] = leaves;
      times[o + 1] = plan.arrive[next];
      running.push(next);
    }
    let kept = 0;
    for (const c of running) if (plan.until[c] > time) running[kept++] = c;
    running.length = kept;
    now = time;
  }

  return {
    set plan(value) {
      plan = value;
      now = NEVER;
    },
    get ready() {
      return Boolean(plan);
    },
    get count() {
      return running.length;
    },
    /** Moves to `time`. Backwards, or a long jump, starts again from an hour before. */
    seek(time) {
      if (time < now || time > now + 1200) {
        for (let o = 0; o < links.count * 4; o += 4) {
          times[o] = times[o + 1] = NEVER;
          times[o + 2] = times[o + 3] = 0;
        }
        running = [];
        let low = 0, high = plan.depart.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (plan.depart[middle] < time - 3600) low = middle + 1;
          else high = middle;
        }
        next = low;
      }
      forward(time);
    },
    forget() {
      now = NEVER;
    },
    /** Calls `visit(x, y)` with the position of every bus on the road, in metres. */
    each(visit) {
      const { points, first } = links;
      for (const c of running) {
        const link = plan.link[c], a = first[link], b = first[link + 1] - 1;
        const done = Math.min(1, (now - plan.depart[c]) / Math.max(1, plan.arrive[c] - plan.depart[c])) * along[b];
        let k = a;
        while (k < b - 1 && along[k + 1] < done) k++;
        const t = Math.min(1, (done - along[k]) / (along[k + 1] - along[k] || 1));
        visit(points[k * 2] + (points[k * 2 + 2] - points[k * 2]) * t, points[k * 2 + 1] + (points[k * 2 + 3] - points[k * 2 + 1]) * t);
      }
    },
  };
}
