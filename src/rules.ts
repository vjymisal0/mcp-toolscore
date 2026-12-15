import { toolTokens } from './tokens.js';
import type { Finding, ToolDef } from './types.js';

export const LIMITS = {
  minDescription: 20,
  maxDescription: 1024,
  maxEnum: 50,
  heavyToolTokens: 1500,
  similarity: 0.8,
  maxTools: 40,
  maxParamDepth: 3,
} as const;

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Run every lint rule over a server's tool list. Never throws on odd input. */
export function lint(tools: ToolDef[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Map<string, number>();

  for (const tool of tools) {
    const name = String(tool?.name ?? '');
    seen.set(name, (seen.get(name) ?? 0) + 1);
    checkName(name, out);
    checkDescription(name, tool?.description, out);
    checkSchema(name, tool?.inputSchema, out);
    const tokens = toolTokens(tool);
    if (tokens > LIMITS.heavyToolTokens) {
      out.push({
        rule: 'heavy-tool',
        severity: 'warn',
        tool: name,
        message: `Definition costs ~${tokens} tokens (limit ${LIMITS.heavyToolTokens}).`,
        hint: 'Trim the description, drop rarely-used params, or split into smaller tools.',
      });
    }
  }

  for (const [name, n] of seen) {
    if (n > 1) {
      out.push({
        rule: 'duplicate-name',
        severity: 'error',
        tool: name,
        message: `${n} tools share the name "${name}".`,
        hint: 'Tool names must be unique; clients will call only one of them.',
      });
    }
  }

  checkSimilar(tools, out);

  if (tools.length > LIMITS.maxTools) {
    out.push({
      rule: 'too-many-tools',
      severity: 'warn',
      message: `Server exposes ${tools.length} tools (limit ${LIMITS.maxTools}).`,
      hint: 'Large tool lists make models pick the wrong tool. Merge related tools or offer toolsets.',
    });
  }

  return out;
}

function checkName(name: string, out: Finding[]): void {
  if (!NAME_RE.test(name)) {
    out.push({
      rule: 'bad-name',
      severity: 'warn',
      tool: name,
      message: `Name "${name}" does not match ${NAME_RE}.`,
      hint: 'Use 1-64 chars of letters, digits, "_" or "-". Several clients reject other names.',
    });
  }
}

function checkDescription(name: string, description: unknown, out: Finding[]): void {
  const text = typeof description === 'string' ? description : '';
  if (!text.trim()) {
    out.push({
      rule: 'missing-description',
      severity: 'error',
      tool: name,
      message: 'Tool has no description.',
      hint: 'Say what the tool does and when to use it. Models choose tools from this text.',
    });
    return;
  }
  if (text.trim().length < LIMITS.minDescription) {
    out.push({
      rule: 'short-description',
      severity: 'warn',
      tool: name,
      message: `Description is ${text.trim().length} chars (min ${LIMITS.minDescription}).`,
      hint: 'Add when to use the tool and what it returns.',
    });
  }
  if (text.length > LIMITS.maxDescription) {
    out.push({
      rule: 'long-description',
      severity: 'warn',
      tool: name,
      message: `Description is ${text.length} chars (max ${LIMITS.maxDescription}).`,
      hint: 'Move examples and edge cases out; every char is paid on every agent turn.',
    });
  }
}

function checkSchema(name: string, schema: unknown, out: Finding[]): void {
  const invalid = (message: string, hint: string) =>
    out.push({ rule: 'invalid-schema', severity: 'error', tool: name, message, hint });

  if (!isObj(schema)) {
    invalid('inputSchema is missing or not an object.', 'MCP requires inputSchema: { "type": "object", ... }.');
    return;
  }
  if (schema.type !== 'object') {
    invalid(
      `inputSchema root type is ${JSON.stringify(schema.type ?? null)}, not "object".`,
      'MCP requires the root of inputSchema to be { "type": "object" }.',
    );
  }
  const props = isObj(schema.properties) ? schema.properties : {};
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required)) {
      invalid('"required" is not an array.', 'Use "required": ["param", ...].');
    } else {
      for (const r of schema.required) {
        if (typeof r !== 'string' || !(r in props)) {
          invalid(`"required" lists "${String(r)}", which is not in properties.`, 'Remove it or add the property.');
        }
      }
    }
  }
  walkProps(name, props, '', 1, out);
}

function walkProps(tool: string, props: Obj, prefix: string, depth: number, out: Finding[]): void {
  for (const [key, raw] of Object.entries(props)) {
    if (!isObj(raw)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const desc = raw.description;
    if (typeof desc !== 'string' || !desc.trim()) {
      out.push({
        rule: 'param-missing-description',
        severity: 'warn',
        tool,
        message: `Param "${path}" has no description.`,
        hint: 'Describe the format and an example value; models guess badly without one.',
      });
    }
    if (Array.isArray(raw.enum) && raw.enum.length > LIMITS.maxEnum) {
      out.push({
        rule: 'large-enum',
        severity: 'warn',
        tool,
        message: `Param "${path}" has an enum of ${raw.enum.length} values (max ${LIMITS.maxEnum}).`,
        hint: 'Accept a free string and validate server-side, or add a lookup tool.',
      });
    }
    if (depth >= LIMITS.maxParamDepth) continue;
    if (isObj(raw.properties)) walkProps(tool, raw.properties, path, depth + 1, out);
    if (isObj(raw.items) && isObj(raw.items.properties)) {
      walkProps(tool, raw.items.properties, `${path}[]`, depth + 1, out);
    }
  }
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

function checkSimilar(tools: ToolDef[], out: Finding[]): void {
  const sets = tools.map((t) => ({
    name: String(t?.name ?? ''),
    words: words(typeof t?.description === 'string' ? t.description : ''),
  }));
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i];
      const b = sets[j];
      if (a.name === b.name || a.words.size < 3) continue;
      const sim = jaccard(a.words, b.words);
      if (sim >= LIMITS.similarity) {
        out.push({
          rule: 'similar-tools',
          severity: 'info',
          tool: a.name,
          message: `"${a.name}" and "${b.name}" have near-identical descriptions (${Math.round(sim * 100)}% overlap).`,
          hint: 'Say how they differ, or merge them into one tool with a parameter.',
        });
      }
    }
  }
}
