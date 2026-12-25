// TPER writes everything in capitals: STAZIONE CENTRALE, SAN LAZZARO DI SAVENA.
const SMALL = new Set('di da del della delle dei degli dello dal dalla al alla alle ai agli allo e ed in nel nella con su sul sulla per la le lo gli i a o'.split(' '));
const JOINED = new Set(['d', 'l', 'dell', 'dall', 'all', 'nell', 'sull']);
const KEPT = new Set(['FS', 'BV', 'SP', 'SS', 'ACI', 'CNR', 'ENEA', 'INPS', 'CUP', 'ITC', 'ATC', 'SFM', 'BLQ', 'AUSL', 'COOP', 'FICO', 'CAAB', 'IPSIA', 'ITIS', 'USL', 'CRI', 'IKEA', 'CAR', 'ENEL', 'HERA', 'AV']);

/** TPER has no accents: Citta', Nicolo'. Short words such as Ca' and Fra' really end with an apostrophe. */
const ACCENT = { a: 'à', e: 'é', i: 'ì', o: 'ò', u: 'ù' };
const accented = (word) => (/^\p{L}{3,}[aeiou]'$/u.test(word) || word === "Piu'" ? word.slice(0, -2) + (word === "Caffe'" ? 'è' : ACCENT[word.at(-2)]) : word);

export function readable(text) {
  return text
    .replace(/[`´]/g, "'")
    .replace(/@/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\p{L}\d]+('?)/gu, (word, apostrophe, at) => {
      const bare = word.replace("'", '');
      if (KEPT.has(bare) || /^[IVX]{2,}$/.test(bare)) return word;
      const low = word.toLowerCase();
      if (at > 0 && (SMALL.has(low) || (apostrophe && JOINED.has(bare.toLowerCase())))) return low;
      return accented(low[0].toUpperCase() + low.slice(1));
    });
}
