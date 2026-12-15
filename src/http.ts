import { replyToServerRequest, RpcError, type Rpc } from './protocol.js';

/** JSON-RPC over MCP Streamable HTTP: POST each message, read a JSON or SSE reply. */
export function openHttp(url: URL, headers: Record<string, string> = {}): Rpc {
  const abort = new AbortController();
  let sessionId: string | undefined;
  let protocolVersion: string | undefined;
  let nextId = 1;

  const baseHeaders = (): Record<string, string> => ({
    ...headers,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    ...(protocolVersion ? { 'mcp-protocol-version': protocolVersion } : {}),
  });

  async function post(body: object): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers: baseHeaders(), body: JSON.stringify(body), signal: abort.signal });
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      throw new Error(`cannot reach ${url.origin}: ${cause?.code ?? cause?.message ?? (e as Error).message}`);
    }
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    if (!res.ok) {
      const text = (await res.text().catch(() => '')).trim().slice(0, 200);
      const hint = res.status === 401 || res.status === 403 ? ' (pass credentials with -H "Authorization: ...")' : '';
      throw new Error(`HTTP ${res.status} ${res.statusText}${hint}${text ? `: ${text}` : ''}`);
    }
    return res;
  }

  /** Answer a server-initiated request that arrived on a response stream. */
  function answer(msg: { id: unknown; method: string }) {
    fetch(url, {
      method: 'POST',
      headers: baseHeaders(),
      body: JSON.stringify(replyToServerRequest(msg)),
      signal: abort.signal,
    }).catch(() => {});
  }

  /** Returns the matching response, or undefined to keep reading. */
  function match(msg: any, id: number, method: string): { result: any } | undefined {
    if (!msg || typeof msg !== 'object') return undefined;
    if (typeof msg.method === 'string') {
      if (msg.id !== undefined && msg.id !== null) answer(msg);
      return undefined;
    }
    if (msg.id !== id) return undefined;
    if (msg.error) throw new RpcError(method, Number(msg.error.code), String(msg.error.message ?? 'error'));
    return { result: msg.result };
  }

  async function readSse(res: Response, id: number, method: string): Promise<any> {
    if (!res.body) throw new Error(`${method}: empty event stream`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const event = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = event
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).replace(/^ /, ''))
            .join('\n');
          if (!data) continue;
          let msg: unknown;
          try {
            msg = JSON.parse(data);
          } catch {
            continue;
          }
          const hit = match(msg, id, method);
          if (hit) return hit.result;
        }
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    throw new Error(`${method}: stream ended without a response`);
  }

  return {
    async request(method, params) {
      const id = nextId++;
      const res = await post({ jsonrpc: '2.0', id, method, params: params ?? {} });
      const type = res.headers.get('content-type') ?? '';
      let result: any;
      if (type.includes('text/event-stream')) {
        result = await readSse(res, id, method);
      } else {
        const body = await res.json().catch(() => {
          throw new Error(`${method}: response is not JSON (content-type "${type}")`);
        });
        let hit: { result: any } | undefined;
        for (const msg of Array.isArray(body) ? body : [body]) hit ??= match(msg, id, method);
        if (!hit) throw new Error(`${method}: no response with id ${id}`);
        result = hit.result;
      }
      if (method === 'initialize' && typeof result?.protocolVersion === 'string') protocolVersion = result.protocolVersion;
      return result;
    },
    async notify(method, params) {
      const res = await post({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
      await res.body?.cancel().catch(() => {});
    },
    async close() {
      if (sessionId) {
        const t = setTimeout(() => abort.abort(), 1000);
        await fetch(url, { method: 'DELETE', headers: baseHeaders(), signal: abort.signal }).catch(() => {});
        clearTimeout(t);
      }
      abort.abort();
    },
  };
}
