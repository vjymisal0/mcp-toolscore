import type { Counts, ServerInfo, ToolDef } from './types.js';
import { VERSION } from './version.js';

/** Version we offer; servers answer with the one they speak and we accept any. */
export const PROTOCOL_VERSION = '2025-11-25';
const MAX_PAGES = 100;

/** A JSON-RPC error object returned by the server. */
export class RpcError extends Error {
  constructor(
    public readonly method: string,
    public readonly code: number,
    message: string,
  ) {
    super(`${method} failed: ${message} (code ${code})`);
    this.name = 'RpcError';
  }
}

/** Minimal JSON-RPC connection to an MCP server. */
export interface Rpc {
  request(method: string, params?: Record<string, unknown>): Promise<any>;
  notify(method: string, params?: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

export interface Listing {
  server: ServerInfo;
  tools: ToolDef[];
  counts: Counts;
}

/** Handle an incoming server message that is a request to us (ping, roots, sampling...). */
export function replyToServerRequest(msg: { id: unknown; method: string }): object {
  if (msg.method === 'ping') return { jsonrpc: '2.0', id: msg.id, result: {} };
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `mcp-toolscore does not support ${msg.method}` } };
}

async function paginate<T>(rpc: Rpc, method: string, key: string): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await rpc.request(method, cursor ? { cursor } : {});
    const list = res?.[key];
    if (Array.isArray(list)) items.push(...list);
    cursor = typeof res?.nextCursor === 'string' && res.nextCursor ? res.nextCursor : undefined;
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return items;
}

/** initialize → notifications/initialized → tools/list (+ prompt/resource counts). Never calls tools. */
export async function listServer(rpc: Rpc): Promise<Listing> {
  const init = await rpc.request('initialize', {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'mcp-toolscore', version: VERSION },
  });
  await rpc.notify('notifications/initialized');

  const caps = init?.capabilities ?? {};
  const tools = (await paginate<ToolDef>(rpc, 'tools/list', 'tools')).filter((t) => t && typeof t === 'object');

  const counts: Counts = {};
  const count = (method: string, key: string) =>
    paginate(rpc, method, key).then(
      (x) => x.length,
      () => undefined,
    );
  if (caps.prompts) counts.prompts = await count('prompts/list', 'prompts');
  if (caps.resources) counts.resources = await count('resources/list', 'resources');
  for (const k of Object.keys(counts) as (keyof Counts)[]) if (counts[k] === undefined) delete counts[k];

  const info = init?.serverInfo ?? {};
  return {
    server: {
      name: typeof info.name === 'string' ? info.name : undefined,
      version: typeof info.version === 'string' ? info.version : undefined,
    },
    tools,
    counts,
  };
}
