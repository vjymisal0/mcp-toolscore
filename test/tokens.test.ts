import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countTokens, toolTokens } from '../src/tokens.ts';

test('countTokens of empty string is 0', () => {
  assert.equal(countTokens(''), 0);
});

test('toolTokens is a positive integer and grows with size', () => {
  const small = { name: 'ping', description: 'Ping the server.' };
  const big = {
    name: 'search',
    description: 'Search the knowledge base for documents matching a query and return ranked results.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free text query' },
        limit: { type: 'number', description: 'Max results' },
      },
      required: ['query'],
    },
  };
  const s = toolTokens(small);
  const b = toolTokens(big);
  assert.ok(Number.isInteger(s) && s > 0);
  assert.ok(b > s);
});
