// Turns the TPER timetables in raw/ into the three files the site loads, and checks them on the way.
//
//   node tools/build-data.mjs
//
// site/data/network.json    stops, lines, calendar, sources
// site/data/timetable.pack  every trip of the season
// site/data/roads.pack      the road between each stop and the next
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Writer } from './bytes.mjs';
import { readTable, unzip } from './files.mjs';
import { readable } from './names.mjs';
import { CITIES, PLACES } from './places.mjs';
import { FAR, cut, placeStops, pointAt, simplify } from './roads.mjs';

const FEEDS = ['gommagtfsbo', 'gommagtfsfe', 'gtfsmex'];

// Piazza Maggiore: every coordinate is in metres east and north of here.
const ORIGIN = { lat: 44.49381, lon: 11.34302 };
const NORTH = 111_130;
const EAST = 111_320 * Math.cos((44.6 * Math.PI) / 180);

// Lines that run only if somebody calls. The others are recognised by their notes, see `booking`.
const ON_CALL = new Set(['gommagtfsbo/432', 'gommagtfsbo/437']);

const problems = [];
const report = [];
const say = (label, value) => report.push([label, value]);
const group = (map, key, make) => map.get(key) ?? map.set(key, make()).get(key);

// ---- Dates ----

const DAY = 86_400_000;
const toDate = (text) => Date.UTC(+text.slice(0, 4), +text.slice(4, 6) - 1, +text.slice(6, 8));
const toText = (date) => new Date(date).toISOString().slice(0, 10);

// ---- Reading ----

const stops = new Map();
const lines = [];
const trips = [];
const services = new Map(); // feed/service -> set of dates
const shapes = new Map();
const span = {};

for (const feed of FEEDS) {
  const files = unzip(readFileSync(`raw/${feed}.zip`));
  const read = (file, columns, visit) => files.has(file) && readTable(files.get(file), columns, visit);
  const key = (id) => `${feed}/${id}`;

  read('stops.txt', ['stop_id', 'stop_name', 'stop_lat', 'stop_lon', 'location_type'], ([id, name, lat, lon, type]) => {
    if (type && type !== '0') return;
    if (!(lat > 43.7 && lat < 45.3 && lon > 10.5 && lon < 12.6)) problems.push(`${feed}: fermata ${id} fuori zona (${lat}, ${lon})`);
    const place = { id, name, x: (lon - ORIGIN.lon) * EAST, y: (lat - ORIGIN.lat) * NORTH, feed, passages: 0 };
    const twin = stops.get(id);
    if (!twin) stops.set(id, place);
    else if (Math.hypot(twin.x - place.x, twin.y - place.y) > 100) problems.push(`Il codice ${id} indica due fermate diverse`);
  });

  const lineAt = new Map();
  read('routes.txt', ['route_id', 'route_short_name', 'route_long_name', 'route_color', 'route_type'], ([id, number, name, color, type]) => {
    lineAt.set(id, lines.length);
    lines.push({ key: key(id), number, name: name.replace(/_/g, ' ').trim(), color: color.toLowerCase(), type: +type, trips: 0 });
  });

  const dates = (service) => group(services, key(service), () => new Set());
  read('calendar.txt', ['service_id', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'start_date', 'end_date'], (row) => {
    const active = dates(row[0]);
    for (let date = toDate(row[8]); date <= toDate(row[9]); date += DAY) if (row[1 + new Date(date).getUTCDay()] === '1') active.add(date);
  });
  read('calendar_dates.txt', ['service_id', 'date', 'exception_type'], ([service, date, type]) => {
    if (type === '1') dates(service).add(toDate(date));
    else dates(service).delete(toDate(date));
  });

  const own = new Map();
  read('trips.txt', ['trip_id', 'route_id', 'service_id', 'shape_id'], ([id, route, service, shape]) => {
    const trip = { feed, line: lineAt.get(route), service: key(service), shape: key(shape), stops: [], arrive: [], depart: [], order: [] };
    own.set(id, trip);
    trips.push(trip);
  });

  const seconds = (text) => {
    const [h, m, s] = text.split(':');
    return +h * 3600 + +m * 60 + +s;
  };
  read('stop_times.txt', ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'], ([id, arrive, depart, stop, order]) => {
    const trip = own.get(id);
    if (!trip || !stops.has(stop)) return problems.push(`${feed}: orario senza corsa o senza fermata (${id}, ${stop})`);
    trip.stops.push(stop);
    trip.arrive.push(seconds(arrive));
    trip.depart.push(seconds(depart));
    trip.order.push(+order);
  });

  read('shapes.txt', ['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence'], ([id, lat, lon, order]) => {
    group(shapes, key(id), () => []).push([(lon - ORIGIN.lon) * EAST, (lat - ORIGIN.lat) * NORTH, +order]);
  });

  // Some trips run only if booked the day before. The notes say which ones, in words.
  const notes = new Map();
  read('notes.txt', ['note_id', 'description'], ([id, text]) => notes.set(id, text));
  read('note_links.txt', ['note_id', 'trip_ids'], ([note, ids]) => {
    const text = notes.get(note) ?? '';
    const booking = /senza prenotazione/i.test(text) ? (/scuola/i.test(text) ? 'free in school days' : 'free') : /necessario prenotare/i.test(text) ? 'needed' : null;
    if (booking) for (const id of ids.split(/[ ,;|]+/)) if (own.has(id)) own.get(id).booking = booking;
  });
}

for (const shape of shapes.values()) shape.sort((a, b) => a[2] - b[2]);

// ---- Checking the timetable ----

let afterMidnight = 0, latest = 0;
for (const trip of trips) {
  for (let i = 0; i < trip.stops.length; i++) {
    if (i && trip.order[i] <= trip.order[i - 1]) problems.push('Fermate di una corsa fuori ordine');
    if (trip.depart[i] < trip.arrive[i] || (i && trip.arrive[i] < trip.depart[i - 1])) problems.push('Una corsa torna indietro nel tempo');
    if (trip.arrive[i] >= 86_400) afterMidnight++;
    latest = Math.max(latest, trip.arrive[i]);
  }
  if (!services.has(trip.service)) problems.push(`Corsa senza calendario: ${trip.service}`);
}
if (problems.length) {
  console.error([...new Set(problems)].slice(0, 20).join('\n'));
  throw new Error(`${problems.length} problemi nei dati TPER: mi fermo qui`);
}

// ---- Calendar ----

for (const feed of FEEDS) {
  let first = Infinity, last = -Infinity;
  for (const [service, dates] of services) if (service.startsWith(`${feed}/`)) for (const date of dates) [first, last] = [Math.min(first, date), Math.max(last, date)];
  span[feed] = { first, last };
}
// Bologna and Ferrara decide the season. The People Mover publishes a few months at a time, always with
// the same timetable for each day of the week: after its last date, the last published week repeats.
const first = Math.max(span.gommagtfsbo.first, span.gommagtfsfe.first);
const last = Math.min(span.gommagtfsbo.last, span.gommagtfsfe.last);
const days = Math.round((last - first) / DAY) + 1;
for (const [service, dates] of services) {
  if (!service.startsWith('gtfsmex/')) continue;
  const known = new Set(dates);
  for (let date = span.gtfsmex.last + DAY; date <= last; date += DAY) {
    const weeks = Math.ceil((date - span.gtfsmex.last) / (7 * DAY));
    if (known.has(date - weeks * 7 * DAY)) dates.add(date);
  }
}

const tripsOf = new Map();
for (const trip of trips) if (trip.feed === 'gommagtfsbo') tripsOf.set(trip.service, (tripsOf.get(trip.service) ?? 0) + 1);
const busy = Array.from({ length: days }, (_, at) => {
  let sum = 0;
  for (const [service, count] of tripsOf) if (services.get(service).has(first + at * DAY)) sum += count;
  return sum;
});
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
const weekday = (at) => new Date(first + at * DAY).getUTCDay();
const usual = {
  week: median(busy.filter((_, at) => weekday(at) % 6)),
  saturday: median(busy.filter((_, at) => weekday(at) === 6)),
  sunday: median(busy.filter((_, at) => weekday(at) === 0)),
};
// S: school day, V: working day without school, A: Saturday, a: Saturday without school, D: Sunday or holiday.
const kinds = busy.map((count, at) => {
  if (weekday(at) === 0 || count < usual.sunday * 1.15) return 'D';
  if (weekday(at) === 6) return count > usual.saturday * 0.95 ? 'A' : 'a';
  return count > usual.week * 0.95 ? 'S' : 'V';
});

// ---- Trips that need a phone call ----

const callLines = new Set(ON_CALL);
for (const trip of trips) if (trip.booking?.startsWith('free')) callLines.add(lines[trip.line].key);
let booked = 0, schoolOnly = 0;
const kept = trips.filter((trip) => {
  if (trip.booking === 'needed' || (callLines.has(lines[trip.line].key) && !trip.booking)) return booked++, false;
  if (trip.booking === 'free in school days') {
    schoolOnly++;
    const name = `${trip.service}/school`;
    if (!services.has(name)) services.set(name, new Set([...services.get(trip.service)].filter((date) => /[SA]/.test(kinds[Math.round((date - first) / DAY)] ?? ''))));
    trip.service = name;
  }
  return trip.stops.length > 1;
});

const calendars = [];
const calendarAt = new Map();
for (const trip of kept) {
  if (!calendarAt.has(trip.service)) {
    const bits = new Uint8Array(Math.ceil(days / 8));
    for (const date of services.get(trip.service)) {
      const at = Math.round((date - first) / DAY);
      if (at >= 0 && at < days) bits[at >> 3] |= 1 << (at & 7);
    }
    const same = calendars.findIndex((other) => other.every((byte, i) => byte === bits[i]));
    calendarAt.set(trip.service, same < 0 ? calendars.push(bits) - 1 : same);
  }
  trip.calendar = calendarAt.get(trip.service);
}
const running = kept.filter((trip) => calendars[trip.calendar].some(Boolean));

// ---- Stops ----

const sample = kinds.indexOf('S'); // An ordinary day, to know how busy each stop is.
for (const trip of running) {
  const today = calendars[trip.calendar][sample >> 3] & (1 << (sample & 7));
  for (const id of trip.stops) {
    stops.get(id).used = true;
    if (today) stops.get(id).passages++;
  }
  lines[trip.line].trips++;
}
const details = new Map();
readTable(readFileSync('raw/fermate.csv'), ['codice', 'ubicazione', 'comune'], ([id, street, town]) => details.set(id, { street, town }), ';');
const served = [...stops.values()].filter((stop) => stop.used);
served.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
served.forEach((stop, i) => {
  stop.at = i;
  stop.name = readable(stop.name);
  stop.street = readable(details.get(stop.id)?.street ?? '');
  stop.town = readable(details.get(stop.id)?.town ?? '');
});
// A few stops are missing from TPER's list: they are in the town of the nearest one that is there.
let guessed = 0;
for (const stop of served) {
  if (stop.town) continue;
  guessed++;
  const near = served.reduce((best, other) => (details.get(other.id)?.town && Math.hypot(other.x - stop.x, other.y - stop.y) < Math.hypot(best.x - stop.x, best.y - stop.y) ? other : best), { x: 1e9, y: 1e9 });
  stop.town = near.town;
}

// ---- Patterns, and the pieces of road ----

const patterns = new Map();
for (const trip of running) {
  const pattern = group(patterns, `${trip.line}|${trip.stops}`, () => ({ line: trip.line, stops: trip.stops.map((id) => stops.get(id).at), shapes: new Map(), profiles: new Map(), trips: 0 }));
  pattern.trips++;
  pattern.shapes.set(trip.shape, (pattern.shapes.get(trip.shape) ?? 0) + 1);
  const start = trip.arrive[0];
  const profile = group(pattern.profiles, `${trip.arrive.map((t) => t - start)}|${trip.depart.map((t) => t - start)}`, () => ({ arrive: trip.arrive.map((t) => t - start), depart: trip.depart.map((t) => t - start), trips: [] }));
  profile.trips.push([start, trip.calendar]);
}

const links = new Map(); // "from>to" -> the road the most trips take
let far = 0, straight = 0;
for (const pattern of patterns.values()) {
  const [shape] = [...pattern.shapes].sort((a, b) => b[1] - a[1])[0];
  const road = (shapes.get(shape) ?? []).filter((point, i, all) => !i || point[0] !== all[i - 1][0] || point[1] !== all[i - 1][1]);
  const where = pattern.stops.map((at) => [served[at].x, served[at].y]);
  const places = road.length > 1 ? placeStops(road, where) : null;
  for (let i = 1; i < pattern.stops.length; i++) {
    const link = group(links, `${pattern.stops[i - 1]}>${pattern.stops[i]}`, () => ({ from: pattern.stops[i - 1], to: pattern.stops[i], trips: 0 }));
    const close = places && [i - 1, i].every((k) => Math.hypot(pointAt(road, places[k])[0] - where[k][0], pointAt(road, places[k])[1] - where[k][1]) < FAR);
    if (!close) far++;
    if (link.points && pattern.trips <= link.trips) continue;
    if (!close && link.points) continue;
    link.points = close ? cut(road, places[i - 1], places[i]) : [where[i - 1], where[i]];
    link.straight = !close;
    link.trips = close ? pattern.trips : 0;
  }
}
const linkList = [...links.values()].sort((a, b) => a.from - b.from || a.to - b.to);
linkList.forEach((link, i) => {
  link.at = i;
  if (link.straight) straight++;
});

// ---- Writing ----

const roads = new Writer();
roads.unsigned(linkList.length);
let previous = 0, corners = 0;
for (const link of linkList) {
  const points = simplify(link.points, 5).map(([x, y]) => [Math.round(x), Math.round(y)]).filter((p, i, all) => !i || i === all.length - 1 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
  corners += points.length;
  roads.unsigned(link.from - previous);
  roads.unsigned(link.to);
  roads.unsigned(points.length);
  let [x, y] = [Math.round(served[link.from].x), Math.round(served[link.from].y)];
  for (const [px, py] of points) {
    roads.signed(px - x);
    roads.signed(py - y);
    [x, y] = [px, py];
  }
  previous = link.from;
}

const table = new Writer();
table.unsigned(days);
table.unsigned(calendars.length);
for (const bits of calendars) table.raw(bits);
table.unsigned(patterns.size);
let profileCount = 0;
for (const pattern of patterns.values()) {
  table.unsigned(pattern.line);
  table.unsigned(pattern.stops.length);
  for (let i = 1; i < pattern.stops.length; i++) table.unsigned(links.get(`${pattern.stops[i - 1]}>${pattern.stops[i]}`).at);
  table.unsigned(pattern.profiles.size);
  for (const { arrive, depart, trips: own } of pattern.profiles.values()) {
    profileCount++;
    // How long the bus waits at each stop is almost always zero, so it only costs one bit.
    for (let i = 0; i < arrive.length; i++) {
      const waits = depart[i] - arrive[i];
      table.unsigned((i ? arrive[i] - depart[i - 1] : 0) * 2 + (waits ? 1 : 0));
      if (waits) table.unsigned(waits);
    }
    own.sort((a, b) => a[0] - b[0]);
    table.unsigned(own.length);
    let clock = 0;
    for (const [start, calendar] of own) {
      table.unsigned(start - clock);
      table.unsigned(calendar);
      clock = start;
    }
  }
}

const list = [];
const listed = new Map();
const word = (text) => listed.get(text) ?? (listed.set(text, list.length), list.push(text) - 1);

// The names on the map. Tier 0: the two cities. 1: every other town, at its busiest stop. 2: places inside the cities.
const labels = [];
const towns = new Map();
for (const stop of served) {
  const top = towns.get(stop.town);
  if (!top || stop.passages > top.passages) towns.set(stop.town, stop);
}
for (const [town, stop] of towns) if (town && town !== 'Bologna' && town !== 'Ferrara') labels.push({ stop: stop.at, text: town, weight: stop.passages, tier: 1 });
for (const [list, tier] of [[CITIES, 0], [PLACES, 2]]) {
  for (const [text, name, town] of list) {
    const match = served.filter((stop) => stop.name === name && stop.town === town).sort((a, b) => b.passages - a.passages)[0];
    if (!match) say('Luogo non trovato', `${name} (${town})`);
    else labels.push({ stop: match.at, text, weight: match.passages, tier });
  }
}
labels.sort((a, b) => a.tier - b.tier || b.weight - a.weight);

const source = JSON.parse(readFileSync('raw/sources.json', 'utf8'));
const network = {
  downloaded: source.downloaded,
  versions: Object.fromEntries(source.sources.map(({ name, version }) => [name, version])),
  first: toText(first),
  kinds: kinds.join(''),
  peopleMoverUntil: toText(span.gtfsmex.last),
  booked,
  words: list,
  stops: {
    code: served.map((s) => s.id),
    name: served.map((s) => word(s.name)),
    street: served.map((s) => word(s.street)),
    town: served.map((s) => word(s.town)),
    x: served.map((s) => Math.round(s.x)),
    y: served.map((s) => Math.round(s.y)),
    passages: served.map((s) => s.passages),
  },
  lines: lines.map((line) => [line.number, line.color, line.name, line.type]),
  labels: labels.map(({ stop, text, tier }) => [stop, text, tier]),
};

mkdirSync('site/data', { recursive: true });
const write = (file, body) => {
  writeFileSync(`site/data/${file}`, body);
  return `${(body.length / 1000).toFixed(0)} kB`;
};
const json = JSON.stringify(network);
write('network.json', json);

say('Validità', `${toText(first)} / ${toText(last)} (${days} giorni)`);
say('Bologna', `${toText(span.gommagtfsbo.first)} / ${toText(span.gommagtfsbo.last)}`);
say('Ferrara', `${toText(span.gommagtfsfe.first)} / ${toText(span.gommagtfsfe.last)}`);
say('People Mover', `${toText(span.gtfsmex.first)} / ${toText(span.gtfsmex.last)}, poi si ripete l'ultima settimana`);
say('Giorni', Object.entries(kinds.reduce((sum, k) => ({ ...sum, [k]: (sum[k] ?? 0) + 1 }), {})).map(([k, n]) => `${k}:${n}`).join(' '));
say('Fermate servite', `${served.length} (${guessed} senza comune nell'elenco TPER)`);
say('Linee con corse', lines.filter((line) => line.trips).length);
say('Corse', `${running.length} su ${trips.length}`);
say('Corse escluse, su prenotazione', `${booked} (linee ${[...callLines].map((k) => k.split('/')[1]).join(', ')} e altre segnate in nota)`);
say('Corse senza date nel periodo', kept.length - running.length);
say('Corse solo nei giorni di scuola senza prenotazione', schoolOnly);
say('Passaggi dopo mezzanotte', `${afterMidnight}, l'ultimo alle ${Math.floor(latest / 3600)}:${String(Math.floor(latest / 60) % 60).padStart(2, '0')}`);
say('Percorsi / profili orari / calendari', `${patterns.size} / ${profileCount} / ${calendars.length}`);
say('Tratti tra due fermate', `${linkList.length}, ${corners} vertici, ${straight} in linea retta (strada non trovata)`);
say('Tratti di percorso con fermata lontana dalla strada', far);
say('network.json', `${(json.length / 1000).toFixed(0)} kB (${(gzipSync(json).length / 1000).toFixed(0)} compressi)`);
say('timetable.pack', write('timetable.pack', gzipSync(table.finish(), { level: 9 })));
say('roads.pack', write('roads.pack', gzipSync(roads.finish(), { level: 9 })));
for (const [label, value] of report) console.log(`${label}: ${value}`);
