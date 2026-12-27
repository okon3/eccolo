// Moving around the map: drag, wheel, two fingers, keys. With one finger: tap twice and slide, down to come closer.
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const NEAREST = 1.2, FARTHEST = 0.0045; // Pixels per metre.
const AGAIN = 280, NEAR = 40; // A second tap comes within so many milliseconds, and so many pixels from the first.
const DOUBLE = 110; // Pixels of sliding that make the map twice as big.
const PULL = 7; // How hard the camera is drawn to where it is going: each second it covers so many times what is left.
const GLIDE = 0.325; // Let go while it moves, the map runs on: in so many seconds its speed falls to a third.
const SLOW = 100, FAST = 3500; // Pixels per second. Slower than that it stops with the finger.

/**
 * `tap` says what the tap would do. With a finger that waits a moment: it could be the first of two.
 * `edges`: west, east, south, north. Running on, the map doesn't go beyond them.
 */
export function makeCamera(canvas, { tap, moved, edges: [west, east, south, north] }) {
  // Where the camera is, and where it is going.
  const now = { x: 0, y: 0, scale: 0.03 }, goal = { x: 0, y: 0, scale: 0.03 };
  const centre = { x: 0, y: 0 };
  const pointers = new Map();
  let travelled = 0, pinch = null, still = false;
  let first = null; // The tap that waits: where it was, what it does, its timer.
  let slide = null; // Where the second one is: the map grows and shrinks around it.
  let trail = [], alone = 0; // Where the finger has just been, and since when a pinch is over.
  let pull = PULL, caught = false; // Running on, the camera is drawn more gently. Caught: this finger came down to stop it.

  const at = (px, py, from = goal) => ({ x: from.x + (px - centre.x) / from.scale, y: from.y - (py - centre.y) / from.scale });

  /** Changes the scale keeping what is under (px, py) where it is. */
  function zoom(px, py, factor, instant) {
    const under = at(px, py);
    goal.scale = clamp(goal.scale * factor, FARTHEST, NEAREST);
    goal.x = under.x - (px - centre.x) / goal.scale;
    goal.y = under.y + (py - centre.y) / goal.scale;
    pull = PULL;
    if (instant) Object.assign(now, goal);
    moved();
  }

  /** The finger has left the map: if it was moving, the map goes on the same way, slower and slower. */
  function glide(time) {
    const [from, to] = [trail.find((point) => time - point.time < 100), trail.at(-1)];
    if (still || !from || time - to.time > 50 || time < alone) return;
    const seconds = (time - from.time) / 1000, [vx, vy] = [(to.x - from.x) / seconds, (to.y - from.y) / seconds];
    const speed = Math.hypot(vx, vy);
    if (!(speed > SLOW)) return;
    const far = (Math.min(1, FAST / speed) * GLIDE) / now.scale, [dx, dy] = [-vx * far, vy * far];
    const part = (at, by, low, high) => (by ? clamp(((by > 0 ? high : low) - at) / by, 0, 1) : 1);
    const all = Math.min(part(now.x, dx, west, east), part(now.y, dy, south, north));
    Object.assign(goal, { x: now.x + dx * all, y: now.y + dy * all });
    pull = 1 / (GLIDE * all); // It sets off as fast as the finger, wherever it has to stop.
    moved();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    if (!pointers.size) caught = false;
    if (pull !== PULL) {
      caught = Math.hypot(goal.x - now.x, goal.y - now.y) * now.scale * pull > SLOW;
      Object.assign(goal, now);
      pull = PULL;
    }
    trail = [{ x: event.clientX, y: event.clientY, time: event.timeStamp }];
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pinch = slide = null;
    if (pointers.size > 1) return settle(true);
    travelled = 0;
    if (!first) return;
    clearTimeout(first.timer); // Elsewhere they are two taps, but the map mustn't move away from under this one.
    if (Math.hypot(event.clientX - first.x, event.clientY - first.y) > NEAR) return;
    slide = { x: first.x, y: first.y };
    settle(false);
  });
  /** The first tap, if there is one, is over: it was a tap, or the beginning of something else. */
  function settle(counts) {
    if (!first) return;
    clearTimeout(first.timer);
    const { act } = first;
    first = null;
    act(counts);
  }
  canvas.addEventListener('pointermove', (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    trail = [...trail.slice(-20), { ...pointer, time: event.timeStamp }];
    travelled += Math.hypot(dx, dy);
    if (pointers.size === 1) {
      if (travelled < 6) return;
      settle(true);
      if (slide) return zoom(slide.x, slide.y, 2 ** (dy / DOUBLE), true);
      goal.x -= dx / goal.scale;
      goal.y += dy / goal.scale;
      now.x -= dx / now.scale;
      now.y += dy / now.scale;
      moved(true);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const next = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
      if (pinch) {
        goal.x -= (next.x - pinch.x) / goal.scale;
        goal.y += (next.y - pinch.y) / goal.scale;
        zoom(next.x, next.y, next.gap / pinch.gap, true);
      }
      pinch = next;
      travelled = 99;
    }
  });
  const release = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    pinch = null;
    if (event.type === 'pointerup' && travelled < 6 && !pointers.size) {
      if (slide) zoom(slide.x, slide.y, 2);
      else if (event.pointerType === 'mouse') tap(event)(true);
      else {
        const act = caught ? () => {} : tap(event);
        settle(true);
        first = { x: event.clientX, y: event.clientY, act, timer: setTimeout(settle, AGAIN, true) };
      }
    } else {
      settle(true);
      if (pointers.size) [trail, alone] = [[], event.timeStamp + 150]; // Two fingers never leave together: the last one isn't dragging.
      else if (event.type === 'pointerup' && event.pointerType !== 'mouse' && !slide) glide(event.timeStamp);
    }
    slide = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const step = event.deltaMode === 1 ? event.deltaY * 30 : event.deltaY;
    zoom(event.clientX, event.clientY, Math.exp(-clamp(step, -240, 240) * 0.0022));
  }, { passive: false });

  return {
    now,
    goal,
    centre,
    zoom,
    get dragging() {
      return pointers.size > 0 && travelled >= 6;
    },
    set still(value) {
      still = value;
    },
    go(to, instant) {
      Object.assign(goal, to);
      goal.scale = clamp(goal.scale, FARTHEST, NEAREST);
      pull = PULL;
      if (instant) Object.assign(now, goal);
    },
    /** One frame closer. Returns whether it is still moving. */
    step(seconds) {
      const part = still ? 1 : 1 - Math.exp(-seconds * pull);
      const ratio = goal.scale / now.scale;
      now.scale *= ratio ** part;
      now.x += (goal.x - now.x) * part;
      now.y += (goal.y - now.y) * part;
      const left = Math.max(Math.abs(Math.log(ratio)) * 400, Math.hypot(goal.x - now.x, goal.y - now.y) * now.scale);
      if (left >= (pull === PULL ? 0.05 : 0.3)) return true;
      Object.assign(now, goal);
      pull = PULL;
      return false;
    },
    toScreen: (x, y) => [centre.x + (x - now.x) * now.scale, centre.y - (y - now.y) * now.scale],
    toMetres: (px, py) => at(px, py, now),
  };
}
