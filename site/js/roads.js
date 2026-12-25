import { Reader } from './bytes.js';

/** The pieces of road between a stop and the next: `points` holds x, y in metres, `first[i]` where piece i begins. */
export function readRoads(bytes) {
  const reader = new Reader(bytes);
  const count = reader.unsigned();
  return (stopX, stopY) => {
    const from = new Uint16Array(count), to = new Uint16Array(count);
    const first = new Uint32Array(count + 1);
    const points = [];
    let previous = 0;
    for (let i = 0; i < count; i++) {
      previous = from[i] = previous + reader.unsigned();
      to[i] = reader.unsigned();
      let x = stopX[from[i]], y = stopY[from[i]];
      for (let left = reader.unsigned(); left > 0; left--) {
        x += reader.signed();
        y += reader.signed();
        points.push(x, y);
      }
      first[i + 1] = points.length / 2;
    }
    return { count, from, to, first, points: Float32Array.from(points) };
  };
}
