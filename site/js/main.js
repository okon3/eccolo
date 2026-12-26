import { load } from './bytes.js';
import { makeCamera } from './camera.js';
import { departures } from './departures.js';
import { makeFilm } from './film.js';
import { fillFacts } from './facts.js';
import { addDays, clock, dayName, minutes as inMinutes, number, toISO } from './format.js';
import { makeHere } from './here.js';
import { makeLive } from './live.js';
import { makeNames } from './names.js';
import { makeOracle } from './oracle.js';
import { MARK, makePainter } from './painter.js';
import { readRoads } from './roads.js';
import { layOut } from './route.js';
import { makeSearch } from './search.js';
import { css, isNight, palette, sunHeight } from './sky.js';
import { METRES_A_MINUTE, makeStage } from './stage.js';
import { BEGINS, ENDS, makeStrip } from './strip.js';
import { makeText } from './text.js';

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const $ = (selector) => document.querySelector(selector);
const NEVER = 1e6; // Minutes to a stop you can't reach. Shaders don't like infinity.
const STEPS = [10, 20, 30, 45, 60, 90];
const still = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = $('#map');

/** Something went wrong before there was a map: say what, where the sentence would be. */
function giveUp(title, hint) {
  $('#say h1').textContent = title;
  $('#hint').textContent = hint;
  for (const part of ['header', 'footer']) $(part).hidden = true;
}

// ---- Data ----

let network, roads;
try {
  [network, roads] = await Promise.all([
    fetch('data/network.json').then((response) => (response.ok ? response.json() : Promise.reject(new Error(response.status)))),
    load('data/roads.pack'),
  ]);
} catch (error) {
  giveUp('Non riesco a caricare le fermate.', 'Controlla la connessione e ricarica la pagina.');
  throw error;
}
const word = (at) => network.words[at];
const stops = {
  count: network.stops.x.length,
  x: Float32Array.from(network.stops.x),
  y: Float32Array.from(network.stops.y),
  code: network.stops.code,
  passages: network.stops.passages,
  name: (i) => word(network.stops.name[i]),
  street: (i) => word(network.stops.street[i]),
  town: (i) => word(network.stops.town[i]),
};
const COUNT = stops.count;
const byCode = new Map(stops.code.map((code, i) => [code, i]));
const links = readRoads(roads)(stops.x, stops.y);
const weight = Float32Array.from(stops.passages, (n) => clamp((n + 2) ** 0.3 / 4, 0.36, 2.2));
const firstDay = new Date(`${network.first}T00:00:00Z`);
const dateOf = (day) => addDays(firstDay, day);
const lastDay = network.kinds.length - 1;

const painter = makePainter(canvas, { stops, links, weight });
if (!painter) {
  giveUp('Per disegnare la mappa serve WebGL 2.', 'Questo browser non ce l’ha o l’ha spento. Prova con una versione recente di Chrome, Firefox, Safari o Edge.');
  throw new Error('WebGL 2 non disponibile');
}
const stage = makeStage(stops, painter.places);
const film = makeFilm(links, painter.times);
const oracle = makeOracle();
const opened = oracle.ask('open', { links: { count: links.count, from: links.from, to: links.to }, x: stops.x, y: stops.y });
opened.catch(() => giveUp('Non riesco a caricare gli orari.', 'Controlla la connessione e ricarica la pagina.'));
painter.times.fill(NEVER);
painter.minutes.fill(NEVER);
const lightQuestion = oracle.follow(), routeQuestion = oracle.follow(), signQuestion = oracle.follow(), tripQuestion = oracle.follow();

// ---- State ----

const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'medium' });
/** The day and the hour in Bologna right now. Before four in the morning it is still the night of the day before. */
function present() {
  const [date, hour] = wall.format(Date.now()).split(' ');
  const [h, m, s] = hour.split(':').map(Number);
  const night = h < 4 ? 1 : 0;
  return { day: Math.round((Date.parse(date) - firstDay) / 86_400_000) - night, time: h * 3600 + m * 60 + s + night * 86_400 };
}
/** An hour on the clock, in the day that ends at four in the morning. */
const inDay = (h, m) => (h * 60 + m) * 60 + (h < 4 ? 86_400 : 0);
/** Whether the timetables we have say anything about today. */
const covered = () => present().day >= 0 && present().day <= lastDay;
const today = () => clamp(present().day, 0, lastDay);
/** The next date of a kind, or the last one there was. */
const nextOf = (kinds, from = today()) => {
  for (let day = from; day <= lastDay; day++) if (kinds.includes(network.kinds[day])) return day;
  for (let day = from; day >= 0; day--) if (kinds.includes(network.kinds[day])) return day;
  return from;
};
const state = {
  mode: 'arrivo',
  stop: byCode.get('100') ?? 0, // Piazza Maggiore, until you choose yours.
  others: [], // Who else is coming, in the view for meeting.
  day: 0,
  time: 0,
  live: true, // The hour is the one on the wall, and moves with it. On the way home, it is one that makes sense from now.
  limit: 45,
  pinned: false,
  placed: false, // The stop is the one closest to you, not one you chose.
  goal: -1, // Where you are going, in the first view.
  exact: false, // That very pole, touched on the map. Otherwise any with its name will do.
  target: -1, // The stop under the mouse, or tapped.
  hovered: -1,
};
/** When to be home, until you say it: at the end of an hour, with at least another one to get there. */
const evening = () => {
  const { day, time } = present();
  return { day, time: Math.min(ENDS - 60, (Math.ceil(time / 3600) + 1) * 3600) };
};
// The film of the day has an hour of its own, and so has the way home, where it is the hour you arrive. The other views share theirs.
const hours = { giornata: { time: still.matches ? 8 * 3600 : BEGINS + 1800, live: false }, casa: {}, partenza: {} };
const hourOf = (mode) => (mode in hours ? mode : 'partenza');

function readAddress() {
  const said = new URLSearchParams(location.hash.slice(1));
  const mode = said.get('vista');
  if (document.querySelector(`[data-mode="${CSS.escape(mode ?? '')}"]`)) state.mode = mode;
  if (byCode.has(said.get('fermata'))) {
    state.stop = byCode.get(said.get('fermata'));
    state.pinned = true;
  }
  const goal = byCode.get(said.get('a')) ?? -1;
  if (!state.pinned || goal !== state.stop) Object.assign(state, { goal, exact: said.get('palo') === 'esatto' });
  state.others = (said.get('con') ?? '').split(',').filter((code) => byCode.has(code)).map((code) => byCode.get(code)).slice(0, 4);
  const day = Math.round((Date.parse(said.get('giorno')) - firstDay) / 86_400_000);
  const dated = day >= 0 && day <= lastDay;
  const [h, m] = (said.get('ora') ?? '').split(':').map(Number);
  const timed = h >= 0 && h < 24 && m >= 0 && m < 60;
  state.day = dated ? day : covered() ? today() : nextOf('S');
  const live = !dated && covered();
  hours.partenza = { time: present().time, live };
  hours.casa = { time: evening().time, live };
  if (timed) hours[hourOf(state.mode)] = { time: inDay(h, m), live: false };
  Object.assign(state, hours[hourOf(state.mode)]);
  if (STEPS.includes(Number(said.get('entro')))) state.limit = Number(said.get('entro'));
}
readAddress();

/** What you see, as a link. It says only what you chose: the rest is as the page opens by itself. */
function link({ near = true } = {}) {
  const { mode, stop, goal, others } = state, parts = [];
  if (mode !== 'arrivo') parts.push(['vista', mode]);
  if (mode === 'arrivo' ? state.pinned && (near || !state.placed) : mode !== 'giornata') parts.push(['fermata', stops.code[stop]]);
  if (mode === 'arrivo' && goal >= 0) parts.push(['a', stops.code[goal]], ...(state.exact ? [['palo', 'esatto']] : []));
  if (mode === 'incontro' && others.length) parts.push(['con', others.map((one) => stops.code[one]).join(',')]);
  if (!state.live) parts.push(['giorno', toISO(dateOf(state.day))], ['ora', clock(state.time)]); // Otherwise: whenever you open it.
  if ((mode === 'arrivo' || mode === 'tempo') && state.limit !== 45) parts.push(['entro', state.limit]);
  return location.origin + location.pathname + (parts.length ? `#${parts.map((part) => part.join('=')).join('&')}` : '');
}
// Nothing you do ends up in the address: loaded again, the page starts afresh. The link it was opened with stays there
// for as long as it is what you see. The stop closest to you doesn't count: it is not you who chose it.
const brought = link({ near: false });
function clearAddress() {
  if (location.hash && link({ near: false }) !== brought) history.replaceState(null, '', location.pathname);
}

/** On a phone, to whoever you want; elsewhere it is copied. */
async function share() {
  const url = link();
  if (touch.matches && navigator.share) return navigator.share({ title: document.title, url }).catch(() => {}); // You changed your mind.
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    return prompt('Copia il link', url); // The browser doesn't let us.
  }
  const button = $('#share'), says = button.querySelector('[role=status]');
  button.dataset.done = '';
  says.textContent = 'Link copiato';
  clearTimeout(share.timer);
  share.timer = setTimeout(() => {
    delete button.dataset.done;
    says.textContent = '';
  }, 2500);
}
$('#share').addEventListener('click', share);

// ---- Light ----

const light = {
  clock: 0, // Minutes the light has travelled.
  before: 0,
  clockBefore: 0,
  minutes: new Float32Array(COUNT).fill(NEVER),
  sorted: new Float32Array(0),
  longest: 0,
  result: null,
};

/** New minutes for every stop. `restart`: the light sets off again from the stop, and what was lit before fades. */
function shine({ minutes, enter, leave }, restart) {
  const { places: _, times, minutes: dots } = painter;
  if (restart) {
    light.clockBefore = light.clock;
    light.before = 1;
  }
  let reached = 0;
  for (let i = 0; i < COUNT; i++) {
    const value = minutes[i] < NEVER ? minutes[i] : NEVER;
    dots[i * 2 + 1] = restart ? dots[i * 2] : NEVER;
    dots[i * 2] = light.minutes[i] = value;
    if (value < NEVER) reached++;
  }
  for (let i = 0, o = 0; i < links.count; i++, o += 4) {
    times[o + 2] = restart ? times[o] : NEVER;
    times[o + 3] = restart ? times[o + 1] : NEVER;
    times[o] = enter[i] < NEVER ? enter[i] : NEVER;
    times[o + 1] = leave[i] < NEVER ? leave[i] : NEVER;
  }
  light.sorted = light.minutes.slice().sort().subarray(0, reached);
  light.longest = reached ? light.sorted[reached - 1] : 0;
  if (restart) light.clock = still.matches ? 1e5 : 0; // Otherwise it goes on from where it is.
  if (still.matches) light.before = 0;
  painter.changed('minutes');
  painter.changed('times');
  awake = true;
}
/** How many stops within so many minutes. */
function within(limit) {
  let low = 0, high = light.sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (light.sorted[middle] <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

const pulse = { frames: 0, busy: 0, answers: [] }; // How well it runs.

// ---- Questions ----

const sources = () => [state.stop, ...state.others];

/** Works out the light for the current state. `restart` when the stop has changed, not when time is passing. */
function compute(restart, ripple = restart) {
  const { mode, stop, day, time } = state;
  const asked = performance.now();
  if (mode === 'giornata') return;
  if (mode === 'arrivo' || mode === 'tempo') {
    lightQuestion.ask('reach', { day, stop, time }, (result) => {
      light.result = { ...result, stop };
      shine(result, restart);
      if (pulse.answers.length < 5000) pulse.answers.push(performance.now() - asked);
      if (state.mode === 'tempo') stage.time(stop, light.minutes, ripple);
      write();
    }, !restart);
    plan(restart);
  } else if (mode === 'incontro') {
    lightQuestion.ask('meet', { day, stops: sources(), time }, (result) => {
      light.result = { ...result, sources: sources() };
      shine(result, restart);
      write();
      route();
      if (restart) measureWords(true);
    }, !restart);
  } else {
    // Time runs backwards: from home, to when you have to leave everywhere else.
    lightQuestion.ask('home', { day, stop, time }, (result) => {
      light.result = { ...result, stop, time };
      shine(result, restart);
      write();
      route();
    }, !restart);
    return;
  }
  route();
}

/** The first view, once you have said where you leave from: the next buses there, or how to get where you are going. */
const trip = {
  calls: null, // The day of the stop.
  ways: [], // The next journeys, and which is on show.
  open: 0,
  picked: false, // Chosen, not just the first one.
  from: -1,
  to: -1,
  boards: new Map(), // The day of the stops where these journeys get on a bus.
  delays: new Map(), // When the satellites last said that a bus would pass: once it has gone they forget it, who is on board doesn't.
  hover: null, // How to get to the stop under the mouse.
  framed: null, // Where the camera went to show it.
  reveal: false, // The stop you leave from may have ended up under the words.
  frame: false, // The map has to show the whole journey, as soon as the page knows how much room there is.
};
const near = (a, b) => Math.hypot(stops.x[a] - stops.x[b], stops.y[a] - stops.y[b]);
/** The other poles of the same place: across the road, or round the corner. */
const twins = (stop) => [...Array(COUNT).keys()].filter((i) => i !== stop && network.stops.name[i] === network.stops.name[stop] && near(i, stop) < 300);
const LATE = 1800, LATE_WAY = 1200; // A bus may still come half an hour after its time. How to go with it, only up to twenty minutes.
let planned = 0;

function plan(fresh = true) {
  const { mode, stop, goal, day, time, pinned } = state;
  if (mode !== 'arrivo' || !pinned) return tripQuestion.cancel();
  if (goal < 0) {
    if (playing && performance.now() - planned < 120) return;
    planned = performance.now();
    tripQuestion.ask('calls', { day, stop, time, late: LATE }, (result) => {
      trip.calls = { ...result, stop };
      write();
    }, !fresh);
    return;
  }
  const there = state.exact ? [goal] : [goal, ...twins(goal)];
  if (playing && performance.now() - planned < 250) return; // While the day plays, the map comes first.
  planned = performance.now();
  tripQuestion.ask('ways', { day, from: stop, to: there.includes(stop) ? [goal] : there, time, many: 5, late: following() ? LATE_WAY : 0 }, (result) => settle(result, stop, goal), !fresh);
}
const onFoot = (way) => way.steps.every(({ line }) => line === undefined);
/** New journeys. The one on show stays there, also after it has left: you may be on it, and need to know where to get off. */
function settle({ ways }, from, to) {
  const before = trip.from === from && trip.to === to ? trip.ways[trip.open] : null;
  const list = ways.map((way) => ({ ...way, steps: way.steps.map((step) => (step.line === undefined ? step : { ...step, calls: step.links.length, towards: placeName(step.towards) })) }));
  let open = -1;
  if (before && (trip.picked || state.live)) {
    const walk = onFoot(before); // Whoever walks sets off when they want: it is never gone.
    open = list.findIndex((way) => (walk ? onFoot(way) : way.day === before.day && way.leaves === before.leaves && way.arrives === before.arrives));
    if (open < 0 && !walk && state.live && before.day === state.day && before.leaves <= state.time && before.arrives > state.time) open = list.unshift(before) && 0;
  }
  // The buses that should have gone are here in case one is late: until somebody sees it, the first is another.
  if (open < 0) open = list.findIndex(({ day, leaves }) => day > state.day || leaves >= state.time);
  if (!before) trip.frame = true;
  Object.assign(trip, { ways: list, from, to, open, picked: trip.picked && Boolean(before) });
  for (const stop of new Set(list.map((way) => way.steps.find((step) => step.line !== undefined)?.from))) if (stop !== undefined) readBoard(stop);
  pick(open, trip.picked);
}
/** What is due at a stop where one of these journeys gets on, to tell which bus is the one that was seen. */
function readBoard(stop) {
  if (state.live) oracle.ask('calls', { day: state.day, stop, time: state.time, late: LATE }).then(({ next }) => trip.boards.set(stop, next));
}
/** Puts one of the journeys on the map. */
function pick(i, picked = true) {
  const way = trip.ways[i];
  const same = shown && way && shown.key === `${way.day} ${way.leaves} ${way.arrives}`;
  if (i !== trip.open) trip.frame = true;
  Object.assign(trip, { open: i, picked });
  for (const { line, from } of way?.steps ?? []) if (line !== undefined && !trip.boards.has(from)) readBoard(from);
  if (!same) show(way ? [way] : null, trip.to);
  else write();
  measureWords();
}
/** `exact`: that very pole. Otherwise the one across the road is as good, if you get there first. */
function setGoal(stop, exact = false) {
  if (stop === state.stop && state.pinned) return;
  Object.assign(state, { goal: stop, exact, target: -1 });
  Object.assign(trip, { ways: [], from: -1, to: -1, picked: false, hover: null, reveal: stop < 0 });
  notice = '';
  routeQuestion.cancel();
  show(null);
  plan();
  write();
}
function swapEnds() {
  const { stop, goal } = state;
  Object.assign(state, { goal: stop, exact: false }); // On the way back the bus stops across the road.
  choose(goal);
}
/** The pole where the journey on show ends. */
const arrival = () => (state.goal >= 0 && shown?.to === state.goal ? shown.journeys[0].steps.at(-1).to : state.goal);

/** The journey to the stop you point at. */
let shown = null;
function route() {
  const { mode, stop, day, time, target } = state;
  const clear = () => {
    routeQuestion.cancel();
    show(null);
  };
  if (mode === 'giornata') return clear();
  if (mode === 'arrivo') {
    if (state.goal >= 0) return; // On show there is the journey to where you are going.
    if (!state.pinned || target < 0 || target === stop) {
      trip.hover = null;
      return clear();
    }
    routeQuestion.ask('ways', { day, from: stop, to: [target], time, many: 1, days: 0 }, ({ ways: [way] }) => {
      trip.hover = { to: target, way };
      show(way && [way], target);
    });
    return;
  }
  if (mode === 'incontro') {
    const to = target >= 0 ? target : light.result?.best ?? -1;
    if (to < 0 || !state.others.length || !light.result?.each) return clear();
    const from = sources();
    Promise.all(from.map((one) => oracle.ask('journey', { day, from: one, to, time }))).then((answers) => {
      if (state.mode !== 'incontro' || from.join() !== sources().join() || to !== (state.target >= 0 ? state.target : light.result?.best)) return;
      show(answers.map(({ journey }) => journey), to);
    });
    return;
  }
  if (target < 0 || target === stop) return clear();
  if (mode === 'casa') {
    const latest = light.result?.latest?.[target] ?? -1;
    if (latest < 0) return clear();
    routeQuestion.ask('last', { day, from: target, home: stop, latest, time: light.result.time }, ({ journey }) => show(journey && [journey], target));
  } else {
    routeQuestion.ask('journey', { day, from: stop, to: target, time }, ({ journey }) => show(journey && [journey], target));
  }
}
function show(journeys, to) {
  const list = journeys?.filter(Boolean) ?? [];
  if (!list.length && !shown) return write();
  const laid = state.mode === 'arrivo' && list.length ? layOut(list[0], { links, lines: network.lines, stops }) : null;
  shown = list.length ? { journeys, to, laid, key: `${list[0].day} ${list[0].leaves} ${list[0].arrives}` } : null;
  if (laid) painter.path(laid.pieces, laid.hues);
  else painter.path(list.flatMap((journey) => journey.steps.flatMap((step) => step.links ?? [])));
  write();
  awake = true;
}

// ---- Words ----

const text = makeText({
  stops,
  lines: network.lines,
  act: {
    find: (button) => openFind(button, false),
    goal: (button) => openFind(button, true),
    when: (button) => openPanel($('#when'), button),
    hour: (button) => openPanel($('#hour'), button),
    long: (button) => openPanel($('#long'), button),
    remove: (stop) => toggle(stop),
    noStart: () => freeStart(),
    noGoal: () => setGoal(-1),
  },
});
const touch = matchMedia('(hover: none)');
const HINTS = {
  arrivo: (s) =>
    touch.matches
      ? !s.pinned ? 'Tocca la tua fermata sulla mappa.' : s.goal < 0 ? 'Tocca sulla mappa dove vuoi andare.' : ''
      : !s.pinned ? 'Passa su una fermata per vedere dove arrivi da lì, cliccala per partire.' : s.goal < 0 ? 'Clicca sulla mappa dove vuoi andare. Per cambiare partenza toglila con la ×.' : '',
  tempo: () => (touch.matches ? 'Tocca una fermata per vedere come ci arrivi.' : 'Clicca una fermata per metterla al centro. Fai scorrere la giornata e guarda la città respirare.'),
  incontro: (s) => (s.others.length ? (touch.matches ? 'Tocca per aggiungere qualcuno, fino a cinque.' : 'Clicca per aggiungere qualcuno, fino a cinque. Passa su una fermata per vedere quanto ci mette ciascuno.') : `${touch.matches ? 'Tocca' : 'Clicca'} sulla mappa la fermata da cui parte.`),
  casa: () => `${touch.matches ? 'Tocca' : 'Passa su'} una fermata per vedere l’ultimo autobus che ti porta a casa in tempo. L’ora si cambia nella frase o sulla striscia in basso.`,
  giornata: () => '',
};

let notice = ''; // Something to say once, in the place of the advice.

/** Today's date in Bologna, at midnight. After midnight a day of buses is already on the next date. */
const realDate = () => Date.parse(wall.format(Date.now()).split(' ')[0]);
const dateAt = (day, time) => +dateOf(day + (time >= 86_400 ? 1 : 0));
const nearName = (date) => ({ 0: 'oggi', 1: 'domani' })[Math.round((date - realDate()) / 86_400_000)] ?? '';
const weekday = new Intl.DateTimeFormat('it-IT', { weekday: 'long', timeZone: 'UTC' }), monthDay = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** "alle 9:12", "domani alle 5:40", "lunedì alle 7:14", "il 7 gennaio alle 7:14": seen from the hour on the page. */
function when(day, time) {
  const date = dateAt(day, time), days = Math.round((date - dateAt(state.day, state.time)) / 86_400_000);
  return `${days < 1 ? '' : `${nearName(date) || (days < 7 ? weekday.format(date) : `il ${monthDay.format(date)}`)} `}alle ${clock(time)}`;
}
/** The name of a terminus, with the town if it is another one and the name doesn't say it already. */
function placeName(stop) {
  const town = stops.town(stop), name = stops.name(stop);
  const said = town.split(' ').some((part) => part.length > 4 && name.includes(part));
  return town && town !== 'Bologna' && town !== stops.town(state.stop) && !said ? `${name}, ${town}` : name;
}

/** Whether what happens now matters: the hour on the page is the present one. */
const following = () => state.live && covered();
const live = makeLive(() => write());
const inTime = (bus) => ({ ...bus, time: inDay(bus.h, bus.m) });
/** What the satellites say of a line at a stop. The service knows the line without the letter of its variants. */
const seenAt = (stop) => (line) => (following() ? live.buses(stops.code[stop], network.lines[line][0])?.map(inTime) : null);
const boardOf = (stop, next) => departures(next, { now: following() ? present().time : state.time, place: placeName, seen: seenAt(stop) });
/** Asks for the buses on the page that are about to come. */
function askLive() {
  if (!following() || document.hidden || state.mode !== 'arrivo' || !state.pinned) return;
  const { time } = present(), soon = (due) => due < time + 3600 && due > time - LATE;
  let wanted = [];
  if (state.goal < 0) {
    if (trip.calls?.stop !== state.stop) return;
    wanted = trip.calls.next.filter(({ times }) => times.some(soon)).sort((a, b) => a.times.find(soon) - b.times.find(soon)).map(({ line }) => [state.stop, line]);
  } else {
    const rides = trip.ways.filter((way) => way.day === state.day).map((way) => way.steps.filter((step) => step.line !== undefined && soon(step.leaves)));
    wanted = [...(rides[trip.open] ?? []), ...rides.flatMap((all) => all.slice(0, 1))].map((ride) => [ride.from, ride.line]);
  }
  const unique = new Map(wanted.map(([stop, line]) => [[stops.code[stop], network.lines[line][0]].join(), null]));
  live.want([...unique.keys()].slice(0, 8).map((key) => key.split(',')).filter(([stop, line]) => /^\d+$/.test(stop) && /^[A-Z0-9]{1,4}$/.test(line)));
}

/** The first view: what passes here. */
function writeBoard() {
  const { calls } = trip;
  if (calls?.stop !== state.stop) return false;
  const now = following() ? present().time : null, from = now ?? state.time;
  const rows = boardOf(state.stop, calls.next);
  const count = Math.max(3, rows.filter(({ buses }) => buses[0].time < from + 3600).length);
  const showing = new Set(rows.map(({ line }) => line)), today = nearName(dateAt(state.day, state.time)) === 'oggi';
  const back = (it) => (it ? `torna ${when(it.day, it.time)}` : 'non torna, almeno in questo orario');
  return text.board({
    soon: rows.slice(0, count),
    later: rows.slice(count),
    over: calls.over.filter(({ line }) => !showing.has(line)).map(({ line, last, back: next }) => ({ line, text: `Ultima alle ${clock(last)}, ${back(next)}` })),
    absent: calls.absent.map(({ line, back: next }) => ({ line, text: back(next).replace(/^t/, 'T') })),
    now,
    live: rows.some(({ buses: [first] }) => first.satellite),
    titles: {
      soon: now === null ? `Prossimi autobus dalle ${clock(state.time)}` : 'Prossimi autobus',
      none: calls.over.length ? 'Da qui non passa più niente fino a domattina.' : today ? 'Oggi da qui non passa nessun autobus.' : 'In questa data da qui non passa nessun autobus.',
      later: 'Più tardi',
      over: today ? 'Per oggi hanno finito' : 'Hanno finito',
      absent: today ? 'Oggi non passano' : 'In questa data non passano',
    },
  });
}

/** The first view: how to get there. */
function writeWays() {
  if (trip.from !== state.stop || trip.to !== state.goal) return false;
  if (!trip.ways.length) return text.nothing(`Da qui a ${stops.name(state.goal)} non c’è un percorso in autobus, né oggi né nei prossimi sette giorni.`);
  const now = following() ? present().time : null;
  const boards = new Map();
  const ways = trip.ways.map((way, i) => ({
    ...way,
    i,
    steps: way.steps.map(({ links: _, ...rest }, at) => {
      const step = { ...rest };
      const first = way.steps.findIndex(({ line }) => line !== undefined) === at;
      if (step.line === undefined || now === null || way.day !== state.day || !(first || i === trip.open)) return step;
      if (!boards.has(step.from)) boards.set(step.from, trip.boards.has(step.from) ? boardOf(step.from, trip.boards.get(step.from)) : []);
      const buses = boards.get(step.from).filter(({ line }) => line === step.line).flatMap((row) => row.buses);
      const bus = buses.find(({ due }) => due === step.leaves);
      const key = `${way.day} ${step.from} ${step.line} ${step.leaves}`;
      if (bus?.satellite) {
        trip.delays.set(key, bus.time);
        return { ...step, bus };
      }
      if (trip.delays.get(key) < now) return { ...step, bus: { time: trip.delays.get(key), due: step.leaves, satellite: false } };
      if (!bus && buses.some(({ satellite }) => satellite)) step.lost = true; // Others of the same line are seen, this one is not.
      return step;
    }),
  }));
  for (const way of ways) {
    // A late bus gets there late, and so does who walks from there. Who walks to an early one has to set off early.
    way.key = `${way.day} ${way.leaves}`;
    const ride = way.steps.find(({ line }) => line !== undefined);
    const by = way.leaves + (ride?.bus ? ride.bus.time - ride.leaves : 0); // When you have to set off to be on it.
    way.gone = Boolean(ride) && now !== null && way.day === state.day && Math.floor(by / 60) < Math.floor(now / 60);
    const shift = ({ bus, leaves }) => (bus ? bus.time - leaves : 0);
    const [start] = way.steps;
    let late = start.line === undefined && way.steps[1] ? Math.min(0, shift(way.steps[1])) : 0;
    for (const step of way.steps) {
      if (step.line !== undefined) late = shift(step);
      step.leaves += late;
      step.arrives += late;
    }
    way.leaves = start.leaves;
    way.arrives = way.steps.at(-1).arrives;
  }
  // Its first bus is not coming, or a late one comes sooner: unless you chose this journey, there is a better answer.
  for (const one of ways) one.lost = Boolean(!one.gone && one.steps.find(({ line }) => line !== undefined)?.lost);
  const best = ways.findIndex((one) => !one.lost && !one.gone);
  const way = ways[trip.open]?.gone && ways[trip.open].arrives <= now ? null : ways[trip.open]; // You are there.
  if (best >= 0 && best !== trip.open && (!way || (!trip.picked && !way.gone))) {
    pick(best, false);
    return true;
  }
  if (!way) return text.nothing(`Oggi da qui a ${stops.name(state.goal)} non parte più niente.`);
  const rides = way.steps.filter(({ line }) => line !== undefined);
  const number_ = ({ line }) => network.lines[line][0];
  // Late on the first bus, on time for the second?
  const missed = rides.find((ride, i) => i && way.steps[way.steps.indexOf(ride) - 1].arrives > ride.leaves);
  const lost = rides.find((ride) => ride.lost && !(way.gone && ride === rides[0]));
  const note = missed
    ? `Con questo ritardo rischi di perdere il ${number_(missed)} a ${stops.name(missed.from)}.`
    : lost
      ? `Il ${number_(lost)} delle ${clock(lost.leaves)} non risulta in arrivo: forse è già passato, o non passa.`
      : rides[0]?.bus && !way.gone && way.leaves < now - 60 && rides[0].bus.time < rides[0].bus.due ? `Il ${number_(rides[0])} è in anticipo: a piedi rischi di non arrivare in tempo.` : '';
  return text.ways({
    title: headline(way, rides, now),
    note,
    ways: ways.filter((one) => one === way || !one.gone),
    open: trip.open,
    now,
    pick(i) {
      pick(i);
      $('.ways [aria-expanded=true]')?.scrollIntoView({ block: 'start', behavior: still.matches ? 'auto' : 'smooth' });
    },
  });
}
/** The next thing to do. A number is a line, to be shown as on the bus. */
function headline(way, rides, now) {
  if (!rides.length) return [`A piedi, ${inMinutes(Math.max(1, (way.arrives - way.leaves) / 60))}`];
  if (way.lost) return [rides[0].line, ` delle ${clock(rides[0].leaves)}: scegline un altro`];
  const ride = way.gone ? rides.find(({ arrives }) => arrives > now) ?? rides.at(-1) : rides[0];
  // The pole across the road has the same name: say it, or you would wait on the wrong side.
  const where = ride.from === state.stop ? '' : stops.name(ride.from) === stops.name(state.stop) ? ` all’altra fermata ${stops.name(ride.from)}` : ` da ${stops.name(ride.from)}`;
  if (way.day !== state.day || now === null) return [ride.line, ` passa ${when(way.day, ride.leaves)}${where}`];
  const left = Math.floor(ride.leaves / 60) - Math.floor(now / 60);
  if (way.gone && left < 0) return [`Se sei a bordo, scendi a ${stops.name(ride.to)} alle ${clock(ride.arrives)}`];
  return [ride.line, `${left <= 0 ? ' sta passando' : left < 60 ? ` passa tra ${inMinutes(left)}` : ` passa alle ${clock(ride.leaves)}`}${where}`];
}

/** The buttons under the sentence. */
function offers() {
  if (state.mode !== 'arrivo') return [];
  const where = { id: 'here', text: finding ? 'Cerco dove sei' : 'Dove sono', run: locate, busy: finding, first: !state.pinned };
  if (!state.pinned) return [where, { text: 'Cerca per nome', run: (button) => openFind(button, false) }];
  if (state.goal >= 0) return [{ text: 'Inverti', run: swapEnds }, where];
  const others = twins(state.stop);
  return [where, others.length === 1 ? { text: 'Dall’altro lato', run: () => choose(others[0]) } : { text: 'Fermate vicine', run: (button) => openFind(button, false) }];
}

function write() {
  const { mode, stop, others, limit, target, goal, pinned } = state;
  const date = +dateOf(state.day + (state.time >= 86_400 ? 1 : 0)); // After midnight the night goes on, but the date is the next one.
  const meeting = light.result?.each ? light.result : null;
  const best = mode === 'incontro' ? meeting?.best ?? -1 : -1;
  const first = mode === 'arrivo' && (pinned || touch.matches || goal >= 0);
  let changed = first ? text.say(pinned ? 'parti' : 'dove', { stop, date, goal, near: nearName(date) }) : text.say(mode, { stop, date, limit, sources: mode === 'incontro' ? sources() : [], best });
  changed = text.hint(notice || HINTS[mode](state), Boolean(notice)) || changed;
  changed = text.acts(offers()) || changed;
  document.body.toggleAttribute('data-going', mode === 'arrivo' && pinned && goal >= 0);

  if (mode === 'incontro' && meeting && meeting.sources.length > 1) {
    const to = target >= 0 ? target : best;
    if (to >= 0) {
      const rows = meeting.sources.map((from, i) => ({ stop: from, long: meeting.each[i][to], journey: shown?.to === to ? shown.journeys[i] : null, remove: true }));
      const all = meeting.minutes[to];
      changed = text.people(rows, `${stops.name(to)}: ${all < NEVER ? `tutti lì alle ${clock(state.time + all * 60)}` : 'qualcuno non ci arriva'}`) || changed;
    } else changed = text.none() || changed;
  } else if (mode === 'arrivo' && pinned) {
    changed = (goal >= 0 ? writeWays() : writeBoard()) || changed;
  } else if (shown && mode !== 'incontro') {
    const [journey] = shown.journeys;
    const heading =
      mode === 'casa'
        ? `Da ${stops.name(shown.to)} l’ultima partenza ${gone(journey.leaves) ? 'era' : 'è'} alle ${clock(journey.leaves)}`
        : `A ${stops.name(shown.to)} in ${inMinutes((journey.arrives - journey.leaves) / 60)}`;
    changed = text.journey(journey, { from: state.stop, title: heading, action: touch.matches ? { text: mode === 'casa' ? 'Casa è qui' : 'Parti da qui', run: () => choose(shown.to) } : null }) || changed;
  } else changed = text.none() || changed;

  tick();
  if (others.length && mode === 'incontro' && best >= 0) text.number('meet', clock(state.time + light.minutes[best] * 60));
  const away = !state.live && covered() && mode !== 'casa'; // Nobody has to be home right now.
  if ($('#now').hidden === away) {
    $('#now').hidden = !away;
    changed = true;
  }
  if (changed) measureWords();
  clearAddress();
}

/** Whether it is too late to leave at that hour. */
const gone = (time) => state.day === present().day && time < present().time;
/** The numbers that follow the light and the hour. */
function tick() {
  const { mode, time, limit } = state;
  text.number('time', clock(time));
  if (mode === 'arrivo') text.number('count', text.count(Math.max(0, within(Math.min(light.clock, limit)) - 1)), text.count(Math.max(0, within(limit) - 1)));
  if (mode === 'casa') keyOf(mode).forEach((label, i) => legend.children[i].textContent !== label && (legend.children[i].textContent = label));
  if (mode === 'giornata') text.number('buses', `${number(film.ready ? film.count : strip.buses(time))} mezzi`);
}

new ResizeObserver(() => measureWords()).observe($('#say')); // A number may push the sentence onto one more line.
// The words above end where those below begin.
new ResizeObserver(([{ target }]) => document.documentElement.style.setProperty('--foot', `${target.offsetHeight}px`)).observe($('footer'));
new ResizeObserver(() => measureWords()).observe($('#steps')); // It has less room than it needs, or more than before.
let words = []; // Where there is text, in pixels: the map steps back.
let corner = [0, 0, 0, 0]; // The buttons on the right: only names and signs step back from them.
/** `regroup`: then bring everybody onto the part of the map that the words leave free. */
function measureWords(regroup = false) {
  requestAnimationFrame(() => {
    const { left, top, right, bottom } = $('.tools').getBoundingClientRect();
    corner = [left - 8, top - 4, right + 8, bottom + 4];
    words = [...document.querySelectorAll('[data-words]')]
      .filter((element) => !element.hidden && element.textContent)
      .map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const box = range.getBoundingClientRect(), frame = element.getBoundingClientRect();
        return [box.left, Math.max(box.top, frame.top), box.right, Math.min(box.bottom, frame.bottom)]; // A long list scrolls: what is out of its frame covers nothing.
      })
      .filter(([left, , right]) => right > left);
    if (view.narrow) {
      // Two bands, above and below the map.
      const middle = (box) => (box[1] + box[3]) / 2 < view.height * 0.6;
      const bottom = Math.max(...words.filter(middle).map((box) => box[3]), $('#acts').getBoundingClientRect().bottom);
      const sheet = view.sheet && !$('#steps').hidden ? $('#fold') : $('footer');
      words = [[0, 0, view.width, bottom - 6], [0, sheet.getBoundingClientRect().top + 6, view.width, view.height + 60]];
    } else {
      words = words.slice(0, 5);
      if ($('#strip').checkVisibility()) words.push([0, $('#strip').getBoundingClientRect().top - 8, view.width, view.height + 60]);
    }
    awake = true;
    // On a small page the words may have covered the two ends of the journey.
    if (state.mode === 'arrivo') {
      if (trip.frame && state.goal >= 0 && shown?.laid) frameTrip();
      else if (trip.reveal && state.goal < 0 && view.sheet && !$('#steps').hidden) reveal();
    } else if (regroup && state.mode === 'incontro') gather();
    else if (touch.matches && shown && state.target >= 0 && state.mode !== 'tempo') gather([...(state.mode === 'incontro' ? sources() : [state.stop]), shown.to]);
  });
}

// ---- Panels ----

function openPanel(panel, button) {
  const box = button.getBoundingClientRect();
  panel.style.left = `${clamp(box.left, 12, Math.max(12, innerWidth - 380))}px`;
  panel.showPopover();
  panel.style.top = `${Math.max(12, Math.min(box.bottom + 8, innerHeight * 0.5, innerHeight - panel.offsetHeight - 12))}px`;
}
let forGoal = false; // What the search is for.
function openFind(button, goal) {
  forGoal = goal;
  const first = state.mode === 'arrivo';
  $('#find label').textContent = !first ? 'Cerca una fermata, per nome o per codice' : goal ? 'Dove vai?' : 'Da dove parti?';
  $('#search').placeholder = first ? 'Nome o codice della fermata' : '';
  openPanel($('#find'), button);
}
/** The stops closest to a place. */
const closest = ({ x, y }, many) => [...Array(COUNT).keys()].map((stop) => ({ stop, metres: Math.hypot(stops.x[stop] - x, stops.y[stop] - y) })).sort((a, b) => a.metres - b.metres).slice(0, many);
makeSearch($('#find'), {
  stops,
  choose: (stop, exact) => (forGoal && state.mode === 'arrivo' ? setGoal(stop, exact) : choose(stop, true)),
  nearby() {
    if (forGoal || state.mode !== 'arrivo') return null;
    const from = here.place ?? (state.pinned ? { x: stops.x[state.stop], y: stops.y[state.stop] } : null);
    return from && closest(from, 9).filter(({ stop }) => !state.pinned || stop !== state.stop).slice(0, 8);
  },
  about: async (list) => (await oracle.ask('about', { stops: list })).stops.map(({ lines, ends }) => ({ plates: lines.slice(0, 9).map(text.plate), towards: ends.length ? `verso ${[...new Set(ends.map(placeName))].join(' e ')}` : '' })),
});
fillFacts($('#facts'), network, COUNT);

const KINDS = [['Oggi', today], ['Feriale', () => nextOf('S')], ['Sabato', () => nextOf('Aa')], ['Domenica o festa', () => nextOf('D')], ['Feriale senza scuola', () => nextOf('V')]];
const picker = $('#when input');
Object.assign(picker, { min: network.first, max: toISO(dateOf(lastDay)) });
$('#when').addEventListener('beforetoggle', ({ newState }) => {
  if (newState !== 'open') return;
  picker.value = toISO(dateOf(state.day));
  $('#when .kinds').replaceChildren(
    ...KINDS.map(([name, find]) => {
      const button = document.createElement('button');
      const note = document.createElement('span');
      note.textContent = dayName(dateOf(find()));
      button.type = 'button';
      button.ariaPressed = find() === state.day;
      button.append(name, note);
      button.addEventListener('click', () => {
        $('#when').hidePopover();
        setDay(find());
      });
      return button;
    }),
  );
});
picker.addEventListener('change', () => {
  const day = Math.round((Date.parse(picker.value) - firstDay) / 86_400_000);
  if (day >= 0 && day <= lastDay) setDay(day);
});

// The hour can be written, or chosen from the strip at the bottom.
const LEAVE = ['Parti alle ', 'Ora di partenza', 'A che ora parti?'];
const HOUR = { arrivo: LEAVE, tempo: LEAVE, incontro: ['Partite alle ', 'Ora di partenza', 'A che ora partite?'], casa: ['A casa alle ', 'Ora in cui essere a casa', 'A che ora vuoi essere a casa?'], giornata: ['', 'Ora', 'Che ora vuoi vedere?'] };
const HOME_HOURS = [[13, 'per pranzo'], [20, 'per cena'], [0, 'a mezzanotte'], [2, 'a notte fonda']];
const written = $('#hour input');
function pickHour(time) {
  state.live = false;
  setTime(time);
}
$('#hour').addEventListener('beforetoggle', ({ newState }) => {
  if (newState !== 'open') return;
  play(false);
  written.value = clock(state.time).padStart(5, '0');
  $('#hour label span').textContent = HOUR[state.mode][2];
  const now = covered() ? [['Adesso', clock(present().time), state.live, backToNow]] : [];
  const choices = state.mode === 'casa' ? HOME_HOURS.map(([h, about]) => [clock(inDay(h, 0)), about, state.time === inDay(h, 0), () => pickHour(inDay(h, 0))]) : now;
  $('#hour .kinds').replaceChildren(
    ...choices.map(([name, about, pressed, run]) => {
      const button = document.createElement('button');
      const note = document.createElement('span');
      note.textContent = about;
      button.type = 'button';
      button.ariaPressed = pressed;
      button.append(name, note);
      button.addEventListener('click', () => {
        $('#hour').hidePopover();
        run();
      });
      return button;
    }),
  );
});
$('#hour').addEventListener('toggle', ({ newState }) => newState === 'open' && !touch.matches && written.focus()); // Ready to be typed over.
written.addEventListener('input', () => {
  if (written.value) pickHour(inDay(...written.value.split(':').map(Number)));
});
written.addEventListener('keydown', (event) => event.key === 'Enter' && $('#hour').hidePopover());

function setDay(day) {
  state.day = day;
  for (const one of [state, ...Object.values(hours)]) one.live = false;
  compute(true);
  loadDay();
  write();
}
/** The traffic for the strip, and the film if it is on. */
let loaded = -1;
async function loadDay() {
  const { day } = state;
  const { buses } = await oracle.ask('traffic', { day });
  if (day !== state.day) return;
  strip.show(dateOf(day), buses);
  if (state.mode === 'giornata' && loaded !== day) {
    const plan = await oracle.ask('film', { day });
    if (day !== state.day) return;
    film.plan = plan;
    loaded = day;
  }
  awake = true;
  tick();
}

/** How far you want to go: from the line at the bottom, or from the sentence. */
function setLimit(step) {
  if (step === state.limit) return;
  state.limit = step;
  markLegend();
  if (state.mode === 'tempo') frameTime();
  write();
  awake = true;
}
$('#long').addEventListener('beforetoggle', ({ newState }) => {
  if (newState !== 'open') return;
  $('#long .kinds').replaceChildren(
    ...STEPS.map((step) => {
      const button = document.createElement('button');
      const note = document.createElement('span');
      note.textContent = text.count(Math.max(0, within(step) - 1)).slice(0, -1);
      button.type = 'button';
      button.ariaPressed = step === state.limit;
      button.append(`${step} minuti`, note);
      button.addEventListener('click', () => {
        $('#long').hidePopover();
        setLimit(step);
      });
      return button;
    }),
  );
});

const legend = $('#legend');
function markLegend() {
  [...legend.querySelectorAll('button')].forEach((button, i) => {
    button.ariaPressed = STEPS[i] === state.limit;
    button.className = STEPS[i] > state.limit ? 'past' : '';
  });
}
/** Where the colours only explain the map, and there is nothing to choose. */
const keyOf = (mode) => ({ incontro: ['0', ...STEPS.slice(0, 4).map(String), `oltre ${STEPS[4]}`], casa: ['prima', ...STEPS.slice(0, 5).reverse().map((step) => clock(state.time - step * 60))] })[mode];
function drawLegend() {
  const { mode } = state;
  $('#reach').hidden = mode === 'giornata';
  $('#ask').textContent = mode === 'casa' ? 'A che ora devi partire, al più tardi' : mode === 'incontro' ? 'Tra quanti minuti siete tutti lì' : 'Quanto tempo hai?';
  const key = keyOf(mode);
  if (key) {
    legend.replaceChildren(
      ...key.map((label, i) => {
        const piece = document.createElement('span');
        piece.className = 'piece';
        piece.style.cssText = `--c:var(--c${mode === 'casa' ? 5 - i : i});flex:1`;
        piece.textContent = label;
        return piece;
      }),
    );
    return;
  }
  legend.replaceChildren(
    ...STEPS.map((step, i) => {
      const button = document.createElement('button');
      const label = document.createElement('span');
      label.textContent = i === STEPS.length - 1 ? `${step} min` : step;
      button.type = 'button';
      button.append(label);
      button.style.cssText = `--c:var(--c${i});flex:${step - (STEPS[i - 1] ?? 0) + 6};z-index:${STEPS.length - i}`;
      button.ariaLabel = `Entro ${step} minuti`;
      button.addEventListener('click', () => setLimit(step));
      return button;
    }),
  );
  markLegend();
}
// The stops of the line can be clicked, or you can slide along it.
let slid = 0;
legend.addEventListener('pointerdown', (event) => (slid = event.clientX));
legend.addEventListener('pointermove', (event) => {
  const buttons = [...legend.querySelectorAll('button')];
  if (!event.buttons || !buttons.length) return;
  if (!legend.hasPointerCapture(event.pointerId)) {
    if (Math.abs(event.clientX - slid) < 5) return;
    legend.setPointerCapture(event.pointerId);
  }
  const far = buttons.map((button) => Math.abs(button.getBoundingClientRect().right - 8 - event.clientX));
  setLimit(STEPS[far.indexOf(Math.min(...far))]);
});

// ---- Time ----

let playing = false;
const strip = makeStrip($('#strip .day'), {
  grab: () => play(false),
  change: pickHour,
});
let relit = 0;
function setTime(time) {
  const midnight = state.time < 86_400 !== time < 86_400;
  state.time = time;
  strip.time = time;
  awake = true;
  // While the day plays the pole moves at every frame; thirty lights a second are enough, and a phone can keep up.
  if (state.mode !== 'giornata' && (!playing || performance.now() - relit > 30)) {
    relit = performance.now();
    compute(false);
  }
  tick();
  if (!playing || midnight) write();
}
/** While nobody touches the hour, it is the one on the wall: a new light every minute, buses that move every second. */
function keepUp() {
  askLive();
  if (!state.live || document.hidden || state.mode === 'casa') return;
  const { day, time } = present();
  if (day > lastDay) return;
  const same = day === state.day;
  if (same && state.mode !== 'giornata' && Math.floor(time / 60) === Math.floor(state.time / 60)) return;
  state.day = day;
  setTime(time);
  if (same) return;
  compute(false);
  loadDay();
}
function backToNow() {
  play(false);
  state.live = true;
  keepUp();
  write();
}
$('#now').addEventListener('click', () => {
  backToNow();
  $('.pole').focus({ preventScroll: true });
});
/** Sixty seconds for a day of buses; the other views go slower, to give time to look. */
const pace = () => (state.mode === 'giornata' ? 1440 : 900);
function play(on) {
  if (playing === on) return;
  playing = on;
  if (on) state.live = false;
  if (on && state.time >= ENDS - 120) setTime(BEGINS);
  $('#play').ariaPressed = on;
  $('#play').ariaLabel = on ? 'Ferma il tempo' : 'Fai scorrere il tempo';
  awake = true;
  if (!on) {
    state.time = Math.round(state.time / 60) * 60;
    setTime(state.time);
  }
}
$('#play').addEventListener('click', () => play(!playing));

// ---- Views ----

let streets = null; // Where the camera was on the map, before the map of time.
function setMode(mode, first) {
  const previous = state.mode;
  if (mode === previous && !first) return;
  play(false);
  if (hourOf(mode) !== hourOf(previous)) {
    hours[hourOf(previous)] = { time: state.time, live: state.live };
    Object.assign(state, hours[hourOf(mode)]);
    if (state.live) Object.assign(state, mode === 'casa' ? evening() : present());
  }
  state.mode = mode;
  state.target = -1;
  notice = '';
  document.body.dataset.view = mode;
  if (mode !== 'arrivo') state.pinned = true;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.ariaPressed = button.dataset.mode === mode;
    if (button.dataset.mode === mode) button.scrollIntoView({ block: 'nearest', inline: 'center', behavior: still.matches || first ? 'auto' : 'smooth' });
  }
  light.result = null;
  strip.time = state.time;
  strip.says(...HOUR[mode].slice(0, 2));
  drawLegend();
  if (!first) layOutPage();
  if (previous === 'tempo' && mode !== 'tempo') {
    stage.world();
    if (streets) camera.go(streets);
  }
  if (mode === 'giornata') {
    lightQuestion.cancel();
    painter.minutes.fill(NEVER);
    painter.changed('minutes');
    light.minutes.fill(NEVER);
    film.forget();
    if (!film.ready) painter.times.fill(-1e7), painter.changed('times');
    const { time } = state; // Who is already choosing another hour doesn't want it to run away.
    loadDay().then(() => state.mode === 'giornata' && !still.matches && !state.live && state.time === time && !document.querySelector(':popover-open') && play(true));
  } else if (previous === 'giornata' && !first) {
    // The film wrote on the same roads: wipe them before the light comes back.
    painter.times.fill(NEVER);
    light.clock = 0;
  }
  show(null);
  // Between the map and the map of time the light stays on: it's the same light, and you see the city move.
  const same = !first && ['arrivo', 'tempo'].includes(mode) && ['arrivo', 'tempo'].includes(previous);
  compute(!same, true);
  write();
  if (mode === 'tempo') {
    if (previous !== 'tempo') streets = { ...camera.goal };
    frameTime(first);
  }
  awake = true;
}
for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode));
{
  // On a phone they don't all fit: an arrow says on which side there are others, and goes there.
  const views = $('nav');
  const say = () => {
    const left = views.scrollLeft > 4, right = views.scrollLeft < views.scrollWidth - views.clientWidth - 4;
    $('header').toggleAttribute('data-before', left);
    $('header').toggleAttribute('data-after', right);
  };
  views.addEventListener('scroll', say, { passive: true });
  new ResizeObserver(say).observe(views);
  document.fonts.ready.then(say);
  for (const arrow of document.querySelectorAll('.more')) arrow.addEventListener('click', () => views.scrollBy({ left: Number(arrow.dataset.way) * views.clientWidth * 0.7, behavior: still.matches ? 'auto' : 'smooth' }));
}

/** The map of time is centred on the stop, and the circle of the chosen minutes fills the page. */
function frameTime(instant) {
  const radius = Math.min(view.free.width, view.free.height) / 2;
  camera.go({ x: stops.x[state.stop], y: stops.y[state.stop], scale: (radius * 0.94) / (state.limit * METRES_A_MINUTE) }, instant);
  awake = true;
}

/** This stop becomes the one the sentence is about. `travel`: it may be off the page, go there. */
function choose(stop, travel, placed = false) {
  if (!placed) byHand();
  if (state.goal === stop) state.goal = -1;
  trip.reveal = !travel && !placed;
  notice = '';
  state.stop = stop;
  state.placed = placed;
  if (!state.pinned) {
    state.pinned = true;
    layOutPage();
  }
  state.target = -1;
  state.others = state.others.filter((other) => other !== stop);
  show(null);
  compute(state.mode !== 'tempo', true);
  if (state.mode === 'tempo') {
    streets = { ...streets, x: stops.x[stop], y: stops.y[stop] };
    frameTime();
  } else if (travel) camera.go({ x: stops.x[stop], y: stops.y[stop], scale: Math.max(camera.goal.scale, 0.03) });
  write();
}
/** The part of the page that belongs to the map: under whatever is written across the top, above the buttons. */
function room() {
  const left = view.narrow ? 12 : view.width - view.free.width;
  const above = words.filter(([, top, right, bottom]) => right > left && (top + bottom) / 2 < view.height * 0.4).map((box) => box[3]);
  const below = view.narrow ? words[1]?.[1] ?? view.height - 150 : Math.min(corner[1] || view.height, view.height - 120);
  return { left, right: view.width - 20, top: Math.max(26, ...above) + 14, bottom: below - 12 };
}
/** The same, without the edges where the map fades out. */
function clearRoom() {
  const box = room();
  if (view.narrow) Object.assign(box, { top: box.top + 26, bottom: box.bottom - 30 });
  return box;
}
/** Where a place will be on the page, once the camera is still. */
const landing = (x, y) => [camera.centre.x + (x - camera.goal.x) * camera.goal.scale, camera.centre.y - (y - camera.goal.y) * camera.goal.scale];
/** The stop you leave from comes back on the free part of the map, by the shortest way. */
function reveal() {
  trip.reveal = false;
  const box = clearRoom(), [x, y] = landing(stops.x[state.stop], stops.y[state.stop]);
  const [dx, dy] = [x - clamp(x, box.left + 14, box.right - 14), y - clamp(y, box.top, Math.max(box.top, box.bottom))];
  if (dx || dy) camera.go({ x: camera.goal.x + dx / camera.goal.scale, y: camera.goal.y - dy / camera.goal.scale });
  awake = true;
}
/** The whole journey on the page, unless it is there already and big enough to read. */
function frameTrip() {
  fitTrip();
  trip.framed = { ...camera.goal };
}
function fitTrip() {
  trip.frame = false;
  const box = clearRoom();
  if (box.bottom - box.top < 40) return; // Letters too big for this page: there is no map to speak of.
  const { west, east, south, north } = shown.laid.box;
  const [wide, tall] = [Math.max(700, east - west), Math.max(700, north - south)];
  const fit = Math.min(((box.right - box.left) * 0.8) / wide, ((box.bottom - box.top) * 0.78) / tall);
  const [[left, bottom], [right, top]] = [landing(west, south), landing(east, north)];
  if (left > box.left && right < box.right && top > box.top && bottom < box.bottom && camera.goal.scale > fit * 0.72) return;
  const [dx, dy] = [(box.left + box.right) / 2 - camera.centre.x, (box.top + box.bottom) / 2 - camera.centre.y];
  camera.go({ x: (west + east) / 2 - dx / fit, y: (south + north) / 2 + dy / fit, scale: fit });
  awake = true;
}
/** Moves the camera only if somebody, or the place to meet, is off the page. */
function gather(all = [...sources(), ...(light.result.best >= 0 && state.others.length ? [light.result.best] : [])]) {
  const box = room();
  const inside = ([x, y]) => x > box.left && x < box.right && y > box.top && y < box.bottom;
  if (all.every((stop) => inside(landing(stops.x[stop], stops.y[stop])))) return;
  const xs = all.map((stop) => stops.x[stop]), ys = all.map((stop) => stops.y[stop]);
  const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(((box.right - box.left) * 0.84) / Math.max(3000, east - west), ((box.bottom - box.top) * 0.8) / Math.max(3000, north - south), camera.goal.scale);
  // The camera looks at its own centre: aim so that the group ends up in the middle of the free part.
  const [dx, dy] = [(box.left + box.right) / 2 - camera.centre.x, (box.top + box.bottom) / 2 - camera.centre.y];
  camera.go({ x: (west + east) / 2 - dx / scale, y: (south + north) / 2 + dy / scale, scale });
}
/** Adds or removes somebody from the meeting. */
function toggle(stop) {
  if (stop === state.stop) {
    if (state.others.length) state.stop = state.others.shift();
  } else if (state.others.includes(stop)) state.others = state.others.filter((other) => other !== stop);
  else if (state.others.length < 4) state.others.push(stop);
  state.target = -1;
  compute(true);
  write();
}

// ---- Where you are ----

let finding = false;
const aroundQuestion = oracle.follow();
/** A stop was chosen by hand: whatever the position says now, it stays. */
function byHand() {
  finding = false;
  aroundQuestion.cancel();
  here.settle();
}
const SOON = 7200, FURTHER = 1000; // A stop is worth it if a bus comes within two hours, and if it is not more than a kilometre further than the closest.
/** The closest stop with a bus to catch, and what to say if it isn't the closest of all. */
function worthIt(around, waits) {
  const [first] = around, { name } = stops;
  const at = [waits.findIndex(({ next }) => next >= 0 && next < state.time + SOON), waits.findIndex(({ next }) => next >= 0)].find((i) => i >= 0) ?? -1;
  const today = nearName(dateAt(state.day, state.time)) === 'oggi' ? 'oggi' : 'in quella data';
  if (at < 0) return { ...first, why: around.length > 1 ? `Qui intorno ${today} non passano ${waits.some(({ before }) => before) ? 'più ' : ''}autobus.` : '' };
  const it = around[at];
  // It would be where you are going: then you walk, and the journey says so.
  if (!at || it.stop === state.goal || twins(state.goal).includes(it.stop)) return { ...first, why: '' };
  const { next, before } = waits[0];
  const lacks = next >= 0 ? `il prossimo autobus è alle ${clock(next)}` : before ? `per ${today} ha finito` : `${today} non ha autobus`;
  const same = name(it.stop) === name(first.stop);
  return { ...it, why: `${same ? `L’altra fermata ${name(first.stop)}` : name(first.stop)} è più vicina, ma ${lacks}. Questa è a ${Math.max(10, Math.round(it.metres / 10) * 10)} metri da te.` };
}
const here = makeHere({
  /** The stop closest to you becomes the one you leave from, if there is a bus to catch. */
  arrived(place, settling) {
    awake = true;
    if (!settling || state.mode !== 'arrivo' || !(finding || state.placed)) return;
    const all = closest(place, 120), around = all.filter(({ metres }) => metres <= all[0].metres + FURTHER);
    if (all[0].metres > 5000) {
      finding = false;
      notice = `La fermata più vicina è ${stops.name(all[0].stop)}, a ${number(Math.round(all[0].metres / 1000))} km da te. Scegli la partenza sulla mappa.`;
      return write();
    }
    aroundQuestion.ask('waits', { day: state.day, stops: around.map(({ stop }) => stop), time: state.time }, ({ waits }) => {
      if (state.mode !== 'arrivo' || !(finding || state.placed)) return;
      finding = false;
      const { stop, metres, why } = worthIt(around, waits);
      if (stop !== state.stop || !state.pinned || !state.placed) {
        choose(stop, false, true);
        // You and the stop, both on the page.
        if (state.goal < 0) camera.go({ x: place.x, y: place.y, scale: Math.min(0.17, (Math.min(view.free.width, view.free.height) * 0.36) / metres) });
        if (why) notice = why;
        else if (metres > 400) notice = `La fermata più vicina è a ${Math.round(metres / 100) * 100} metri da te.`;
        else if (place.accuracy > 120) notice = 'La posizione è approssimativa: controlla che la fermata sia giusta.';
      }
      write();
    });
  },
  failed(why) {
    finding = false;
    notice = {
      denied: 'Il browser non mi dice dove sei. Puoi permetterlo dalle impostazioni del sito, o toccare la fermata sulla mappa.',
      insecure: 'Per sapere dove sei la pagina deve essere aperta in https. Intanto puoi scegliere la fermata sulla mappa.',
      lost: 'Non riesco a capire dove sei. Riprova tra poco, o scegli la fermata sulla mappa.',
    }[why];
    write();
  },
});
function locate() {
  finding = true;
  notice = '';
  write();
  here.find();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return here.pause();
  // The page was in a pocket: you may be at another stop. Not if you are on your way somewhere.
  if (state.placed && state.live && state.goal < 0 && Date.now() - (here.place?.at ?? 0) > 180_000) here.find();
  else here.resume();
});

// ---- Pointer ----

let folded = false; // The list of the first view, on a phone, leaves its place to the map.
const view = { width: 0, height: 0, narrow: false, sheet: 0, free: { width: 0, height: 0 } };
const pointer = { x: -999, y: -999, on: false };
let awake = true;

const camera = makeCamera(canvas, {
  tap(event) {
    const mouse = event.pointerType === 'mouse';
    if (overWords(event.clientX, event.clientY)) return;
    const stop = nearest(event.clientX, event.clientY, mouse ? touchable() : 32);
    if (state.mode === 'giornata') {
      state.target = state.hovered = stop;
      askBoard();
    } else if (state.mode === 'incontro') {
      if (stop >= 0) toggle(stop);
    } else if (state.mode === 'arrivo') {
      // The first is where you leave from, the second where you go. A third changes the second. Touching either again takes it away.
      if (stop < 0) return;
      if (!state.pinned) choose(stop);
      else if (stop === state.stop) freeStart();
      else if (stop === arrival()) setGoal(-1);
      else setGoal(stop, true);
    } else if (stop < 0) {
      if (!mouse) release();
    } else if (!mouse && stop !== state.stop) {
      state.target = stop;
      route();
      write();
    } else choose(stop);
    awake = true;
  },
  moved() {
    awake = true;
  },
});
/** You leave from somewhere else: where you are going stays. */
function freeStart() {
  byHand();
  Object.assign(state, { pinned: false, placed: false, target: -1 });
  Object.assign(trip, { ways: [], from: -1, to: -1, picked: false, hover: null });
  layOutPage();
  notice = '';
  plan();
  routeQuestion.cancel();
  show(null);
}
function release() {
  if (state.mode === 'arrivo') return state.goal >= 0 ? setGoal(-1) : freeStart();
  state.target = -1;
  route();
  write();
}
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !document.querySelector(':popover-open')) release();
  if (event.target !== canvas) return;
  const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
  if (pan) camera.go({ x: camera.goal.x + (pan[0] * 90) / camera.goal.scale, y: camera.goal.y + (pan[1] * 90) / camera.goal.scale });
  else if (event.key === '+' || event.key === '-') camera.zoom(camera.centre.x, camera.centre.y, event.key === '+' ? 1.4 : 1 / 1.4);
  else return;
  event.preventDefault();
  awake = true;
});
// These slide under the finger by themselves. If the browser thinks it is scrolling, after a quick swipe it swallows the next tap, wherever it is.
for (const element of [canvas, legend, $('#strip .day')]) element.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse') return;
  Object.assign(pointer, { x: event.clientX, y: event.clientY, on: true });
  awake = true;
});
canvas.addEventListener('pointerleave', () => {
  pointer.on = false;
  awake = true;
});

/** Radius in pixels of a stop of weight 1. */
const dotSize = () => (state.mode === 'giornata' ? 0.7 : 1) * clamp(1.45 * (camera.now.scale / 0.03) ** 0.42, 0.75, 7);
/** The mouse chooses the source by itself, until a click holds one. */
const exploring = () => state.mode === 'arrivo' && !state.pinned && !touch.matches;
/** How many pixels around a stop belong to it. Few, once you have chosen: there must be room to rest the mouse. */
const touchable = () => (exploring() ? 10 : 6);
/** Over the words the map underneath is asleep. */
const overWords = (x, y) => words.some(([left, top, right, bottom]) => x > left - 14 && x < right + 14 && y > top - 10 && y < bottom + 10);
/** The stop closest to a point, no further than `most` pixels from its edge. */
function nearest(px, py, most) {
  let best = -1;
  const hidden = state.mode === 'tempo', dot = dotSize();
  for (let i = 0; i < COUNT; i++) {
    if (hidden && light.minutes[i] >= NEVER) continue;
    const [x, y] = camera.toScreen(stage.x[i], stage.y[i]);
    const far = Math.hypot(x - px, y - py) - dot * weight[i];
    if (far < most) [most, best] = [far, i];
  }
  return best;
}
let under = -1, since = 0; // What the mouse is on, and since when.
/** What the mouse points at. Returns whether it is still making up its mind. */
function look() {
  if (touch.matches) return false;
  if (!pointer.on || camera.dragging) {
    if (!pointer.on && state.hovered >= 0) {
      state.hovered = -1;
      if (state.target >= 0) {
        state.target = -1;
        route();
        write();
      }
    }
    return false;
  }
  const hovered = overWords(pointer.x, pointer.y) ? -1 : nearest(pointer.x, pointer.y, touchable());
  canvas.classList.toggle('over', hovered >= 0);
  if (hovered !== under) [under, since] = [hovered, performance.now()];
  if (hovered === state.hovered) return false;
  // Once you have chosen, crossing a stop on the way elsewhere changes nothing: you have to rest on it.
  if (!exploring() && performance.now() - since < 90) return true;
  state.hovered = hovered;
  if (exploring()) {
    if (hovered < 0 || hovered === state.stop) return false;
    state.stop = hovered;
    compute(true);
    write();
    return false;
  }
  state.target = hovered === state.stop && state.mode !== 'incontro' ? -1 : hovered;
  if (state.mode === 'giornata') askBoard();
  else route();
  write();
  return false;
}

// ---- The sign ----

let board = { stop: -1, next: [] };
function askBoard() {
  const { target: stop, day, time } = state;
  if (stop < 0) return;
  signQuestion.ask('board', { day, stop, time: Math.round(time) }, ({ next }) => {
    board = { stop, next };
    awake = true;
  });
}
const sign = $('#sign');
let signBox = null;
function placeSign() {
  const { mode, target, stop, time } = state;
  const result = light.result;
  const best = mode === 'incontro' && result?.best >= 0 && state.others.length ? result.best : -1;
  // Once you have chosen a stop its name is on the map, and its buses in the list.
  const at = target >= 0 ? target : mode === 'giornata' || (mode === 'arrivo' && !exploring()) ? -1 : best >= 0 ? best : stop;
  signBox = null;
  // The middle of the map of time is the busiest place there is, and the sentence already says its name.
  // On a small page the words already say all there is on the sign.
  const inTheWay = (mode === 'tempo' && target < 0 && state.hovered !== stop) || (view.narrow && shown && mode !== 'arrivo');
  if (at < 0 || inTheWay || camera.dragging) return (sign.hidden = true);
  const [x, y] = camera.toScreen(stage.x[at], stage.y[at]);
  if (x < 0 || y < 0 || x > view.width || y > view.height || overWords(x, y)) return (sign.hidden = true);
  let note = '', next = [], rides = [];
  if (mode === 'arrivo' && trip.hover?.to === at) {
    const { way } = trip.hover;
    note = way ? `${clock(way.leaves)}–${clock(way.arrives)}, ${inMinutes((way.arrives - way.leaves) / 60)}` : 'Da qui oggi non ci arrivi più';
    rides = way?.steps.filter(({ line }) => line !== undefined).map(({ line }) => line) ?? [];
  } else if (mode === 'arrivo' && !exploring() && state.goal < 0) note = '';
  else if (mode === 'giornata') next = board.stop === at ? board.next.filter(({ leaves }) => leaves >= time) : [];
  else if (mode === 'casa') {
    const latest = result?.latest?.[at] ?? -2;
    note = at === stop ? `A casa alle ${clock(time)}` : latest === -2 ? '' : latest < 0 ? 'Da qui non arrivi in tempo' : `${gone(latest) ? 'L’ultima partenza era' : 'Ultima partenza'} alle ${clock(latest)}`;
  } else if (mode === 'incontro') note = light.minutes[at] < NEVER ? `${state.others.length ? 'Tutti qui' : 'Qui'} alle ${clock(time + light.minutes[at] * 60)}` : result ? 'Qualcuno non ci arriva' : '';
  else if (at === stop) next = result?.stop === stop ? result.board.next : [];
  else note = light.minutes[at] < NEVER ? `${inMinutes(light.minutes[at])}, alle ${clock(time + light.minutes[at] * 60)}` : 'Oltre un’ora e mezza';
  sign.hidden = false;
  text.sign(at, note, playing && mode !== 'giornata' ? [] : next, rides);
  const { offsetWidth: wide, offsetHeight: tall } = sign;
  const pole = 30;
  // Above the stop or below it, more to the right or to the left, but never on the words.
  const taken = [...words, corner];
  const fits = ([left, top]) => top > 8 && top + tall < view.height - 8 && !taken.some(([l, t, r, b]) => left - 8 < r && left + wide + 8 > l && top - 8 < b && top + tall + 8 > t);
  // On the side the journey doesn't come from, if there is one on show.
  const below_ = mode === 'arrivo' && shown?.to === at && camera.toScreen(0, stage.y[stop])[1] < y;
  const place = (below_ ? [y + pole, y - pole - tall] : [y - pole - tall, y + pole]).flatMap((top) => [0.24, 0.07, 0.93].map((part) => [clamp(x - wide * part, 8, view.width - wide - 8), top])).find(fits);
  if (!place) return (sign.hidden = true);
  const [left, top] = place;
  const below = top > y;
  sign.classList.toggle('below', below);
  sign.style.setProperty('--pole', `${clamp(x - left, 8, wide - 8)}px`);
  sign.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
  signBox = [left - 6, Math.min(top, y) - 6, left + wide + 6, Math.max(top + tall, y) + 6];
}

// ---- Drawing ----

const names = makeNames($('#names'), {
  labels: network.labels,
  stopName: stops.name,
  byTraffic: [...Array(COUNT).keys()].sort((a, b) => stops.passages[b] - stops.passages[a]),
});
const marks = new Float32Array(6000 * MARK);
let markCount = 0;
function mark(x, y, radius, ring, colour) {
  if (markCount >= 6000) return;
  marks.set([x, y, radius, ring, ...colour], markCount++ * MARK);
}
const pin = (stop, radius, ring, colour) => mark(stage.x[stop], stage.y[stop], radius, ring, colour);

let night = -1, painted = '';
/** The page takes its colours from the sky. */
function dress(seconds) {
  const height = sunHeight(dateOf(state.day), state.time);
  const goal = isNight(height) ? 1 : 0;
  night = night < 0 || still.matches ? goal : night + (goal - night) * (1 - Math.exp(-seconds * 6));
  if (Math.abs(goal - night) < 0.004) night = goal;
  const colours = palette(height, night);
  const key = css(colours.ground) + css(colours.ink);
  if (key !== painted) {
    painted = key;
    const { style } = document.documentElement;
    style.setProperty('--ground', css(colours.ground));
    style.setProperty('--ink', css(colours.ink));
    colours.ramp.forEach((colour, i) => style.setProperty(`--c${i}`, css(colour)));
    $('meta[name="theme-color"]').content = css(colours.ground);
  }
  return { colours, busy: night !== goal };
}

function draw(colours) {
  const { mode, stop, target, limit, time } = state;
  const { scale } = camera.now;
  const lit = colours.ramp[0];
  markCount = 0;

  if (mode === 'giornata' && film.ready) {
    film.seek(time);
    painter.changed('times');
    const size = clamp(2.1 * (scale / 0.03) ** 0.4, 1.5, 7);
    film.each((x, y) => mark(x, y, size, 1, colours.bus));
  }
  if (shown) {
    if (shown.laid && scale > 0.018) for (const call of shown.laid.calls) pin(call, 1.9, 0, colours.ground);
    for (const journey of shown.journeys) {
      if (!journey) continue;
      for (const { from, to, line } of journey.steps) {
        if (line === undefined) {
          // A walk is a row of footsteps.
          const [ax, ay, bx, by] = [stage.x[from], stage.y[from], stage.x[to], stage.y[to]];
          const dots = clamp(Math.floor((Math.hypot(bx - ax, by - ay) * scale) / 7), 0, 60);
          for (let k = 1; k < dots; k++) mark(ax + ((bx - ax) * k) / dots, ay + ((by - ay) * k) / dots, 1.7, 0, colours.ink);
        } else {
          pin(from, 4.5, 2.5, colours.ground);
          pin(to, 4.5, 2.5, colours.ground);
        }
      }
    }
  }
  if (mode === 'incontro') {
    for (const source of sources()) pin(source, 6, 3, lit);
    if (light.result?.best >= 0 && state.others.length) pin(light.result.best, 9, 4, colours.ramp[2]);
  } else if (mode !== 'giornata' && (mode !== 'arrivo' || state.pinned || exploring())) pin(stop, 7, 3, lit);
  const going = mode === 'arrivo' && state.pinned && state.goal >= 0;
  if (mode === 'arrivo' && state.goal >= 0) pin(arrival(), 8, 4, colours.ramp[2]);
  if (target >= 0) pin(target, 6, 3, mode === 'giornata' ? lit : colours.ground);

  const time_ = mode === 'tempo';
  const pathThick = shown?.laid ? clamp(3.5 * (scale / 0.03) ** 0.25, 3, 7) : clamp(2.6 * (scale / 0.03) ** 0.3, 2, 7); // Half of it. With arrows inside it needs more.
  painter.draw(
    {
      camera: [camera.now.x, camera.now.y, scale],
      centre: [camera.centre.x, camera.centre.y],
      ramp: (mode === 'giornata' ? [colours.trail, ...colours.ramp.slice(1)] : colours.ramp).flat(),
      breaks: STEPS.slice(0, 5),
      kind: mode === 'giornata' ? 1 : 0,
      clock: mode === 'giornata' ? time : light.clock,
      clockBefore: light.clockBefore,
      before: light.before,
      limit: mode === 'arrivo' || mode === 'tempo' ? limit : 1e5,
      dim: going ? 0.94 : shown ? 0.55 : 0,
      fade: 540,
      bare,
      ground: colours.ground,
      road: colours.road,
      stop: colours.stop,
      tip: colours.ink,
      ring: colours.ink,
      thin: clamp(0.5 * (scale / 0.03) ** 0.35, 0.42, 2),
      thick: clamp((mode === 'giornata' ? 0.95 : 1.15) * (scale / 0.03) ** 0.42, 0.7, 6),
      pathThick,
      dot_: dotSize(),
      grown,
      words: [...words.flat(), ...Array(24)].slice(0, 24).map((v) => v ?? 0),
    },
    marks,
    markCount,
  );
  names.draw({
    project: camera.toScreen,
    stage,
    scale,
    colours,
    words,
    taken: signBox ? [signBox, corner] : [corner],
    here: here.place,
    route: mode !== 'arrivo' || !(state.pinned || state.goal >= 0) ? null : { plates: shown?.laid?.plates ?? [], trace: shown?.laid?.trace ?? [], ways: shown?.laid?.ways ?? [], pins: shown?.laid?.pins ?? [], walks: shown?.laid?.walks ?? [], thick: pathThick, stops: going && shown?.laid ? shown.laid.stops : [state.pinned ? stop : -1, state.goal].filter((one) => one >= 0).map((one) => ({ x: stops.x[one], y: stops.y[one], name: stops.name(one), text: stops.name(one) })) },
    visible: (i) => !time_ || light.minutes[i] <= Math.min(light.clock, 1e4),
    rings: time_ ? { source: stop, minutes: STEPS, limit } : null,
  });
}

let bare = state.mode === 'tempo' ? 1 : 0; // In the map of time, roads nobody takes would only cross the page.
let grown = 0; // Metres from the square the network has grown to.
/** One frame. Returns whether there will be something new in the next. */
function frame(seconds) {
  let busy = false;
  if (grown < 120_000) {
    grown = still.matches ? 1e9 : grown + seconds * (9000 + grown * 2.6);
    busy = true;
  }
  if (playing) {
    const to = state.time + seconds * pace();
    if (to >= ENDS - 60) {
      setTime(ENDS - 60);
      play(false);
    } else setTime(to);
    busy = true;
  }
  const horizon = Math.max(light.longest, 60) + 8;
  if (light.clock < horizon && light.result) {
    // The first minutes slowly, to see the bus set off; then faster and faster. On the way home some have to leave many hours before.
    light.clock += seconds * (13 + light.clock * (light.clock > 90 ? 2 : 0.55));
    if (light.clock >= horizon) light.clock = 1e5;
    tick();
    busy = true;
  }
  if (light.before > 0) {
    light.before = Math.max(0, light.before - seconds * 3.4);
    busy = true;
  }
  const wanted = state.mode === 'tempo' ? 1 : 0;
  if (bare !== wanted) {
    bare = still.matches ? wanted : clamp(bare + Math.sign(wanted - bare) * seconds * 1.6);
    busy = true;
  }
  busy = camera.step(seconds) || busy;
  if (stage.step(seconds, still.matches)) {
    painter.changed('places');
    busy = true;
  }
  busy = look() || busy;
  const { colours, busy: dusk } = dress(seconds);
  placeSign();
  draw(colours);
  if (state.mode === 'giornata') tick(); // The buses are counted while they are drawn.
  return busy || dusk;
}

function resize() {
  const width = innerWidth, height = innerHeight;
  const first = !view.width;
  Object.assign(view, { width, height, narrow: width <= 832 && height > 544 });
  painter.resize(width, height);
  names.resize(width, height);
  layOutPage(first);
}
/** Which part of the page is for the map. Not the same in every view: on a phone the first one has a list at the bottom. */
function layOutPage(first) {
  const { width, height } = view, before = { ...camera.centre };
  const sheet = view.narrow && state.mode === 'arrivo' && state.pinned;
  view.sheet = !sheet ? 0 : folded ? FOLDED : openSheet();
  document.body.toggleAttribute('data-folded', sheet && folded);
  document.documentElement.style.setProperty('--sheet', `${view.sheet}px`);
  strip.resize();
  const above = $('footer').getBoundingClientRect().top - view.sheet;
  if (view.narrow) {
    const top = state.mode === 'arrivo' ? 150 : 175;
    view.free = { width: width - 24, height: above - top };
    Object.assign(camera.centre, { x: width / 2, y: top + (above - top) / 2 });
  } else {
    const left = Math.min(27 * 16, width * 0.4) + 40;
    view.free = { width: width - left - 20, height: height - 130 };
    Object.assign(camera.centre, { x: left + (width - left) / 2, y: 12 + (height - 130) / 2 });
  }
  // On the way home the city matters as much as home.
  const middle = state.mode === 'casa' ? 0.5 : 1;
  if (!first) {
    // Nothing jumps: the camera sets off from where the map is now.
    camera.now.x += (camera.centre.x - before.x) / camera.now.scale;
    camera.now.y -= (camera.centre.y - before.y) / camera.now.scale;
  } else camera.go({ x: stops.x[state.stop] * middle, y: stops.y[state.stop] * middle, scale: Math.min(view.free.width, view.free.height) / (view.narrow ? 11_000 : 15_000) }, true);
  measureWords();
  awake = true;
}

// ---- The list at the bottom, on a phone ----

/** Folded, only the next bus is left: this is about how tall it is. */
const FOLDED = 116;
const openSheet = () => Math.round(clamp(view.height * 0.4, 190, 380));
function fold(on) {
  folded = on;
  $('#fold').ariaExpanded = !on;
  $('#fold').ariaLabel = on ? 'Apri l’elenco' : 'Riduci l’elenco';
  $('#steps').scrollTop = 0;
  // With another part of the map to fill, the journey is measured again. Not if you had moved the map yourself.
  const { x, y, scale } = camera.goal;
  if (trip.framed?.x === x && trip.framed.y === y && trip.framed.scale === scale) trip.frame = true;
  layOutPage();
}
{
  const handle = $('#fold'), list = $('#steps');
  let from = null, moved = false;
  const begin = (event) => {
    moved = false;
    if (event.button || !view.sheet || (event.currentTarget === list && !folded)) return;
    from = { y: event.clientY, tall: list.getBoundingClientRect().bottom - handle.getBoundingClientRect().top };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const follow = (event) => {
    if (!from || (!moved && Math.abs(event.clientY - from.y) < 6)) return;
    moved = true;
    document.body.removeAttribute('data-folded'); // The whole list comes up with the finger.
    document.documentElement.style.setProperty('--sheet', `${clamp(from.tall + from.y - event.clientY, FOLDED, openSheet())}px`);
    measureWords();
  };
  const end = (event) => {
    if (!from) return;
    const by = event.clientY - from.y;
    from = null;
    if (moved) fold(event.type === 'pointercancel' || Math.abs(by) < 24 ? folded : by > 0);
    else if (event.currentTarget === handle && event.type === 'pointerup') fold(!folded);
  };
  for (const element of [handle, list]) {
    element.addEventListener('pointerdown', begin);
    element.addEventListener('pointermove', follow);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
    element.addEventListener('touchmove', (event) => (element === handle || folded || moved) && event.preventDefault(), { passive: false });
  }
  // While the list is still sliding the browser swallows the click of the next touch: the handle listens to the finger.
  // The click that comes after would fall on whatever has taken the place of the handle.
  handle.addEventListener('touchend', (event) => event.preventDefault(), { passive: false });
  handle.addEventListener('click', (event) => event.detail || fold(!folded)); // From the keyboard.
  list.addEventListener('click', () => folded && !moved && fold(false));
}

// ---- Off we go ----

document.body.dataset.view = state.mode;
$('#fold').ariaLabel = 'Riduci l’elenco';
camera.still = still.matches;
still.addEventListener('change', () => (camera.still = still.matches));
resize();
addEventListener('resize', resize);
document.fonts.ready.then(() => {
  names.forget();
  measureWords();
});
await opened;
setMode(state.mode, true);
loadDay();
setInterval(keepUp, 1000);
// Where the browser has already been told that it may, the page opens on the stop where you are.
if (state.mode === 'arrivo' && !state.pinned) here.allowed().then((yes) => yes && !state.pinned && locate());
document.addEventListener('visibilitychange', keepUp);
addEventListener('hashchange', () => location.reload()); // Somebody's link, pasted where the page was already open.

// For the console, and for the tests in a browser.
globalThis.fermate = { state, pulse, camera, light, stops, stage, trip, here };
let last = performance.now();
requestAnimationFrame(function tickTock(now) {
  const seconds = Math.min((now - last) / 1000, 1 / 24);
  last = now;
  if (awake) {
    const start = performance.now();
    awake = false;
    awake = frame(seconds) || awake;
    pulse.frames++;
    pulse.busy += performance.now() - start;
  }
  requestAnimationFrame(tickTock);
});
