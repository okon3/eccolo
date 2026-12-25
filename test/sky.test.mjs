// The page changes colour with the sun: it has to be readable at every hour of the year.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isNight, palette, sunHeight } from '../site/js/sky.js';

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const light = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
const times = (m, v) => m.map((row) => row.reduce((sum, x, i) => sum + x * v[i], 0));
const oklab = (c) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], c.map(linear)).map(Math.cbrt));
const back = (c) => times([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.7076147010]], times([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.291485548]], c).map((v) => v ** 3)).map(encoded);
/** What `color-mix(in oklab, …)` does in style.css. */
const blend = (a, b, part) => back(oklab(a).map((v, i) => v * part + oklab(b)[i] * (1 - part)));

it('le parole e i colori si leggono a ogni ora dell’anno', () => {
  const least = {};
  for (let day = 0; day < 365; day += 5) {
    const date = new Date(Date.UTC(2026, 9, 1 + day));
    for (let seconds = 4 * 3600; seconds < 28 * 3600; seconds += 600) {
      const height = sunHeight(date, seconds);
      const { ground, ink, ramp, bus, trail } = palette(height, isNight(height) ? 1 : 0);
      const found = { frase: contrast(ink, ground), consiglio: contrast(blend(ink, ground, 0.74), ground), pulsante: contrast(ink, blend(ink, ground, 0.12)), 'pulsante sotto il mouse': contrast(ink, blend(ink, ground, 0.26)), autobus: contrast(bus, ground), percorso: contrast(trail, ground) };
      ramp.forEach((color, i) => (found[`fascia ${i + 1}`] = contrast(color, ground)));
      for (const [name, value] of Object.entries(found)) if (!(least[name]?.value < value)) least[name] = { value, when: `${date.toISOString().slice(0, 10)} ${Math.floor(seconds / 3600) % 24}:${String((seconds / 60) % 60).padStart(2, '0')}` };
    }
  }
  if (process.env.MOSTRA) console.table(least);
  for (const name of ['frase', 'consiglio', 'pulsante', 'pulsante sotto il mouse']) assert.ok(least[name].value >= 4.5, `${name}: ${least[name].value.toFixed(2)} il ${least[name].when}`);
});
