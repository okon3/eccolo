// Downloads the current TPER open data into raw/ (not in the repository).
//
//   node tools/fetch-data.mjs
//
// The list of current versions is itself a dataset, "opendata-versione".
import { mkdir, writeFile } from 'node:fs/promises';

const SITE = 'https://solweb.tper.it/web/tools/open-data';
const WANTED = [
  ['gommagtfsbo', 'zip'],
  ['gommagtfsfe', 'zip'],
  ['gtfsmex', 'zip'],
  ['fermate', 'csv'],
];

async function download(name, version, format) {
  const url = `${SITE}/open-data-download.aspx?source=solweb.tper.it&filename=${name}&version=${version}&format=${format}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`${name}: il sito TPER ha risposto ${response.status}`);
  const body = Buffer.from(await response.arrayBuffer());
  // When a file is missing the site answers 200 with a web page.
  const right = format === 'zip' ? body.readUInt32LE(0) === 0x04034b50 : !body.subarray(0, 200).toString().includes('<');
  if (!right) throw new Error(`${name}: al posto del file ${format} il sito TPER ha mandato altro`);
  return { url, body };
}

try {
  const list = (await download('opendata-versione', '1', 'csv')).body.toString().trim().split(/\r?\n/).slice(1);
  const current = Object.fromEntries(list.map((row) => row.split(';')));
  const sources = [];
  await mkdir('raw', { recursive: true });
  for (const [name, format] of WANTED) {
    if (!current[name]) throw new Error(`${name} non è più nell'elenco degli open data TPER`);
    const { url, body } = await download(name, current[name], format);
    await writeFile(`raw/${name}.${format}`, body);
    sources.push({ name, version: current[name], url, bytes: body.length });
    console.log(`${name.padEnd(12)} versione ${current[name]}  ${(body.length / 1e6).toFixed(1)} MB`);
  }
  const today = new Date().toISOString().slice(0, 10);
  await writeFile('raw/sources.json', JSON.stringify({ downloaded: today, page: `${SITE}/open-data.aspx`, sources }, null, 2));
} catch (error) {
  console.error(`Dati non scaricati: ${error.message}`);
  console.error(`Controlla la pagina ${SITE}/open-data.aspx`);
  process.exitCode = 1;
}
