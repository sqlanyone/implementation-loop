import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createPadServer } from '../pad/server.mjs';

const sessionName = '20261213-121500-example';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'implementation-loop-pad-'));
  const session = join(root, '_local', 'sessions', sessionName);
  const work = join(session, 'work');
  await mkdir(work, { recursive: true });
  await writeFile(join(session, 'brief.md'), '# Implement the example\n');
  let server;
  t.after(async () => {
    if (server) await new Promise((done) => server.close(done));
    await rm(root, { recursive: true, force: true });
  });
  return {
    root, session, work,
    async start(options) {
      server = createPadServer({ projectRoot: root, sessionName, ...options });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return `http://127.0.0.1:${server.address().port}`;
    },
  };
}

function post(base, path, value, options) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...options?.headers },
    body: JSON.stringify(value),
  });
}

function rawGet(base, path, headers = {}) {
  return new Promise((done, fail) => {
    const req = request(base, { path, headers }, (response) => {
      response.resume();
      response.once('end', () => done(response.statusCode));
    });
    req.once('error', fail);
    req.end();
  });
}

test('reads a session, saves text, and detects stale or conflicting edits', async (t) => {
  const { work, start } = await fixture(t);
  await mkdir(join(work, 'support'));
  await mkdir(join(work, '.private'));
  await writeFile(join(work, 'main.py'), 'print("original")\n');
  await writeFile(join(work, 'support', 'helpers.py'), '# helpers\n');
  await writeFile(join(work, '.private', 'notes.md'), 'private');
  await writeFile(join(work, '.env'), 'secret');
  const base = await start();

  const session = await fetch(base + '/api/session');
  assert.equal(session.status, 200);
  const { revision, ...info } = await session.json();
  assert.match(revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(info, {
    name: sessionName,
    entry: 'main.py',
    files: ['main.py', 'support/helpers.py'],
    brief: '# Implement the example\n',
  });

  const main = '/api/file?path=main.py';
  assert.deepEqual(await (await fetch(base + main)).json(), { text: 'print("original")\n' });
  const save = await post(base, main, { text: 'print("updated")\n', previous: 'print("original")\n' });
  assert.equal(save.status, 200);
  assert.deepEqual(await save.json(), { text: 'print("updated")\n' });
  assert.equal(await readFile(join(work, 'main.py'), 'utf8'), 'print("updated")\n');

  await writeFile(join(work, 'main.py'), 'print("external edit")\n');
  const stale = await post(base, main, { text: 'rejected', previous: 'print("updated")\n' });
  assert.equal(stale.status, 409);
  assert.equal(typeof (await stale.json()).error, 'string');
  assert.equal(await readFile(join(work, 'main.py'), 'utf8'), 'print("external edit")\n');

  const newFile = '/api/file?path=support%2Fnew.py';
  assert.equal((await fetch(base + newFile)).status, 404);
  assert.equal((await post(base, newFile, { text: 'wrong', previous: '' })).status, 409);
  const responses = await Promise.all(
    ['first', 'second'].map((text) => post(base, newFile, { text, previous: null })),
  );
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  const successfulSave = responses.find((response) => response.ok);
  const { text } = await successfulSave.json();
  assert.equal(await readFile(join(work, 'support', 'new.py'), 'utf8'), text);
});

test('keeps the drawing beside work and gives stale writes a conflict', async (t) => {
  const { session, start } = await fixture(t);
  const base = await start();
  const path = '/api/drawing';
  assert.deepEqual(await (await fetch(base + path)).json(), { text: '' });
  const text = '{"type":"excalidraw","elements":[]}';
  const save = await post(base, path, { text, previous: '' });
  assert.equal(save.status, 200);
  assert.deepEqual(await save.json(), { text });
  assert.equal(await readFile(join(session, 'design.excalidraw'), 'utf8'), text);
  assert.equal((await post(base, path, { text: 'stale', previous: '' })).status, 409);
  assert.equal((await fetch(base + '/api/file?path=design.excalidraw')).status, 404);
  assert.deepEqual(await (await fetch(base + path)).json(), { text });
});

test('rejects traversal, links, foreign origins, and arbitrary commands', async (t) => {
  const { root, session, work, start } = await fixture(t);
  const outside = join(root, 'outside.txt');
  await writeFile(outside, 'outside');
  await mkdir(join(work, 'nested'));
  await symlink(outside, join(work, 'linked.txt'));
  await symlink(root, join(work, 'linked-dir'), 'dir');
  await symlink(outside, join(session, 'design.excalidraw'));
  const base = await start();

  for (const name of ['../brief.md', 'nested/../../brief.md', '.env', '/tmp/external', 'nested\\main.py']) {
    const path = '/api/file?path=' + encodeURIComponent(name);
    assert.equal((await fetch(base + path)).status, 400);
    assert.equal((await post(base, path, { text: 'modified', previous: null })).status, 400);
  }
  for (const name of ['linked.txt', 'linked-dir/outside.txt']) {
    const path = '/api/file?path=' + encodeURIComponent(name);
    assert.equal((await fetch(base + path)).status, 403);
    assert.equal((await post(base, path, { text: 'modified', previous: 'outside' })).status, 403);
  }
  assert.equal(await rawGet(base, '/%2e%2e/pad/dist/index.html'), 400);
  assert.equal(await rawGet(base, '/api/session', { host: 'pad.example' }), 403);
  assert.equal(await rawGet(base, '/api/session', { origin: 'null' }), 403);
  assert.equal(await rawGet(base, '/api/drawing'), 403);
  assert.equal((await post(base, '/api/drawing', { text: 'modified', previous: 'outside' })).status, 403);
  assert.equal((await post(base, '/api/run', {}, { headers: { origin: 'http://example.test' } })).status, 403);
  assert.equal((await post(base, '/api/run', { entry: 'linked.txt' })).status, 400);
  assert.equal((await post(base, '/api/run', {}, { headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await fetch(base + '/api/nope')).status, 404);
  assert.equal((await fetch(base + '/api/run')).status, 405);
  assert.equal((await fetch(base + '/api/session').then((response) => response.json())).files.length, 0);
  assert.equal(await readFile(outside, 'utf8'), 'outside');

  await symlink(outside, join(work, 'main.py'));
  assert.equal((await post(base, '/api/run', {})).status, 403);
  await rename(work, work + '-old');
  await symlink(root, work, 'dir');
  assert.equal((await fetch(base + '/api/session')).status, 403);
  assert.throws(() => createPadServer({ projectRoot: root, sessionName }), /Symbolic links/);
  assert.throws(() => createPadServer({ projectRoot: root, sessionName: '../example' }), /session name/);
});

test('runs Python through uv and collects stdout, stderr, and exit code', async (t) => {
  const { work, start } = await fixture(t);
  await writeFile(join(work, 'marker.txt'), 'from work');
  await writeFile(join(work, 'helper.py'), 'def message(text):\n    return f"{text} through a local import"\n');
  await writeFile(join(work, 'main.py'), [
    'from pathlib import Path',
    'import sys',
    'from helper import message',
    'print(message(Path("marker.txt").read_text()), flush=True)',
    'print("example error", file=sys.stderr)',
    'sys.exit(7)',
    '',
  ].join('\n'));
  const base = await start();
  const result = await post(base, '/api/run', {});
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.code, 7, body.output);
  assert.match(body.output, /from work through a local import/);
  assert.match(body.output, /example error/);
  assert.equal(body.timedOut, false);
});

test('runs TypeScript with type stripping, a fixed nested entry, and work as cwd', async (t) => {
  const { work, start } = await fixture(t);
  await mkdir(join(work, 'src'));
  await writeFile(join(work, 'src', 'answer.ts'), 'const name: string = "TypeScript"; console.log(name, process.cwd());\n');
  await writeFile(join(work, 'main.ts'), 'throw new Error("unselected");');
  const base = await start({ entry: 'src/answer.ts' });

  const session = await fetch(base + '/api/session').then((response) => response.json());
  assert.equal(session.entry, 'src/answer.ts');
  const result = await post(base, '/api/run', {}, { headers: { origin: base } });
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.code, 0, body.output);
  assert.equal(body.output.trim(), 'TypeScript ' + await realpath(work));
  assert.equal(body.timedOut, false);
});

test('exercise runs omit the parent environment and dotenv variables', async (t) => {
  const marker = 'pad-parent-path-marker';
  const removed = [
    'PAD_TEST_SECRET', 'PAD_TEST_DOTENV', 'HOME', 'NODE_OPTIONS', 'NODE_V8_COVERAGE',
    'PYTHONPATH', 'UV_ENV_FILE',
  ];
  const sources = {
    'main.py': [
      'import os',
      `assert not [name for name in ${JSON.stringify(removed)} if name in os.environ]`,
      `assert ${JSON.stringify(marker)} not in os.environ.get("PATH", "")`,
      'print("clean")',
    ],
    'main.ts': [
      `const inherited = ${JSON.stringify(removed)}.filter((name) => Object.hasOwn(process.env, name));`,
      'if (inherited.length || Object.hasOwn(process.env, "PATH")) throw new Error(inherited.join(", "));',
      'console.log("clean");',
    ],
  };

  for (const [entry, source] of Object.entries(sources)) {
    await t.test(entry, async (t) => {
      const { root, work, start } = await fixture(t);
      const dotenv = join(work, '.env');
      const parent = {
        PAD_TEST_SECRET: 'dummy',
        HOME: join(root, 'example-home'),
        NODE_OPTIONS: '--no-warnings',
        NODE_V8_COVERAGE: join(root, 'example-coverage'),
        PYTHONPATH: join(root, 'example-pythonpath'),
        UV_ENV_FILE: dotenv,
        PATH: [join(root, marker), process.env.PATH].filter(Boolean).join(delimiter),
      };
      const previous = Object.entries(parent).map(([name]) => [name, process.env[name]]);
      t.after(() => {
        for (const [name, value] of previous) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      });
      Object.assign(process.env, parent);

      await writeFile(dotenv, 'PAD_TEST_DOTENV=dummy\n');
      await writeFile(join(work, entry), source.join('\n') + '\n');
      const base = await start({ entry });
      const response = await post(base, '/api/run', {});
      assert.equal(response.status, 200);
      const { code, output } = await response.json();
      assert.equal(code, 0, output);
      assert.match(output, /\bclean\b/);
    });
  }
});

test('bounds captured output and stops a long-running entry', async (t) => {
  const { work, start } = await fixture(t);
  await writeFile(join(work, 'main.ts'), 'console.log("x".repeat(500_000));\n');
  const base = await start({ runTimeoutMs: 1000 });
  const session = await fetch(base + '/api/session').then((response) => response.json());
  assert.equal(session.entry, 'main.ts');
  const verbose = await post(base, '/api/run', {}).then((response) => response.json());
  assert.equal(verbose.code, 0, verbose.output.slice(0, 100));
  assert.ok(verbose.output.length < 150_000);
  assert.match(verbose.output, /\[output truncated\]/);
  assert.equal(verbose.timedOut, false);

  await writeFile(join(work, 'main.ts'), 'console.log("started"); while (true) {}\n');
  const longRun = await post(base, '/api/run', {}).then((response) => response.json());
  const { revision, ...completion } = longRun;
  assert.notEqual(revision, verbose.revision);
  assert.deepEqual(completion, { code: null, output: 'started\n', timedOut: true });
});

test('run results refer to the workspace before execution, including other files', async (t) => {
  const { work, start } = await fixture(t);
  await writeFile(join(work, 'main.ts'), 'console.log("ready")');
  await writeFile(join(work, 'input.json'), '[]');
  const base = await start();
  const snapshot = () => fetch(base + '/api/session').then(response => response.json());
  const before = await snapshot();
  const run = await post(base, '/api/run', {}).then(response => response.json());
  assert.equal(run.revision, before.revision);
  assert.equal((await snapshot()).revision, run.revision);
  await writeFile(join(work, 'input.json'), '[1]');
  assert.notEqual((await snapshot()).revision, run.revision);
});

test('rejects a stale open file before starting the fixed entry', async (t) => {
  const { work, start } = await fixture(t);
  const entry = 'import {writeFileSync} from "node:fs"; writeFileSync("ran", "yes")';
  await writeFile(join(work, 'main.ts'), entry);
  await writeFile(join(work, 'helper.ts'), 'throw new Error("wrong entry")');
  const base = await start();
  for (const path of ['main.ts', 'helper.ts']) {
    const stale = await post(base, '/api/run', { path, previous: 'older text' });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).current, await readFile(join(work, path), 'utf8'));
    await assert.rejects(readFile(join(work, 'ran')), { code: 'ENOENT' });
  }
  const run = await post(base, '/api/run', { path: 'helper.ts', previous: 'throw new Error("wrong entry")' });
  assert.equal((await run.json()).code, 0);
  assert.equal(await readFile(join(work, 'ran'), 'utf8'), 'yes');
});

// Windows does not deliver POSIX signals to a process via child.kill().
for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`stopping the CLI with ${signal} stops the active exercise`, {
    skip: process.platform === 'win32', timeout: 10000,
  }, async (t) => {
    const { root, work } = await fixture(t);
    await mkdir(join(root, 'pad'));
    await copyFile(new URL('../pad/server.mjs', import.meta.url), join(root, 'pad', 'server.mjs'));
    await writeFile(join(work, 'main.ts'), [
      'import { writeFileSync } from "node:fs"',
      'writeFileSync("marker", "started")',
      'setTimeout(() => writeFileSync("marker", "finished"), 800)',
    ].join('\n'));
    const pad = spawn(process.execPath, ['pad/server.mjs', sessionName], { cwd: root });
    t.after(() => { if (pad.exitCode === null && !pad.signalCode) pad.kill('SIGKILL'); });
    const [url] = await once(pad.stdout, 'data');
    const request = post(url.toString().trim(), '/api/run', {}).catch(() => {});
    const marker = () => readFile(join(work, 'marker'), 'utf8');
    for (let i = 0; i < 100 && !await marker().catch(() => ''); i++) await delay(25);
    assert.equal(await marker(), 'started');
    const exit = once(pad, 'exit');
    pad.kill(signal);
    await Promise.all([exit, request]);
    await delay(950);
    assert.equal(await marker(), 'started');
  });
}

test('serves a built SPA and its static assets', async (t) => {
  const { root, start } = await fixture(t);
  const dist = join(root, 'pad', 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>Pad</title>');
  await writeFile(join(dist, 'assets', 'script.js'), 'console.log("pad");');
  await writeFile(join(dist, 'assets', 'style.css'), 'body {}');
  await writeFile(join(dist, 'assets', 'font.woff2'), Buffer.from([1, 2, 3, 4]));
  await symlink(join(dist, 'index.html'), join(dist, 'linked.html'));
  const base = await start();
  for (const path of ['/', '/nested/route']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.match(await response.text(), /<title>Pad<\/title>/);
  }
  const script = await fetch(base + '/assets/script.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  const style = await fetch(base + '/assets/style.css');
  assert.equal(style.headers.get('content-type'), 'text/css; charset=utf-8');
  const font = await fetch(base + '/assets/font.woff2');
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.deepEqual(Buffer.from(await font.arrayBuffer()), Buffer.from([1, 2, 3, 4]));
  assert.equal((await fetch(base + '/assets/missing.js')).status, 404);
  assert.equal((await fetch(base + '/linked.html')).status, 403);
});

test('reports local faults without logging exercise output or client messages', async (t) => {
  const { work, start } = await fixture(t);
  const logs = [];
  await writeFile(join(work, 'main.ts'), 'throw new Error("private test input")');
  const base = await start({ log: (line) => logs.push(line) });
  const result = await post(base, '/api/run', {}).then((response) => response.json());
  assert.equal(result.code, 1);
  assert.match(result.output, /private test input/);
  assert.equal((await post(base, '/api/fault', { kind: 'private message' })).status, 400);
  assert.equal((await post(base, '/api/fault', { kind: 'browser', message: 'private' })).status, 400);
  assert.deepEqual(logs, []);
  for (const kind of ['browser', 'asset', 'promise']) {
    assert.equal((await post(base, '/api/fault', { kind })).status, 200);
    assert.equal(logs.at(-1), '[pad] ' + kind + ' error. Check the browser console.');
  }
  assert.equal((await fetch(base + '/api/fault')).status, 405);
});

test('handles duplicate creates, reserved names, invalid brief, and work/pyproject.toml', async (t) => {
  const { session, work, start } = await fixture(t);
  await writeFile(join(work, 'main.py'), 'print("ok")\n');
  await writeFile(join(work, 'pyproject.toml'), '[project]\nname = "exercise"\nversion = "0.1.0"\n');
  await writeFile(join(session, 'brief.md'), Buffer.from([0xff, 0xfe, 0x00]));
  const base = await start();

  const info = await fetch(base + '/api/session');
  assert.equal(info.status, 200);
  const body = await info.json();
  assert.match(body.brief, /not UTF-8/);
  assert.deepEqual(body.files, ['main.py', 'pyproject.toml']);

  const duplicate = await post(base, '/api/file?path=main.py', { text: '', previous: null });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error, 'File already exists.');

  for (const bad of ['CON', 'NUL.py', 'main.py.', 'main.py ']) {
    const response = await post(base, '/api/file?path=' + encodeURIComponent(bad), { text: '', previous: null });
    assert.equal(response.status, 400);
  }

  const run = await post(base, '/api/run', {}).then((response) => response.json());
  assert.equal(run.code, 0);
  assert.equal(run.output.trim(), 'ok');
  await assert.rejects(readFile(join(work, '.venv', 'pyvenv.cfg')), { code: 'ENOENT' });
});
