// Reads what TPER publishes: zip archives of CSV tables. No dependencies.
import { inflateRawSync } from 'node:zlib';

/** The files inside a zip archive, as a map from name to text. */
export function unzip(archive) {
  // The table of contents is at the end of the file, before an optional comment.
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip archive');
  const files = new Map();
  let at = archive.readUInt32LE(end + 16);
  for (let left = archive.readUInt16LE(end + 10); left > 0; left--) {
    if (archive.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged zip archive');
    const method = archive.readUInt16LE(at + 10);
    const packed = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const body = archive.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported compression ${method}`);
    files.set(name, method ? inflateRawSync(body) : body);
    at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
  }
  return files;
}

/** Calls `visit(row)` for every line of a CSV table; `row` is an array in the order of `columns`. */
export function readTable(text, columns, visit, separator = ',') {
  const body = text.toString('utf8').replace(/^\uFEFF/, '');
  let at = 0;
  const next = () => {
    const row = [];
    let field = '';
    for (;;) {
      if (body[at] === '"') {
        for (at++; at < body.length; at++) {
          if (body[at] !== '"') field += body[at];
          else if (body[at + 1] === '"') field += body[at++];
          else break;
        }
        at++;
      } else {
        const start = at;
        while (at < body.length && body[at] !== separator && body[at] !== '\n') at++;
        field += body.slice(start, at).replace(/\r$/, '');
      }
      if (body[at] === separator) {
        row.push(field);
        field = '';
        at++;
      } else if (at >= body.length || body[at] === '\n') {
        row.push(field);
        at++;
        return row;
      }
    }
  };
  const header = next();
  const places = columns.map((column) => header.indexOf(column));
  while (at < body.length) {
    const row = next();
    if (row.length > 1 || row[0]) visit(places.map((place) => (place < 0 ? '' : row[place])));
  }
}
