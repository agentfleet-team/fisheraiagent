// Tenant-bound capabilities come from the authenticated HTTP boundary.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { messageForCode } from './errors.js';
import { X_READ_LINK_MAX } from './mcp-x-read.js';
import { isXReadLink } from './x-read.js';
import type { JobView } from './jobs.js';

// What the shared read steps answer: the HTTP status and the JSON body that
// `POST /v1/x/read` sends for the same read.
export interface XReadOutcome {
  status: number;
  body: unknown;
}

export interface McpHttpDeps {
  // The read steps after authentication, bound to the caller's tenant.
  read?: (link: string) => Promise<XReadOutcome>;
  transcript?: {
    submit: (url: string) => Promise<XReadOutcome>;
    get: (jobId: string) => JobView | undefined;
  };
}

// Double JSON escaping uses at most 12 bytes per UTF-16 unit.
// 3,000 units leave room for a request id from the 16 KiB input budget
// and the MCP envelope within a 64 KiB response budget.
const TRANSCRIPT_PART_CHARS = 3000;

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
  const read = deps.read;
  if (read) server.registerTool(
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
      const outcome = await read(args.link);
      return text(outcome.body, outcome.status !== 200);
    },
  );
  const transcript = deps.transcript;
  if (transcript) {
    server.registerTool('submit_transcript', {
      title: 'Submit a YouTube transcript job',
      description: 'Start a transcript job. Poll get_transcript with the returned job_id. Uses the caller tenant key, limits and cache.',
      inputSchema: z.strictObject({ url: z.string().min(1).max(4096) }),
    }, async ({ url }) => {
      const outcome = await transcript.submit(url);
      return text(outcome.body, outcome.status !== 202);
    });
    server.registerTool('get_transcript', {
      title: 'Read a transcript job',
      description: 'Return job state. When done, concatenate transcript_json parts in position order, then parse the joined JSON as the complete transcript. Pass next_position until it is null. Job ids are in memory and tenant-bound.',
      inputSchema: z.strictObject({
        job_id: z.string().min(1).max(128),
        position: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      }),
    }, async ({ job_id, position = 0 }) => {
      const job = transcript.get(job_id);
      if (!job) return text({ error: { code: 'not_found', message: messageForCode('not_found') } }, true);
      if (job.status !== 'done') {
        if (position !== 0) return text(INVALID_REQUEST_BODY, true);
        return text({ job_id, status: job.status, ...(job.error ? { error: job.error } : {}) }, job.status === 'failed');
      }
      const serialized = JSON.stringify(job.result);
      if (position >= serialized.length && position !== 0) return text(INVALID_REQUEST_BODY, true);
      const end = Math.min(position + TRANSCRIPT_PART_CHARS, serialized.length);
      return text({
        job_id, status: job.status, position,
        transcript_json: serialized.slice(position, end),
        next_position: end < serialized.length ? end : null,
      }, false);
    });
  }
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
