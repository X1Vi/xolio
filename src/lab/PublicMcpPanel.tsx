import {
  CheckCircle2,
  ExternalLink,
  Globe,
  Info,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from './icons'
import { useState } from 'react'
import {
  PUBLIC_MCP_CONNECTORS,
  PUBLIC_MCP_VERIFIED_AT,
  type PublicMcpConnector,
} from '../context/mcp/catalog'
import {
  PublicMcpError,
  callPublicMcpTool,
  connectPublicMcp,
  type PublicMcpConnection,
  type PublicMcpTool,
  type PublicMcpToolResult,
} from '../context/mcp/client'

const OUTPUT_PREVIEW_CHARS = 4_000
const OUTPUT_MAX_CHARS = 60_000

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function exampleFromSchema(schema: Readonly<Record<string, unknown>> | undefined): unknown {
  const build = (value: Readonly<Record<string, unknown>> | undefined, depth: number): unknown => {
    if (value === undefined || depth > 4) return null
    const rawType = value['type']
    const type = Array.isArray(rawType)
      ? rawType.find((item): item is string => typeof item === 'string' && item !== 'null')
      : rawType
    if (type === 'object' || value['properties'] !== undefined) {
      const properties = asRecord(value['properties']) ?? {}
      const rawRequired = Array.isArray(value['required']) ? value['required'] : []
      const required = rawRequired.filter((item): item is string => typeof item === 'string')
      const keys =
        required.length > 0
          ? required
          : Object.keys(properties).filter((key) => properties[key] !== undefined)
      const result: Record<string, unknown> = {}
      for (const key of keys.slice(0, 12)) {
        result[key] = build(asRecord(properties[key]) ?? undefined, depth + 1)
      }
      return result
    }
    if (type === 'array') return []
    if (type === 'integer' || type === 'number') return 0
    if (type === 'boolean') return false
    if (type === 'string') {
      const enumValues = value['enum']
      if (Array.isArray(enumValues)) {
        const first = enumValues.find((item) => typeof item === 'string')
        if (typeof first === 'string') return first
      }
      return ''
    }
    return null
  }
  return build(schema, 0) ?? {}
}

function argumentsForTool(connector: PublicMcpConnector, tool: PublicMcpTool | undefined): string {
  if (tool?.name === connector.sample.tool) {
    return JSON.stringify(connector.sample.arguments, null, 2)
  }
  return JSON.stringify(exampleFromSchema(tool?.inputSchema), null, 2)
}

function describeError(cause: unknown, fallback: string): string {
  if (cause instanceof PublicMcpError) {
    const retry =
      cause.retryAfterSeconds !== undefined
        ? ` Try again in about ${String(cause.retryAfterSeconds)} seconds.`
        : ''
    return `${cause.message}${retry}`
  }
  return cause instanceof Error && cause.message.trim() !== '' ? cause.message : fallback
}

function OutputBlock({ result }: { readonly result: PublicMcpToolResult }) {
  const [expanded, setExpanded] = useState(false)
  const full = result.text
  const needsPreview = full.length > OUTPUT_PREVIEW_CHARS
  const capped = full.length > OUTPUT_MAX_CHARS
  const shown =
    expanded || !needsPreview
      ? capped
        ? `${full.slice(0, OUTPUT_MAX_CHARS)}\n\n… Lab display capped at ${OUTPUT_MAX_CHARS.toLocaleString()} of ${full.length.toLocaleString()} characters.`
        : full
      : `${full.slice(0, OUTPUT_PREVIEW_CHARS)}\n\n… ${(full.length - OUTPUT_PREVIEW_CHARS).toLocaleString()} more characters`
  return (
    <div>
      <div className="lab-row lab-row-wrap">
        <span className={`lab-badge ${result.isError ? 'lab-badge-warn' : 'lab-badge-ok'}`}>
          {result.isError ? 'Tool reported an error' : 'Tool result'}
        </span>
        <span className="lab-muted lab-small">
          {full.length.toLocaleString()} characters · {result.contentParts} content part
          {result.contentParts === 1 ? '' : 's'}
        </span>
      </div>
      <pre className="lab-mcp-output">{shown}</pre>
      {needsPreview && !capped && (
        <button
          type="button"
          className="lab-link-btn"
          onClick={() => {
            setExpanded((value) => !value)
          }}
        >
          {expanded ? 'Collapse output' : 'Show full output'}
        </button>
      )}
    </div>
  )
}

function PublicMcpCard({ connector }: { readonly connector: PublicMcpConnector }) {
  const [connection, setConnection] = useState<PublicMcpConnection | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [showTools, setShowTools] = useState(false)
  const [selectedTool, setSelectedTool] = useState('')
  const [argsText, setArgsText] = useState('{}')
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [result, setResult] = useState<PublicMcpToolResult | null>(null)
  const [resultMs, setResultMs] = useState<number | null>(null)

  const selectedToolMeta = connection?.tools.find((tool) => tool.name === selectedTool)

  const connect = async (): Promise<void> => {
    setConnecting(true)
    setConnectError(null)
    setConnection(null)
    setShowTools(false)
    setSelectedTool('')
    setArgsText('{}')
    setRunError(null)
    setResult(null)
    setResultMs(null)
    try {
      const next = await connectPublicMcp(connector.id)
      setConnection(next)
      const initialTool =
        next.tools.find((tool) => tool.name === connector.sample.tool) ?? next.tools[0]
      if (initialTool !== undefined) {
        setSelectedTool(initialTool.name)
        setArgsText(argumentsForTool(connector, initialTool))
      }
    } catch (cause) {
      setConnectError(describeError(cause, 'Could not connect to this public MCP server.'))
    } finally {
      setConnecting(false)
    }
  }

  const chooseTool = (name: string): void => {
    setSelectedTool(name)
    setRunError(null)
    setResult(null)
    setResultMs(null)
    const tool = connection?.tools.find((item) => item.name === name)
    setArgsText(argumentsForTool(connector, tool))
  }

  const loadSample = (): void => {
    const tool = connection?.tools.find((item) => item.name === connector.sample.tool)
    if (tool === undefined) return
    chooseTool(tool.name)
  }

  const runTool = async (): Promise<void> => {
    if (connection === null || selectedTool === '') return
    let parsed: unknown
    try {
      parsed = JSON.parse(argsText.trim() === '' ? '{}' : argsText) as unknown
    } catch {
      setRunError('Arguments must be valid JSON.')
      return
    }
    const args = asRecord(parsed)
    if (args === null) {
      setRunError('Arguments must be a JSON object, for example {"query": "..."}.')
      return
    }
    setRunning(true)
    setRunError(null)
    setResult(null)
    setResultMs(null)
    const startedAt = performance.now()
    try {
      const next = await callPublicMcpTool(connector.id, selectedTool, args, {
        ...(connection.sessionId !== undefined ? { sessionId: connection.sessionId } : {}),
        protocolVersion: connection.protocolVersion,
      })
      setResult(next)
      setResultMs(Math.round(performance.now() - startedAt))
    } catch (cause) {
      setRunError(describeError(cause, 'The tool call failed.'))
    } finally {
      setRunning(false)
    }
  }

  const hasSampleTool =
    connection?.tools.some((tool) => tool.name === connector.sample.tool) ?? false

  return (
    <article className="lab-mcp-card" aria-labelledby={`lab-mcp-title-${connector.id}`}>
      <div className="lab-mcp-card-head">
        <div className="lab-mcp-card-title">
          <h3 id={`lab-mcp-title-${connector.id}`}>{connector.name}</h3>
          <span className="lab-mcp-meta">
            {connector.category} · {connector.maintainer} · {connector.license}
          </span>
        </div>
      </div>
      <div className="lab-chip-row">
        <span className="lab-chip lab-chip-ok">Free</span>
        <span className="lab-chip lab-chip-ok">No auth</span>
        <span className="lab-chip">Read-only</span>
      </div>
      <p className="lab-mcp-summary">{connector.summary}</p>
      <p className="lab-muted lab-small">
        <strong>Data sent:</strong> {connector.dataSent}
      </p>
      <p className="lab-muted lab-small">{connector.notes}</p>
      <div className="lab-mcp-links">
        <a href={connector.homepage} target="_blank" rel="noreferrer">
          Website <ExternalLink size={12} />
        </a>
        <a href={connector.docsUrl} target="_blank" rel="noreferrer">
          Docs <ExternalLink size={12} />
        </a>
        {connector.repositoryUrl !== undefined && (
          <a href={connector.repositoryUrl} target="_blank" rel="noreferrer">
            Source <ExternalLink size={12} />
          </a>
        )}
      </div>
      <code className="lab-mcp-endpoint">{connector.endpoint}</code>

      <div className="lab-row lab-row-wrap">
        <button
          type="button"
          className="lab-btn lab-btn-primary"
          disabled={connecting}
          onClick={() => {
            void connect()
          }}
        >
          {connecting ? (
            <Loader2 size={15} className="lab-spin" />
          ) : connection === null ? (
            <Globe size={15} />
          ) : (
            <RefreshCw size={15} />
          )}
          {connecting
            ? 'Connecting…'
            : connection === null
              ? 'Test & list tools'
              : 'Reconnect & list tools'}
        </button>
      </div>

      {connecting && (
        <p className="lab-muted lab-small">
          No key is sent. Some free servers take 10–15 seconds to start a session.
        </p>
      )}
      {connectError !== null && (
        <div className="lab-alert lab-alert-error" role="alert">
          <XCircle size={15} /> {connectError}
        </div>
      )}

      {connection !== null && (
        <>
          <div className="lab-alert lab-alert-ok">
            <CheckCircle2 size={15} />
            <span>
              Connected to <strong>{connection.serverInfo.name}</strong>
              {connection.serverInfo.version !== undefined
                ? ` v${connection.serverInfo.version}`
                : ''}{' '}
              · {connection.tools.length} tool{connection.tools.length === 1 ? '' : 's'} ·{' '}
              {connection.latencyMs} ms
            </span>
          </div>
          <div className="lab-row lab-row-wrap">
            <button
              type="button"
              className="lab-link-btn"
              aria-expanded={showTools}
              onClick={() => {
                setShowTools((shown) => !shown)
              }}
            >
              {showTools ? 'Hide tools' : `Show ${String(connection.tools.length)} tools`}
            </button>
            {hasSampleTool && (
              <button type="button" className="lab-link-btn" onClick={loadSample}>
                Load example call
              </button>
            )}
          </div>
          {showTools &&
            (connection.tools.length === 0 ? (
              <p className="lab-muted lab-small">The server connected but advertised no tools.</p>
            ) : (
              <ul className="lab-mcp-tools">
                {connection.tools.map((tool) => (
                  <li key={tool.name}>
                    <code>{tool.name}</code>
                    {tool.description !== '' ? ` — ${tool.description}` : ''}
                  </li>
                ))}
              </ul>
            ))}

          {connection.tools.length > 0 && (
            <div className="lab-mcp-runner">
              <div className="lab-alert lab-alert-info">
                <Info size={15} />
                <span>
                  Run one read-only tool to try it. Arguments and results pass through this app’s
                  proxy to {connector.name}; don’t paste secrets, and treat returned text as
                  untrusted third-party data.
                </span>
              </div>
              <div className="lab-field">
                <label className="lab-field-label" htmlFor={`lab-mcp-tool-${connector.id}`}>
                  Tool
                </label>
                <select
                  id={`lab-mcp-tool-${connector.id}`}
                  aria-describedby={`lab-mcp-tool-hint-${connector.id}`}
                  value={selectedTool}
                  onChange={(event) => {
                    chooseTool(event.target.value)
                  }}
                >
                  {connection.tools.map((tool) => (
                    <option key={tool.name} value={tool.name}>
                      {tool.name}
                    </option>
                  ))}
                </select>
                <span id={`lab-mcp-tool-hint-${connector.id}`} className="lab-field-hint">
                  {selectedToolMeta !== undefined && selectedToolMeta.description !== ''
                    ? selectedToolMeta.description
                    : 'Choose one of the tools discovered from the live server.'}
                </span>
              </div>
              <div className="lab-field">
                <label className="lab-field-label" htmlFor={`lab-mcp-args-${connector.id}`}>
                  Arguments (JSON)
                </label>
                <textarea
                  id={`lab-mcp-args-${connector.id}`}
                  aria-describedby={`lab-mcp-args-hint-${connector.id}`}
                  rows={6}
                  value={argsText}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => {
                    setArgsText(event.target.value)
                  }}
                />
                <span id={`lab-mcp-args-hint-${connector.id}`} className="lab-field-hint">
                  Built-in example: <code>{connector.sample.tool}</code> with{' '}
                  <code>{JSON.stringify(connector.sample.arguments)}</code>
                </span>
              </div>
              <div className="lab-row lab-row-wrap">
                <button
                  type="button"
                  className="lab-btn lab-btn-primary"
                  disabled={running || selectedTool === ''}
                  onClick={() => {
                    void runTool()
                  }}
                >
                  {running ? <Loader2 size={15} className="lab-spin" /> : <Play size={15} />}
                  {running ? 'Running tool…' : 'Run tool'}
                </button>
              </div>
              {runError !== null && (
                <div className="lab-alert lab-alert-error" role="alert">
                  <XCircle size={15} /> {runError}
                </div>
              )}
              {result !== null && (
                <>
                  {resultMs !== null && (
                    <span className="lab-muted lab-small">Completed in {resultMs} ms</span>
                  )}
                  <OutputBlock result={result} />
                </>
              )}
            </div>
          )}
        </>
      )}
    </article>
  )
}

/**
 * Inspect and test the curated free, no-auth public MCP connectors. This is a
 * standalone inspector: nothing here runs automatically, and none of the
 * connectors receive API keys or vaulted secrets.
 */
export function PublicMcpPanel() {
  return (
    <section className="lab-card" id="lab-public-mcp">
      <div className="lab-card-head">
        <div>
          <h2>
            <Globe size={18} /> Free public MCP connectors
          </h2>
          <p className="lab-muted">
            Public, read-only MCP servers that need no account, API key, OAuth token, or payment.
            Use them in Ask by typing <code>@</code> in the question box or selecting them in Ask →
            Options; selected connectors run for that question. The connection code is safe to
            publish because the server allowlist is fixed, no credentials are forwarded, and every
            connector reads public data only.
          </p>
        </div>
        <span className="lab-chip lab-chip-ok">
          <ShieldCheck size={13} /> No keys in code
        </span>
      </div>
      <div className="lab-alert lab-alert-info">
        <Info size={15} />
        <span>
          <strong>Test &amp; list tools</strong> performs an MCP handshake and lists live tools
          through this app’s same-origin proxy at <code>/api/context/mcp/&lt;id&gt;</code>. Nothing
          is sent until you click. You can then run one tool explicitly to inspect its output.
        </span>
      </div>
      <div className="lab-mcp-grid">
        {PUBLIC_MCP_CONNECTORS.map((connector) => (
          <PublicMcpCard key={connector.id} connector={connector} />
        ))}
      </div>
      <p className="lab-muted lab-small">
        Curated and live-checked without credentials on {PUBLIC_MCP_VERIFIED_AT}. Free tiers,
        limits, licenses, and tool lists are controlled by each provider and can change; a connector
        may be rate-limited or temporarily unavailable. Tool output is untrusted third-party
        content. See <code>docs/public-mcp.md</code> for the audit and exclusions.
      </p>
    </section>
  )
}
