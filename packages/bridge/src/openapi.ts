import { BRIDGE_DEFAULTS } from '@sparktrans/shared';

export function buildOpenApiDocument(port: number, version: string) {
  const serverUrl = `http://${BRIDGE_DEFAULTS.host}:${port}`;
  return {
    openapi: '3.1.0',
    info: {
      title: 'SparkTrans Local Bridge API',
      version,
      description:
        'Local loopback Hono bridge for SparkTrans providing Sign in with ChatGPT OAuth, OpenAI-compatible inference gateway, and live model catalog.',
    },
    servers: [{ url: serverUrl }],
    components: { securitySchemes: { pairingKey: { type: 'http', scheme: 'bearer' } } },
    security: [{ pairingKey: [] }],
    paths: {
      '/api/health': {
        get: {
          security: [],
          summary: 'Health check',
          responses: { '200': { description: 'Bridge health and local host metadata' } },
        },
      },
      '/api/catalog': {
        get: {
          security: [],
          summary: 'Get provider and model catalog',
          parameters: [{ name: 'force', in: 'query', required: false, schema: { type: 'boolean' } }],
          responses: { '200': { description: 'Provider catalog payload' } },
        },
      },
      '/api/pairing/exchange': {
        post: {
          security: [],
          summary: 'Exchange startup 8-digit pairing code for bearer credentials',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['code'],
                  properties: {
                    code: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Persistent pairingKey for authenticated local bridge requests' },
            '400': { description: 'Expected an 8-digit pairing code' },
            '401': { description: 'Invalid or consumed pairing code' },
            '429': { description: 'Too many incorrect attempts. Retry after the cooldown.' },
          },
        },
      },
      '/api/auth/chatgpt/status': {
        get: {
          summary: 'Get ChatGPT accounts and active status',
          responses: { '200': { description: 'Account summaries without credentials' } },
        },
      },
      '/api/auth/chatgpt/start': {
        post: {
          summary: 'Start Sign in with ChatGPT OAuth flow',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    clientId: { type: 'string' },
                    forceConsent: { type: 'boolean' },
                    label: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Authorization URL and state' } },
        },
      },
      '/api/auth/chatgpt/accounts/{clientId}/activate': {
        post: {
          summary: 'Switch active ChatGPT account',
          parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated status' } },
        },
      },
      '/api/auth/chatgpt/accounts/{clientId}/signout': {
        post: {
          summary: 'Sign out and revoke renewable ChatGPT session',
          parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Revocation outcome' } },
        },
      },
      '/api/auth/chatgpt/accounts/{clientId}': {
        delete: {
          summary: 'Delete saved ChatGPT account registration',
          parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Deletion outcome' } },
        },
      },
      '/api/auth/chatgpt/models': {
        get: {
          summary: 'List models available for active or specified ChatGPT account',
          parameters: [{ name: 'clientId', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { '200': { description: 'Account model list' } },
        },
      },
      '/v1/models': {
        get: {
          summary: 'OpenAI-compatible models list',
          responses: { '200': { description: 'List of available model objects' } },
        },
      },
      '/v1/chat/completions': {
        post: {
          summary: 'OpenAI-compatible Chat Completions backed by Responses API',
          responses: {
            '200': { description: 'Chat completion JSON or SSE stream' },
            '401': { description: 'ChatGPT login required or expired' },
            '429': { description: 'ChatGPT plan usage limit exceeded' },
          },
        },
      },
    },
  };
}

export function renderSwaggerHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>SparkTrans Bridge API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`;
}
