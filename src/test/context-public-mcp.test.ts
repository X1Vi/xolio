import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PUBLIC_MCP_CONNECTORS,
  getPublicMcpConnector,
  isAllowedPublicMcpId,
  publicMcpProxyUrl,
} from '../context/mcp/catalog'
import {
  PublicMcpError,
  callPublicMcpTool,
  connectPublicMcp,
  parseMcpMessages,
} from '../context/mcp/client'
import { handlePublicMcpRequest, validatePublicMcpRequest } from '../context/server/publicMcpProxy'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function requestBodyText(init: RequestInit | undefined): string {
  const body = init?.body
  return typeof body === 'string' ? body : ''
}

function jsonRpc(body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function sse(body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', ...headers },
  })
}

function proxyRequest(
  serverId: string,
  body: unknown,
  options: { headers?: Record<string, string>; method?: string; rawBody?: string } = {},
): Request {
  const method = options.method ?? 'POST'
  const headers = new Headers({ 'Content-Type': 'application/json', ...options.headers })
  const init: RequestInit = { method, headers }
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = options.rawBody ?? JSON.stringify(body)
  }
  return new Request(`http://localhost/api/context/mcp/${encodeURIComponent(serverId)}`, init)
}

describe('public MCP catalog', () => {
  it('lists only curated, keyless, HTTPS connectors with unique ids', () => {
    expect(PUBLIC_MCP_CONNECTORS.map((connector) => connector.id)).toEqual([
      'deepwiki',
      'context7',
      'microsoft-learn',
      'cloudflare-docs',
      'gitmcp',
      'inciteful',
    ])
    const ids = new Set(PUBLIC_MCP_CONNECTORS.map((connector) => connector.id))
    expect(ids.size).toBe(PUBLIC_MCP_CONNECTORS.length)
    for (const connector of PUBLIC_MCP_CONNECTORS) {
      const endpoint = new URL(connector.endpoint)
      expect(endpoint.protocol).toBe('https:')
      expect(endpoint.username).toBe('')
      expect(endpoint.password).toBe('')
      expect(endpoint.search).toBe('')
      expect(connector.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(connector.summary.length).toBeGreaterThan(20)
      expect(connector.dataSent.length).toBeGreaterThan(10)
      expect(connector.license.length).toBeGreaterThan(2)
      expect(connector.verifiedTools).toContain(connector.sample.tool)
      expect(connector.keywords.length).toBeGreaterThan(2)
      expect(connector.askHint.length).toBeGreaterThan(10)
      expect(isAllowedPublicMcpId(connector.id)).toBe(true)
      expect(publicMcpProxyUrl(connector.id)).toBe(`/api/context/mcp/${connector.id}`)
    }
    // The connection records carry no credential fields at all.
    for (const connector of PUBLIC_MCP_CONNECTORS) {
      const record = connector as unknown as Record<string, unknown>
      expect(record['apiKey']).toBeUndefined()
      expect(record['headers']).toBeUndefined()
      expect(record['authorization']).toBeUndefined()
    }
  })

  it('resolves only exact allowlisted ids', () => {
    expect(getPublicMcpConnector('deepwiki')?.endpoint).toBe('https://mcp.deepwiki.com/mcp')
    for (const id of ['', 'unknown', '__proto__', 'constructor', 'toString', 'DeepWiki']) {
      expect(getPublicMcpConnector(id)).toBeUndefined()
      expect(isAllowedPublicMcpId(id)).toBe(false)
    }
  })
})

describe('public MCP request validation', () => {
  it('allows only the read-only MCP tool methods', () => {
    for (const method of [
      'initialize',
      'notifications/initialized',
      'ping',
      'tools/list',
      'tools/call',
    ]) {
      const body =
        method === 'tools/call'
          ? { jsonrpc: '2.0', id: 1, method, params: { name: 'search', arguments: {} } }
          : { jsonrpc: '2.0', id: 1, method }
      expect(validatePublicMcpRequest(body).ok).toBe(true)
    }
    for (const method of [
      'resources/read',
      'resources/list',
      'prompts/get',
      'sampling/createMessage',
    ]) {
      const result = validatePublicMcpRequest({ jsonrpc: '2.0', id: 1, method })
      expect(result.ok).toBe(false)
    }
  })

  it('normalizes tools/call names and arguments and rejects malformed requests', () => {
    const normalized = validatePublicMcpRequest({
      jsonrpc: '2.0',
      id: 'call-1',
      method: 'tools/call',
      params: { name: '  microsoft_docs_search  ' },
    })
    expect(normalized).toEqual({
      ok: true,
      payload: {
        jsonrpc: '2.0',
        id: 'call-1',
        method: 'tools/call',
        params: { name: 'microsoft_docs_search', arguments: {} },
      },
    })
    for (const bad of [
      null,
      [],
      { jsonrpc: '1.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', id: 1 },
      { jsonrpc: '2.0', id: 1, method: 'tools/call' },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: '' } },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', arguments: [] } },
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: [] },
    ]) {
      expect(validatePublicMcpRequest(bad).ok).toBe(false)
    }
  })
})

describe('public MCP proxy handler', () => {
  it('forwards an allowlisted request with protocol headers only and returns MCP headers', async () => {
    const fetchMock = vi.fn(async () =>
      Promise.resolve(
        sse(
          { jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'DeepWiki' } } },
          {
            'Mcp-Session-Id': 'upstream-session',
            'MCP-Protocol-Version': '2025-06-18',
            'Retry-After': '7',
            'Set-Cookie': 'should-not-be-forwarded=1',
          },
        ),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const response = await handlePublicMcpRequest(
      proxyRequest(
        'deepwiki',
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        },
        {
          headers: {
            Authorization: 'Bearer should-never-leave-the-app',
            Cookie: 'session=private',
            Origin: 'https://evil.example',
            'Mcp-Session-Id': 'upstream-session',
            'MCP-Protocol-Version': '2025-06-18',
          },
        },
      ),
      'deepwiki',
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://mcp.deepwiki.com/mcp')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    const sent = new Headers(init.headers)
    expect(sent.get('Content-Type')).toBe('application/json')
    expect(sent.get('Accept')).toBe('application/json, text/event-stream')
    expect(sent.get('User-Agent')).toContain('Xolio/')
    expect(sent.get('Mcp-Session-Id')).toBe('upstream-session')
    expect(sent.get('MCP-Protocol-Version')).toBe('2025-06-18')
    expect(sent.get('Authorization')).toBeNull()
    expect(sent.get('Cookie')).toBeNull()
    expect(sent.get('Origin')).toBeNull()
    expect(init.body).toBe(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('text/event-stream')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(response.headers.get('Mcp-Session-Id')).toBe('upstream-session')
    expect(response.headers.get('MCP-Protocol-Version')).toBe('2025-06-18')
    expect(response.headers.get('Retry-After')).toBe('7')
    expect(response.headers.get('Set-Cookie')).toBeNull()
    expect(await response.text()).toContain('"serverInfo"')
  })

  it('rejects invalid connector ids, methods, origins, content types, and JSON-RPC without fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const cases: readonly [Request, string, number][] = [
      [proxyRequest('unknown', { jsonrpc: '2.0', id: 1, method: 'ping' }), 'unknown', 404],
      [proxyRequest('__proto__', { jsonrpc: '2.0', id: 1, method: 'ping' }), '__proto__', 404],
      [proxyRequest('deepwiki', null, { method: 'GET' }), 'deepwiki', 405],
      [
        proxyRequest(
          'deepwiki',
          { jsonrpc: '2.0', id: 1, method: 'ping' },
          { headers: { 'Sec-Fetch-Site': 'cross-site' } },
        ),
        'deepwiki',
        403,
      ],
      [
        proxyRequest(
          'deepwiki',
          { jsonrpc: '2.0', id: 1, method: 'ping' },
          { headers: { 'Content-Type': 'text/plain' } },
        ),
        'deepwiki',
        415,
      ],
      [proxyRequest('deepwiki', null, { rawBody: '{nope' }), 'deepwiki', 400],
      [
        proxyRequest('deepwiki', { jsonrpc: '2.0', id: 1, method: 'resources/read' }),
        'deepwiki',
        400,
      ],
      [
        proxyRequest('deepwiki', {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'x', arguments: 'nope' },
        }),
        'deepwiki',
        400,
      ],
    ]
    for (const [request, serverId, status] of cases) {
      const response = await handlePublicMcpRequest(request, serverId)
      expect(response.status).toBe(status)
      expect(response.headers.get('Cache-Control')).toBe('no-store')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects oversized request bodies before fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const raw = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
      pad: 'x'.repeat(200_001),
    })
    const response = await handlePublicMcpRequest(
      proxyRequest('deepwiki', null, { rawBody: raw }),
      'deepwiki',
    )
    expect(response.status).toBe(413)
    const body = (await response.json()) as { error: { code: string } }
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('drops non-token session header values before calling upstream', async () => {
    const fetchMock = vi.fn(async () =>
      Promise.resolve(
        jsonRpc({
          jsonrpc: '2.0',
          id: 1,
          result: { tools: [] },
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const response = await handlePublicMcpRequest(
      proxyRequest(
        'context7',
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        { headers: { 'Mcp-Session-Id': 'bad session id' } },
      ),
      'context7',
    )
    expect(response.status).toBe(200)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(new Headers(init.headers).get('Mcp-Session-Id')).toBeNull()
  })

  it('blocks upstream redirects explicitly without following them or retrying', async () => {
    const fetchMock = vi.fn(async () =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { Location: 'https://unexpected.example/mcp' },
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const response = await handlePublicMcpRequest(
      proxyRequest('deepwiki', { jsonrpc: '2.0', id: 1, method: 'ping' }),
      'deepwiki',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.redirect).toBe('manual')
    expect(response.status).toBe(502)
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('UPSTREAM_REDIRECT')
    expect(body.error.message).toContain('unexpected redirect')
  })

  it('retries transient upstream network failures and then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        sse({
          jsonrpc: '2.0',
          id: 1,
          result: { tools: [{ name: 'search_cloudflare_documentation' }] },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const response = await handlePublicMcpRequest(
      proxyRequest('cloudflare-docs', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
      'cloudflare-docs',
    )
    expect(response.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await response.text()).toContain('search_cloudflare_documentation')
  })

  it('maps upstream timeouts, network failures, oversized replies, and errors to clear responses', async () => {
    const listRequest = () =>
      proxyRequest('microsoft-learn', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('timed out', 'TimeoutError'))),
    )
    const timeout = await handlePublicMcpRequest(listRequest(), 'microsoft-learn')
    expect(timeout.status).toBe(504)
    expect(((await timeout.json()) as { error: { code: string } }).error.code).toBe(
      'UPSTREAM_TIMEOUT',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    )
    const offline = await handlePublicMcpRequest(listRequest(), 'microsoft-learn')
    expect(offline.status).toBe(502)
    expect(((await offline.json()) as { error: { code: string } }).error.code).toBe(
      'UPSTREAM_ERROR',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Promise.resolve(
          new Response('{}', {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': '4000001',
            },
          }),
        ),
      ),
    )
    const tooLarge = await handlePublicMcpRequest(listRequest(), 'microsoft-learn')
    expect(tooLarge.status).toBe(502)
    expect(((await tooLarge.json()) as { error: { code: string } }).error.code).toBe(
      'UPSTREAM_RESPONSE_TOO_LARGE',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { message: 'Slow down', code: 'RATE_LIMITED' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
          }),
        ),
      ),
    )
    const limited = await handlePublicMcpRequest(listRequest(), 'microsoft-learn')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('12')
    expect(await limited.text()).toContain('Slow down')

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.resolve(new Response(null, { status: 202 }))),
    )
    const accepted = await handlePublicMcpRequest(
      proxyRequest('microsoft-learn', { jsonrpc: '2.0', method: 'notifications/initialized' }),
      'microsoft-learn',
    )
    expect(accepted.status).toBe(202)
    expect(await accepted.text()).toBe('')
  })
})

describe('public MCP client', () => {
  it('parses JSON, batches, CRLF SSE events, and ignores malformed events', () => {
    expect(parseMcpMessages('')).toEqual([])
    expect(parseMcpMessages('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}')).toEqual([
      { jsonrpc: '2.0', id: 1, result: { ok: true } },
    ])
    expect(
      parseMcpMessages(
        '[{"jsonrpc":"2.0","id":1,"result":{}},{"jsonrpc":"2.0","id":2,"error":{"message":"x"}}]',
      ),
    ).toHaveLength(2)
    const stream = [
      'event: message',
      'data: {',
      'data:   "jsonrpc": "2.0",',
      'data:   "id": 1,',
      'data:   "result": {"text": "multi-line data"}',
      'data: }',
      '',
      'event: message',
      'data: not-json',
      '',
      'data: {"jsonrpc":"2.0","id":2,"result":{}}',
      '',
    ].join('\r\n')
    const parsed = parseMcpMessages(stream)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]?.result).toEqual({ text: 'multi-line data' })
    expect(parsed[1]?.id).toBe(2)
  })

  it('connects with initialize, notification, and paginated tools/list through the proxy', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sse(
          {
            jsonrpc: '2.0',
            id: 1,
            result: {
              protocolVersion: '2025-06-18',
              serverInfo: { name: 'Test Public MCP', version: '1.2.3' },
            },
          },
          { 'Mcp-Session-Id': 'session-abc', 'MCP-Protocol-Version': '2025-06-18' },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(
        sse({
          jsonrpc: '2.0',
          id: 2,
          result: {
            tools: [
              {
                name: 'first_tool',
                description: 'First tool',
                inputSchema: { type: 'object', required: ['query'] },
              },
              { name: 'second_tool' },
            ],
            nextCursor: 'page-2',
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 3,
          result: { tools: [{ name: 'third_tool', description: 'Third', title: 'Third tool' }] },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const connection = await connectPublicMcp('deepwiki')
    expect(connection.connectorId).toBe('deepwiki')
    expect(connection.serverInfo).toEqual({ name: 'Test Public MCP', version: '1.2.3' })
    expect(connection.protocolVersion).toBe('2025-06-18')
    expect(connection.sessionId).toBe('session-abc')
    expect(connection.tools).toEqual([
      {
        name: 'first_tool',
        description: 'First tool',
        inputSchema: { type: 'object', required: ['query'] },
      },
      { name: 'second_tool', description: '' },
      { name: 'third_tool', description: 'Third', title: 'Third tool' },
    ])
    expect(connection.latencyMs).toBeGreaterThanOrEqual(0)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    for (const [url] of calls) expect(url).toBe('/api/context/mcp/deepwiki')
    const initBody = JSON.parse(requestBodyText(calls[0]?.[1])) as Record<string, unknown>
    expect(initBody['method']).toBe('initialize')
    expect(new Headers(calls[0]?.[1].headers).get('Mcp-Session-Id')).toBeNull()
    const notificationBody = JSON.parse(requestBodyText(calls[1]?.[1])) as Record<string, unknown>
    expect(notificationBody).toEqual({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(new Headers(calls[1]?.[1].headers).get('Mcp-Session-Id')).toBe('session-abc')
    expect(new Headers(calls[1]?.[1].headers).get('MCP-Protocol-Version')).toBe('2025-06-18')
    const pageTwoBody = JSON.parse(requestBodyText(calls[3]?.[1])) as {
      params?: { cursor?: string }
    }
    expect(pageTwoBody.params?.cursor).toBe('page-2')
  })

  it('continues to tools/list when a stateless server rejects the initialized notification', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 1,
          result: { protocolVersion: '2025-06-18', serverInfo: { name: 'Stateless' } },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'not supported' } }, { status: 400 }),
      )
      .mockResolvedValueOnce(
        jsonRpc({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'search' }] } }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const connection = await connectPublicMcp('context7')
    expect(connection.sessionId).toBeUndefined()
    expect(connection.tools.map((tool) => tool.name)).toEqual(['search'])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('surfaces HTTP rate limits, JSON-RPC errors, and transport failures as PublicMcpError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Promise.resolve(
          Response.json(
            { error: { code: 'RATE_LIMITED', message: 'Too many anonymous calls.' } },
            { status: 429, headers: { 'Retry-After': '30' } },
          ),
        ),
      ),
    )
    await expect(connectPublicMcp('context7')).rejects.toMatchObject({
      name: 'PublicMcpError',
      message: 'Too many anonymous calls.',
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSeconds: 30,
    })

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 1,
          error: { code: -32602, message: 'Bad initialize params' },
        }),
      ),
    )
    await expect(connectPublicMcp('deepwiki')).rejects.toMatchObject({
      message: 'Bad initialize params',
      code: '-32602',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('timed out', 'TimeoutError'))),
    )
    await expect(connectPublicMcp('deepwiki')).rejects.toMatchObject({
      code: 'CLIENT_TIMEOUT',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    )
    await expect(connectPublicMcp('deepwiki')).rejects.toMatchObject({ code: 'NETWORK' })
  })

  it('calls a tool and decodes text, structured content, and non-text results', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 4,
          result: {
            content: [
              { type: 'text', text: 'first part' },
              { type: 'text', text: 'second part' },
              { type: 'image', data: 'ignored' },
            ],
            structuredContent: { rows: [1, 2] },
            isError: false,
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 5,
          result: {
            content: [{ type: 'image', data: 'ignored' }],
            structuredContent: { answer: 42 },
            isError: true,
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonRpc({
          jsonrpc: '2.0',
          id: 6,
          result: { content: [{ type: 'resource_link', uri: 'https://example.com' }] },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const first = await callPublicMcpTool(
      'inciteful',
      'search_literature',
      { query: 'rag', limit: 2 },
      { sessionId: 'sess-9', protocolVersion: '2025-06-18' },
    )
    expect(first).toEqual({
      isError: false,
      text: 'first part\nsecond part',
      structuredContent: { rows: [1, 2] },
      contentParts: 3,
    })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/context/mcp/inciteful')
    expect(new Headers(init.headers).get('Mcp-Session-Id')).toBe('sess-9')
    expect(JSON.parse(requestBodyText(init))).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'search_literature', arguments: { query: 'rag', limit: 2 } },
    })

    const second = await callPublicMcpTool('inciteful', 'search_literature', { query: 'rag' })
    expect(second.isError).toBe(true)
    expect(second.text).toBe('{\n  "answer": 42\n}')

    const third = await callPublicMcpTool('inciteful', 'search_literature', { query: 'rag' })
    expect(third.text).toBe('[1 non-text content part returned]')
    expect(third.structuredContent).toBeUndefined()
  })

  it('rejects invalid tool calls and JSON-RPC tool errors', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(callPublicMcpTool('inciteful', '  ')).rejects.toBeInstanceOf(PublicMcpError)
    await expect(
      callPublicMcpTool('inciteful', 'search_literature', [] as unknown as Record<string, unknown>),
    ).rejects.toMatchObject({ code: 'BAD_ARGUMENTS' })
    expect(fetchMock).not.toHaveBeenCalled()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Promise.resolve(
          jsonRpc({
            jsonrpc: '2.0',
            id: 7,
            error: { code: -32000, message: 'Tool crashed' },
          }),
        ),
      ),
    )
    await expect(
      callPublicMcpTool('inciteful', 'search_literature', { query: 'rag' }),
    ).rejects.toMatchObject({ message: 'Tool crashed', code: '-32000' })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.resolve(jsonRpc({ jsonrpc: '2.0', id: 8 }))),
    )
    await expect(
      callPublicMcpTool('inciteful', 'search_literature', { query: 'rag' }),
    ).rejects.toMatchObject({ code: 'NO_RESULT' })
  })
})
