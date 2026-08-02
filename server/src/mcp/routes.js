import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import { verifyAccessToken } from './store.js';
import { registerAdminTools, registerProgressTools, registerReadTools } from './tools.js';

function bearerToken(request) {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] || null;
}

function sendUnauthorized(reply, config) {
  const resourceMetadataUrl = `${config.publicBaseUrl}/.well-known/oauth-protected-resource`;
  return reply
    .code(401)
    .header('WWW-Authenticate', `Bearer resource_metadata="${resourceMetadataUrl}"`)
    .send({ error: 'unauthorized', message: '需要有效的 MCP access token' });
}

export function registerMcpRoutes(app, { config, pool }) {
  app.post('/mcp', async (request, reply) => {
    const token = bearerToken(request);
    if (!token) return sendUnauthorized(reply, config);

    const grant = await verifyAccessToken(pool, token);
    if (!grant || grant.resource !== `${config.publicBaseUrl}/mcp`) {
      return sendUnauthorized(reply, config);
    }

    const scopes = grant.scope.split(' ').filter(Boolean);
    const server = new McpServer({
      name: 'recallloop-content-server',
      version: '1.0.0',
    });
    if (scopes.includes('content:read')) registerReadTools(server, pool);
    if (scopes.includes('content:admin')) registerAdminTools(server, pool);
    if (scopes.includes('progress:read')) registerProgressTools(server, pool, grant);

    // Stateless: a fresh McpServer + transport per request. This scales
    // horizontally without a shared session store, and means a read-scoped
    // token never even sees admin tools in tools/list.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

    reply.hijack();
    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (error) {
      request.log.error({ err: error }, 'mcp request failed');
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(JSON.stringify({ error: 'internal_error' }));
      } else {
        reply.raw.end();
      }
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  });

  app.get('/mcp', async (request, reply) =>
    reply.code(405).send({
      error: 'method_not_allowed',
      message: '此伺服器以 stateless 模式運作，/mcp 僅支援 POST',
    }),
  );
  app.delete('/mcp', async (request, reply) =>
    reply.code(405).send({
      error: 'method_not_allowed',
      message: '此伺服器以 stateless 模式運作，沒有可終止的 session',
    }),
  );
}
