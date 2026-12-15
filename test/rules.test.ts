import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../src/rules.ts';
import type { ToolDef } from '../src/types.ts';

const clean: ToolDef = {
  name: 'get_weather',
  description: 'Get the current weather for a city, in metric units.',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string', description: 'City name, e.g. Paris' } },
    required: ['city'],
  },
};

const rules = (tools: ToolDef[]) => lint(tools).map((f) => f.rule);

test('clean tool has no findings', () => {
  assert.deepEqual(lint([clean]), []);
});

test('missing-description (error)', () => {
  const f = lint([{ ...clean, description: '  ' }]);
  assert.equal(f[0].rule, 'missing-description');
  assert.equal(f[0].severity, 'error');
  assert.equal(f[0].tool, 'get_weather');
  assert.ok(f[0].hint.length > 0);
});

test('short-description under 20 chars', () => {
  assert.ok(rules([{ ...clean, description: 'Gets weather.' }]).includes('short-description'));
  assert.ok(!rules([{ ...clean, description: 'x'.repeat(20) }]).includes('short-description'));
});

test('long-description over 1024 chars', () => {
  assert.ok(rules([{ ...clean, description: 'word '.repeat(205) }]).includes('long-description'));
  assert.ok(!rules([{ ...clean, description: 'a'.repeat(1024) }]).includes('long-description'));
});

test('param-missing-description, including nested object props', () => {
  const t: ToolDef = {
    ...clean,
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string' },
        opts: {
          type: 'object',
          description: 'Options',
          properties: { units: { type: 'string' } },
        },
      },
    },
  };
  const msgs = lint([t]).filter((f) => f.rule === 'param-missing-description').map((f) => f.message);
  assert.equal(msgs.length, 2);
  assert.ok(msgs.some((m) => m.includes('city')));
  assert.ok(msgs.some((m) => m.includes('opts.units')));
});

test('invalid-schema: non-object type and unknown required prop', () => {
  assert.ok(rules([{ ...clean, inputSchema: { type: 'string' } }]).includes('invalid-schema'));
  const badReq = { ...clean, inputSchema: { type: 'object', properties: {}, required: ['nope'] } };
  assert.ok(rules([badReq]).includes('invalid-schema'));
});

test('duplicate-name (error)', () => {
  const f = lint([clean, { ...clean }]).filter((x) => x.rule === 'duplicate-name');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'error');
});

test('bad-name', () => {
  assert.ok(rules([{ ...clean, name: 'get weather!' }]).includes('bad-name'));
  assert.ok(rules([{ ...clean, name: 'a'.repeat(65) }]).includes('bad-name'));
  assert.ok(!rules([{ ...clean, name: 'a'.repeat(64) }]).includes('bad-name'));
});

test('large-enum over 50 values', () => {
  const mk = (n: number): ToolDef => ({
    ...clean,
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City', enum: Array.from({ length: n }, (_, i) => `c${i}`) },
      },
    },
  });
  assert.ok(rules([mk(51)]).includes('large-enum'));
  assert.ok(!rules([mk(50)]).includes('large-enum'));
});

test('heavy-tool over 1500 tokens', () => {
  const props: Record<string, unknown> = {};
  for (let i = 0; i < 120; i++) props[`field_${i}`] = { type: 'string', description: `Field number ${i} of the record` };
  assert.ok(rules([{ ...clean, inputSchema: { type: 'object', properties: props } }]).includes('heavy-tool'));
});

test('similar-tools (info) for near-duplicate descriptions', () => {
  const a = { ...clean, name: 'a', description: 'Get the current weather for a city in metric units.' };
  const b = { ...clean, name: 'b', description: 'Get the current weather for a city in metric units!' };
  const f = lint([a, b]).filter((x) => x.rule === 'similar-tools');
  assert.equal(f.length, 1);
  assert.equal(f[0].severity, 'info');
  const c = { ...clean, name: 'c', description: 'Delete a file from the workspace permanently.' };
  assert.ok(!rules([a, c]).includes('similar-tools'));
});

test('too-many-tools over 40', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ ...clean, name: `t${i}`, description: `Unique tool number ${i} does thing ${i * 7}` }));
  assert.ok(rules(many(41)).includes('too-many-tools'));
  assert.ok(!rules(many(40)).includes('too-many-tools'));
});

test('weird-schemas do not throw', () => {
  const weird: ToolDef[] = [
    { name: 'no_schema', description: 'A tool with no input schema at all.' },
    { name: 'null_schema', description: 'A tool with a null input schema.', inputSchema: null },
    { name: 'ref_schema', description: 'A tool whose schema uses a $ref.', inputSchema: { $ref: '#/defs/x' } },
    {
      name: 'odd_props',
      description: 'A tool with odd property values inside.',
      inputSchema: { type: 'object', properties: { a: null, b: 5, c: { type: 'array', items: { type: 'object' } } }, required: 'a' },
    },
  ];
  assert.doesNotThrow(() => lint(weird));
});
