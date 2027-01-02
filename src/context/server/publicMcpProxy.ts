import { getPublicMcpConnector } from '../mcp/catalog'

const USER_AGENT = 'Xolio/0.6 (+https://github.com/X1Vi/xolio)'
const MAX_REQUEST_BYTES = 200_000
const MAX_RESPONSE_BYTES = 4_000_000
const UPSTREAM_TIMEOUT_MS = 45_000
const MAX_UPSTREAM_ATTEMPTS = 4
const UPSTREAM_RETRY_DELAY_MS = 250
const ALLOWED_METHODS = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const SESSION_ID_PATTERN = /^[\x21-\x7e]{1,4096}$/
const PROTOCOL_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function jsonError(
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message } },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...extraHeaders,
      },
    },
  )
}

function readProtocolHeader(value: string | null, pattern: RegExp): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  return pattern.test(trimmed) ? trimmed : null
}

type ValidationResult =
  | { readonly ok: true; readonly payload: JsonRecord }
  | { readonly ok: false; readonly message: string }

/** Allow only the read-only MCP methods this app needs. */
export function validatePublicMcpRequest(raw: unknown): ValidationResult {
  const body = asRecord(raw)
  if (body === null) return { ok: false, message: 'The MCP request must be a JSON object.' }
  if (body['jsonrpc'] !== '2.0' || typeof body['method'] !== 'string') {
    return { ok: false, message: 'The MCP request must be JSON-RPC 2.0 with a method.' }
  }
  const method = body['method']
  if (!ALLOWED_METHODS.has(method)) {
    return { ok: false, message: `MCP method "${method}" is not allowed by this proxy.` }
  }
  if (method === 'tools/call') {
    const params = asRecord(body['params'])
    if (params === null) {
      return { ok: false, message: 'tools/call requires a params object with a tool name.' }
    }
    const rawName = params['name']
    if (typeof rawName !== 'string' || rawName.trim() === '' || rawName.length > 200) {
      return { ok: false, message: 'tools/call requires a non-empty tool name.' }
    }
    const args = params['arguments']
    if (args !== undefined && asRecord(args) === null) {
      return { ok: false, message: 'tools/call arguments must be a JSON object.' }
    }
    return {
      ok: true,
      payload: {
        ...body,
        params: { ...params, name: rawName.trim(), arguments: args ?? {} },
      },
    }
  }
  if (
    (method === 'initialize' || method === 'tools/list') &&
    body['params'] !== undefined &&
    asRecord(body['params']) === null
  ) {
    return { ok: false, message: `${method} params must be a JSON object when present.` }
  }
  return { ok: true, payload: body }
}

async function readRequestBody(
  request: Request,
): Promise<
  { readonly ok: true; readonly body: string } | { readonly ok: false; readonly response: Response }
> {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null && Number(contentLength) > MAX_REQUEST_BYTES) {
    return {
      ok: false,
      response: jsonError(413, 'PAYLOAD_TOO_LARGE', 'The MCP request is too large.'),
    }
  }
  let buffer: ArrayBuffer
  try {
    buffer = await request.arrayBuffer()
  } catch {
    return {
      ok: false,
      response: jsonError(400, 'BAD_REQUEST', 'Could not read the MCP request body.'),
    }
  }
  if (buffer.byteLength === 0) {
    return {
      ok: false,
      response: jsonError(400, 'BAD_REQUEST', 'The MCP request body is empty.'),
    }
  }
  if (buffer.byteLength > MAX_REQUEST_BYTES) {
    return {
      ok: false,
      response: jsonError(413, 'PAYLOAD_TOO_LARGE', 'The MCP request is too large.'),
    }
  }
  return { ok: true, body: new TextDecoder().decode(buffer) }
}

/**
 * Same-origin proxy for the curated free public MCP servers.
 *
 * Security invariants:
 *  - The upstream URL comes only from the server-side catalog lookup for the
 *    route's server id; callers cannot supply a URL or host.
 *  - Only initialize / initialized notification / ping / tools/list /
 *    tools/call are forwarded. Resources and prompts are not exposed.
 *  - Only MCP protocol headers (session + negotiated version) are forwarded
 *    upstream. Authorization, Cookie, Origin, and all other client headers are
 *    dropped, so this proxy never becomes a credential relay.
 *  - Redirects are rejected and request/response sizes and time are capped.
 */
export async function handlePublicMcpRequest(
  request: Request,
  serverId: string | undefined,
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonError(405, 'METHOD_NOT_ALLOWED', 'Use POST for the public MCP proxy.', {
      Allow: 'POST',
    })
  }
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return jsonError(403, 'FORBIDDEN', 'Cross-site browser requests are not allowed.')
  }
  const connector = serverId === undefined ? undefined : getPublicMcpConnector(serverId)
  if (connector === undefined) {
    return jsonError(404, 'UNKNOWN_CONNECTOR', 'That public MCP connector is not in the allowlist.')
  }
  const contentType = request.headers.get('content-type')
  if (
    contentType !== null &&
    contentType.split(';')[0]?.trim().toLowerCase() !== 'application/json'
  ) {
    return jsonError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send an application/json MCP request.')
  }
  const raw = await readRequestBody(request)
  if (!raw.ok) return raw.response
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.body) as unknown
  } catch {
    return jsonError(400, 'BAD_REQUEST', 'The MCP request body is not valid JSON.')
  }
  const validated = validatePublicMcpRequest(parsed)
  if (!validated.ok) return jsonError(400, 'BAD_REQUEST', validated.message)

  const upstreamHeaders = new Headers({
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': USER_AGENT,
  })
  const sessionId = readProtocolHeader(request.headers.get('mcp-session-id'), SESSION_ID_PATTERN)
  if (sessionId !== null) upstreamHeaders.set('Mcp-Session-Id', sessionId)
  const protocolVersion = readProtocolHeader(
    request.headers.get('mcp-protocol-version'),
    PROTOCOL_VERSION_PATTERN,
  )
  if (protocolVersion !== null) upstreamHeaders.set('MCP-Protocol-Version', protocolVersion)

  let upstream: Response | undefined
  let upstreamError: unknown
  const startedAt = Date.now()
  // All allowlisted calls are read-only, so retry thrown network errors (for
  // example a transient connect timeout) up to two times inside the same 45 s
  // budget. A request that already consumed most of the budget is not retried.
  for (let attempt = 0; attempt < MAX_UPSTREAM_ATTEMPTS; attempt += 1) {
    const remainingMs = UPSTREAM_TIMEOUT_MS - (Date.now() - startedAt)
    if (remainingMs <= 0) break
    try {
      upstream = await fetch(connector.endpoint, {
        method: 'POST',
        headers: upstreamHeaders,
        body: JSON.stringify(validated.payload),
        // Workers rejects redirect: 'error' before sending unless compatibility
        // date >= 2026-12-22 or fetch_redirect_error is enabled. Manual mode is
        // supported everywhere; we reject redirect responses explicitly below.
        redirect: 'manual',
        signal: AbortSignal.timeout(remainingMs),
      })
      upstreamError = undefined
      break
    } catch (cause) {
      upstreamError = cause
      if (attempt < MAX_UPSTREAM_ATTEMPTS - 1 && remainingMs > 5_000) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, UPSTREAM_RETRY_DELAY_MS * (attempt + 1))
        })
        continue
      }
      break
    }
  }
  if (upstream !== undefined && REDIRECT_STATUSES.has(upstream.status)) {
    return jsonError(
      502,
      'UPSTREAM_REDIRECT',
      `${connector.name} returned an unexpected redirect, which Xolio blocked.`,
    )
  }
  if (upstream === undefined) {
    const timedOut =
      upstreamError instanceof DOMException
        ? upstreamError.name === 'TimeoutError' || upstreamError.name === 'AbortError'
        : upstreamError instanceof Error && upstreamError.name === 'TimeoutError'
    if (timedOut) {
      return jsonError(
        504,
        'UPSTREAM_TIMEOUT',
        `${connector.name} did not respond within ${UPSTREAM_TIMEOUT_MS / 1000} seconds.`,
      )
    }
    return jsonError(
      502,
      'UPSTREAM_ERROR',
      `Could not reach ${connector.name}. The free public service may be temporarily unavailable.`,
    )
  }

  const upstreamLength = upstream.headers.get('content-length')
  if (upstreamLength !== null && Number(upstreamLength) > MAX_RESPONSE_BYTES) {
    return jsonError(
      502,
      'UPSTREAM_RESPONSE_TOO_LARGE',
      `${connector.name} returned a response larger than ${MAX_RESPONSE_BYTES / 1_000_000} MB.`,
    )
  }
  let buffer: ArrayBuffer
  try {
    buffer = await upstream.arrayBuffer()
  } catch {
    return jsonError(502, 'UPSTREAM_READ_ERROR', `Could not read the reply from ${connector.name}.`)
  }
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    return jsonError(
      502,
      'UPSTREAM_RESPONSE_TOO_LARGE',
      `${connector.name} returned a response larger than ${MAX_RESPONSE_BYTES / 1_000_000} MB.`,
    )
  }

  const responseHeaders = new Headers({
    'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  for (const name of ['Mcp-Session-Id', 'MCP-Protocol-Version', 'Retry-After']) {
    const value = upstream.headers.get(name)
    if (value !== null && value !== '') responseHeaders.set(name, value)
  }
  return new Response(buffer, { status: upstream.status, headers: responseHeaders })
}
