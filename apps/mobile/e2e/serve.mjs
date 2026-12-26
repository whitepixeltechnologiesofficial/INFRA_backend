// Serves the browser build of the phone app (single page) for the tests.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const [root, port = '8081'] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.json': 'application/json' };
createServer((q, r) => {
  const p = join(root, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)));
  const f = p.startsWith(root) && existsSync(p) && statSync(p).isFile() ? p : join(root, 'index.html');
  r.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream' });
  createReadStream(f).pipe(r);
}).listen(Number(port), () => console.log(`phone app on http://localhost:${port}`));
