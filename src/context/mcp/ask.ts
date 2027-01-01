import type { EngineKind, RetrievedPassage, SourceRef, TraceStep } from '../types'
import { errorMessage, newId, throwIfAborted, truncate } from '../util'
import { getPublicMcpConnector, normalizePublicMcpIds, type PublicMcpConnector } from './catalog'
import {
  callPublicMcpTool,
  initializePublicMcp,
  type PublicMcpSession,
  type PublicMcpToolCallOptions,
  type PublicMcpToolResult,
} from './client'

/** Total characters of public MCP evidence added to one Ask run. */
export const MCP_ASK_MAX_TOTAL_CHARS = 8_000
/** Maximum characters one connector may contribute when only a few are selected. */
export const MCP_ASK_MAX_PER_CONNECTOR_CHARS = 2_600

export interface RunSelectedMcpToolsInput {
  readonly connectorIds: readonly string[]
  readonly question: string
  /** Recent conversation text used only as a fallback when locating owner/repo. */
  readonly contextText?: string
  readonly engineKind: EngineKind
  readonly signal?: AbortSignal
  readonly onProgress?: (message: string) => void
}

export interface McpAskRunResult {
  readonly passages: readonly RetrievedPassage[]
  readonly steps: readonly TraceStep[]
  readonly succeededConnectorIds: readonly string[]
  readonly failedConnectorIds: readonly string[]
}

interface StrategyContext {
  readonly connector: PublicMcpConnector
  readonly connection: PublicMcpSession
  readonly question: string
  readonly repo: string | null
  readonly call: (
    name: string,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<PublicMcpToolResult>
}

interface StrategyResult {
  readonly toolName: string
  readonly detail: string
  readonly text: string
}

type McpStrategy = (context: StrategyContext) => Promise<StrategyResult>

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function cleanRepo(owner: string, rawRepo: string): string | null {
  const repo = rawRepo.replace(/\.git$/i, '').replace(/[.,;:!?]+$/g, '')
  if (owner === '' || repo === '') return null
  if (/^\d+$/.test(owner) || /^\d+$/.test(repo)) return null
  if (owner.toLowerCase() === 'and' || owner.toLowerCase() === 'i') return null
  return `${owner}/${repo}`
}

/**
 * Extract a public GitHub owner/repo from the question (preferred) or recent
 * conversation context. URLs such as https://github.com/facebook/react and
 * plain `owner/repo` tokens are accepted.
 */
export function extractGitHubRepo(texts: readonly string[]): string | null {
  const urlPattern = /github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)/i
  for (const text of texts) {
    const direct = urlPattern.exec(text)
    if (direct !== null) {
      const repo = cleanRepo(direct[1] ?? '', direct[2] ?? '')
      if (repo !== null) return repo
    }
  }
  const slashPattern = /(?:^|[\s([<"'`])([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)(?=$|[\s)\]>.,;:!?'"`])/g
  for (const text of texts) {
    const withoutUrls = text.replace(/https?:\/\/\S+/gi, ' ')
    for (const match of withoutUrls.matchAll(slashPattern)) {
      const repo = cleanRepo(match[1] ?? '', match[2] ?? '')
      if (repo !== null) return repo
    }
  }
  return null
}

const SEARCH_STOPWORDS = new Set([
  'a',
  'about',
  'all',
  'also',
  'an',
  'and',
  'any',
  'are',
  'as',
  'be',
  'been',
  'being',
  'but',
  'by',
  'can',
  'could',
  'describe',
  'did',
  'do',
  'does',
  'explain',
  'for',
  'from',
  'had',
  'has',
  'have',
  'how',
  'i',
  'if',
  'implement',
  'implementation',
  'implemented',
  'implements',
  'in',
  'into',
  'is',
  'it',
  'its',
  'me',
  'more',
  'most',
  'my',
  'no',
  'not',
  'of',
  'on',
  'or',
  'please',
  'should',
  'so',
  'some',
  'tell',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'to',
  'use',
  'uses',
  'using',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'work',
  'working',
  'works',
  'would',
  'you',
  'your',
])

/**
 * Turn a natural-language question into a short keyword query for GitMCP.
 * Removes the owner/repo token and common question words so code search gets
 * terms like `hooks` instead of an entire sentence.
 */
export function extractSearchKeywords(question: string, repo?: string | null): string {
  const withoutRepo =
    repo !== null && repo !== undefined ? question.replaceAll(repo, ' ') : question
  const tokens = withoutRepo
    .replace(/[`"'“”‘’]/g, ' ')
    .split(/[^A-Za-z0-9_.#-]+/)
    .map((token) => token.trim())
    .filter(
      (token) =>
        token.length >= 2 && !SEARCH_STOPWORDS.has(token.toLowerCase()) && !/^\d+$/.test(token),
    )
  const seen = new Set<string>()
  const picked: string[] = []
  for (const token of tokens) {
    const key = token.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    picked.push(token)
    if (picked.length >= 8) break
  }
  return picked.length > 0 ? picked.join(' ') : question.trim()
}

function isGitMcpNoMatch(text: string): boolean {
  return /no (?:relevant )?(?:documentation|code)(?: (?:matches?|results?))? found|no (?:code )?matches? found/i.test(
    text,
  )
}

/** Pull the first Context7-compatible library id out of resolve-library-id text. */
export function parseContext7LibraryId(text: string): string | null {
  const match = /Context7-compatible library ID:\s*["']?(\/[^\s"'`,)]+)/i.exec(text)
  if (match?.[1] === undefined) return null
  const id = match[1].replace(/[.;:!?]+$/g, '')
  return id === '' ? null : id
}

function toolText(result: PublicMcpToolResult, label: string): string {
  if (result.isError) {
    throw new Error(result.text.trim() === '' ? `${label} returned an error.` : result.text)
  }
  const text = result.text.trim()
  if (text === '') throw new Error(`${label} returned an empty result.`)
  return text
}

function requireRepo(context: StrategyContext): string {
  if (context.repo === null) {
    throw new Error(
      `${context.connector.name} needs a public GitHub owner/repo in your question (for example: facebook/react).`,
    )
  }
  return context.repo
}

const STRATEGIES: Readonly<Record<string, McpStrategy>> = {
  deepwiki: async (context) => {
    const repo = requireRepo(context)
    const result = await context.call('ask_wiki_question', {
      repoName: repo,
      question: context.question,
    })
    return {
      toolName: 'ask_wiki_question',
      detail: `ask_wiki_question · ${repo}`,
      text: toolText(result, 'DeepWiki'),
    }
  },
  context7: async (context) => {
    const resolved = toolText(
      await context.call('resolve-library-id', {
        query: context.question,
        libraryName: truncate(context.question, 300),
      }),
      'Context7 resolve-library-id',
    )
    const libraryId = parseContext7LibraryId(resolved)
    if (libraryId === null) {
      throw new Error(
        'Context7 could not match a public library for this question. Try naming the library in your question.',
      )
    }
    const docs = toolText(
      await context.call('query-docs', { libraryId, query: context.question }),
      'Context7 query-docs',
    )
    return {
      toolName: 'query-docs',
      detail: `resolve-library-id → query-docs · ${libraryId}`,
      text: docs,
    }
  },
  'microsoft-learn': async (context) => {
    const result = await context.call('microsoft_docs_search', { query: context.question })
    return {
      toolName: 'microsoft_docs_search',
      detail: 'microsoft_docs_search',
      text: toolText(result, 'Microsoft Learn'),
    }
  },
  'cloudflare-docs': async (context) => {
    const result = await context.call('search_cloudflare_documentation', {
      query: context.question,
    })
    return {
      toolName: 'search_cloudflare_documentation',
      detail: 'search_cloudflare_documentation',
      text: toolText(result, 'Cloudflare Docs'),
    }
  },
  gitmcp: async (context) => {
    const repo = requireRepo(context)
    const [owner, repoName] = repo.split('/')
    if (owner === undefined || repoName === undefined) {
      throw new Error('GitMCP needs a public GitHub owner/repo in your question.')
    }
    const searchQuery = extractSearchKeywords(context.question, repo)
    const docs = await context.call('search_generic_documentation', {
      owner,
      repo: repoName,
      query: searchQuery,
    })
    const docsText = docs.isError ? '' : docs.text.trim()
    if (docsText !== '' && !isGitMcpNoMatch(docsText)) {
      return {
        toolName: 'search_generic_documentation',
        detail: `search_generic_documentation · ${repo} · “${truncate(searchQuery, 60)}”`,
        text: docsText,
      }
    }
    const code = await context.call('search_generic_code', {
      owner,
      repo: repoName,
      query: searchQuery,
    })
    const codeText = code.isError ? '' : code.text.trim()
    if (codeText !== '' && !isGitMcpNoMatch(codeText)) {
      return {
        toolName: 'search_generic_code',
        detail: `search_generic_documentation → search_generic_code · ${repo} · “${truncate(searchQuery, 60)}”`,
        text: codeText,
      }
    }
    if (docs.isError) {
      throw new Error(docs.text.trim() === '' ? 'GitMCP documentation search failed.' : docs.text)
    }
    throw new Error(`GitMCP found no documentation or code matches for ${repo}.`)
  },
  inciteful: async (context) => {
    const result = await context.call('search_literature', {
      query: context.question,
      limit: 5,
    })
    return {
      toolName: 'search_literature',
      detail: 'search_literature · 5 results',
      text: toolText(result, 'Inciteful Literature'),
    }
  },
}

function mcpPassage(
  connector: PublicMcpConnector,
  toolName: string,
  detail: string,
  text: string,
): RetrievedPassage {
  const sourceId = `mcp:${connector.id}`
  const ref: SourceRef = {
    sourceId,
    sourceTitle: `${connector.name} (public MCP)`,
    chapter: 0,
    chapterTitle: connector.category,
    section: detail,
    label: `MCP · ${connector.name}`,
  }
  return {
    text,
    ref,
    score: 1,
    sourceId,
    chunkId: `mcp:${connector.id}:${toolName}`,
  }
}

/**
 * Run the read-only public MCP connectors selected for one Ask question.
 * Connectors run in parallel. Each failure is isolated and recorded as a
 * failed trace step so one unavailable public service never blocks an answer.
 */
export async function runSelectedMcpTools(
  input: RunSelectedMcpToolsInput,
): Promise<McpAskRunResult> {
  const ids = normalizePublicMcpIds(input.connectorIds)
  if (ids.length === 0) {
    return { passages: [], steps: [], succeededConnectorIds: [], failedConnectorIds: [] }
  }
  const repo = extractGitHubRepo(
    input.contextText !== undefined && input.contextText.trim() !== ''
      ? [input.question, input.contextText]
      : [input.question],
  )
  const perConnectorBudget = Math.max(
    900,
    Math.min(
      MCP_ASK_MAX_PER_CONNECTOR_CHARS,
      Math.floor(MCP_ASK_MAX_TOTAL_CHARS / Math.max(1, ids.length)),
    ),
  )

  type Outcome =
    | { readonly ok: true; readonly passage: RetrievedPassage; readonly step: TraceStep }
    | { readonly ok: false; readonly step: TraceStep }

  const runOne = async (id: string): Promise<Outcome> => {
    const connector = getPublicMcpConnector(id)
    if (connector === undefined) {
      throw new Error(`Unknown public MCP connector: ${id}`)
    }
    const start = nowMs()
    input.onProgress?.(`Consulting ${connector.name} MCP…`)
    try {
      throwIfAborted(input.signal)
      if ((id === 'deepwiki' || id === 'gitmcp') && repo === null) {
        throw new Error(
          `${connector.name} needs a public GitHub owner/repo in your question (for example: facebook/react).`,
        )
      }
      const connection = await initializePublicMcp(
        id,
        input.signal !== undefined ? { signal: input.signal } : {},
      )
      throwIfAborted(input.signal)
      const strategy = STRATEGIES[id]
      if (strategy === undefined) {
        throw new Error(`${connector.name} is not wired into Ask yet.`)
      }
      const transport: PublicMcpToolCallOptions = {
        protocolVersion: connection.protocolVersion,
        ...(connection.sessionId !== undefined ? { sessionId: connection.sessionId } : {}),
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      }
      const call = (
        name: string,
        args: Readonly<Record<string, unknown>>,
      ): Promise<PublicMcpToolResult> => callPublicMcpTool(id, name, args, transport)
      const output = await strategy({
        connector,
        connection,
        question: input.question,
        repo,
        call,
      })
      throwIfAborted(input.signal)
      const budgetedText = truncate(output.text, perConnectorBudget)
      const passage = mcpPassage(connector, output.toolName, output.detail, budgetedText)
      const latencyMs = Math.round(nowMs() - start)
      const step: TraceStep = {
        id: newId('step'),
        agent: 'system',
        action: 'mcp',
        engine: input.engineKind,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs,
        refs: [passage.ref],
        memoryIds: [],
        remoteCalls: 1,
        detail: `${connector.name} · ${output.detail} · ${budgetedText.length.toLocaleString()} chars`,
        text: truncate(output.text, 1_200),
        usedInAnswer: true,
      }
      input.onProgress?.(
        `${connector.name} MCP returned ${budgetedText.length.toLocaleString()} characters`,
      )
      return { ok: true, passage, step }
    } catch (cause) {
      if (
        input.signal?.aborted === true ||
        (cause instanceof Error && cause.name === 'AbortError')
      ) {
        throw cause
      }
      const message = errorMessage(cause, `${connector.name} MCP failed.`)
      const step: TraceStep = {
        id: newId('step'),
        agent: 'system',
        action: 'mcp',
        engine: input.engineKind,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Math.round(nowMs() - start),
        refs: [],
        memoryIds: [],
        remoteCalls: 1,
        detail: `${connector.name} MCP failed · ${truncate(message, 220)}`,
        text: truncate(message, 1_200),
        usedInAnswer: false,
      }
      input.onProgress?.(`${connector.name} MCP skipped: ${truncate(message, 200)}`)
      return { ok: false, step }
    }
  }

  const outcomes = await Promise.all(ids.map(runOne))
  const passages: RetrievedPassage[] = []
  const steps: TraceStep[] = []
  const succeededConnectorIds: string[] = []
  const failedConnectorIds: string[] = []
  outcomes.forEach((outcome, index) => {
    const id = ids[index]
    if (id === undefined) return
    steps.push(outcome.step)
    if (outcome.ok) {
      passages.push(outcome.passage)
      succeededConnectorIds.push(id)
    } else {
      failedConnectorIds.push(id)
    }
  })
  return { passages, steps, succeededConnectorIds, failedConnectorIds }
}
