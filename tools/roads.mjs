// Cuts the route of a bus into the pieces of road between one stop and the next.

/** Farther than this from the road, a stop is suspicious. */
export const FAR = 120;

/**
 * Where along `road` (a list of [x, y] in metres) the bus stops. Stops come in order, so among all
 * the places near each stop this keeps the combination that never goes back and stays closest.
 */
export function placeStops(road, stops) {
  const pieces = road.length - 1;
  const best = new Float64Array(pieces);
  const from = [];
  const spots = [];
  for (const [sx, sy] of stops) {
    const spot = new Float64Array(pieces);
    const gap = new Float64Array(pieces);
    for (let j = 0; j < pieces; j++) {
      const [ax, ay] = road[j], [bx, by] = road[j + 1];
      const dx = bx - ax, dy = by - ay;
      const t = Math.min(1, Math.max(0, ((sx - ax) * dx + (sy - ay) * dy) / (dx * dx + dy * dy || 1)));
      spot[j] = t;
      gap[j] = (ax + dx * t - sx) ** 2 + (ay + dy * t - sy) ** 2;
    }
    const chosen = new Int32Array(pieces);
    const previous = spots.at(-1);
    let least = Infinity, where = 0;
    const total = new Float64Array(pieces);
    for (let j = 0; j < pieces; j++) {
      if (!previous) {
        total[j] = gap[j];
        continue;
      }
      // Two stops on the same piece: only if the second is farther along.
      const same = spot[j] >= previous[j] ? best[j] : Infinity;
      total[j] = Math.min(least, same) + gap[j];
      chosen[j] = same < least ? j : where;
      if (best[j] < least) [least, where] = [best[j], j];
    }
    best.set(total);
    from.push(chosen);
    spots.push(spot);
  }
  let j = best.indexOf(Math.min(...best));
  if (!Number.isFinite(best[j])) return null;
  const places = [];
  for (let i = stops.length - 1; i >= 0; i--) {
    places[i] = { piece: j, t: spots[i][j] };
    j = from[i][j];
  }
  return places;
}

export function pointAt(road, { piece, t }) {
  const [ax, ay] = road[piece], [bx, by] = road[piece + 1];
  return [ax + (bx - ax) * t, ay + (by - ay) * t];
}

/** The road between two places, both ends included. */
export function cut(road, a, b) {
  return [pointAt(road, a), ...road.slice(a.piece + 1, b.piece + 1), pointAt(road, b)];
}

/** Drops the points that move the line by less than `tolerance` metres (Douglas-Peucker). */
export function simplify(points, tolerance) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const work = [[0, points.length - 1]];
  while (work.length) {
    const [a, b] = work.pop();
    const [ax, ay] = points[a];
    const dx = points[b][0] - ax, dy = points[b][1] - ay;
    const long = dx * dx + dy * dy;
    let most = tolerance, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] - ax, py = points[i][1] - ay;
      const t = long ? Math.min(1, Math.max(0, (px * dx + py * dy) / long)) : 0;
      const off = Math.hypot(px - dx * t, py - dy * t);
      if (off > most) [most, at] = [off, i];
    }
    if (at > 0) {
      keep[at] = 1;
      work.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
