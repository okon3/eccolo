// What the page says. Every view is a sentence whose underlined parts can be changed.
import { clock, dayName, minutes, number } from './format.js';

const element = (tag, props = {}, ...children) => {
  const it = Object.assign(document.createElement(tag), props);
  it.append(...children.filter((child) => child !== null && child !== undefined && child !== ''));
  return it;
};

export function makeText({ stops, lines, act }) {
  const title = document.querySelector('#say h1');
  const hint = document.querySelector('#hint');
  const steps = document.querySelector('#steps');
  const sign = document.querySelector('#sign');
  const live = {}; // The numbers that change while the light moves.
  let said = '', hinted = '', stepped = '', signed = '';

  /** A line's number on its own colour, as on the front of the bus. */
  function plate(line) {
    const [text, colour] = lines[line];
    const [r, g, b] = [0, 2, 4].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255);
    const bright = 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2;
    const it = element('b', { className: 'plate' }, text);
    it.style.cssText = `background:#${colour};color:${bright > 0.3 ? '#14193a' : '#fff'}`;
    return it;
  }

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
  const parts = {
    stop: (stop) => choice(stops.name(stop), act.find),
    day: (date) => choice(dayName(date), act.when),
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
      const focused = document.activeElement?.closest?.('#say h1') ? [...title.querySelectorAll('.choice')].indexOf(document.activeElement) : -1;
      title.replaceChildren(...sentences[mode](state));
      if (focused >= 0) title.querySelectorAll('.choice')[focused]?.focus();
      return true;
    },
    /** `last`: what it will say in the end. Its room is kept, so that the sentence doesn't break elsewhere halfway. */
    number(name, text, last) {
      if (!live[name]) return;
      if (live[name].textContent !== text) live[name].textContent = text;
      if (last && live[name].dataset.last !== last) live[name].dataset.last = last;
    },
    hint(text) {
      if (same(text, hinted)) return false;
      hinted = text;
      hint.textContent = text;
      hint.hidden = !text;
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
    sign(stop, note, next) {
      const key = JSON.stringify([stop, note, next]);
      if (same(key, signed)) return;
      signed = key;
      const town = stops.town(stop);
      sign.replaceChildren(
        element('strong', {}, stops.name(stop)),
        element('small', {}, `${stops.street(stop)}${town && town !== 'Bologna' ? `, ${town}` : ''}`),
        ...(note ? [element('span', { className: 'note' }, note)] : []),
        ...(next?.length ? [element('span', { className: 'next' }, ...next.slice(0, 5).map(({ line, leaves }) => element('span', {}, plate(line), clock(leaves))))] : []),
        element('span', { className: 'code' }, stops.code[stop]),
      );
    },
    count: (value) => (value === 1 ? '1 fermata.' : `${number(value)} fermate.`),
  };
}
