// Minimal MCP server used by tests: one good tool, two with lint issues.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'fixture-server', version: '0.0.1' });
const ok = async () => ({ content: [{ type: 'text', text: 'ok' }] });

server.registerTool(
  'get_weather',
  {
    description: 'Get the current weather for a city, in metric units.',
    inputSchema: { city: z.string().describe('City name, e.g. Paris') },
  },
  ok,
);
server.registerTool(
  'search',
  { description: 'Search the knowledge base and return ranked documents.', inputSchema: { query: z.string() } },
  ok,
);
server.registerTool('ping', { description: 'Ping.' }, ok);

await server.connect(new StdioServerTransport());
