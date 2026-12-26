// Serves the site on this computer: npm start
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextBuses } from './hellobus.mjs';

const root = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const port = Number(process.env.PORT) || 4290;

createServer(async (request, response) => {
  const { pathname, searchParams: asked } = new URL(request.url, 'http://localhost');
  if (pathname === '/passaggi') {
    const send = (status, body) => response.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }).end(JSON.stringify(body));
    return nextBuses(asked.get('fermata') ?? '', asked.get('linea') ?? '').then((answer) => send(200, answer), (error) => send(error instanceof RangeError ? 400 : 502, { error: error.message }));
  }
  try {
    const path = decodeURIComponent(pathname);
    const file = normalize(join(root, path.endsWith('/') ? `${path}index.html` : path));
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw 0;
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Non trovato');
  }
})
  .on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `La porta ${port} è occupata. Prova: PORT=4180 npm start` : error.message);
    process.exitCode = 1;
  })
  .listen(port, 'localhost', () => console.log(`Fermate: http://localhost:${port}`));
