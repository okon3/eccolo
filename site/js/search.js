// Finding a stop by name.
const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function makeSearch(panel, { stops, choose }) {
  const input = panel.querySelector('input');
  const list = panel.querySelector('ul');
  let places = null, found = [], active = 0;

  /** The two sides of a road have the same name: one entry, at the busier pole. */
  function index() {
    const byName = new Map();
    for (let i = 0; i < stops.count; i++) {
      const key = `${stops.name(i)}|${stops.town(i)}`;
      const place = byName.get(key);
      if (!place) byName.set(key, { stop: i, text: plain(`${stops.name(i)} ${stops.town(i)}`), name: plain(stops.name(i)), weight: stops.passages[i] });
      else if (stops.passages[i] > stops.passages[place.stop]) place.stop = i;
      if (place) place.weight += stops.passages[i];
    }
    return [...byName.values()];
  }

  function look() {
    places ??= index();
    const words = plain(input.value).split(' ').filter(Boolean);
    const code = input.value.trim();
    const score = (place) => place.weight + (place.name.startsWith(words.join(' ')) ? 1e6 : 0) + (stops.code[place.stop] === code ? 1e7 : 0);
    const exact = stops.code.indexOf(code);
    found = places.filter((place) => words.every((word) => place.text.startsWith(word) || place.text.includes(` ${word}`)));
    if (exact >= 0) found.push({ stop: exact, name: '', weight: 0 });
    found = found.sort((a, b) => score(b) - score(a)).slice(0, 7);
    active = 0;
    list.replaceChildren(
      ...found.map(({ stop }, i) => {
        const item = document.createElement('li');
        item.id = `trovata-${i}`;
        item.role = 'option';
        const town = document.createElement('small');
        town.textContent = stops.town(stop);
        item.append(stops.name(stop), ' ', town);
        item.addEventListener('pointerdown', (event) => event.preventDefault());
        item.addEventListener('click', () => take(i));
        return item;
      }),
    );
    if (!found.length) {
      const none = document.createElement('li');
      none.className = 'none';
      none.textContent = 'Nessuna fermata con questo nome. Prova con la via o con una parola sola.';
      list.append(none);
    }
    mark();
  }
  function mark() {
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', i === active));
    input.setAttribute('aria-activedescendant', found.length ? `trovata-${active}` : '');
  }
  function take(i) {
    if (!found[i]) return;
    const { stop } = found[i];
    panel.hidePopover();
    choose(stop);
  }
  input.addEventListener('input', look);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') take(active);
    else if (event.key === 'Escape') {
      // Browsers empty the field first, and close at the second press.
      event.preventDefault();
      event.stopPropagation();
      panel.hidePopover();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1);
      mark();
    }
  });
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    input.value = '';
    look();
  });
  panel.addEventListener('toggle', (event) => event.newState === 'open' && input.focus());
}
