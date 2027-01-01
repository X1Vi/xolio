import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { handleLinkFetch } from './src/context/server/linkFetch';
import { handleMekoProxy } from './src/context/server/mekoProxy';
import { handleOpenCodeProxy } from './src/context/server/opencodeProxy';
import { handlePublicMcpRequest } from './src/context/server/publicMcpProxy';

// Minimal Node HTTP shapes for the Vite middleware. Node's global types are
// intentionally not part of this project's tsconfig.
interface DevProxyRequest {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: 'data', listener: (chunk: Uint8Array) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
}

interface DevProxyResponse {
  statusCode: number;
  readonly writableEnded?: boolean;
  setHeader(name: string, value: string): void;
  write(chunk: Uint8Array): void;
  once?(event: 'close', listener: () => void): void;
  end(body?: Uint8Array): void;
}

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "connect-src 'self' blob: https: http://localhost:* http://127.0.0.1:* http://[::1]:*",
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const securityHeaders = {
  'Content-Security-Policy': `${contentSecurityPolicy}; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export default defineConfig({
  plugins: [
    react(),
    {
      // The production Worker serves /api/context/meko/* through handleMekoProxy.
      // Reuse the same handler in Vite dev so local Meko works without Wrangler.
      name: 'xolio-meko-dev-proxy',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use((rawReq, rawRes, next) => {
          const req = rawReq as unknown as DevProxyRequest;
          const res = rawRes as unknown as DevProxyResponse;
          void (async () => {
            const requestUrl = req.url ?? '';
            if (requestUrl.startsWith('/api/context/link')) {
              try {
                const hostHeader = req.headers['host'];
                const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ?? '127.0.0.1';
                const url = new URL(requestUrl, `http://${host}`);
                const headers = new Headers();
                for (const [key, value] of Object.entries(req.headers)) {
                  if (value === undefined) continue;
                  if (Array.isArray(value)) {
                    for (const item of value) headers.append(key, item);
                  } else {
                    headers.set(key, value);
                  }
                }
                const response = await handleLinkFetch(
                  new Request(url, { method: req.method ?? 'GET', headers }),
                );
                res.statusCode = response.status;
                response.headers.forEach((value, key) => {
                  res.setHeader(key, value);
                });
                res.end(new Uint8Array(await response.arrayBuffer()));
              } catch {
                res.statusCode = 502;
                res.setHeader('Content-Type', 'application/json');
                res.end(
                  new TextEncoder().encode(
                    JSON.stringify({ error: { message: 'Link fetch service unavailable.' } }),
                  ),
                );
              }
              return;
            }
            if (requestUrl.startsWith('/api/ai/opencode/')) {
              // Stream the upstream response so streamed OpenCode answers reach
              // the browser as they arrive instead of waiting for the full text.
              try {
                const hostHeader = req.headers['host'];
                const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ?? '127.0.0.1';
                const url = new URL(requestUrl, `http://${host}`);
                const headers = new Headers();
                for (const [key, value] of Object.entries(req.headers)) {
                  if (value === undefined) continue;
                  if (Array.isArray(value)) {
                    for (const item of value) headers.append(key, item);
                  } else {
                    headers.set(key, value);
                  }
                }
                const hasBody = req.method !== undefined && req.method !== 'GET' && req.method !== 'HEAD';
                const chunks: Uint8Array<ArrayBuffer>[] = [];
                if (hasBody) {
                  await new Promise<void>((resolve, reject) => {
                    req.on('data', (chunk) => {
                      chunks.push(new Uint8Array(chunk));
                    });
                    req.on('end', () => {
                      resolve();
                    });
                    req.on('error', reject);
                  });
                }
                const controller = new AbortController();
                res.once?.('close', () => {
                  if (res.writableEnded !== true) controller.abort();
                });
                const request = new Request(url, {
                  method: req.method ?? 'GET',
                  headers,
                  signal: controller.signal,
                  ...(hasBody ? { body: new Blob(chunks) } : {}),
                });
                const response = await handleOpenCodeProxy(request);
                if (response === null) {
                  next();
                  return;
                }
                res.statusCode = response.status;
                response.headers.forEach((value, key) => {
                  res.setHeader(key, value);
                });
                if (response.body === null) {
                  res.end();
                  return;
                }
                const reader = response.body.getReader();
                for (;;) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (res.writableEnded !== true) res.write(value);
                }
                if (res.writableEnded !== true) res.end();
              } catch (cause) {
                server.config.logger.error(`OpenCode dev proxy failed: ${String(cause)}`);
                if (res.writableEnded !== true) {
                  res.statusCode = 502;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(
                    new TextEncoder().encode(
                      JSON.stringify({
                        error: { type: 'upstream_error', message: 'OpenCode proxy failed.' },
                      }),
                    ),
                  );
                }
              }
              return;
            }
            const isMekoProxy = requestUrl.startsWith('/api/context/meko/');
            const isPublicMcpProxy = requestUrl.startsWith('/api/context/mcp/');
            if (!isMekoProxy && !isPublicMcpProxy) {
              next();
              return;
            }
            try {
              const hostHeader = req.headers['host'];
              const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ?? '127.0.0.1';
              const url = new URL(requestUrl, `http://${host}`);
              const headers = new Headers();
              for (const [key, value] of Object.entries(req.headers)) {
                if (value === undefined) continue;
                if (Array.isArray(value)) {
                  for (const item of value) headers.append(key, item);
                } else {
                  headers.set(key, value);
                }
              }
              const hasBody = req.method !== undefined && req.method !== 'GET' && req.method !== 'HEAD';
              const chunks: Uint8Array<ArrayBuffer>[] = [];
              if (hasBody) {
                await new Promise<void>((resolve, reject) => {
                  req.on('data', (chunk) => {
                    chunks.push(new Uint8Array(chunk));
                  });
                  req.on('end', () => {
                    resolve();
                  });
                  req.on('error', reject);
                });
              }
              const request = new Request(url, {
                method: req.method ?? 'GET',
                headers,
                ...(hasBody ? { body: new Blob(chunks) } : {}),
              });
              const response = isMekoProxy
                ? await handleMekoProxy(request, url)
                : await handlePublicMcpRequest(
                    request,
                    decodeURIComponent(url.pathname.slice('/api/context/mcp/'.length)),
                  );
              if (response === null) {
                next();
                return;
              }
              res.statusCode = response.status;
              response.headers.forEach((value, key) => {
                res.setHeader(key, value);
              });
              res.end(new Uint8Array(await response.arrayBuffer()));
            } catch (cause) {
              server.config.logger.error(`Context dev proxy failed: ${String(cause)}`);
              res.statusCode = 502;
              res.setHeader('Content-Type', 'application/json');
              res.end(
                new TextEncoder().encode(
                  JSON.stringify({
                    data: null,
                    error: { code: 'UPSTREAM_ERROR', message: 'Context dev proxy failed.' },
                  }),
                ),
              );
            }
          })();
        });
      },
    },
    {
      name: 'xolio-production-security',
      apply: 'build',
      transformIndexHtml() {
        return [{
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy },
          injectTo: 'head-prepend',
        }];
      },
      generateBundle() {
        const headers = Object.entries(securityHeaders).map(([key, value]) => `  ${key}: ${value}`).join('\n');
        this.emitFile({
          type: 'asset',
          fileName: '_headers',
          source: `/*\n${headers}\n  Cache-Control: no-cache\n`,
        });
      },
    },
  ],
  build: { sourcemap: false },
  preview: { host: '127.0.0.1', headers: securityHeaders },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
