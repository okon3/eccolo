// Asks TPER's Hello Bus for the next buses of a line at a stop, on behalf of the page.
const SERVICE = process.env.HELLOBUS ?? 'https://hellobuswsweb.tper.it/web-services/hellobus.asmx/QueryHellobus';
const KEEP = 20_000, MOST = 500;
const answers = new Map(); // The same question from many people is one question.

/** "TperHellobus: 27B DaSatellite 09:16 (Bus6111 CON PEDANA), 27A Previsto 09:28" */
export function read(text) {
  if (text.includes('HellobusHelp:')) return []; // A stop or a line it doesn't follow.
  if (!text.includes('TperHellobus:')) throw new Error(text.replace(/<[^>]*>/g, '').trim().slice(0, 200));
  return [...text.matchAll(/([A-Z0-9]+) (DaSatellite|Previsto) (\d\d):(\d\d)/g)].map(([, line, how, h, m]) => ({ line, h: Number(h), m: Number(m), satellite: how === 'DaSatellite' }));
}

export async function nextBuses(stop, line) {
  if (!/^\d{1,9}$/.test(stop) || !/^[A-Z0-9]{1,4}$/.test(line)) throw new RangeError('Fermata o linea non valida');
  const key = `${stop}|${line}`, known = answers.get(key);
  if (known && Date.now() - known.at < KEEP) return known.answer;
  const answer = fetch(`${SERVICE}?fermata=${stop}&oraHHMM=&linea=${line}`, { signal: AbortSignal.timeout(8000) }).then(async (response) => {
    if (!response.ok) throw new Error(`Hello Bus: ${response.status}`);
    return { buses: read(await response.text()) };
  });
  answers.delete(key);
  answers.set(key, { at: Date.now(), answer });
  if (answers.size > MOST) answers.delete(answers.keys().next().value);
  answer.catch(() => answers.delete(key));
  return answer;
}
