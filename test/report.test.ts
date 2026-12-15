import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score } from '../src/score.ts';
import { buildReport, formatText, formatMarkdown, badgeSvg } from '../src/report.ts';
import type { Finding } from '../src/types.ts';

const err: Finding = { rule: 'x', severity: 'error', message: 'm', hint: 'h' };
const warn: Finding = { rule: 'y', severity: 'warn', message: 'm', hint: 'h' };
const info: Finding = { rule: 'z', severity: 'info', message: 'm', hint: 'h' };

test('score: no findings, small server -> 100 / A', () => {
  assert.deepEqual(score([], 1000), { score: 100, grade: 'A' });
});

test('score: 2 errors + 7000 tokens -> 76 / B', () => {
  assert.deepEqual(score([err, err], 7000), { score: 76, grade: 'B' });
});

test('score: warn -3, info -1', () => {
  assert.equal(score([warn, info], 0).score, 96);
});

test('score: token penalty capped at 30, floor at 0', () => {
  assert.equal(score([], 1_000_000).score, 70);
  assert.deepEqual(score(Array(20).fill(err), 0), { score: 0, grade: 'F' });
});

test('score: grade boundaries', () => {
  assert.equal(score(Array(10).fill(info), 0).grade, 'A'); // 90
  assert.equal(score(Array(11).fill(info), 0).grade, 'B'); // 89
  assert.equal(score(Array(25).fill(info), 0).grade, 'B'); // 75
  assert.equal(score(Array(50).fill(info), 0).grade, 'C'); // 50
  assert.equal(score(Array(51).fill(info), 0).grade, 'F'); // 49
});

const tools = [
  {
    name: 'get_weather',
    description: 'Get the current weather for a city, in metric units.',
    inputSchema: { type: 'object', properties: { city: { type: 'string', description: 'City name' } } },
  },
  { name: 'ping', inputSchema: { type: 'object' } },
];

test('buildReport sums tokens, sorts tools heaviest first, lints', () => {
  const r = buildReport({ server: { name: 'demo', version: '1.0.0' }, tools });
  assert.equal(r.tools.length, 2);
  assert.equal(r.totalTokens, r.tools[0].tokens + r.tools[1].tokens);
  assert.ok(r.tools[0].tokens >= r.tools[1].tokens);
  assert.ok(r.findings.some((f) => f.rule === 'missing-description' && f.tool === 'ping'));
  assert.equal(r.score, 90);
  assert.equal(r.grade, 'A');
});

test('formatMarkdown has a row per tool and the score', () => {
  const md = formatMarkdown(buildReport({ server: { name: 'demo' }, tools }));
  assert.match(md, /\| `get_weather` \|/);
  assert.match(md, /\| `ping` \|/);
  assert.match(md, /90\/100/);
});

test('formatText without color has no ANSI codes', () => {
  const txt = formatText(buildReport({ tools }), { color: false });
  assert.ok(!txt.includes('\u001b['));
  assert.match(txt, /estimated/i);
  assert.match(txt, /missing-description/);
});

test('badgeSvg is SVG with the score', () => {
  const svg = badgeSvg(buildReport({ tools }));
  assert.match(svg, /^<svg/);
  assert.match(svg, /90/);
});
