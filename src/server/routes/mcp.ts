/** Stateless Streamable HTTP MCP endpoint. */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Hono } from 'hono';
import { createVaultMcpServer } from '../../mcp/server.js';
import { MAX_JSON_BODY_BYTES, readBodyBytesWithLimit } from '../http.js';
import type { RouteContext } from './context.js';

export function registerMcpRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  // --- Streamable HTTP MCP Endpoint (Stateless JSON Mode) --------------------
  app.get('/mcp', (c) => {
    return c.json(
      { error: 'Method Not Allowed. Stateless /mcp endpoint accepts POST only.' },
      405,
      { Allow: 'POST' }
    );
  });

  app.delete('/mcp', (c) => {
    return c.json(
      { error: 'Method Not Allowed. Stateless /mcp endpoint does not maintain sessions.' },
      405,
      { Allow: 'POST' }
    );
  });

  app.post('/mcp', async (c) => {
    const bodyBytes = await readBodyBytesWithLimit(c.req.raw, MAX_JSON_BODY_BYTES);
    const boundedReq = new Request(c.req.raw.url, {
      method: c.req.raw.method,
      headers: c.req.raw.headers,
      body: bodyBytes.byteLength > 0 ? Buffer.from(bodyBytes) : undefined,
    });

    const mcpServer = createVaultMcpServer(repo, config, deps);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await mcpServer.connect(transport);
    try {
      return await transport.handleRequest(boundedReq);
    } finally {
      await transport.close();
      await mcpServer.close();
    }
  });

  app.all('/mcp', (c) => {
    return c.json({ error: 'Method Not Allowed' }, 405, { Allow: 'POST' });
  });
}
