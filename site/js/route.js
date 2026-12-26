// A journey as the map shows it: roads in the colour of each line, its number halfway, a name where you change.
const rgb = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

export function layOut({ steps }, { links, lines, stops }) {
  const pieces = [], hues = [], plates = [], points = [], calls = [], trace = [];
  const spot = (stop, before = '') => ({ x: stops.x[stop], y: stops.y[stop], name: stops.name(stop), text: before + stops.name(stop) });
  const rides = steps.filter((step) => step.line !== undefined);
  for (const step of steps) for (const stop of [step.from, step.to]) points.push([stops.x[stop], stops.y[stop]]);
  for (const { line, links: route } of rides) {
    const [text, colour] = lines[line];
    const road = [], far = [0];
    for (const link of route) {
      pieces.push(link);
      hues.push(rgb(colour));
      calls.push(links.to[link]);
      for (let k = links.first[link]; k < links.first[link + 1]; k++) {
        const point = [links.points[k * 2], links.points[k * 2 + 1]];
        if (road.length) far.push(far.at(-1) + Math.hypot(point[0] - road.at(-1)[0], point[1] - road.at(-1)[1]));
        road.push(point);
      }
    }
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
  return { pieces, hues, plates, calls, trace, stops: names, box: { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) } };
}
