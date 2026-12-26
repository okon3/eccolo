// Place names, and the circles of the map of time. Drawn on a canvas of their own, above the map.
import { inkOn } from './format.js';
import { arrows } from './route.js';
import { css } from './sky.js';
import { METRES_A_MINUTE } from './stage.js';

const FONT = "'Encode Sans', 'Segoe UI', sans-serif";

export function makeNames(canvas, { labels, stopName, byTraffic }) {
  const pen = canvas.getContext('2d');
  const widths = new Map();
  let width = 0, height = 0, ratio = 1;

  const wide = (text, font) => {
    const key = font + text;
    if (!widths.has(key)) {
      pen.font = font;
      widths.set(key, pen.measureText(text).width);
    }
    return widths.get(key);
  };

  return {
    resize(w, h) {
      ratio = Math.min(devicePixelRatio || 1, 2);
      [width, height] = [w, h];
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    },
    forget: () => widths.clear(),
    draw({ project, stage, scale, colours, words, rings, visible, taken, here, route }) {
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, width, height);
      pen.lineJoin = 'round';
      pen.textBaseline = 'middle';
      const boxes = [...words.map(([left, top, right, bottom]) => [left - 6, top - 6, right + 6, bottom + 6]), ...taken];
      const free = (box) => boxes.every((b) => box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]);
      const write = (text, x, y, font, colour, halo) => {
        pen.font = font;
        pen.lineWidth = halo;
        pen.strokeStyle = css(colours.ground, 0.85);
        pen.strokeText(text, x, y);
        pen.fillStyle = colour;
        pen.fillText(text, x, y);
      };

      if (here) {
        // You, and how sure the phone is.
        const [x, y] = project(here.x, here.y);
        const sure = here.accuracy * scale;
        if (sure > 12 && sure < 4000) {
          pen.beginPath();
          pen.arc(x, y, sure, 0, 7);
          pen.fillStyle = 'rgb(27 110 243 / 0.13)';
          pen.fill();
          pen.lineWidth = 1;
          pen.strokeStyle = 'rgb(27 110 243 / 0.55)';
          pen.stroke();
        }
        pen.beginPath();
        pen.arc(x, y, 7, 0, 7);
        pen.fillStyle = '#1b6ef3';
        pen.fill();
        pen.lineWidth = 3;
        pen.strokeStyle = '#fff';
        pen.stroke();
      }

      if (route) {
        // Where you get on, change and get off, better beside the road than over it; then the number of each line, on its road.
        const trace = route.trace.map(([east, north]) => project(east, north));
        const over = ([left, middle], long) => trace.reduce((sum, [x, y]) => sum + (x > left - 4 && x < left + long + 4 && Math.abs(y - middle) < 13), 0);
        for (const { x: east, y: north, text } of route.stops) {
          const [x, y] = project(east, north);
          if (x < 0 || y < 0 || x > width || y > height) continue;
          const font = `730 15px ${FONT}`, long = wide(text, font);
          const places = [[x + 13, y], [x - 13 - long, y], [x - long / 2, y - 21], [x - long / 2, y + 21]];
          const [at] = places.filter(([left, middle]) => left > 4 && left + long < width - 4 && free([left - 3, middle - 11, left + long + 3, middle + 11])).sort((a, b) => over(a, long) - over(b, long));
          if (!at) continue;
          boxes.push([at[0] - 5, at[1] - 12, at[0] + long + 5, at[1] + 12]);
          pen.textAlign = 'left';
          write(text, ...at, font, css(colours.ink), 6);
        }
        for (const { along, text, colour } of route.plates) {
          const font = `750 14px ${FONT}`, long = Math.max(26, wide(text, font) + 12);
          for (const [east, north] of along) {
            const [x, y] = project(east, north);
            const box = [x - long / 2, y - 11, x + long / 2, y + 11];
            if (box[0] < 4 || box[1] < 4 || box[2] > width - 4 || box[3] > height - 4 || !free(box)) continue;
            boxes.push([box[0] - 4, box[1] - 4, box[2] + 4, box[3] + 4]);
            pen.beginPath();
            pen.roundRect(box[0], box[1], long, 22, 5);
            pen.fillStyle = `#${colour}`;
            pen.fill();
            pen.lineWidth = 2;
            pen.strokeStyle = css(colours.ink);
            pen.stroke();
            pen.textAlign = 'center';
            pen.font = font;
            pen.fillStyle = inkOn(colour);
            pen.fillText(text, x, y + 0.5);
            break;
          }
        }
        // Which way it goes, in the colour of its number.
        const half = route.thick, tip = half * 0.5, arm = half * 0.68;
        const pins = route.pins.map((one) => project(...one)), walks = route.walks.map((ends) => ends.map((one) => project(...one)));
        const covered = (x, y) => pins.some(([px, py]) => Math.hypot(px - x, py - y) < 9 + half) || walks.some((ends) => fromLine([x, y], ...ends) < 2 + half);
        pen.lineCap = 'round';
        pen.lineWidth = Math.max(1.4, half * 0.38);
        for (const { colour, stretches } of route.ways) {
          pen.strokeStyle = inkOn(colour);
          pen.beginPath();
          for (const { x: east, y: north, east: dx, north: dy } of arrows(stretches, scale)) {
            const [x, y] = project(east, north);
            if (!free([x - half, y - half, x + half, y + half]) || covered(x, y)) continue;
            // On the page north is up, and up is less.
            const put_ = (ahead, aside) => [x + dx * ahead + dy * aside, y - dy * ahead + dx * aside];
            pen.moveTo(...put_(-tip, arm));
            pen.lineTo(...put_(tip, 0));
            pen.lineTo(...put_(-tip, -arm));
          }
          pen.stroke();
        }
      }

      if (rings) {
        const [cx, cy] = project(stage.x[rings.source], stage.y[rings.source]);
        const font = `650 13px ${FONT}`;
        for (const minute of rings.minutes) {
          const r = minute * METRES_A_MINUTE * scale;
          if (r < 26 || r > Math.hypot(width, height)) continue;
          pen.beginPath();
          pen.arc(cx, cy, r, 0, 7);
          pen.lineWidth = minute === rings.limit ? 2 : 1;
          pen.strokeStyle = css(colours.ink, minute === rings.limit ? 0.75 : 0.32);
          pen.stroke();
          // Its label goes on the circle, at the first corner with room.
          for (const angle of [-0.25, 0.25, -0.5, 0.75, 0.5]) {
            const text = `${minute} min`;
            const long = wide(text, font);
            const [x, y] = [cx + Math.cos(angle * Math.PI) * r, cy + Math.sin(angle * Math.PI) * r];
            const box = [x - long / 2 - 4, y - 10, x + long / 2 + 4, y + 10];
            if (box[0] < 0 || box[2] > width || box[1] < 0 || box[3] > height || !free(box)) continue;
            boxes.push(box);
            pen.textAlign = 'center';
            write(text, x, y, font, css(colours.ink), 6);
            break;
          }
        }
      }

      pen.textAlign = 'left';
      const near = scale > 0.024;
      const pad = near ? 10 : 7;
      const put = (stop, text, weight, size, alpha) => {
        if (!visible(stop)) return;
        const [x, y] = project(stage.x[stop], stage.y[stop]);
        if (x < -40 || y < 0 || x > width || y > height) return;
        const font = `${weight} ${size}px ${FONT}`;
        const long = wide(text, font);
        for (const side of [1, -1]) {
          const left = side > 0 ? x + 9 : x - 9 - long;
          const box = [left - pad, y - size * 0.7 - pad / 2, left + long + pad, y + size * 0.7 + pad / 2];
          if (box[0] < 2 || box[2] > width || !free(box)) continue;
          boxes.push(box);
          write(text, left, y, font, css(colours.ink, alpha), 4);
          return;
        }
      };
      for (const [stop, text, tier] of labels) {
        if (tier === 0 && (near || rings)) continue;
        if (tier === 2 && !near && !rings) continue;
        if (route?.stops.some(({ name }) => name === text)) continue; // Already there, in bold.
        put(stop, text, tier === 0 ? 760 : 620, tier === 0 ? 22 : tier === 1 ? 14 : 13.5, tier === 1 ? 0.86 : 0.95);
      }
      // Close enough to read the poles.
      if (scale > 0.13 && !rings && !route?.plates.length) {
        const written = new Set(route?.stops.map(({ name }) => name));
        for (const stop of byTraffic) {
          const [x, y] = project(stage.x[stop], stage.y[stop]);
          if (x < 0 || y < 0 || x > width || y > height) continue;
          const text = stopName(stop);
          if (written.has(text)) continue;
          written.add(text);
          put(stop, text, 480, 12.5, 0.85);
          if (written.size > 90) break;
        }
      }
    },
  };
}

/** How far a point is from the line between two others. */
function fromLine([x, y], [ax, ay], [bx, by]) {
  const [east, south] = [bx - ax, by - ay];
  const part = Math.max(0, Math.min(1, ((x - ax) * east + (y - ay) * south) / (east * east + south * south || 1)));
  return Math.hypot(ax + east * part - x, ay + south * part - y);
}
