// Hand-written stdio MCP server (no SDK) exercising awkward-but-legal behaviour:
// a non-JSON log line on stdout, CRLF line endings, a server->client ping that
// must be answered before tools/list replies, and a paginated tools/list.
import { createInterface } from 'node:readline';

const send = (m) => process.stdout.write(JSON.stringify(m) + '\r\n');
const tool = (name) => ({
  name,
  description: `Tool ${name} returns a value for the pagination fixture.`,
  inputSchema: { type: 'object', properties: {} },
});
let pendingList = null;

process.stdout.write('raw-server starting (not JSON)\n');

createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'raw-server', version: '9.9.9' },
      },
    });
  } else if (msg.method === 'tools/list') {
    pendingList = msg;
    send({ jsonrpc: '2.0', id: 'srv-ping-1', method: 'ping' });
  } else if (msg.id === 'srv-ping-1' && 'result' in msg) {
    const m = pendingList;
    const page2 = m.params?.cursor === 'p2';
    send({
      jsonrpc: '2.0',
      id: m.id,
      result: page2 ? { tools: [tool('c')] } : { tools: [tool('a'), tool('b')], nextCursor: 'p2' },
    });
  } else if (msg.method === 'prompts/list') {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: 'prompts broken' } });
  }
});
