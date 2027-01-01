import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../context/mcp/ask', () => ({ runSelectedMcpTools: vi.fn() }))
vi.mock('../context/extract', () => ({
  buildIndexFromBook: vi.fn(),
  buildIndexFromDoc: vi.fn(),
  buildIndexFromPdfDoc: vi.fn(),
}))
vi.mock('../context/agents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context/agents')>()
  return { ...actual, runAgents: vi.fn() }
})
vi.mock('../context/service', () => {
  const engine = {
    kind: 'native',
    retrieve: vi.fn(() => Promise.resolve([])),
    remember: vi.fn((item: Record<string, unknown>) =>
      Promise.resolve({ ...item, id: 'mem-test', createdAt: 1, engine: 'native' }),
    ),
    recall: vi.fn(() => Promise.resolve([])),
    list: vi.fn(() => Promise.resolve([])),
    forget: vi.fn(() => Promise.resolve()),
  }
  return { createEngine: vi.fn(() => engine), fetchLinkContextDoc: vi.fn() }
})

import { runAgents } from '../context/agents'
import { runSelectedMcpTools } from '../context/mcp/ask'
import type { AgentRunResult, RetrievedPassage, SourceRef, TraceStep } from '../context/types'
import { AskPanel } from '../lab/AskPanel'
import type { LabPanelProps } from '../lab/panelTypes'

const mcpMock = vi.mocked(runSelectedMcpTools)
const agentsMock = vi.mocked(runAgents)

const mcpRef: SourceRef = {
  sourceId: 'mcp:cloudflare-docs',
  sourceTitle: 'Cloudflare Docs (public MCP)',
  chapter: 0,
  chapterTitle: 'Vendor docs',
  section: 'search_cloudflare_documentation',
  label: 'MCP · Cloudflare Docs',
}
const mcpPassage: RetrievedPassage = {
  text: 'Durable Objects provide strongly consistent storage and coordination.',
  ref: mcpRef,
  score: 1,
  sourceId: 'mcp:cloudflare-docs',
  chunkId: 'mcp:cloudflare-docs:search_cloudflare_documentation',
}
const mcpStep: TraceStep = {
  id: 'step_mcp_cloudflare',
  agent: 'system',
  action: 'mcp',
  engine: 'native',
  inputTokens: 0,
  outputTokens: 0,
  latencyMs: 25,
  refs: [mcpRef],
  memoryIds: [],
  remoteCalls: 1,
  detail: 'Cloudflare Docs · search_cloudflare_documentation · 73 chars',
  text: mcpPassage.text,
  usedInAnswer: true,
}

function renderAskPanel(overrides: Partial<LabPanelProps> = {}) {
  const props = {
    ai: {},
    aiForRequests: {
      providerId: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'test-key',
      baseUrl: '',
      remember: false,
    },
    contextConfig: {
      engine: 'native',
      mekoApiKey: '',
      mekoAccountId: '',
      mekoDatapackId: '',
      mekoProxyUrl: '',
      profileId: 'test-profile',
      mekoPrepared: {},
    },
    summaries: [],
    clusters: [],
    refreshSources: vi.fn().mockResolvedValue(undefined),
    refreshClusters: vi.fn().mockResolvedValue(undefined),
    updateContext: vi.fn(),
    setContextConfig: vi.fn(),
    notify: vi.fn(),
    goTab: vi.fn(),
    chats: [],
    lastChatId: null,
    setLastChatId: vi.fn(),
    desktop: { supported: false, connected: false, needsPermission: false, folderName: '' },
    connectDesktopFolder: vi.fn().mockResolvedValue(undefined),
    changeDesktopFolder: vi.fn().mockResolvedValue(undefined),
    appendChat: vi.fn(),
    updateChat: vi.fn(),
    separateAiKey: '',
    setSeparateAiKey: vi.fn(),
    onReadDoc: vi.fn(),
    onReadBook: vi.fn(),
    onOpenPassage: vi.fn(),
    theme: 'light',
    toggleTheme: vi.fn(),
    displaySettings: {},
    updateDisplaySettings: vi.fn(),
    resetDisplaySettings: vi.fn(),
    ...overrides,
  } as unknown as LabPanelProps
  render(<AskPanel {...props} />)
  return props
}

function questionBox(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask a question' })
}

function setQuestion(textarea: HTMLTextAreaElement, value: string, caret = value.length): void {
  fireEvent.change(textarea, { target: { value } })
  textarea.setSelectionRange(caret, caret)
  fireEvent.select(textarea)
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  mcpMock.mockReset()
  agentsMock.mockReset()
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe('Ask @ MCP mentions', () => {
  it('opens a keyword-filtered, highlighted menu on @ and inserts a connector chip with keyboard Enter', async () => {
    renderAskPanel()
    const textarea = questionBox()

    setQuestion(textarea, 'Compare @')
    const allMenu = screen.getByRole('listbox', { name: 'Public MCP mention suggestions' })
    expect(within(allMenu).getAllByRole('option')).toHaveLength(6)

    setQuestion(textarea, 'Compare @cloud')
    const filtered = screen.getByRole('listbox', { name: 'Public MCP mention suggestions' })
    const options = within(filtered).getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveAccessibleName(/Cloudflare Docs/)
    const option = options[0]
    if (option === undefined) throw new Error('Expected a matching MCP option')
    const highlights = within(option).getAllByText('Cloud')
    expect(highlights.length).toBeGreaterThan(0)
    for (const highlight of highlights) expect(highlight.tagName).toBe('MARK')

    setQuestion(textarea, 'Compare @git')
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(
      screen.queryByRole('listbox', { name: 'Public MCP mention suggestions' }),
    ).not.toBeInTheDocument()
    expect(textarea.value).toBe('Compare ')
    const chips = screen.getByRole('group', { name: 'Selected public MCP connectors' })
    expect(within(chips).getByText('GitMCP')).toBeInTheDocument()
    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('xolio-lab-ui') ?? '{}')).toMatchObject({
        mcpConnectorIds: ['gitmcp'],
      })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open Ask options' }))
    const dialog = screen.getByRole('dialog', { name: 'Options' })
    const region = within(dialog).getByRole('region', { name: 'Public MCP connectors' })
    expect(within(region).getByRole('button', { name: /GitMCP/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(region).getByRole('button', { name: /DeepWiki/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  }, 20_000)

  it('supports arrow navigation, empty-result handling, Escape, and click selection', () => {
    renderAskPanel()
    const textarea = questionBox()

    setQuestion(textarea, '@')
    expect(screen.getByRole('option', { name: /DeepWiki/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.keyDown(textarea, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /Context7/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.keyDown(textarea, { key: 'ArrowUp' })
    expect(screen.getByRole('option', { name: /DeepWiki/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(textarea.value).toBe('')
    expect(
      within(screen.getByRole('group', { name: 'Selected public MCP connectors' })).getByText(
        'DeepWiki',
      ),
    ).toBeInTheDocument()

    setQuestion(textarea, '@zzz')
    expect(screen.getByText(/No MCP matches “zzz”/)).toBeInTheDocument()
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(textarea.value).toBe('@zzz')

    setQuestion(textarea, 'Use @cl')
    expect(
      screen.getByRole('listbox', { name: 'Public MCP mention suggestions' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /Cloudflare Docs/ }))
    expect(textarea.value).toBe('Use ')
    const chips = screen.getByRole('group', { name: 'Selected public MCP connectors' })
    expect(within(chips).getByText('Cloudflare Docs')).toBeInTheDocument()

    setQuestion(textarea, 'Use @mi')
    expect(
      screen.getByRole('listbox', { name: 'Public MCP mention suggestions' }),
    ).toBeInTheDocument()
    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(
      screen.queryByRole('listbox', { name: 'Public MCP mention suggestions' }),
    ).not.toBeInTheDocument()
  }, 20_000)

  it('selects, removes, and clears MCP connectors from Options and mirrors them in composer chips', () => {
    renderAskPanel()

    fireEvent.click(screen.getByRole('button', { name: 'Open Ask options' }))
    let dialog = screen.getByRole('dialog', { name: 'Options' })
    let region = within(dialog).getByRole('region', { name: 'Public MCP connectors' })
    fireEvent.click(within(region).getByRole('button', { name: /DeepWiki/ }))
    fireEvent.click(within(region).getByRole('button', { name: /Cloudflare Docs/ }))
    expect(within(region).getByRole('button', { name: /DeepWiki/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(region).getByRole('button', { name: /Cloudflare Docs/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Options' })).not.toBeInTheDocument()

    let chips = screen.getByRole('group', { name: 'Selected public MCP connectors' })
    expect(within(chips).getByText('DeepWiki')).toBeInTheDocument()
    expect(within(chips).getByText('Cloudflare Docs')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove DeepWiki MCP' }))
    chips = screen.getByRole('group', { name: 'Selected public MCP connectors' })
    expect(within(chips).queryByText('DeepWiki')).not.toBeInTheDocument()
    expect(within(chips).getByText('Cloudflare Docs')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open Ask options' }))
    dialog = screen.getByRole('dialog', { name: 'Options' })
    region = within(dialog).getByRole('region', { name: 'Public MCP connectors' })
    expect(within(region).getByRole('button', { name: /DeepWiki/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(within(region).getByRole('button', { name: /Cloudflare Docs/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(region).getByRole('button', { name: 'Turn off all MCPs' }))
    expect(within(region).getByRole('button', { name: /Cloudflare Docs/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(
      screen.queryByRole('group', { name: 'Selected public MCP connectors' }),
    ).not.toBeInTheDocument()
  }, 20_000)

  it('shows an info notice when a selected MCP connector is skipped but still answers', async () => {
    const failedStep: TraceStep = {
      id: 'step_mcp_inciteful',
      agent: 'system',
      action: 'mcp',
      engine: 'native',
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 40,
      refs: [],
      memoryIds: [],
      remoteCalls: 1,
      detail: 'Inciteful Literature MCP failed · service offline',
      text: 'service offline',
      usedInAnswer: false,
    }
    mcpMock.mockResolvedValue({
      passages: [],
      steps: [failedStep],
      succeededConnectorIds: [],
      failedConnectorIds: ['inciteful'],
    })
    agentsMock.mockResolvedValue({
      question: 'Find papers on RAG.',
      answer: 'General-knowledge answer.',
      evidence: '',
      passages: [],
      steps: [failedStep],
      totals: {
        inputTokens: 8,
        outputTokens: 4,
        cacheReadTokens: 0,
        costUsd: null,
        latencyMs: 20,
        remoteCalls: 1,
      },
      engine: 'native',
      memoriesWritten: [],
      quoteAudit: { entries: [], total: 0, verified: 0, unverified: 0 },
    })
    const props = renderAskPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Open Ask options' }))
    const dialog = screen.getByRole('dialog', { name: 'Options' })
    fireEvent.click(
      within(within(dialog).getByRole('region', { name: 'Public MCP connectors' })).getByRole(
        'button',
        { name: /Inciteful Literature/ },
      ),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    setQuestion(questionBox(), 'Find papers on RAG.')
    fireEvent.click(screen.getByRole('button', { name: /^Ask$/ }))
    await waitFor(() => {
      expect(vi.mocked(props.appendChat)).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/Some public MCP connectors were skipped:/)).toHaveTextContent(
      'Inciteful Literature MCP failed · service offline',
    )
    expect(vi.mocked(props.appendChat).mock.calls[0]?.[0].mcpConnectorIds).toEqual(['inciteful'])
  }, 20_000)

  it('runs selected MCP connectors before agents and saves the selected ids on the chat', async () => {
    mcpMock.mockResolvedValue({
      passages: [mcpPassage],
      steps: [mcpStep],
      succeededConnectorIds: ['cloudflare-docs'],
      failedConnectorIds: [],
    })
    const agentResult: AgentRunResult = {
      question: 'How do Durable Objects work?',
      answer: 'Durable Objects coordinate state [1].',
      evidence: '',
      passages: [mcpPassage],
      steps: [mcpStep],
      totals: {
        inputTokens: 12,
        outputTokens: 6,
        cacheReadTokens: 0,
        costUsd: null,
        latencyMs: 30,
        remoteCalls: 1,
      },
      engine: 'native',
      memoriesWritten: [],
      quoteAudit: { entries: [], total: 0, verified: 0, unverified: 0 },
    }
    agentsMock.mockResolvedValue(agentResult)

    const props = renderAskPanel()
    const textarea = questionBox()
    setQuestion(textarea, 'How do Durable Objects work? @cloud')
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(
      within(screen.getByRole('group', { name: 'Selected public MCP connectors' })).getByText(
        'Cloudflare Docs',
      ),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Ask$/ }))
    await waitFor(() => {
      expect(vi.mocked(props.appendChat)).toHaveBeenCalledTimes(1)
    })

    expect(mcpMock).toHaveBeenCalledTimes(1)
    const mcpInput = mcpMock.mock.calls[0]?.[0]
    expect(mcpInput).toMatchObject({
      connectorIds: ['cloudflare-docs'],
      question: 'How do Durable Objects work?',
      engineKind: 'native',
    })
    expect(mcpInput?.contextText).toContain('How do Durable Objects work?')
    expect(mcpInput?.signal).toBeInstanceOf(AbortSignal)

    expect(agentsMock).toHaveBeenCalledTimes(1)
    const agentInput = agentsMock.mock.calls[0]?.[0]
    expect(agentInput).toMatchObject({
      question: 'How do Durable Objects work?',
      mcpPassages: [mcpPassage],
      mcpSteps: [mcpStep],
    })
    expect(mcpMock.mock.invocationCallOrder[0]).toBeLessThan(
      agentsMock.mock.invocationCallOrder[0] ?? 0,
    )
    const chat = vi.mocked(props.appendChat).mock.calls[0]?.[0]
    expect(chat).toMatchObject({
      mcpConnectorIds: ['cloudflare-docs'],
      answer: 'Durable Objects coordinate state [1].',
      passages: [mcpPassage],
    })
  }, 20_000)
})
