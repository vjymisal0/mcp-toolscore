import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.ts';
import { VERSION } from '../src/version.ts';

const fx = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url));

async function cli(args: string[]) {
  let out = '';
  let err = '';
  const code = await run(args, {
    stdout: { write: (s: string) => ((out += s), true) },
    stderr: { write: (s: string) => ((err += s), true) },
  });
  return { code, out, err };
}

test('VERSION matches package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
});

test('--file with a clean tool exits 0', async () => {
  const r = await cli(['--file', fx('tools-array.json'), '--no-color']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /100\/100 \(A\)/);
});

test('--min-score gate fails with exit 1', async () => {
  const r = await cli(['--file', fx('tools-array.json'), '--min-score', '101']);
  assert.equal(r.code, 1);
  assert.match(r.err, /min-score/);
});

test('--max-tokens gate fails with exit 1', async () => {
  const r = await cli(['--file', fx('tools-array.json'), '--max-tokens', '1']);
  assert.equal(r.code, 1);
  assert.match(r.err, /max-tokens/);
});

test('--fail-on: error findings fail by default, never passes', async () => {
  const live = ['--', process.execPath, fx('server.mjs')];
  // fixture has warnings only (short description, param without description)
  assert.equal((await cli(['--json', ...live])).code, 0);
  assert.equal((await cli(['--json', '--fail-on', 'warn', ...live])).code, 1);
  assert.equal((await cli(['--json', '--fail-on', 'never', '--min-score', '0', ...live])).code, 0);
});

test('--json prints a parseable report', async () => {
  const r = await cli(['--json', '--', process.execPath, fx('server.mjs')]);
  const rep = JSON.parse(r.out);
  assert.equal(rep.server.name, 'fixture-server');
  assert.equal(rep.tools.length, 3);
  assert.ok(rep.findings.some((f: any) => f.rule === 'short-description' && f.tool === 'ping'));
  assert.ok(rep.findings.some((f: any) => f.rule === 'param-missing-description' && f.tool === 'search'));
});

test('--markdown and --badge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-toolscore-'));
  const badge = join(dir, 'b.svg');
  const r = await cli(['--markdown', '--badge', badge, '--file', fx('tools-array.json')]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^## MCP score/);
  assert.match(readFileSync(badge, 'utf8'), /^<svg/);
});

test('connect-fails: nonexistent command -> exit 2, no stack trace', async () => {
  const r = await cli(['--', 'definitely-not-a-real-command-xyz']);
  assert.equal(r.code, 2);
  assert.ok(!/\n\s+at /.test(r.err), r.err);
});

test('crash shows server stderr', async () => {
  const r = await cli(['--', process.execPath, fx('crash.mjs')]);
  assert.equal(r.code, 2);
  assert.match(r.err, /MY_API_KEY/);
});

test('timeout -> exit 2', async () => {
  const r = await cli(['--timeout', '1000', '--', process.execPath, fx('hang.mjs')]);
  assert.equal(r.code, 2);
  assert.match(r.err, /timed out/i);
});

test('usage errors -> exit 2', async () => {
  assert.equal((await cli([])).code, 2);
  assert.equal((await cli(['--bogus'])).code, 2);
  assert.equal((await cli(['--file', 'x', '--url', 'http://x'])).code, 2);
  assert.equal((await cli(['--file', fx('tools-array.json'), '--min-score', 'abc'])).code, 2);
  assert.equal((await cli(['--file', fx('tools-array.json'), '--fail-on', 'sometimes'])).code, 2);
});

test('--help and --version exit 0', async () => {
  assert.match((await cli(['--help'])).out, /Usage/);
  assert.equal((await cli(['--version'])).out.trim(), VERSION);
});
