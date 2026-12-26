// What the page says. Every view is a sentence whose underlined parts can be changed.
import { clock, dayName, inkOn, minutes, number } from './format.js';

const element = (tag, props = {}, ...children) => {
  const it = Object.assign(document.createElement(tag), props);
  it.append(...children.filter((child) => child !== null && child !== undefined && child !== ''));
  return it;
};

export function makeText({ stops, lines, act }) {
  const title = document.querySelector('#say h1');
  const hint = document.querySelector('#hint');
  const steps = document.querySelector('#steps');
  const acts = document.querySelector('#acts');
  const sign = document.querySelector('#sign');
  const live = {}; // The numbers that change while the light moves.
  let said = '', hinted = '', stepped = '', signed = '', offered = '', offers = [];

  /** A line's number on its own colour, as on the front of the bus. */
  function plate(line) {
    const [text, colour] = lines[line];
    const it = element('b', { className: 'plate' }, text);
    it.style.cssText = `background:#${colour};color:${inkOn(colour)}`;
    return it;
  }
  /** Replaces what is in the panel. Whoever is there with the keyboard, or has scrolled, stays where they are. */
  function fill(...children) {
    const { key } = document.activeElement?.closest?.('#steps [data-key]')?.dataset ?? {};
    const { scrollTop } = steps;
    steps.replaceChildren(...children.filter(Boolean));
    steps.scrollTop = scrollTop;
    if (key) steps.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }
  /** Seen by a satellite, not just due. */
  const seen = () => {
    const it = element('span', { className: 'seen', role: 'img', ariaLabel: 'in tempo reale' });
    it.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12"><path d="M2 10.5A8.5 8.5 0 0 1 10.5 2M5.5 10.5a5 5 0 0 1 5-5"/><circle cx="9.6" cy="9.6" r="1.6"/></svg>';
    return it;
  };
  const lateness = ({ time, due, satellite }) => {
    if (!satellite) return '';
    const late = Math.floor(time / 60) - Math.floor(due / 60);
    return late >= 2 ? `${late} minuti di ritardo` : late <= -2 ? `${-late} minuti di anticipo` : 'in orario';
  };
  /** Worth a warning: a couple of minutes is how buses are. */
  const isLate = ({ time, due, satellite }) => satellite && Math.abs(time - due) >= 240;
  /** How long until then, for those who are waiting. Beyond an hour the clock says it better. */
  const until = (time, now) => {
    const left = Math.floor(time / 60) - Math.floor(now / 60);
    return now === null || left >= 60 ? clock(time) : left <= 0 ? 'adesso' : `${left} min`;
  };

  /** A part of the sentence you can change. Not a <button>: those can't break across lines like words do. */
  const choice = (text, run) => {
    const it = element('span', { role: 'button', tabIndex: 0, className: 'choice', onclick: () => run(it) }, text);
    it.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      run(it);
    });
    return it;
  };
  /** The cross after a stop takes it away. It is drawn by the style: it's not a word of the sentence. */
  const cross = (what, stop, run) => {
    const it = choice('', run);
    it.className = 'cross';
    it.ariaLabel = `Togli la ${what}, ${stops.name(stop)}`;
    return it;
  };
  const parts = {
    stop: (stop) => choice(stops.name(stop), act.find),
    goal: (words) => choice(words, act.goal),
    from: (stop) => [parts.stop(stop), cross('partenza', stop, act.noStart)],
    to: (stop) => [parts.goal(stops.name(stop)), cross('destinazione', stop, act.noGoal)],
    day: (date, near) => choice(near || dayName(date), act.when),
    time() {
      live.time = choice('', act.hour);
      live.time.classList.add('live');
      return live.time;
    },
    long: (limit) => choice(`${limit} minuti`, act.long),
    live(name) {
      live[name] = element('span', { className: 'live' });
      return live[name];
    },
  };

  const sentences = {
    parti: (s) =>
      s.goal >= 0
        ? ['Da ', ...parts.from(s.stop), ' a ', ...parts.to(s.goal), ', ', parts.day(s.date, s.near), ' alle ', parts.time(), '.']
        : ['Da ', ...parts.from(s.stop), ', ', parts.day(s.date, s.near), ' alle ', parts.time(), '. ', parts.goal('Dove\u00a0vai?')],
    dove: (s) => (s.goal >= 0 ? ['Per andare a ', ...parts.to(s.goal), ', da dove parti?'] : ['Da dove parti?']),
    arrivo: (s) => ['Da ', parts.stop(s.stop), ', ', parts.day(s.date), ' alle ', parts.time(), ', in ', parts.long(s.limit), ' arrivi a ', parts.live('count')],
    tempo: (s) => ['La città a ', parts.long(s.limit), ' da ', parts.stop(s.stop), ', ', parts.day(s.date), ' alle ', parts.time(), '. Più lontano vuol dire più tempo.'],
    incontro: (s) =>
      s.sources.length < 2
        ? ['Una persona parte da ', parts.stop(s.stop), ', ', parts.day(s.date), ' alle ', parts.time(), '. E l’altra?']
        : [`Partendo in ${['due', 'tre', 'quattro', 'cinque'][s.sources.length - 2]} `, parts.day(s.date), ' alle ', parts.time(), ...(s.best >= 0 ? [', il posto migliore per trovarsi è ', stops.name(s.best), ', alle ', parts.live('meet'), '.'] : [', entro un’ora e mezza non c’è un posto dove trovarsi.'])],
    casa: (s) => ['Vuoi essere a casa, vicino a ', parts.stop(s.stop), ', ', parts.day(s.date), ' alle ', parts.time(), '. Da\u00a0dove\u00a0parti?'],
    giornata: (s) => ['Sono le ', parts.time(), ' di ', parts.day(s.date), '. In strada ci sono ', parts.live('buses'), '.'],
  };

  const same = (key, before) => key === before;

  return {
    plate,
    /** The sentence is rebuilt only when its subject changes; numbers are updated in place. */
    say(mode, state) {
      const key = JSON.stringify([mode, state]);
      if (same(key, said)) return false;
      said = key;
      const focused = document.activeElement?.closest?.('#say h1') ? [...title.querySelectorAll('[role=button]')].indexOf(document.activeElement) : -1;
      title.replaceChildren(...sentences[mode](state));
      if (focused >= 0) title.querySelectorAll('[role=button]')[focused]?.focus();
      return true;
    },
    /** `last`: what it will say in the end. Its room is kept, so that the sentence doesn't break elsewhere halfway. */
    number(name, text, last) {
      if (!live[name]) return;
      if (live[name].textContent !== text) live[name].textContent = text;
      if (last && live[name].dataset.last !== last) live[name].dataset.last = last;
    },
    /** `answer`: not advice, but what came of something you did. It is always shown. */
    hint(text, answer) {
      if (same(text, hinted)) return false;
      hinted = text;
      hint.toggleAttribute('data-answer', answer);
      hint.textContent = text;
      hint.hidden = !text;
      return true;
    },
    /** What you can do, under the sentence. */
    acts(list) {
      offers = list; // The words may be the same as before, and what they do another thing.
      const key = JSON.stringify(list.map(({ text, busy }) => [text, busy]));
      if (same(key, offered)) return false;
      offered = key;
      const focused = [...acts.children].indexOf(document.activeElement);
      acts.hidden = !list.length;
      acts.replaceChildren(
        ...list.map(({ id, text, busy, first }, i) => {
          const it = element('button', { type: 'button', className: first ? 'solid' : 'soft', onclick: () => offers[i].run(it) }, text);
          if (id) it.id = id;
          if (busy) it.ariaBusy = true;
          return it;
        }),
      );
      if (focused >= 0) acts.children[Math.min(focused, list.length - 1)]?.focus();
      return true;
    },
    /** The board of the stop. `now` is null when the hour is not the present one: then there are only clocks. */
    board({ soon, later, over, absent, now, titles, live }) {
      const key = JSON.stringify([soon, later, over, absent, now === null ? null : Math.floor(now / 60), titles, live]);
      if (same(key, stepped)) return false;
      stepped = key;
      steps.hidden = false;
      const row = ({ line, towards, buses }) => {
        const [first, ...others] = buses.slice(0, 4);
        const left = until(first.time, now);
        const clocks = left === clock(first.time) ? others : [first, ...others.slice(0, 2)];
        const late = lateness(first);
        return element(
          'li',
          {},
          plate(line),
          element('span', { className: 'to' }, towards, late ? element('small', { className: isLate(first) ? 'late' : '' }, late) : ''),
          element('span', { className: 'wait' }, element('b', {}, left, first.satellite ? seen() : ''), clocks.length ? element('small', {}, ...clocks.map(({ time }) => element('time', {}, clock(time)))) : ''),
        );
      };
      const off = ({ line, text }) => element('li', {}, plate(line), element('span', {}, text));
      const part = (title, list, make, name) => (list.length ? [element('h3', {}, title), element('ol', { className: name }, ...list.map(make))] : []);
      fill(
        element('h2', {}, titles.soon),
        soon.length ? element('ol', { className: 'board' }, ...soon.map(row)) : element('p', {}, titles.none),
        ...part(titles.later, later, row, 'board'),
        ...part(titles.over, over, off, 'gone'),
        ...part(titles.absent, absent, off, 'gone'),
        element('p', { className: 'source' }, ...(live ? [seen(), ' Visto dal satellite di TPER. Gli altri sono orari programmati.'] : ['Orari programmati: ritardi e deviazioni non ci sono.'])),
      );
      return true;
    },
    /** How to get there: the next journeys, and one of them stop by stop. */
    ways({ title, ways, open, now, note, pick }) {
      const key = JSON.stringify([title, ways, open, now === null ? null : Math.floor(now / 60), note]);
      if (same(key, stepped)) return false;
      stepped = key;
      steps.hidden = false;
      const rides = (way) => way.steps.filter((step) => step.line !== undefined);
      const long = (way) => minutes((way.arrives - way.leaves) / 60).replace(/ minut[oi]/, ' min');
      const place = (stop, time, what, name = '') => element('li', { className: `place ${name}` }, element('time', {}, time), element('span', {}, element('b', {}, stops.name(stop)), what ? element('small', {}, what) : ''));
      const legs = (way) => {
        const list = element('ol', { className: 'legs' }, place(way.steps[0].from, '', ''));
        way.steps.forEach((step, i) => {
          const then = way.steps[i + 1], bus = step.bus;
          const long = minutes(Math.max(1, (step.arrives - step.leaves) / 60));
          const [from, to] = [step.from, step.to];
          if (step.line === undefined) {
            const twin = stops.name(from) === stops.name(to);
            list.append(element('li', { className: 'walk' }, element('time', {}), element('span', {}, twin ? `A piedi all’altra fermata con lo stesso nome, codice ${stops.code[to]}` : 'A piedi', element('small', {}, long))));
          } else {
            const ride = element('li', { className: 'ride' }, element('time', {}, clock(bus?.time ?? step.leaves), bus?.satellite ? seen() : ''), element('span', {}, plate(step.line), ` verso ${step.towards}`, element('small', {}, `${step.calls === 1 ? '1 fermata' : `${step.calls} fermate`}, ${long}`), bus && lateness(bus) ? element('small', { className: isLate(bus) ? 'late' : '' }, lateness(bus)) : ''));
            ride.style.setProperty('--line', `#${lines[step.line][1]}`);
            list.append(ride);
          }
          const next = then && way.steps.slice(i + 1).find((one) => one.line !== undefined);
          const wait = next && step.line !== undefined ? `Scendi e prendi il ${lines[next.line][0]}${then === next ? `: ${minutes(Math.max(1, (next.leaves - step.arrives) / 60))} per cambiare` : ''}` : '';
          list.append(place(to, step.line === undefined && then ? '' : clock(step.arrives), then ? wait : '', then ? '' : 'end'));
        });
        return list;
      };
      fill(
        element('h2', {}, ...title.map((part) => (typeof part === 'number' ? plate(part) : part))),
        note ? element('p', { className: 'late' }, note) : '',
        element(
          'ol',
          { className: 'ways' },
          ...ways.map((way) => {
            const button = element(
              'button',
              { type: 'button', ariaExpanded: way.i === open, onclick: () => pick(way.i) },
              element('b', {}, `${clock(way.leaves)}–${clock(way.arrives)}`),
              element('span', { className: 'plates' }, ...rides(way).map((ride) => plate(ride.line))),
              element('span', { className: 'sum' }, way.gone ? 'partito' : way.lost ? 'non risulta' : `${rides(way).length ? '' : 'a piedi, '}${long(way)}`),
            );
            button.dataset.key = way.key;
            return element('li', {}, button, way.i === open ? legs(way) : '');
          }),
        ),
      );
      return true;
    },
    /** Nothing goes there. */
    nothing(words) {
      if (same(words, stepped)) return false;
      stepped = words;
      steps.hidden = false;
      fill(element('p', {}, words));
      return true;
    },
    /** How to get there, one leg for each line. */
    journey(journey, { from, title: heading, action } = {}) {
      const key = JSON.stringify([journey, from, heading, Boolean(action)]);
      if (same(key, stepped)) return false;
      stepped = key;
      steps.hidden = !journey;
      if (!journey) return true;
      const list = element('ol');
      for (const step of journey.steps) {
        const walk = step.line === undefined;
        if (walk && step.arrives - step.leaves < 45) continue; // Across the road.
        list.append(
          element(
            'li',
            {},
            element('time', {}, clock(step.leaves)),
            walk ? element('span', { className: 'walk' }, 'a piedi') : plate(step.line),
            element('span', {}, walk ? `fino a ${stops.name(step.to)}, ${minutes(Math.max(1, (step.arrives - step.leaves) / 60))}` : `da ${stops.name(step.from)} a ${stops.name(step.to)}`),
          ),
        );
      }
      list.append(element('li', { className: 'end' }, element('time', {}, clock(journey.arrives)), element('span', {}, 'arrivo')));
      steps.replaceChildren(element('h2', {}, heading), list);
      if (action) steps.append(element('button', { type: 'button', className: 'solid', onclick: action.run }, action.text));
      return true;
    },
    /** One line for each person who is on the way. */
    people(rows, heading) {
      const key = JSON.stringify([rows, heading]);
      if (same(key, stepped)) return false;
      stepped = key;
      steps.hidden = !rows;
      if (!rows) return true;
      const list = element('ol', { className: 'people' });
      for (const { stop, long, journey, remove } of rows) {
        const rides = journey?.steps.filter((step) => step.line !== undefined) ?? [];
        list.append(
          element(
            'li',
            {},
            element('span', { className: 'who' }, 'Da ', stops.name(stop)),
            element('span', { className: 'how' }, Number.isFinite(long) ? (long < 0.5 ? 'già qui' : minutes(long)) : 'non ci arriva', ...rides.map((ride) => plate(ride.line)), journey && !rides.length && long >= 0.5 ? element('span', { className: 'walk' }, 'a piedi') : ''),
            remove ? element('button', { type: 'button', className: 'remove', ariaLabel: `Togli ${stops.name(stop)}`, onclick: () => act.remove(stop) }, 'Togli') : null,
          ),
        );
      }
      steps.replaceChildren(...(heading ? [element('h2', {}, heading)] : []), list);
      return true;
    },
    none() {
      if (!stepped) return false;
      stepped = '';
      steps.hidden = true;
      return true;
    },
    /** The sign on its pole, over a stop. `next`: buses about to leave. */
    sign(stop, note, next, rides) {
      const key = JSON.stringify([stop, note, next, rides]);
      if (same(key, signed)) return;
      signed = key;
      const town = stops.town(stop);
      sign.replaceChildren(
        element('strong', {}, stops.name(stop)),
        element('small', {}, `${stops.street(stop)}${town && town !== 'Bologna' ? `, ${town}` : ''}`),
        ...(note ? [element('span', { className: 'note' }, note)] : []),
        ...(rides?.length ? [element('span', { className: 'next' }, ...rides.map((line) => plate(line)))] : []),
        ...(next?.length ? [element('span', { className: 'next' }, ...next.slice(0, 5).map(({ line, leaves }) => element('span', {}, plate(line), clock(leaves))))] : []),
        element('span', { className: 'code' }, stops.code[stop]),
      );
    },
    count: (value) => (value === 1 ? '1 fermata.' : `${number(value)} fermate.`),
  };
}
