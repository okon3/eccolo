// Moving around the map: drag, wheel, two fingers, keys.
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const NEAREST = 1.2, FARTHEST = 0.0045; // Pixels per metre.

export function makeCamera(canvas, { tap, moved }) {
  // Where the camera is, and where it is going.
  const now = { x: 0, y: 0, scale: 0.03 }, goal = { x: 0, y: 0, scale: 0.03 };
  const centre = { x: 0, y: 0 };
  const pointers = new Map();
  let travelled = 0, pinch = null, still = false;

  const at = (px, py, from = goal) => ({ x: from.x + (px - centre.x) / from.scale, y: from.y - (py - centre.y) / from.scale });

  /** Changes the scale keeping what is under (px, py) where it is. */
  function zoom(px, py, factor, instant) {
    const under = at(px, py);
    goal.scale = clamp(goal.scale * factor, FARTHEST, NEAREST);
    goal.x = under.x - (px - centre.x) / goal.scale;
    goal.y = under.y + (py - centre.y) / goal.scale;
    if (instant) Object.assign(now, goal);
    moved();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) travelled = 0;
    pinch = null;
  });
  canvas.addEventListener('pointermove', (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    travelled += Math.hypot(dx, dy);
    if (pointers.size === 1) {
      if (travelled < 6) return;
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
    if (event.type === 'pointerup' && travelled < 6 && !pointers.size) tap(event);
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
      if (instant) Object.assign(now, goal);
    },
    /** One frame closer. Returns whether it is still moving. */
    step(seconds) {
      const pull = still ? 1 : 1 - Math.exp(-seconds * 7);
      const ratio = goal.scale / now.scale;
      now.scale *= ratio ** pull;
      now.x += (goal.x - now.x) * pull;
      now.y += (goal.y - now.y) * pull;
      const left = Math.max(Math.abs(Math.log(ratio)) * 400, Math.hypot(goal.x - now.x, goal.y - now.y) * now.scale);
      if (left < 0.05) Object.assign(now, goal);
      return left >= 0.05;
    },
    toScreen: (x, y) => [centre.x + (x - now.x) * now.scale, centre.y - (y - now.y) * now.scale],
    toMetres: (px, py) => at(px, py, now),
  };
}
