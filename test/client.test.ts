import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadTools, SourceError } from '../src/client.ts';
// @ts-ignore fixture is plain JS
import { startHttpFixture } from './fixtures/http-server.mjs';

const fx = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));

test('file-shapes: array, {tools}, JSON-RPC result', async () => {
  for (const f of ['tools-array.json', 'tools-object.json', 'tools-jsonrpc.json']) {
    const r = await loadTools({ kind: 'file', path: fx(f) }, { timeoutMs: 5000 });
    assert.equal(r.tools.length, 1, f);
    assert.equal(r.tools[0].name, 'a', f);
  }
});

test('file: missing file and bad JSON raise SourceError', async () => {
  await assert.rejects(loadTools({ kind: 'file', path: fx('nope.json') }, { timeoutMs: 5000 }), SourceError);
  await assert.rejects(loadTools({ kind: 'file', path: fx('server.mjs') }, { timeoutMs: 5000 }), SourceError);
});

test('stdio: lists tools and server info from a live server', async () => {
  const r = await loadTools({ kind: 'stdio', command: process.execPath, args: [fx('server.mjs')] }, { timeoutMs: 15000 });
  assert.deepEqual(r.tools.map((t) => t.name).sort(), ['get_weather', 'ping', 'search']);
  assert.equal(r.server.name, 'fixture-server');
  assert.equal(r.server.version, '0.0.1');
});

test('stdio: crashing server -> SourceError with its stderr', async () => {
  await assert.rejects(
    loadTools({ kind: 'stdio', command: process.execPath, args: [fx('crash.mjs')] }, { timeoutMs: 10000 }),
    (e: unknown) => e instanceof SourceError && /MY_API_KEY/.test(String((e as SourceError).stderr)),
  );
});

test('stdio: command not found -> SourceError', async () => {
  await assert.rejects(
    loadTools({ kind: 'stdio', command: 'definitely-not-a-real-command-xyz', args: [] }, { timeoutMs: 10000 }),
    SourceError,
  );
});

test('stdio: hanging server -> SourceError on timeout', async () => {
  const t0 = Date.now();
  await assert.rejects(
    loadTools({ kind: 'stdio', command: process.execPath, args: [fx('hang.mjs')] }, { timeoutMs: 1000 }),
    (e: unknown) => e instanceof SourceError && /timed out/i.test((e as Error).message),
  );
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('stdio: raw server — stdout noise, CRLF, server ping, pagination, broken prompts', async () => {
  const r = await loadTools({ kind: 'stdio', command: process.execPath, args: [fx('raw-server.mjs')] }, { timeoutMs: 10000 });
  assert.deepEqual(r.tools.map((t) => t.name), ['a', 'b', 'c']);
  assert.deepEqual(r.server, { name: 'raw-server', version: '9.9.9' });
  assert.equal(r.counts.prompts, undefined);
});

for (const json of [false, true]) {
  test(`http: SDK server, ${json ? 'JSON' : 'SSE'} responses, session id`, async () => {
    const srv = await startHttpFixture({ json });
    try {
      const r = await loadTools({ kind: 'http', url: srv.url }, { timeoutMs: 10000 });
      assert.deepEqual(r.tools.map((t) => t.name), ['lookup']);
      assert.equal(r.server.name, 'http-fixture');
    } finally {
      await srv.close();
    }
  });
}

test('http: headers are sent; 401 without them is a SourceError', async () => {
  const srv = await startHttpFixture({ token: 's3cret' });
  try {
    await assert.rejects(
      loadTools({ kind: 'http', url: srv.url }, { timeoutMs: 10000 }),
      (e: unknown) => e instanceof SourceError && /401/.test((e as Error).message),
    );
    const r = await loadTools(
      { kind: 'http', url: srv.url, headers: { Authorization: 'Bearer s3cret' } },
      { timeoutMs: 10000 },
    );
    assert.equal(r.tools.length, 1);
  } finally {
    await srv.close();
  }
});

test('http: connection refused and bad URL are SourceErrors', async () => {
  await assert.rejects(loadTools({ kind: 'http', url: 'http://127.0.0.1:9/mcp' }, { timeoutMs: 5000 }), SourceError);
  await assert.rejects(loadTools({ kind: 'http', url: 'not a url' }, { timeoutMs: 5000 }), SourceError);
});
