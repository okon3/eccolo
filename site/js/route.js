// A journey as the map shows it: roads in the colour of each line, its number halfway, a name where you change.
const rgb = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

/**
 * Which way the bus goes: arrows inside its line, as { x, y, east, north }, the last two being the direction.
 * They stand halfway between two stops, so they never cover one and don't slide while the map zooms: a long stretch
 * has two, then four. Where stops are close together some stretches have none. On a sharp bend an arrow would lie
 * across the road: it moves to one side of it.
 */
export function arrows(stretches, scale, apart = 26) {
  const out = [];
  let since = apart / 2; // Pixels of road since the last one.
  for (const { road, far } of stretches) {
    const metres = far.at(-1), long = metres * scale;
    const many = long < 2 * apart ? 1 : 2 ** Math.floor(Math.log2(long / apart));
    for (let k = 0; k < many; k++) {
      since += long / many / 2;
      if (since >= apart * 0.8) {
        const middle = (metres * (k + 0.5)) / many, reach = Math.min(metres / 2, 5 / scale);
        for (const at of [middle, middle + 1.5 * reach, middle - 1.5 * reach]) {
          if (at < reach || at > metres - reach) continue;
          const [ax, ay] = along(road, far, at - reach), [bx, by] = along(road, far, at + reach), [x, y] = along(road, far, at);
          const step = Math.hypot(bx - ax, by - ay);
          if (step < 1.8 * reach) continue;
          out.push({ x, y, east: (bx - ax) / step, north: (by - ay) / step });
          since = 0;
          break;
        }
      }
      since += long / many / 2;
    }
  }
  return out;
}
/** The point of a road so many metres from its beginning. */
function along(road, far, metres) {
  let i = 1;
  while (i < far.length - 1 && far[i] < metres) i++;
  const part = (metres - far[i - 1]) / (far[i] - far[i - 1] || 1);
  return [0, 1].map((k) => road[i - 1][k] + (road[i][k] - road[i - 1][k]) * part);
}

export function layOut({ steps }, { links, lines, stops }) {
  const pieces = [], hues = [], plates = [], points = [], calls = [], trace = [], ways = [];
  const spot = (stop, before = '') => ({ x: stops.x[stop], y: stops.y[stop], name: stops.name(stop), text: before + stops.name(stop) });
  const rides = steps.filter((step) => step.line !== undefined);
  for (const step of steps) for (const stop of [step.from, step.to]) points.push([stops.x[stop], stops.y[stop]]);
  for (const { line, links: route } of rides) {
    const [text, colour] = lines[line];
    const road = [], far = [0], stretches = [];
    for (const link of route) {
      const begins = Math.max(0, road.length - 1);
      pieces.push(link);
      hues.push(rgb(colour));
      calls.push(links.to[link]);
      for (let k = links.first[link]; k < links.first[link + 1]; k++) {
        const point = [links.points[k * 2], links.points[k * 2 + 1]];
        if (road.length) far.push(far.at(-1) + Math.hypot(point[0] - road.at(-1)[0], point[1] - road.at(-1)[1]));
        road.push(point);
      }
      const from = stretches.length ? begins : 0;
      stretches.push({ road: road.slice(from), far: far.slice(from).map((metres) => metres - far[from]) });
    }
    ways.push({ colour, stretches });
    points.push(...road);
    road.forEach(([x, y], i) => {
      const [a, b] = road[Math.max(0, i - 1)], parts = Math.ceil(Math.hypot(x - a, y - b) / 50) || 1;
      for (let k = 1; k <= parts; k++) trace.push([a + ((x - a) * k) / parts, b + ((y - b) * k) / parts]);
    });
    const at = (part) => road[far.findIndex((metres) => metres >= part * far.at(-1))] ?? road.at(-1);
    plates.push({ text, colour, along: [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map(at) });
  }
  const names = [spot(steps[0].from), spot(steps.at(-1).to)];
  for (const ride of rides.slice(0, -1)) names.push(spot(ride.to, 'Cambio: '));
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const place = (stop) => [stops.x[stop], stops.y[stop]];
  const pins = steps.flatMap(({ from, to }) => [place(from), place(to)]);
  const walks = steps.filter((step) => step.line === undefined).map(({ from, to }) => [place(from), place(to)]);
  return { pieces, hues, plates, calls, trace, ways, pins, walks, stops: names, box: { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) } };
}
