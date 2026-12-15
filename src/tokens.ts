import { countTokens as o200kCount } from 'gpt-tokenizer/encoding/o200k_base';
import type { ToolDef } from './types.js';

/**
 * Estimated token count (o200k_base). Claude's tokenizer is not public,
 * so every number this package reports is an estimate.
 */
export function countTokens(text: string): number {
  if (!text) return 0;
  return o200kCount(text);
}

/**
 * Estimated tokens one tool definition adds to an agent's context:
 * the name, description and input schema, serialized the way clients send them.
 */
export function toolTokens(tool: ToolDef): number {
  const payload: Record<string, unknown> = { name: tool.name };
  if (tool.description !== undefined) payload.description = tool.description;
  if (tool.inputSchema !== undefined) payload.input_schema = tool.inputSchema;
  return countTokens(JSON.stringify(payload));
}
