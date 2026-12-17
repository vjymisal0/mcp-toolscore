import { spawn as crossSpawn } from 'cross-spawn';
import { spawn, type ChildProcess } from 'node:child_process';
import { replyToServerRequest, RpcError, type Rpc } from './protocol.js';

const STDERR_LINES = 20;

export interface StdioRpc extends Rpc {
  /** Last lines the server wrote to stderr. */
  stderrTail(): string | undefined;
}

type Pending = { method: string; resolve: (v: any) => void; reject: (e: Error) => void };

/**
 * Spawn a stdio MCP server and talk newline-delimited JSON-RPC to it.
 * cross-spawn resolves PATHEXT and .cmd shims, so `npx ...` works on Windows.
 */
export function openStdio(command: string, args: string[], opts: { cwd?: string } = {}): StdioRpc {
  const child: ChildProcess = crossSpawn(command, args, {
    cwd: opts.cwd,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const pending = new Map<number, Pending>();
  const stderr: string[] = [];
  let nextId = 1;
  let dead: Error | undefined;
  let buf = '';

  const failAll = (err: Error) => {
    dead ??= err;
    for (const p of pending.values()) p.reject(dead);
    pending.clear();
  };

  const write = (msg: object) => {
    if (dead || !child.stdin?.writable) return;
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };

  const onMessage = (msg: any) => {
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.method === 'string') {
      if (msg.id !== undefined && msg.id !== null) write(replyToServerRequest(msg));
      return; // notifications are ignored
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new RpcError(p.method, Number(msg.error.code), String(msg.error.message ?? 'error')));
    else p.resolve(msg.result);
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        // Servers sometimes log to stdout. Skip anything that is not JSON.
      }
    }
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderr.push(...chunk.split(/\r?\n/).filter(Boolean));
    if (stderr.length > STDERR_LINES) stderr.splice(0, stderr.length - STDERR_LINES);
  });

  child.stdin?.on('error', () => {}); // EPIPE when the server dies; reported via 'close'
  child.on('error', (e: NodeJS.ErrnoException) => {
    failAll(new Error(e.code === 'ENOENT' ? `command not found: ${command}` : e.message));
  });
  child.on('close', (code, signal) => {
    failAll(new Error(`server exited (${signal ?? `code ${code}`}) before answering`));
  });

  return {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        write({ jsonrpc: '2.0', id, method, params: params ?? {} });
      });
    },
    async notify(method, params) {
      write({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
    },
    stderrTail: () => (stderr.length ? stderr.join('\n') : undefined),
    async close() {
      failAll(new Error('connection closed'));
      child.stdin?.end();
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 300);
          child.once('exit', () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        if (process.platform === 'win32') {
          // Kill the whole tree: `npx` on Windows runs node under cmd.exe.
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on(
            'error',
            () => {},
          );
        } else {
          child.kill('SIGTERM');
        }
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    },
  };
}
