import { PUBLIC_MCP_CONNECTORS, type PublicMcpConnector } from './catalog'

export interface McpMentionToken {
  /** Index of the leading `@` in the composer text. */
  readonly start: number
  /** Exclusive index after the mention keyword. */
  readonly end: number
  /** Keyword between `@` and the caret. */
  readonly query: string
}

const KEYWORD_CHAR = /[A-Za-z0-9_-]/
const MENTION_BOUNDARY = /[\s([{,;:]/

/**
 * Find the active `@keyword` token around the caret. Email-like text such as
 * `name@example.com` does not trigger a mention.
 */
export function activeMcpMention(text: string, caret: number): McpMentionToken | null {
  if (caret < 0 || caret > text.length) return null
  let index = caret
  while (index > 0 && KEYWORD_CHAR.test(text[index - 1] ?? '')) index -= 1
  if (index === 0 || text[index - 1] !== '@') return null
  const start = index - 1
  const previous = start > 0 ? (text[start - 1] ?? '') : ''
  if (previous !== '' && !MENTION_BOUNDARY.test(previous)) return null
  let end = caret
  while (end < text.length && KEYWORD_CHAR.test(text[end] ?? '')) end += 1
  return { start, end, query: text.slice(start + 1, caret) }
}

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[-_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function connectorSearchText(connector: PublicMcpConnector): string {
  return normalizeSearchText(
    [
      connector.id,
      connector.name,
      connector.category,
      connector.maintainer,
      connector.summary,
      ...connector.keywords,
    ].join(' '),
  )
}

function connectorRank(connector: PublicMcpConnector, query: string): number {
  const name = normalizeSearchText(connector.name)
  const id = normalizeSearchText(connector.id)
  const keywords = connector.keywords.map(normalizeSearchText)
  if (name.startsWith(query)) return 0
  if (id.startsWith(query)) return 1
  if (name.includes(query) || id.includes(query)) return 2
  if (keywords.some((keyword) => keyword.startsWith(query))) return 3
  if (keywords.some((keyword) => keyword.includes(query))) return 4
  return 5
}

/**
 * Filter the allowlisted connectors for the @ menu. Matches the id, name,
 * category, maintainer, summary, and curated keywords, then ranks name/id
 * matches first so typing `@cloud` puts Cloudflare Docs at the top.
 */
export function filterPublicMcpConnectors(query: string): readonly PublicMcpConnector[] {
  const needle = normalizeSearchText(query)
  if (needle === '') return PUBLIC_MCP_CONNECTORS
  return PUBLIC_MCP_CONNECTORS.map((connector, index) => ({
    connector,
    index,
    rank: connectorRank(connector, needle),
    search: connectorSearchText(connector),
  }))
    .filter((entry) => entry.search.includes(needle))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.connector)
}

export interface HighlightSegment {
  readonly text: string
  readonly match: boolean
}

/** Split text into plain and keyword-matched segments for menu highlighting. */
export function highlightMcpText(text: string, query: string): readonly HighlightSegment[] {
  const needle = normalizeSearchText(query)
  if (needle === '' || text === '') return [{ text, match: false }]
  const comparable = text.toLowerCase().replace(/[-_/]+/g, ' ')
  const segments: HighlightSegment[] = []
  let cursor = 0
  while (cursor < text.length) {
    const found = comparable.indexOf(needle, cursor)
    if (found < 0) break
    if (found > cursor) segments.push({ text: text.slice(cursor, found), match: false })
    segments.push({ text: text.slice(found, found + needle.length), match: true })
    cursor = found + needle.length
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false })
  return segments.length > 0 ? segments : [{ text, match: false }]
}

export interface RemovedMcpMention {
  readonly text: string
  readonly caret: number
}

/**
 * Remove a selected `@keyword` token and tidy the surrounding whitespace. At
 * the end of existing text, a trailing space is kept so the user can keep
 * typing naturally after picking a connector.
 */
export function removeMcpMention(
  text: string,
  token: Pick<McpMentionToken, 'start' | 'end'>,
): RemovedMcpMention {
  const before = text.slice(0, token.start)
  const after = text.slice(token.end).replace(/^[ \t]+/, '')
  if (before === '') return { text: after, caret: 0 }
  const left = before.replace(/[ \t]+$/, '')
  if (after === '') {
    if (left === '') return { text: '', caret: 0 }
    const next = `${left} `
    return { text: next, caret: next.length }
  }
  const next = left === '' ? after : `${left} ${after}`
  return { text: next, caret: left === '' ? 0 : left.length + 1 }
}
