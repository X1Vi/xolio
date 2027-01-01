import { publicMcpProxyUrl } from './catalog'

export const PUBLIC_MCP_PROTOCOL_VERSION = '2025-06-18'
const CLIENT_TIMEOUT_MS = 50_000

type JsonRecord = Record<string, unknown>

export interface McpJsonRpcMessage {
  readonly jsonrpc?: string
  readonly id?: number | string | null
  readonly result?: JsonRecord
  readonly error?: {
    readonly code?: number
    readonly message?: string
    readonly data?: unknown
  }
}

export class PublicMcpError extends Error {
  readonly code: string | undefined
  readonly status: number | undefined
  readonly retryAfterSeconds: number | undefined

  constructor(
    message: string,
    options: { code?: string; status?: number; retryAfterSeconds?: number } = {},
  ) {
    super(message)
    this.name = 'PublicMcpError'
    this.code = options.code
    this.status = options.status
    this.retryAfterSeconds = options.retryAfterSeconds
  }
}

export interface PublicMcpServerInfo {
  readonly name: string
  readonly version?: string
  readonly title?: string
}

export interface PublicMcpTool {
  readonly name: string
  readonly description: string
  readonly title?: string
  readonly inputSchema?: Readonly<JsonRecord>
}

export interface PublicMcpSession {
  readonly connectorId: string
  readonly serverInfo: PublicMcpServerInfo
  readonly protocolVersion: string
  readonly sessionId?: string
  readonly latencyMs: number
}

export interface PublicMcpConnection extends PublicMcpSession {
  readonly tools: readonly PublicMcpTool[]
}

export interface PublicMcpToolCallOptions {
  readonly sessionId?: string
  readonly protocolVersion?: string
  /** Abort the handshake or tool call when the user stops the Ask request. */
  readonly signal?: AbortSignal
}

export interface PublicMcpToolResult {
  readonly isError: boolean
  readonly text: string
  readonly structuredContent?: unknown
  readonly contentParts: number
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function firstString(record: JsonRecord | null, key: string): string | undefined {
  if (record === null) return undefined
  const value = record[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

/**
 * Parse JSON or SSE response bodies from an MCP Streamable HTTP endpoint.
 * Servers may answer with one JSON object, a JSON-RPC batch, or one or more
 * `data:` events. Malformed events are skipped.
 */
export function parseMcpMessages(text: string): McpJsonRpcMessage[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (normalized === '') return []
  const messages: McpJsonRpcMessage[] = []
  const pushParsed = (raw: string): boolean => {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const record = asRecord(item)
          if (record !== null) messages.push(record)
        }
        return true
      }
      const record = asRecord(parsed)
      if (record !== null) {
        messages.push(record)
        return true
      }
    } catch {
      // try another representation
    }
    return false
  }
  if (normalized.startsWith('{') || normalized.startsWith('[')) {
    if (pushParsed(normalized)) return messages
  }
  for (const event of normalized.split(/\n\n+/)) {
    const data = event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
      .trim()
    if (data !== '') pushParsed(data)
  }
  return messages
}

function parseHttpError(
  text: string,
  status: number,
): { message: string; code: string | undefined } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    parsed = null
  }
  const record = asRecord(parsed)
  const nested = asRecord(record?.['error'])
  const message =
    firstString(nested, 'message') ??
    (typeof record?.['error'] === 'string' && record['error'].trim() !== ''
      ? record['error'].trim()
      : undefined) ??
    firstString(record, 'error_description') ??
    firstString(record, 'message')
  const rawCode = nested?.['code']
  const code =
    typeof rawCode === 'string'
      ? rawCode
      : typeof rawCode === 'number'
        ? String(rawCode)
        : undefined
  if (message !== undefined) return { message, code }
  const trimmed = text.trim()
  if (trimmed !== '' && !trimmed.startsWith('<')) {
    return { message: trimmed.slice(0, 300), code: undefined }
  }
  return { message: `The public MCP request failed (HTTP ${status}).`, code: undefined }
}

function rpcError(error: NonNullable<McpJsonRpcMessage['error']>, context: string): PublicMcpError {
  return new PublicMcpError(error.message ?? `${context} failed.`, {
    ...(error.code !== undefined ? { code: String(error.code) } : {}),
  })
}

function requireResult(message: McpJsonRpcMessage | undefined, context: string): JsonRecord {
  if (message === undefined) {
    throw new PublicMcpError(`The public MCP server returned an empty response to ${context}.`, {
      code: 'EMPTY_RESPONSE',
    })
  }
  if (message.error !== undefined) throw rpcError(message.error, context)
  const result = asRecord(message.result)
  if (result === null) {
    throw new PublicMcpError(`The public MCP server returned no result for ${context}.`, {
      code: 'NO_RESULT',
    })
  }
  return result
}

let rpcCounter = 0

function nextRpcId(): number {
  rpcCounter += 1
  return rpcCounter
}

interface TransportResult {
  readonly message: McpJsonRpcMessage | undefined
  readonly sessionId: string | undefined
  readonly protocolVersion: string | undefined
}

async function postPublicMcpRpc(
  serverId: string,
  payload: JsonRecord,
  options: PublicMcpToolCallOptions = {},
): Promise<TransportResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  if (options.sessionId !== undefined && options.sessionId !== '') {
    headers['Mcp-Session-Id'] = options.sessionId
  }
  if (options.protocolVersion !== undefined && options.protocolVersion !== '') {
    headers['MCP-Protocol-Version'] = options.protocolVersion
  }
  const timeoutSignal = AbortSignal.timeout(CLIENT_TIMEOUT_MS)
  const requestSignal =
    options.signal !== undefined ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal
  let response: Response
  try {
    response = await fetch(publicMcpProxyUrl(serverId), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: requestSignal,
    })
  } catch (cause) {
    if (options.signal?.aborted === true) {
      throw new DOMException('Operation cancelled.', 'AbortError')
    }
    const timedOut =
      cause instanceof DOMException &&
      (cause.name === 'TimeoutError' || cause.name === 'AbortError')
    throw new PublicMcpError(
      timedOut
        ? 'The connector did not respond in time. It may be rate-limited or temporarily unavailable.'
        : 'Could not reach the public MCP proxy. Check your connection and try again.',
      { code: timedOut ? 'CLIENT_TIMEOUT' : 'NETWORK' },
    )
  }
  const text = await response.text()
  const sessionId = response.headers.get('Mcp-Session-Id') ?? undefined
  const protocolVersion = response.headers.get('MCP-Protocol-Version') ?? undefined
  if (!response.ok) {
    const info = parseHttpError(text, response.status)
    const retryAfter = Number(response.headers.get('Retry-After') ?? '')
    throw new PublicMcpError(info.message, {
      ...(info.code !== undefined ? { code: info.code } : {}),
      status: response.status,
      ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
    })
  }
  const messages = parseMcpMessages(text)
  const id = payload['id']
  const message =
    id !== undefined ? (messages.find((item) => item.id === id) ?? messages[0]) : messages[0]
  return { message, sessionId, protocolVersion }
}

function parseTools(raw: unknown): PublicMcpTool[] {
  if (!Array.isArray(raw)) return []
  const tools: PublicMcpTool[] = []
  for (const item of raw) {
    const record = asRecord(item)
    const name = firstString(record, 'name')
    if (record === null || name === undefined) continue
    const title = firstString(record, 'title')
    const inputSchema = asRecord(record['inputSchema'])
    tools.push({
      name,
      description: firstString(record, 'description') ?? '',
      ...(title !== undefined ? { title } : {}),
      ...(inputSchema !== null ? { inputSchema } : {}),
    })
  }
  return tools
}

function serverInfoFrom(raw: unknown): PublicMcpServerInfo {
  const record = asRecord(raw)
  const name = firstString(record, 'name') ?? 'Public MCP server'
  const version = firstString(record, 'version')
  const title = firstString(record, 'title')
  return {
    name,
    ...(version !== undefined ? { version } : {}),
    ...(title !== undefined ? { title } : {}),
  }
}

/**
 * Perform the MCP initialize + initialized handshake through the same-origin
 * proxy without listing tools. Used by Ask, which already knows the allowlisted
 * tools, to save one round trip per connector.
 */
export async function initializePublicMcp(
  serverId: string,
  options: { readonly signal?: AbortSignal } = {},
): Promise<PublicMcpSession> {
  const startedAt = performance.now()
  const init = await postPublicMcpRpc(
    serverId,
    {
      jsonrpc: '2.0',
      id: nextRpcId(),
      method: 'initialize',
      params: {
        protocolVersion: PUBLIC_MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'xolio-lab', version: '0.6.0' },
      },
    },
    options,
  )
  const initResult = requireResult(init.message, 'initialize')
  const protocolVersion =
    firstString(initResult, 'protocolVersion') ??
    init.protocolVersion ??
    PUBLIC_MCP_PROTOCOL_VERSION
  const sessionId = init.sessionId
  const transport: PublicMcpToolCallOptions = {
    protocolVersion,
    ...(sessionId !== undefined && sessionId !== '' ? { sessionId } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  }

  // The initialized notification has no response body. Some stateless servers
  // reject it even though tools/list and tools/call work, so failures here are
  // non-fatal unless the caller cancelled.
  try {
    await postPublicMcpRpc(
      serverId,
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      transport,
    )
  } catch (cause) {
    if (options.signal?.aborted === true) throw cause
  }

  return {
    connectorId: serverId,
    serverInfo: serverInfoFrom(initResult['serverInfo']),
    protocolVersion,
    ...(sessionId !== undefined && sessionId !== '' ? { sessionId } : {}),
    latencyMs: Math.round(performance.now() - startedAt),
  }
}

/**
 * Perform the MCP handshake and fetch the live tool list through the
 * same-origin proxy. No credentials are accepted or sent.
 */
export async function connectPublicMcp(
  serverId: string,
  options: { readonly signal?: AbortSignal } = {},
): Promise<PublicMcpConnection> {
  const startedAt = performance.now()
  const session = await initializePublicMcp(serverId, options)
  const transport: PublicMcpToolCallOptions = {
    protocolVersion: session.protocolVersion,
    ...(session.sessionId !== undefined ? { sessionId: session.sessionId } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  }

  const tools: PublicMcpTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < 5; page += 1) {
    const list = await postPublicMcpRpc(
      serverId,
      {
        jsonrpc: '2.0',
        id: nextRpcId(),
        method: 'tools/list',
        params: cursor !== undefined ? { cursor } : {},
      },
      transport,
    )
    const result = requireResult(list.message, 'tools/list')
    tools.push(...parseTools(result['tools']))
    const nextCursor = firstString(result, 'nextCursor')
    if (nextCursor === undefined || nextCursor === cursor) break
    cursor = nextCursor
  }

  return {
    ...session,
    tools,
    latencyMs: Math.round(performance.now() - startedAt),
  }
}

function toolResultFrom(raw: unknown): PublicMcpToolResult {
  const result = asRecord(raw) ?? {}
  const content = Array.isArray(result['content']) ? result['content'] : []
  const textParts: string[] = []
  let nonTextParts = 0
  for (const item of content) {
    const part = asRecord(item)
    if (part === null) continue
    if (part['type'] === 'text' && typeof part['text'] === 'string') {
      textParts.push(part['text'])
    } else {
      nonTextParts += 1
    }
  }
  const structured = result['structuredContent']
  let text = textParts.join('\n').trim()
  if (text === '' && structured !== undefined) text = safeStringify(structured)
  if (text === '' && nonTextParts > 0) {
    text = `[${nonTextParts} non-text content part${nonTextParts === 1 ? '' : 's'} returned]`
  }
  if (text === '') text = '(empty tool result)'
  return {
    isError: result['isError'] === true,
    text,
    contentParts: content.length,
    ...(structured !== undefined ? { structuredContent: structured } : {}),
  }
}

/** Invoke one discovered tool through the allowlisted proxy. */
export async function callPublicMcpTool(
  serverId: string,
  toolName: string,
  args: Readonly<JsonRecord> = {},
  options: PublicMcpToolCallOptions = {},
): Promise<PublicMcpToolResult> {
  const name = toolName.trim()
  if (name === '') {
    throw new PublicMcpError('Choose a tool to run first.', { code: 'NO_TOOL' })
  }
  if (asRecord(args) === null) {
    throw new PublicMcpError('Tool arguments must be a JSON object.', { code: 'BAD_ARGUMENTS' })
  }
  const transport = await postPublicMcpRpc(
    serverId,
    {
      jsonrpc: '2.0',
      id: nextRpcId(),
      method: 'tools/call',
      params: { name, arguments: args },
    },
    options,
  )
  const result = requireResult(transport.message, 'tools/call')
  return toolResultFrom(result)
}
