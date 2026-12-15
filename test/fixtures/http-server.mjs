// Streamable HTTP MCP server built on the official SDK, for interop tests.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

/** @param {{ json?: boolean, token?: string }} opts */
export async function startHttpFixture(opts = {}) {
  const mcp = new McpServer({ name: 'http-fixture', version: '1.2.3' });
  mcp.registerTool(
    'lookup',
    { description: 'Look up a record by its id and return it.', inputSchema: { id: z.string().describe('Record id') } },
    async () => ({ content: [{ type: 'text', text: 'ok' }] }),
  );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    enableJsonResponse: !!opts.json,
  });
  await mcp.connect(transport);
  const http = createServer((req, res) => {
    if (opts.token && req.headers.authorization !== `Bearer ${opts.token}`) {
      res.writeHead(401).end('unauthorized');
      return;
    }
    transport.handleRequest(req, res).catch(() => res.writeHead(500).end());
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const { port } = http.address();
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: async () => {
      http.closeAllConnections?.();
      await new Promise((r) => http.close(r));
      await mcp.close();
    },
  };
}
