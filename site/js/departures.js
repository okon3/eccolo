// The board of a stop: what the timetable says, corrected by where the buses really are.
const LATE = 45 * 60, EARLY = 8 * 60, UNKNOWN = 30 * 60;

/**
 * Which of the buses due are those that were seen: for each one seen, its place in `due`, or -1. Both in order of
 * time. Buses don't overtake each other, are often late and hardly ever early.
 */
export function pair(due, seen, from = 0, k = 0) {
  if (k === seen.length) return { cost: 0, picks: [] };
  const skip = pair(due, seen, from, k + 1);
  let best = { cost: UNKNOWN + skip.cost, picks: [-1, ...skip.picks] };
  for (let i = from; i < due.length && due[i] <= seen[k] + EARLY; i++) {
    const late = seen[k] - due[i];
    if (late > LATE) continue;
    const rest = pair(due, seen, i + 1, k + 1);
    const cost = (late < 0 ? -3 * late : late) + rest.cost;
    if (cost < best.cost) best = { cost, picks: [i, ...rest.picks] };
  }
  return best;
}

/**
 * One row for each line and terminus, the first to come on top. Each has its `buses`: when they pass, when they were
 * `due`, and whether a satellite sees them.
 * @param next From the router: what is due, by line and terminus.
 * @param seen For a line, what the live service says, or null.
 */
export function departures(next, { now, place, seen }) {
  const lines = new Map();
  for (const { line, towards, times } of next) {
    if (!lines.has(line)) lines.set(line, []);
    for (const due of times) lines.get(line).push({ due, towards: place(towards) });
  }
  const rows = new Map();
  for (const [line, all] of lines) {
    all.sort((a, b) => a.due - b.due);
    const coming = (seen(line) ?? []).filter(({ time }) => time > now - 60);
    const near = all.slice(0, 40);
    const { picks } = pair(near.map(({ due }) => due), coming.map(({ time }) => time));
    const last = Math.max(...picks);
    // The live service lists the next ones in order: what was due before them and isn't there has gone, or won't come.
    const buses = all.flatMap(({ due, towards }, i) => {
      const at = picks.indexOf(i);
      if (at >= 0) return [{ ...coming[at], due, towards }];
      return i > last && due >= now ? [{ time: due, due, towards, satellite: false }] : [];
    });
    for (const { towards, ...bus } of buses) {
      const key = `${line}|${towards}`;
      if (!rows.has(key)) rows.set(key, { line, towards, buses: [] });
      rows.get(key).buses.push(bus);
    }
  }
  for (const { buses } of rows.values()) buses.sort((a, b) => a.time - b.time);
  return [...rows.values()].sort((a, b) => a.buses[0].time - b.buses[0].time);
}
