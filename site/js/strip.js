// The day at the bottom of the page: the sky hour by hour, how many buses are on the road, and the
// pole you drag to choose when to leave.
import { css, isNight, mix, palette, sunHeight } from './sky.js';
import { clock } from './format.js';

export const BEGINS = 4 * 3600, ENDS = 28 * 3600; // A day of buses goes from four to four.
const STEP = 300;

export function makeStrip(element, { change, grab }) {
  const canvas = element.querySelector('canvas');
  const pole = element.querySelector('.pole');
  const sign = pole.querySelector('span');
  const hours = element.querySelector('.hours');
  const pen = canvas.getContext('2d');
  let width = 0, height = 0, time = 0, date = new Date(0), buses = null, verb = '';

  const x = (seconds) => ((seconds - BEGINS) / (ENDS - BEGINS)) * width;

  function draw() {
    if (!width) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    const most = buses ? Math.max(...buses) : 1;
    for (let left = 0; left < width; left += 2) {
      const seconds = BEGINS + ((left + 1) / width) * (ENDS - BEGINS);
      const sun = sunHeight(date, seconds);
      const { ground, ink } = palette(sun, isNight(sun) ? 1 : 0);
      pen.fillStyle = css(mix(ground, [1, 1, 1], isNight(sun) ? 0.06 : 0.3));
      pen.fillRect(left, 0, 2.5, height);
      if (!buses) continue;
      const at = seconds / STEP, before = Math.floor(at);
      const many = (buses[before] ?? 0) + ((buses[before + 1] ?? 0) - (buses[before] ?? 0)) * (at - before);
      const tall = (many / most) * (height - 6);
      pen.fillStyle = css(mix(ground, ink, 0.62));
      pen.fillRect(left, height - tall, 2.5, tall);
    }
  }

  function put() {
    pole.style.transform = `translateX(${x(time).toFixed(1)}px)`;
    sign.textContent = verb + clock(time);
    const half = sign.offsetWidth / 2;
    sign.style.translate = `${Math.max(half - x(time), Math.min(0, width - half - x(time)))}px 0`;
    pole.setAttribute('aria-valuenow', Math.round(time / 60));
    pole.setAttribute('aria-valuetext', clock(time));
  }

  const choose = (event) => {
    const box = canvas.getBoundingClientRect();
    const seconds = BEGINS + ((event.clientX - box.left) / box.width) * (ENDS - BEGINS);
    change(Math.min(ENDS - 60, Math.max(BEGINS, Math.round(seconds / 60) * 60)));
  };
  element.addEventListener('pointerdown', (event) => {
    if (event.button || event.target.closest('button')) return;
    element.setPointerCapture(event.pointerId);
    grab();
    choose(event);
    pole.focus({ preventScroll: true });
  });
  element.addEventListener('mousedown', (event) => event.preventDefault()); // Or the focus would leave the pole, and the arrows with it.
  element.addEventListener('pointermove', (event) => element.hasPointerCapture(event.pointerId) && choose(event));
  pole.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -300, ArrowDown: -300, ArrowRight: 300, ArrowUp: 300, PageUp: 3600, PageDown: -3600 }[event.key];
    const to = event.key === 'Home' ? BEGINS : event.key === 'End' ? ENDS - 60 : step && time + step;
    if (to === undefined) return;
    event.preventDefault();
    grab();
    change(Math.min(ENDS - 60, Math.max(BEGINS, to)));
  });

  return {
    resize() {
      ({ width, height } = canvas.getBoundingClientRect());
      const every = width < 560 ? 4 : width < 1000 ? 2 : 1;
      hours.replaceChildren(
        ...Array.from({ length: 24 / every + 1 }, (_, i) => {
          const span = document.createElement('span');
          span.textContent = (4 + i * every) % 24;
          span.style.left = `${((i * every) / 24) * 100}%`;
          return span;
        }),
      );
      draw();
      put();
    },
    set time(seconds) {
      time = seconds;
      put();
    },
    /** What happens at that hour, written on the pole and told to those who can't see it. */
    says(text, label) {
      verb = text;
      pole.ariaLabel = label;
      put();
    },
    show(newDate, newBuses) {
      date = newDate;
      buses = newBuses;
      draw();
    },
    /** How many buses are on the road at that moment. */
    buses: (seconds) => buses?.[Math.round(seconds / STEP)] ?? 0,
  };
}
