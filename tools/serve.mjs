// Minimal static server for local testing: npm run serve  ->  http://localhost:8080
// (Service workers need http://localhost or HTTPS; opening index.html as a file won't work.)
// Listens on this computer only (127.0.0.1). Set HOST=0.0.0.0 to test from a phone on your Wi-Fi.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, relative, sep, isAbsolute } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
const root = process.cwd();
const port = +process.env.PORT || 8080;
const host = process.env.HOST || '127.0.0.1';

createServer(async (req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p.endsWith('/')) p += 'index.html';
  const file = resolve(root, '.' + p);
  const rel = relative(root, file);
  // Stay inside the project, and never serve dot-folders (.git) or node_modules.
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).some((s) => s.startsWith('.') || s === 'node_modules')) {
    res.writeHead(403).end(); return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, host, () => console.log(`Ripple at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
