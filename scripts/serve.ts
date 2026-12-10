// The course page, on a local address: npm run server
// Serves the diagrams folder and nothing else, read-only, GET and HEAD only.
// Same rule as the agent's own file tools: a path is checked on paper, then
// on disk, so ../ and a shortcut cannot climb out of the folder.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';

const ROOT = resolve('.agents/diagrams');
const HOME_PAGE = '/ai-agent-harness.html';
const HOST = '127.0.0.1';
const port = Number(process.env.PORT ?? 4321);

if (!Number.isSafeInteger(port) || port < 1) {
  throw new Error(`PORT must be a positive integer, got "${process.env.PORT}"`);
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/** Check 1, on paper: a relative path that is still inside the folder. */
function lexical(path: string): string {
  const full = resolve(ROOT, `.${path}`);
  const rel = relative(ROOT, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Path is outside the folder');
  }
  return full;
}

/** Check 2, on disk: the real file is inside the real folder. */
async function checked(path: string): Promise<string> {
  const full = lexical(path);
  const real = await realpath(full);
  const rel = relative(await realpath(ROOT), real);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Path is outside the folder');
  }
  return real;
}

const server = createServer(async (request, response) => {
  const send = (status: number, text: string) => {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(`${text}\n`);
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(405, 'Only GET and HEAD');
  }
  let path: string;
  try {
    const url = new URL(request.url ?? '/', `http://${HOST}:${port}`);
    path = decodeURIComponent(url.pathname);
  } catch {
    return send(400, 'Bad path');
  }
  try {
    const full = await checked(path === '/' ? HOME_PAGE : path);
    const info = await stat(full);
    if (!info.isFile()) return send(404, 'Not found');
    response.writeHead(200, {
      'content-type': TYPES[extname(full)] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': 'no-store'
    });
    if (request.method === 'HEAD') return response.end();
    createReadStream(full).pipe(response);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return send(404, 'Not found');
    send(403, error instanceof Error ? error.message : String(error));
  }
});

server.on('error', (error) => {
  const code = (error as NodeJS.ErrnoException).code;
  // A busy port is a message for the person, not a stack trace.
  console.error(code === 'EADDRINUSE'
    ? `Port ${port} is busy. Try: PORT=4322 npm run server`
    : `Server error: ${error.message}`);
  process.exit(1);
});

server.listen(port, HOST, () => {
  console.log(`The course page is at http://${HOST}:${port}/`);
  console.log('Serving .agents/diagrams/ only. Press Ctrl+C to stop.');
});
