// The published data, opened as the site does.
import { existsSync, readFileSync } from 'node:fs';
import { unpack } from '../site/js/bytes.js';
import { readRoads } from '../site/js/roads.js';
import { Router } from '../site/js/router.js';
import { Timetable } from '../site/js/timetable.js';

const file = (name) => readFileSync(new URL(`../site/data/${name}`, import.meta.url));

export async function openNetwork() {
  const network = JSON.parse(file('network.json'));
  const { x, y } = network.stops;
  const links = readRoads(await unpack(file('roads.pack')))(x, y);
  const router = new Router(new Timetable(await unpack(file('timetable.pack'))), links, Float32Array.from(x), Float32Array.from(y));
  const at = new Map(network.stops.code.map((code, i) => [code, i]));
  return {
    network,
    links,
    router,
    stop: (code) => at.get(String(code)),
    name: (i) => network.words[network.stops.name[i]],
    line: (i) => network.lines[i][0],
    date: (text) => Math.round((Date.parse(text) - Date.parse(network.first)) / 86_400_000),
  };
}
export const clock = (seconds) => `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}`;
export const seconds = (text) => text.split(':').reduce((sum, part, i) => sum + part * [3600, 60, 1][i], 0);
export const hasRaw = existsSync(new URL('../raw/gommagtfsbo.zip', import.meta.url));
