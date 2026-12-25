// Place names, and the circles of the map of time. Drawn on a canvas of their own, above the map.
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
    draw({ project, stage, scale, colours, words, rings, visible, taken }) {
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
        put(stop, text, tier === 0 ? 760 : 620, tier === 0 ? 22 : tier === 1 ? 14 : 13.5, tier === 1 ? 0.86 : 0.95);
      }
      // Close enough to read the poles.
      if (scale > 0.13 && !rings) {
        const written = new Set();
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
