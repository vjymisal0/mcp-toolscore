import { readFile } from 'node:fs/promises';
import { openHttp } from './http.js';
import { listServer, type Rpc } from './protocol.js';
import { openStdio } from './stdio.js';
import type { Counts, ServerInfo, ToolDef } from './types.js';

export type Target =
  | { kind: 'file'; path: string }
  | { kind: 'stdio'; command: string; args: string[]; cwd?: string }
  | { kind: 'http'; url: string; headers?: Record<string, string> };

export interface Loaded {
  server: ServerInfo;
  tools: ToolDef[];
  counts: Counts;
}

/** Any failure to get a tool list. `stderr` holds the server's last stderr lines, if any. */
export class SourceError extends Error {
  constructor(
    message: string,
    public readonly stderr?: string,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

export async function loadTools(target: Target, opts: { timeoutMs: number }): Promise<Loaded> {
  if (target.kind === 'file') return loadFile(target.path);
  return loadLive(target, opts.timeoutMs);
}

async function loadFile(path: string): Promise<Loaded> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    throw new SourceError(`Cannot read ${path}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SourceError(`${path} is not valid JSON.`);
  }
  const tools = pickTools(data);
  if (!tools) {
    throw new SourceError(`${path}: expected a tools array, {"tools": [...]}, or a tools/list JSON-RPC response.`);
  }
  return { server: {}, tools, counts: {} };
}

function pickTools(data: any): ToolDef[] | undefined {
  const arr = Array.isArray(data) ? data : Array.isArray(data?.tools) ? data.tools : data?.result?.tools;
  if (!Array.isArray(arr)) return undefined;
  return arr.filter((t: any) => t && typeof t === 'object');
}

async function loadLive(target: Exclude<Target, { kind: 'file' }>, timeoutMs: number): Promise<Loaded> {
  let rpc: Rpc;
  let stderrTail: () => string | undefined = () => undefined;
  if (target.kind === 'stdio') {
    const stdio = openStdio(target.command, target.args, { cwd: target.cwd });
    stderrTail = stdio.stderrTail;
    rpc = stdio;
  } else {
    let url: URL;
    try {
      url = new URL(target.url);
    } catch {
      throw new SourceError(`Invalid URL: ${target.url}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SourceError(`URL must be http(s): ${target.url}`);
    rpc = openHttp(url, target.headers);
  }

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SourceError(`Timed out after ${timeoutMs} ms waiting for the server.`)), timeoutMs);
  });
  const work = listServer(rpc);

  try {
    return await Promise.race([work, timeout]);
  } catch (e) {
    // Let stderr from a dying server arrive before we report it.
    if (target.kind === 'stdio') await new Promise((r) => setTimeout(r, 100));
    const tail = stderrTail();
    if (e instanceof SourceError) throw new SourceError(e.message, tail);
    const where = target.kind === 'stdio' ? `"${[target.command, ...target.args].join(' ')}"` : target.url;
    throw new SourceError(`Could not get tools from ${where}: ${(e as Error)?.message ?? String(e)}`, tail);
  } finally {
    clearTimeout(timer);
    work.catch(() => {});
    await rpc.close().catch(() => {});
  }
}
