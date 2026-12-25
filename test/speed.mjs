// How long the calculations take: node test/speed.mjs
import { clock, openNetwork, seconds } from './network.mjs';
const { router, stop, name, line, date, network } = await openNetwork();
const time = (label, times, work) => {
  const all = [];
  for (let i = 0; i < times; i++) {
    const start = performance.now();
    work(i);
    all.push(performance.now() - start);
  }
  all.sort((a, b) => a - b);
  console.log(`${label.padEnd(34)} mediana ${all[times >> 1].toFixed(1)} ms, 95% sotto ${all[Math.floor(times * 0.95)].toFixed(1)} ms, massimo ${all.at(-1).toFixed(1)} ms`);
};
const day = date('2027-01-13');
time('Preparare una giornata', 5, (i) => router.day(day + i));
const count = network.stops.x.length;
const any = (i) => (i * 7919) % count;
time('Reach, ore 8:30, fermate a caso', 400, (i) => router.reach(day, any(i), seconds('8:30')));
time('Reach dalla Stazione Centrale', 200, () => router.reach(day, stop(1), seconds('8:30')));
time('Ultimo per casa', 100, (i) => router.home(day, any(i), seconds('20:00')));
time('Incontro tra tre persone', 100, (i) => router.meet(day, [any(i), any(i + 1), any(i + 2)], seconds('18:30')));
const plan = router.day(day);
console.log(`Giornata: ${plan.trips} corse, ${plan.count} passaggi da una fermata alla successiva, ${router.near.length} tratti a piedi`);
const show = (j) => j && `${clock(j.leaves)} → ${clock(j.arrives)}: ` + j.steps.map((s) => (s.line === undefined ? `a piedi fino a ${name(s.to)} (${clock(s.arrives)})` : `${line(s.line)} ${clock(s.leaves)} ${name(s.from)} → ${name(s.to)} ${clock(s.arrives)}`)).join(' | ');
if (process.argv[2]) console.log(show(router.journey(day, stop(process.argv[2]), seconds(process.argv[4] ?? '8:30'), stop(process.argv[3]))));
