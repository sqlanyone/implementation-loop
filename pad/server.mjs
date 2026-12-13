import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync, closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { delimiter, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectDirectory = fileURLToPath(new URL('..', import.meta.url));
const loopback = '127.0.0.1';
const windows = process.platform === 'win32';
const systemPath = windows ? '' : '/usr/bin:/bin';
const maxTextBytes = 4 * 1024 * 1024;
const maxBodyBytes = 12 * maxTextBytes + 1024;
const maxOutputBytes = 128 * 1024;
const sessionPattern = /^\d{8}-\d{6}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const entryExtensions = new Set(['.py', '.ts', '.mts', '.cts']);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const reservedWindowsName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function visibleName(name) {
  return name && !name.startsWith('.') && !/[ .]$/.test(name) &&
    !reservedWindowsName.test(name) && !/[\u0000-\u001f\u007f\\:*?"<>|]/u.test(name);
}

function visibleParts(value) {
  const parts = typeof value === 'string' ? value.split('/') : [];
  if (!parts.length || !parts.every(visibleName)) throw new RequestError(400, 'Use a visible relative path.');
  return parts;
}

function inspectPath(root, parts, { directory = false, missing = false } = {}) {
  let path = root;
  let stat;
  for (const [index, name] of parts.entries()) {
    path = join(path, name);
    stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      if (missing) return null;
      throw new RequestError(404, 'Path does not exist.');
    }
    if (stat.isSymbolicLink()) {
      throw new RequestError(403, 'Symbolic links are unavailable.');
    }
    const needsDirectory = directory || index < parts.length - 1;
    if (needsDirectory ? !stat.isDirectory() : !stat.isFile()) {
      throw new RequestError(404, 'Path does not exist.');
    }
  }
  return { path, stat };
}

function listFiles(root, parts, prefix = '') {
  const { path } = inspectPath(root, parts, { directory: true });
  const files = [];
  for (const item of readdirSync(path, { withFileTypes: true })) {
    if (!visibleName(item.name) || item.name === '__pycache__') continue;
    const relativePath = prefix + item.name;
    if (item.isDirectory()) {
      files.push(...listFiles(root, [...parts, item.name], relativePath + '/'));
    } else if (item.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

// Include changes to other files, such as a test edited by the interviewer.
function workspaceSnapshot(root, work) {
  const files = listFiles(root, work).sort();
  const hash = createHash('sha256');
  for (const name of files) {
    const { stat } = inspectPath(root, [...work, ...name.split('/')]);
    hash.update(JSON.stringify([name, stat.size, stat.mtimeMs, stat.ctimeMs]));
  }
  return { files, revision: hash.digest('hex') };
}

function readText(info, absentText) {
  if (!info) return absentText;
  const fd = openSync(
    info.path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new RequestError(404, 'Path does not exist.');
    if (stat.size > maxTextBytes) throw new RequestError(413, 'File is too large.');
    try {
      return utf8.decode(readFileSync(fd));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new RequestError(415, 'File is not UTF-8 text.');
    }
  } finally {
    closeSync(fd);
  }
}

function saveText(root, parts, body, absentText) {
  const { text, previous } = body;
  if (typeof text !== 'string' || (typeof previous !== 'string' && previous !== absentText)) {
    throw new RequestError(400, 'Provide text and its previous value.');
  }
  if (Buffer.byteLength(text) > maxTextBytes) {
    throw new RequestError(413, 'File is too large.');
  }

  const parent = inspectPath(root, parts.slice(0, -1), { directory: true }).path;
  const target = join(parent, parts.at(-1));
  const conflictMessage = previous === null ? 'File already exists.' : 'File changed since it was read.';
  const sameVersion = () => {
    const current = inspectPath(root, parts, { missing: true });
    if (readText(current, absentText) !== previous) {
      throw new RequestError(409, conflictMessage);
    }
    return current;
  };
  const current = sameVersion();
  const temporary = join(parent, '.pad-' + randomUUID());
  const fd = openSync(temporary, 'wx', current ? current.stat.mode & 0o777 : 0o666);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    if (sameVersion()) {
      renameSync(temporary, target);
    } else {
      try {
        linkSync(temporary, target);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new RequestError(409, conflictMessage);
      }
    }
  } finally {
    try {
      unlinkSync(temporary);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return text;
}

async function jsonBody(request) {
  const type = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') throw new RequestError(415, 'Send application/json.');

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      request.resume();
      throw new RequestError(413, 'Request body is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(utf8.decode(Buffer.concat(chunks)));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {}
  throw new RequestError(400, 'Send a JSON object.');
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function requestTarget(url) {
  const split = url.indexOf('?');
  const rawPath = split < 0 ? url : url.slice(0, split);
  let path;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    throw new RequestError(400, 'Invalid request path.');
  }
  if (!rawPath.startsWith('/')) throw new RequestError(400, 'Invalid request path.');
  const parts = path === '/' ? [] : visibleParts(path.slice(1));
  return { path, parts, query: new URLSearchParams(split < 0 ? '' : url.slice(split + 1)) };
}

function findUv() {
  const name = windows ? 'uv.exe' : 'uv';
  for (const entry of (process.env.PATH ?? systemPath).split(delimiter)) {
    const directory = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!directory) continue;
    const executable = resolve(directory, name);
    try {
      if (!statSync(executable).isFile()) continue;
      accessSync(executable, constants.X_OK);
      return executable;
    } catch {}
  }
  return null;
}

function findVenvPython(root) {
  const executable = resolve(root, '.venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
  try {
    if (!statSync(executable).isFile()) return null;
    accessSync(executable, constants.X_OK);
    return executable;
  } catch {
    return null;
  }
}

function runFile(file, cwd, timeoutMs, signal, root) {
  const python = extname(file) === '.py';
  const venvPython = python ? findVenvPython(root) : null;
  const command = python ? (venvPython ?? findUv()) : process.execPath;
  if (!command) {
    return Promise.resolve({ output: "uv was not found on the server's PATH.\n", code: null, timedOut: false });
  }
  const args = python
    ? (venvPython
      ? ['-B', file]
      : ['run', '--no-project', '--offline', '--no-cache', '--no-env-file', 'python', '-B', file])
    : ['--', file];
  // Node forwards this coverage setting unless the spawn environment overrides it.
  const env = { NODE_V8_COVERAGE: undefined };
  if (windows) {
    env.SystemRoot = process.env.SystemRoot;
    env.TEMP = process.env.TEMP ?? process.env.TMP;
  }
  if (python && systemPath) env.PATH = systemPath;
  const processGroup = !windows;
  return new Promise((done) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: processGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    let bytes = 0;
    let truncated = false;
    const collect = (chunk) => {
      const remaining = maxOutputBytes - bytes;
      if (chunk.length > remaining) truncated = true;
      if (remaining <= 0) return;
      const kept = chunk.subarray(0, remaining);
      bytes += kept.length;
      chunks.push(kept);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (error) => {
      collect(Buffer.from(error.message + '\n'));
    });

    const onClose = (code) => finish(code, false);
    const onAbort = () => stop(false);
    function finish(code, timedOut) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      child.off('close', onClose);
      const output = Buffer.concat(chunks).toString('utf-8');
      done({ output: output + (truncated ? '\n[output truncated]\n' : ''), code, timedOut });
    }
    function stop(timedOut) {
      if (child.pid) {
        try {
          if (processGroup) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') child.kill('SIGKILL');
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      finish(null, timedOut);
    }
    const timer = setTimeout(() => stop(true), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    child.once('close', onClose);
  });
}

function serveAsset(root, parts, request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    throw new RequestError(405, 'Method unavailable.');
  }
  const dist = ['pad', 'dist'];
  const asset = parts.length && inspectPath(root, [...dist, ...parts], { missing: true });
  const assetPath = asset?.path ?? (
    extname(parts.at(-1) ?? '') ? null : inspectPath(root, [...dist, 'index.html'], { missing: true })?.path
  );
  if (!assetPath) {
    throw new RequestError(404, parts.length ? 'Asset not found.' : 'Build the pad first.');
  }
  const content = readFileSync(assetPath, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) });
  response.writeHead(200, {
    'content-length': content.length,
    'content-type': mimeTypes[extname(assetPath)] ?? 'application/octet-stream',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
}

export function createPadServer({
  projectRoot = projectDirectory, sessionName, entry, runTimeoutMs = 5000, log = console.error, signal,
}) {
  if (typeof sessionName !== 'string' || !sessionPattern.test(sessionName)) {
    throw new Error('Use a session name in YYYYMMDD-HHMMSS-slug format.');
  }
  const root = realpathSync(projectRoot);
  const session = ['_local', 'sessions', sessionName];
  const work = [...session, 'work'];
  inspectPath(root, work, { directory: true });
  if (entry === undefined) {
    const python = inspectPath(root, [...work, 'main.py'], { missing: true });
    const typescript = !python && inspectPath(root, [...work, 'main.ts'], { missing: true });
    entry = typescript ? 'main.ts' : 'main.py';
  }
  const entryParts = visibleParts(entry);
  if (!entryExtensions.has(extname(entry))) throw new Error('The entry must be a Python or TypeScript file.');
  inspectPath(root, [...work, ...entryParts], { missing: true });
  let running = false;

  return createServer(async (request, response) => {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    try {
      const { host, origin } = request.headers;
      const port = request.socket.localPort;
      if (host !== `${loopback}:${port}` && host !== `localhost:${port}`) {
        throw new RequestError(403, 'Use the pad loopback address.');
      }
      if (origin !== undefined && origin !== `http://${host}`) {
        throw new RequestError(403, 'Use the pad origin.');
      }
      const { path, parts, query } = requestTarget(request.url);
      if (parts[0] !== 'api') {
        serveAsset(root, parts, request, response);
        return;
      }

      if (path === '/api/fault' && request.method === 'POST') {
        const body = await jsonBody(request);
        if (Object.keys(body).length !== 1 || !['browser', 'asset', 'promise'].includes(body.kind)) {
          throw new RequestError(400, 'Unknown fault category.');
        }
        log(`[pad] ${body.kind} error. Check the browser console.`);
        sendJson(response, 200, {});
        return;
      }

      if (path === '/api/session' && request.method === 'GET') {
        const brief = inspectPath(root, [...session, 'brief.md'], { missing: true });
        let briefText = '';
        try {
          briefText = readText(brief, '');
        } catch (error) {
          if (error instanceof RequestError && (error.status === 413 || error.status === 415)) {
            briefText = 'Could not display brief.md because the file is too large or not UTF-8 text.';
          } else {
            throw error;
          }
        }
        sendJson(response, 200, {
          name: sessionName,
          entry,
          ...workspaceSnapshot(root, work),
          brief: briefText,
        });
        return;
      }

      if (path === '/api/file' || path === '/api/drawing') {
        const drawing = path === '/api/drawing';
        const target = drawing ? [...session, 'design.excalidraw'] : [...work, ...visibleParts(query.get('path'))];
        const absent = drawing ? '' : null;
        if (request.method === 'GET') {
          const file = inspectPath(root, target, { missing: drawing });
          sendJson(response, 200, { text: readText(file, absent) });
          return;
        }
        if (request.method === 'POST') {
          const body = await jsonBody(request);
          sendJson(response, 200, { text: saveText(root, target, body, absent) });
          return;
        }
      }

      if (path === '/api/run' && request.method === 'POST') {
        const body = await jsonBody(request);
        if (signal?.aborted) throw new RequestError(503, 'The pad is closing.');
        if (running) throw new RequestError(409, 'A run is already in progress.');
        // The editor may display a helper. Check it without changing the entry.
        const keys = Object.keys(body);
        if (keys.length) {
          if (keys.length !== 2 || typeof body.previous !== 'string' || typeof body.path !== 'string') {
            throw new RequestError(400, 'Send the open file path and its saved text.');
          }
          const current = readText(inspectPath(root, [...work, ...visibleParts(body.path)]));
          if (current !== body.previous) {
            sendJson(response, 409, {
              error: 'The open file changed. Review the changes and run again.', current,
            });
            return;
          }
        }
        const file = inspectPath(root, [...work, ...entryParts]).path;
        const cwd = inspectPath(root, work, { directory: true }).path;
        const { revision } = workspaceSnapshot(root, work);
        running = true;
        try {
          const result = await runFile(file, cwd, runTimeoutMs, signal, root);
          sendJson(response, 200, { ...result, revision });
        } finally {
          running = false;
        }
        return;
      }

      if (['/api/session', '/api/file', '/api/drawing', '/api/run', '/api/fault'].includes(path)) {
        throw new RequestError(405, 'Method unavailable.');
      }
      throw new RequestError(404, 'Endpoint not found.');
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(response, error.status, { error: error.message });
      } else if (request.destroyed || error?.code === 'ECONNRESET' || error?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
        response.destroy();
      } else {
        log(`[pad] Server error (${error.code || error.name}). Check the local server.`);
        sendJson(response, 500, { error: 'Pad request failed.' });
      }
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [sessionName, entry, ...extra] = process.argv.slice(2);
  try {
    if (!sessionName || extra.length) throw new Error('Usage: node pad/server.mjs <session> [entry]');
    const shutdown = new AbortController();
    const server = createPadServer({ sessionName, entry, signal: shutdown.signal });
    function stop() {
      shutdown.abort();
      server.close();
      server.closeAllConnections();
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (!inspectPath(realpathSync(projectDirectory), ['pad', 'dist', 'index.html'], { missing: true })) {
      console.error('Pad is not built yet. Run pnpm build first.');
    }
    server.listen(0, loopback, () => console.log(`http://${loopback}:${server.address().port}`));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
