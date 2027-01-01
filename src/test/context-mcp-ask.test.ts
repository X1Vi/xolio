import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../context/mcp/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context/mcp/client')>()
  return {
    ...actual,
    initializePublicMcp: vi.fn(),
    callPublicMcpTool: vi.fn(),
  }
})

import { normalizePublicMcpIds, publicMcpConnectorsForIds } from '../context/mcp/catalog'
import {
  MCP_ASK_MAX_TOTAL_CHARS,
  extractGitHubRepo,
  extractSearchKeywords,
  parseContext7LibraryId,
  runSelectedMcpTools,
} from '../context/mcp/ask'
import {
  callPublicMcpTool,
  initializePublicMcp,
  type PublicMcpSession,
  type PublicMcpToolResult,
} from '../context/mcp/client'
import {
  activeMcpMention,
  filterPublicMcpConnectors,
  highlightMcpText,
  removeMcpMention,
} from '../context/mcp/mentions'

const connectMock = vi.mocked(initializePublicMcp)
const callMock = vi.mocked(callPublicMcpTool)

function connectionFor(id: string): PublicMcpSession {
  const stateful = id === 'microsoft-learn' || id === 'gitmcp'
  return {
    connectorId: id,
    serverInfo: { name: id, version: '1.0.0' },
    protocolVersion: '2025-06-18',
    ...(stateful ? { sessionId: 'session-1' } : {}),
    latencyMs: 5,
  }
}

function result(text: string, isError = false): PublicMcpToolResult {
  return { text, isError, contentParts: 1 }
}

function callsFor(connectorId: string) {
  return callMock.mock.calls.filter(([id]) => id === connectorId)
}

beforeEach(() => {
  connectMock.mockReset()
  callMock.mockReset()
  connectMock.mockImplementation((id) => Promise.resolve(connectionFor(id)))
  callMock.mockImplementation((id, name) => {
    if (id === 'context7' && name === 'resolve-library-id') {
      return Promise.resolve(
        result(
          'Available Libraries:\n\n- Title: TanStack Start\n- Context7-compatible library ID: /websites/tanstack_start\n- Snippets: 1585\n',
        ),
      )
    }
    if (id === 'context7' && name === 'query-docs') {
      return Promise.resolve(result('TanStack Start query-docs guidance.\n\nMore details.'))
    }
    if (id === 'gitmcp' && name === 'search_generic_documentation') {
      return Promise.resolve(result('GitMCP documentation search result.'))
    }
    return Promise.resolve(result(`${id}:${name} result for the question.`))
  })
})

describe('public MCP catalog selection helpers', () => {
  it('keeps only real ids, de-duplicates, and returns catalog order', () => {
    expect(normalizePublicMcpIds(['context7', 'bogus', 'deepwiki', 'context7'])).toEqual([
      'deepwiki',
      'context7',
    ])
    expect(publicMcpConnectorsForIds(['inciteful', 'deepwiki']).map((item) => item.name)).toEqual([
      'DeepWiki',
      'Inciteful Literature',
    ])
    expect(normalizePublicMcpIds(['__proto__', 'constructor', ''])).toEqual([])
  })
})

describe('@ mention helpers', () => {
  it('detects active @ tokens at valid boundaries and ignores emails', () => {
    expect(activeMcpMention('@', 1)).toEqual({ start: 0, end: 1, query: '' })
    expect(activeMcpMention('Use @clou', 9)).toEqual({ start: 4, end: 9, query: 'clou' })
    expect(activeMcpMention('Use (@cloudflare-docs', 21)).toEqual({
      start: 5,
      end: 21,
      query: 'cloudflare-docs',
    })
    expect(activeMcpMention('@cloud docs', 6)).toEqual({ start: 0, end: 6, query: 'cloud' })
    expect(activeMcpMention('@cloud docs', 11)).toBeNull()
    expect(activeMcpMention('name@example.com', 16)).toBeNull()
    expect(activeMcpMention('email @example.com', 17)).toBeNull()
    expect(activeMcpMention('Use @clou', 0)).toBeNull()
  })

  it('filters connectors by name, keyword, and category, ranking title matches first', () => {
    expect(filterPublicMcpConnectors('').map((item) => item.id)).toEqual([
      'deepwiki',
      'context7',
      'microsoft-learn',
      'cloudflare-docs',
      'gitmcp',
      'inciteful',
    ])
    expect(filterPublicMcpConnectors('cloud').map((item) => item.id)).toEqual(['cloudflare-docs'])
    expect(filterPublicMcpConnectors('git')[0]?.id).toBe('gitmcp')
    expect(filterPublicMcpConnectors('papers').map((item) => item.id)).toEqual(['inciteful'])
    expect(filterPublicMcpConnectors('azure').map((item) => item.id)).toEqual(['microsoft-learn'])
    const docs = filterPublicMcpConnectors('docs').map((item) => item.id)
    expect(docs).toContain('cloudflare-docs')
    expect(docs).toContain('microsoft-learn')
    expect(docs).toContain('context7')
    expect(docs).toContain('gitmcp')
    expect(filterPublicMcpConnectors('no-such-mcp')).toEqual([])
  })

  it('highlights matched keyword text and keeps non-matches plain', () => {
    expect(highlightMcpText('Cloudflare Docs', 'cloud')).toEqual([
      { text: 'Cloud', match: true },
      { text: 'flare Docs', match: false },
    ])
    expect(highlightMcpText('Cloudflare Docs', 'cloudflare-docs')).toEqual([
      { text: 'Cloudflare Docs', match: true },
    ])
    expect(highlightMcpText('DeepWiki', '')).toEqual([{ text: 'DeepWiki', match: false }])
    expect(highlightMcpText('DeepWiki', 'zzz')).toEqual([{ text: 'DeepWiki', match: false }])
  })

  it('removes a selected mention token and tidies surrounding spaces', () => {
    expect(removeMcpMention('Use @clou', { start: 4, end: 9 })).toEqual({
      text: 'Use ',
      caret: 4,
    })
    expect(removeMcpMention('Compare @clou about React', { start: 8, end: 13 })).toEqual({
      text: 'Compare about React',
      caret: 8,
    })
    expect(removeMcpMention('@clou', { start: 0, end: 5 })).toEqual({ text: '', caret: 0 })
    expect(removeMcpMention('@clou about React', { start: 0, end: 5 })).toEqual({
      text: 'about React',
      caret: 0,
    })
  })
})

describe('MCP Ask repository and Context7 helpers', () => {
  it('extracts public GitHub owner/repo from URLs, plain tokens, and recent context', () => {
    expect(extractGitHubRepo(['Explain https://github.com/facebook/react hooks'])).toBe(
      'facebook/react',
    )
    expect(extractGitHubRepo(['Look at X1Vi/xolio, please.'])).toBe('X1Vi/xolio')
    expect(extractGitHubRepo(['Check github.com/vercel/next.js'])).toBe('vercel/next.js')
    expect(extractGitHubRepo(['Compare and/or 24/7 I/O and src/lab/AskPanel.tsx'])).toBeNull()
    expect(extractGitHubRepo(['What about tests?', 'Earlier: vercel/next.js routing'])).toBe(
      'vercel/next.js',
    )
  })

  it('builds short keyword queries for GitMCP code search', () => {
    expect(
      extractSearchKeywords('How does facebook/react implement hooks?', 'facebook/react'),
    ).toBe('hooks')
    expect(
      extractSearchKeywords(
        'In facebook/react, explain how to use useEffect cleanup and dependencies',
        'facebook/react',
      ),
    ).toBe('useEffect cleanup dependencies')
    expect(extractSearchKeywords('How does this work?', null)).toBe('How does this work?')
  })

  it('parses Context7 library ids from resolve-library-id text', () => {
    expect(
      parseContext7LibraryId(
        'Available Libraries:\n- Title: TanStack Start\n- Context7-compatible library ID: /websites/tanstack_start\n',
      ),
    ).toBe('/websites/tanstack_start')
    expect(
      parseContext7LibraryId('Context7-compatible library ID: "/react/react". More text'),
    ).toBe('/react/react')
    expect(parseContext7LibraryId('No library id here')).toBeNull()
  })
})

describe('runSelectedMcpTools', () => {
  it('returns immediately when no connector is selected', async () => {
    const outcome = await runSelectedMcpTools({
      connectorIds: [],
      question: 'Why?',
      engineKind: 'native',
    })
    expect(outcome).toEqual({
      passages: [],
      steps: [],
      succeededConnectorIds: [],
      failedConnectorIds: [],
    })
    expect(connectMock).not.toHaveBeenCalled()
    expect(callMock).not.toHaveBeenCalled()
  })

  it('runs selected docs connectors in parallel, records trace steps, and passes session headers', async () => {
    const progress: string[] = []
    const outcome = await runSelectedMcpTools({
      connectorIds: ['microsoft-learn', 'cloudflare-docs'],
      question: 'How do Durable Objects work?',
      engineKind: 'native',
      onProgress: (message) => progress.push(message),
    })

    expect(outcome.succeededConnectorIds).toEqual(['microsoft-learn', 'cloudflare-docs'])
    expect(outcome.failedConnectorIds).toEqual([])
    expect(outcome.passages).toHaveLength(2)
    expect(outcome.passages[0]).toMatchObject({
      sourceId: 'mcp:microsoft-learn',
      ref: { sourceTitle: 'Microsoft Learn (public MCP)', label: 'MCP · Microsoft Learn' },
      text: 'microsoft-learn:microsoft_docs_search result for the question.',
    })
    expect(outcome.passages[1]).toMatchObject({
      sourceId: 'mcp:cloudflare-docs',
      ref: { sourceTitle: 'Cloudflare Docs (public MCP)', label: 'MCP · Cloudflare Docs' },
    })
    expect(outcome.steps).toHaveLength(2)
    expect(outcome.steps.every((step) => step.action === 'mcp' && step.agent === 'system')).toBe(
      true,
    )
    expect(outcome.steps.every((step) => step.usedInAnswer === true)).toBe(true)
    expect(progress.some((line) => line.includes('Consulting Microsoft Learn MCP'))).toBe(true)
    expect(progress.some((line) => line.includes('Cloudflare Docs MCP returned'))).toBe(true)

    const msCall = callsFor('microsoft-learn')[0]
    expect(msCall?.[1]).toBe('microsoft_docs_search')
    expect(msCall?.[2]).toEqual({ query: 'How do Durable Objects work?' })
    expect(msCall?.[3]).toMatchObject({
      sessionId: 'session-1',
      protocolVersion: '2025-06-18',
    })
    const cfCall = callsFor('cloudflare-docs')[0]
    expect(cfCall?.[1]).toBe('search_cloudflare_documentation')
    expect(cfCall?.[3]).not.toHaveProperty('sessionId')
  })

  it('resolves a library then fetches Context7 docs', async () => {
    const outcome = await runSelectedMcpTools({
      connectorIds: ['context7'],
      question: 'How do I use TanStack Query mutations?',
      engineKind: 'native',
    })
    expect(outcome.succeededConnectorIds).toEqual(['context7'])
    expect(callsFor('context7').map((call) => call[1])).toEqual([
      'resolve-library-id',
      'query-docs',
    ])
    expect(callsFor('context7')[1]?.[2]).toEqual({
      libraryId: '/websites/tanstack_start',
      query: 'How do I use TanStack Query mutations?',
    })
    expect(outcome.passages[0]?.text).toContain('TanStack Start query-docs guidance')
    expect(outcome.steps[0]?.detail).toContain('/websites/tanstack_start')
  })

  it('runs DeepWiki Q&A with the repo from the question and skips cleanly without a repo', async () => {
    const withRepo = await runSelectedMcpTools({
      connectorIds: ['deepwiki'],
      question: 'How does facebook/react schedule work?',
      engineKind: 'native',
    })
    expect(withRepo.succeededConnectorIds).toEqual(['deepwiki'])
    expect(callsFor('deepwiki')[0]?.[1]).toBe('ask_wiki_question')
    expect(callsFor('deepwiki')[0]?.[2]).toEqual({
      repoName: 'facebook/react',
      question: 'How does facebook/react schedule work?',
    })
    expect(withRepo.passages[0]?.ref.sourceTitle).toBe('DeepWiki (public MCP)')

    connectMock.mockClear()
    callMock.mockClear()
    const progress: string[] = []
    const withoutRepo = await runSelectedMcpTools({
      connectorIds: ['deepwiki'],
      question: 'Explain hooks',
      engineKind: 'native',
      onProgress: (message) => progress.push(message),
    })
    expect(withoutRepo.succeededConnectorIds).toEqual([])
    expect(withoutRepo.failedConnectorIds).toEqual(['deepwiki'])
    expect(withoutRepo.passages).toEqual([])
    expect(withoutRepo.steps[0]).toMatchObject({ action: 'mcp', usedInAnswer: false })
    expect(withoutRepo.steps[0]?.detail).toContain('needs a public GitHub owner/repo')
    expect(progress.some((line) => line.includes('DeepWiki MCP skipped'))).toBe(true)
    expect(connectMock).not.toHaveBeenCalled()
    expect(callMock).not.toHaveBeenCalled()
  })

  it('prefers GitMCP docs search and falls back to code search when docs are absent', async () => {
    const first = await runSelectedMcpTools({
      connectorIds: ['gitmcp'],
      question: 'How does X1Vi/xolio work?',
      engineKind: 'native',
    })
    expect(first.succeededConnectorIds).toEqual(['gitmcp'])
    expect(callsFor('gitmcp').map((call) => call[1])).toEqual(['search_generic_documentation'])
    expect(callsFor('gitmcp')[0]?.[2]).toEqual({
      owner: 'X1Vi',
      repo: 'xolio',
      query: 'How does X1Vi/xolio work?',
    })

    callMock.mockClear()
    callMock.mockImplementation((id, name) => {
      if (id === 'gitmcp' && name === 'search_generic_documentation') {
        return Promise.resolve(result('No documentation found.'))
      }
      return Promise.resolve(result('Code match: src/lab/AskPanel.tsx'))
    })
    const fallback = await runSelectedMcpTools({
      connectorIds: ['gitmcp'],
      question: 'How does X1Vi/xolio work?',
      engineKind: 'native',
    })
    expect(fallback.succeededConnectorIds).toEqual(['gitmcp'])
    expect(callsFor('gitmcp').map((call) => call[1])).toEqual([
      'search_generic_documentation',
      'search_generic_code',
    ])
    expect(fallback.passages[0]?.text).toContain('Code match')
    expect(fallback.steps[0]?.detail).toContain('search_generic_code')

    callMock.mockClear()
    callMock.mockImplementation((id, name) => {
      if (id === 'gitmcp' && name === 'search_generic_documentation') {
        return Promise.resolve(
          result(
            '### Search Results for: "hooks"\nNo relevant documentation found for your query. It\'s either being indexed or the search query did not match any documentation.',
          ),
        )
      }
      return Promise.resolve(
        result('### Code Search Results for: "hooks"\nNo code matches found in facebook/react.'),
      )
    })
    const noMatches = await runSelectedMcpTools({
      connectorIds: ['gitmcp'],
      question: 'How does facebook/react implement hooks?',
      engineKind: 'native',
    })
    expect(callsFor('gitmcp').map((call) => call[1])).toEqual([
      'search_generic_documentation',
      'search_generic_code',
    ])
    expect(callsFor('gitmcp')[0]?.[2]).toMatchObject({ query: 'hooks' })
    expect(callsFor('gitmcp')[1]?.[2]).toMatchObject({ query: 'hooks' })
    expect(noMatches.failedConnectorIds).toEqual(['gitmcp'])
    expect(noMatches.passages).toEqual([])
    expect(noMatches.steps[0]?.detail).toContain('found no documentation or code matches')
  })

  it('uses Inciteful literature search and isolates individual connector failures', async () => {
    callMock.mockImplementation((id, name) => {
      if (id === 'inciteful') return Promise.reject(new Error('Inciteful is offline'))
      return Promise.resolve(result(`${id}:${name} result`))
    })
    const outcome = await runSelectedMcpTools({
      connectorIds: ['inciteful', 'cloudflare-docs'],
      question: 'Find papers on retrieval augmented generation',
      engineKind: 'native',
    })
    expect(outcome.succeededConnectorIds).toEqual(['cloudflare-docs'])
    expect(outcome.failedConnectorIds).toEqual(['inciteful'])
    expect(outcome.passages.map((passage) => passage.sourceId)).toEqual(['mcp:cloudflare-docs'])
    expect(outcome.steps).toHaveLength(2)
    const failedStep = outcome.steps.find((step) => step.usedInAnswer === false)
    expect(failedStep).toMatchObject({ action: 'mcp', usedInAnswer: false })
    expect(failedStep?.detail).toContain('Inciteful is offline')

    callMock.mockReset()
    callMock.mockResolvedValue(result('{"rows":[{"title":"Active RAG"}]}'))
    const inciteful = await runSelectedMcpTools({
      connectorIds: ['inciteful'],
      question: 'Find papers on retrieval augmented generation',
      engineKind: 'native',
    })
    expect(callsFor('inciteful')[0]?.[1]).toBe('search_literature')
    expect(callsFor('inciteful')[0]?.[2]).toEqual({
      query: 'Find papers on retrieval augmented generation',
      limit: 5,
    })
    expect(inciteful.steps[0]?.detail).toContain('search_literature')
  })

  it('caps total MCP evidence across many selected connectors', async () => {
    callMock.mockImplementation((id, name) => {
      if (id === 'context7' && name === 'resolve-library-id') {
        return Promise.resolve(result('Context7-compatible library ID: /websites/tanstack_start'))
      }
      return Promise.resolve(result('x'.repeat(10_000)))
    })
    const outcome = await runSelectedMcpTools({
      connectorIds: [
        'deepwiki',
        'context7',
        'microsoft-learn',
        'cloudflare-docs',
        'gitmcp',
        'inciteful',
      ],
      question: 'Explain facebook/react hooks',
      engineKind: 'native',
    })
    expect(outcome.passages).toHaveLength(6)
    const totalChars = outcome.passages.reduce((sum, passage) => sum + passage.text.length, 0)
    expect(totalChars).toBeLessThanOrEqual(MCP_ASK_MAX_TOTAL_CHARS)
    for (const passage of outcome.passages) {
      expect(passage.text.length).toBeLessThanOrEqual(1_400)
      expect(passage.text.endsWith('…')).toBe(true)
    }
  })

  it('propagates cancellation instead of recording an MCP failure', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      runSelectedMcpTools({
        connectorIds: ['cloudflare-docs'],
        question: 'Explain Workers',
        engineKind: 'native',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(connectMock).not.toHaveBeenCalled()
  })
})
