// The page has the colour of the sky over Bologna at the time you leave.
const LAT = 44.494, LON = 11.343;
const RAD = Math.PI / 180;

/** Rome is one hour ahead of Greenwich, two between the last Sundays of March and October. */
function offset(date) {
  const lastSunday = (month) => {
    const end = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0));
    return Date.UTC(date.getUTCFullYear(), month, end.getUTCDate() - end.getUTCDay());
  };
  return +date >= lastSunday(2) && +date < lastSunday(9) ? 2 : 1;
}

/** Height of the sun in degrees. `date` is midnight UTC of the day, `seconds` the clock in Bologna. */
export function sunHeight(date, seconds) {
  const days = (+date - Date.UTC(2000, 0, 1, 12)) / 86_400_000 + (seconds / 3600 - offset(date)) / 24;
  const mean = (280.46 + 0.9856474 * days) * RAD;
  const anomaly = (357.528 + 0.9856003 * days) * RAD;
  const longitude = mean + (1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = 23.439 * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const sidereal = (18.697375 + 24.065709824279 * days) * 15 * RAD + LON * RAD;
  return Math.asin(Math.sin(LAT * RAD) * Math.sin(declination) + Math.cos(LAT * RAD) * Math.cos(declination) * Math.cos(sidereal - ascension)) / RAD;
}

export const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
export const css = ([r, g, b], alpha = 1) => `rgb(${(r * 255).toFixed(1)} ${(g * 255).toFixed(1)} ${(b * 255).toFixed(1)}${alpha < 1 ? ` / ${alpha}` : ''})`;
const mixed = (a, b, t) => a.map((v, i) => Math.sqrt(v * v + (b[i] * b[i] - v * v) * t));
export const mix = mixed;

// Sun height in degrees, colour of the ground.
const DAY = [[-4, '#eab0c2'], [0, '#f6bfb4'], [3.5, '#ecc9d4'], [7, '#c6d6ea'], [14, '#b7d8ee'], [45, '#a9d6f0']].map(([h, c]) => [h, rgb(c)]);
const NIGHT = [[-16, '#1c2658'], [-10, '#262b66'], [-5, '#3d3273'], [0, '#52387a']].map(([h, c]) => [h, rgb(c)]);
const at = (keys, height) => {
  if (height <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (height < keys[i][0]) return mixed(keys[i - 1][1], keys[i][1], (height - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
  }
  return keys.at(-1)[1];
};

const INK = [rgb('#1a2147'), rgb('#eceefb')];
// Near is what stands out most from the ground, by day and by night. Steps checked for contrast and lightness.
const RAMP = [
  ['#4a0f45', '#86124a', '#bf2342', '#dc4c26', '#d9741a', '#b98a3a'].map(rgb),
  ['#fff4c2', '#ffd766', '#ffa94f', '#fb7a62', '#d95f98', '#9f62bd'].map(rgb),
];
const BUS = [rgb('#e2500f'), rgb('#ffe27a')]; // The orange of the old city buses; by night, their lit windows.
const TRAIL = [rgb('#b3263f'), rgb('#f08a5d')];

/** It gets dark when the sun is this far below the horizon: before, the sky still gives light. */
export const isNight = (height) => height < -3.5;

/** Every colour of the page. `night` goes from 0 to 1 while the light changes. */
export function palette(height, night) {
  const ground = mixed(at(DAY, height), at(NIGHT, height), night);
  const pick = ([day, dark]) => mixed(day, dark, night);
  const ink = pick(INK);
  return {
    ground,
    ink,
    night,
    road: mixed(ground, ink, 0.2 + night * 0.02),
    stop: mixed(ground, ink, 0.42),
    ramp: RAMP[0].map((day, i) => mixed(day, RAMP[1][i], night)),
    bus: pick(BUS),
    trail: pick(TRAIL),
  };
}
