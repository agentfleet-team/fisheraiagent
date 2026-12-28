// The remote MCP endpoint `POST /mcp` of the service (agentfleet-team/fisheraiagent#342).
// One tool, `read_x_post(link)`: the same read as `POST /v1/x/read`, reached
// through the shared read steps that src/service.ts passes in as `read`.
// Stateless Streamable HTTP: no session id, one JSON answer per POST. The
// caller is authenticated and bound to a tenant before this module is
// called; the tenant id is closed over in `read`, so no tool argument can
// name another caller. The tool returns text only (media fields are removed
// by the shared read steps). The local stdio program is not changed; this
// module only imports its link length limit.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { messageForCode } from './errors.js';
import { X_READ_LINK_MAX } from './mcp-x-read.js';
import { isXReadLink } from './x-read.js';

// What the shared read steps answer: the HTTP status and the JSON body that
// `POST /v1/x/read` sends for the same read.
export interface XReadOutcome {
  status: number;
  body: unknown;
}

export interface McpHttpDeps {
  // The read steps after authentication, bound to the caller's tenant.
  read: (link: string) => Promise<XReadOutcome>;
}

const INVALID_REQUEST_BODY = {
  error: { code: 'invalid_request', message: messageForCode('invalid_request') },
};

const text = (value: unknown, isError: boolean): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});

// The two input rules of the tool: the length limit of the local tool and
// the form rule of the route. Both refusals are the invalid-request code.
export function acceptsLink(link: string): boolean {
  const trimmed = link.trim();
  return trimmed.length <= X_READ_LINK_MAX && isXReadLink(trimmed);
}

export function createXReadMcpServer(deps: McpHttpDeps): McpServer {
  const server = new McpServer({ name: 'fisheraiagent-x-read', version: '1.0.0' });
  server.registerTool(
    'read_x_post',
    {
      title: 'Read one X post',
      description:
        'Return the text of one X (Twitter) post as the JSON object of the fisheraiagent route POST /v1/x/read ({status, route, cached, cost_usd, day_reads, day_limit, post}). Text only; no images or videos. On failure the result is an error whose text is a fixed {"error":{"code","message"}} document; a typed read failure is the route\'s typed body with "status".',
      inputSchema: {
        link: z.string().describe('An x.com or twitter.com status link, or a numeric post id.'),
      },
    },
    async (args): Promise<CallToolResult> => {
      if (!acceptsLink(args.link)) return text(INVALID_REQUEST_BODY, true);
      const outcome = await deps.read(args.link);
      return text(outcome.body, outcome.status !== 200);
    },
  );
  return server;
}

// One exchange: a fresh server and transport for the request (stateless),
// closed when the response has finished. `body` is the parsed JSON body.
export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
  deps: McpHttpDeps,
): Promise<void> {
  // JSON-RPC 2.0 treats an empty batch as an invalid request. The SDK
  // transport otherwise answers 202 with no body, as if there were no
  // messages. Refuse before the body reaches the transport.
  if (Array.isArray(body) && body.length === 0) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify(INVALID_REQUEST_BODY));
    return;
  }
  const server = createXReadMcpServer(deps);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
