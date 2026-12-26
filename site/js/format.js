const DAY = 86_400_000;
const long = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const thousands = new Intl.NumberFormat('it-IT', { useGrouping: 'always' });

export const clock = (seconds) => {
  const minutes = Math.floor(seconds / 60 + 1e-6);
  return `${Math.floor(minutes / 60) % 24}:${String(minutes % 60).padStart(2, '0')}`;
};
export const number = (value) => thousands.format(value);
export const minutes = (value) => {
  const whole = Math.round(value);
  if (whole < 60) return whole === 1 ? '1 minuto' : `${whole} minuti`;
  const rest = whole % 60;
  return `${Math.floor(whole / 60)} h${rest ? ` ${rest} min` : ''}`;
};
/** What can be read on a colour: the front of a bus. */
export const inkOn = (colour) => {
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255);
  return 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2 > 0.3 ? '#14193a' : '#ffffff';
};
export const dayName = (date) => long.format(date);
export const fullDate = (date) => full.format(date);
export const toISO = (date) => new Date(date).toISOString().slice(0, 10);
export const addDays = (date, days) => new Date(+date + days * DAY);
