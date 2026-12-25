// Where each stop is on the page. Usually where it is in the world; in the map of time, as far from
// the chosen stop as the minutes it takes to get there. Springs carry the stops from one to the other.
export const METRES_A_MINUTE = 250; // On the map of time a minute is this long: 15 km/h, a good bus in town.

export function makeStage(stops, places) {
  const { count } = stops;
  const x = Float32Array.from(stops.x), y = Float32Array.from(stops.y);
  const goalX = x.slice(), goalY = y.slice();
  const speedX = new Float32Array(count), speedY = new Float32Array(count);
  const wait = new Float32Array(count);
  let moving = false;

  function write() {
    for (let i = 0, o = 0; i < count; i++, o += 4) {
      places[o] = x[i];
      places[o + 1] = y[i];
      places[o + 2] = x[i] - stops.x[i];
      places[o + 3] = y[i] - stops.y[i];
    }
  }
  write();

  return {
    x,
    y,
    /** Back to the streets. */
    world() {
      goalX.set(stops.x);
      goalY.set(stops.y);
      for (let i = 0; i < count; i++) wait[i] = Math.random() * 0.12;
      moving = true;
    },
    /** Every stop keeps its direction from the source, and changes distance. `ripple`: the near ones go first. */
    time(source, minutes, ripple) {
      const cx = stops.x[source], cy = stops.y[source];
      for (let i = 0; i < count; i++) {
        const dx = stops.x[i] - cx, dy = stops.y[i] - cy;
        const far = Math.hypot(dx, dy) || 1;
        // Out of reach: past the edge, where it fades.
        const long = (minutes[i] < 1e5 ? minutes[i] : 100 + (far / 1000) * 0.3) * METRES_A_MINUTE;
        goalX[i] = cx + (i === source ? 0 : (dx / far) * long);
        goalY[i] = cy + (i === source ? 0 : (dy / far) * long);
        if (ripple) wait[i] = Math.min(minutes[i], 95) * 0.006;
      }
      moving = true;
    },
    step(seconds, instant) {
      if (!moving) return false;
      let energy = 0;
      if (instant) {
        x.set(goalX);
        y.set(goalY);
        speedX.fill(0);
        speedY.fill(0);
      } else {
        for (let i = 0; i < count; i++) {
          if (wait[i] > 0) {
            wait[i] -= seconds;
            energy = 1e9;
            continue;
          }
          const dx = goalX[i] - x[i], dy = goalY[i] - y[i];
          speedX[i] += (dx * 58 - speedX[i] * 13.2) * seconds;
          speedY[i] += (dy * 58 - speedY[i] * 13.2) * seconds;
          x[i] += speedX[i] * seconds;
          y[i] += speedY[i] * seconds;
          energy = Math.max(energy, Math.abs(dx) + Math.abs(dy) + (Math.abs(speedX[i]) + Math.abs(speedY[i])) * 0.05);
        }
      }
      moving = energy > 4;
      if (!moving && !instant) {
        x.set(goalX);
        y.set(goalY);
      }
      write();
      return true;
    },
  };
}
