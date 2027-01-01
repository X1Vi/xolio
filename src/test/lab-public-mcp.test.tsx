import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PUBLIC_MCP_CONNECTORS } from '../context/mcp/catalog'
import {
  PublicMcpError,
  callPublicMcpTool,
  connectPublicMcp,
  type PublicMcpConnection,
} from '../context/mcp/client'
import { PublicMcpPanel } from '../lab/PublicMcpPanel'

vi.mock('../context/mcp/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../context/mcp/client')>()
  return {
    ...actual,
    connectPublicMcp: vi.fn(),
    callPublicMcpTool: vi.fn(),
  }
})

const connectMock = vi.mocked(connectPublicMcp)
const callMock = vi.mocked(callPublicMcpTool)

const deepWikiConnection: PublicMcpConnection = {
  connectorId: 'deepwiki',
  serverInfo: { name: 'DeepWiki', version: '1.0.0' },
  protocolVersion: '2025-06-18',
  sessionId: 'sess-1',
  tools: [
    {
      name: 'ask_wiki_question',
      description: 'Ask about a repository.',
      inputSchema: {
        type: 'object',
        required: ['repoName', 'question'],
        properties: { repoName: { type: 'string' }, question: { type: 'string' } },
      },
    },
    {
      name: 'read_wiki_structure',
      description: 'List wiki pages.',
      inputSchema: {
        type: 'object',
        required: ['repoName'],
        properties: { repoName: { type: 'string' } },
      },
    },
  ],
  latencyMs: 321,
}

beforeEach(() => {
  connectMock.mockReset()
  callMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('Lab public MCP panel', () => {
  it('lists every curated connector with keyless/read-only labels and no network call on render', () => {
    render(<PublicMcpPanel />)
    expect(screen.getByRole('heading', { name: /Free public MCP connectors/ })).toBeInTheDocument()
    for (const connector of PUBLIC_MCP_CONNECTORS) {
      expect(screen.getByRole('heading', { level: 3, name: connector.name })).toBeInTheDocument()
      expect(screen.getByText(connector.summary)).toBeInTheDocument()
    }
    expect(screen.getAllByText('Free')).toHaveLength(PUBLIC_MCP_CONNECTORS.length)
    expect(screen.getAllByText('No auth')).toHaveLength(PUBLIC_MCP_CONNECTORS.length)
    expect(screen.getAllByText('Read-only')).toHaveLength(PUBLIC_MCP_CONNECTORS.length)
    expect(screen.getAllByRole('button', { name: 'Test & list tools' })).toHaveLength(
      PUBLIC_MCP_CONNECTORS.length,
    )
    expect(connectMock).not.toHaveBeenCalled()
    expect(callMock).not.toHaveBeenCalled()
  })

  it('connects, lists live tools, prefills the sample, and runs one tool explicitly', async () => {
    connectMock.mockResolvedValue(deepWikiConnection)
    callMock.mockResolvedValue({
      isError: false,
      text: 'Available pages for facebook/react: React Repository Overview',
      contentParts: 1,
    })
    render(<PublicMcpPanel />)
    const card = screen.getByRole('article', { name: 'DeepWiki' })
    fireEvent.click(within(card).getByRole('button', { name: 'Test & list tools' }))

    expect(await within(card).findByText(/Connected to/)).toHaveTextContent(
      'Connected to DeepWiki v1.0.0 · 2 tools · 321 ms',
    )
    expect(connectMock).toHaveBeenCalledWith('deepwiki')
    const select = within(card).getByLabelText<HTMLSelectElement>('Tool')
    const args = within(card).getByLabelText<HTMLTextAreaElement>('Arguments (JSON)')
    expect(select.value).toBe('read_wiki_structure')
    expect(JSON.parse(args.value)).toEqual({ repoName: 'facebook/react' })

    fireEvent.click(within(card).getByRole('button', { name: 'Show 2 tools' }))
    const toolsList = within(card).getByRole('list')
    expect(within(toolsList).getByText('ask_wiki_question')).toBeInTheDocument()
    expect(within(toolsList).getByText('read_wiki_structure')).toBeInTheDocument()

    fireEvent.change(select, { target: { value: 'ask_wiki_question' } })
    expect(
      JSON.parse(within(card).getByLabelText<HTMLTextAreaElement>('Arguments (JSON)').value),
    ).toEqual({
      repoName: '',
      question: '',
    })

    fireEvent.click(within(card).getByRole('button', { name: 'Load example call' }))
    expect(within(card).getByLabelText<HTMLSelectElement>('Tool').value).toBe(
      'read_wiki_structure',
    )

    fireEvent.click(within(card).getByRole('button', { name: 'Run tool' }))
    expect(await within(card).findByText('Tool result')).toBeInTheDocument()
    expect(callMock).toHaveBeenCalledWith(
      'deepwiki',
      'read_wiki_structure',
      { repoName: 'facebook/react' },
      { sessionId: 'sess-1', protocolVersion: '2025-06-18' },
    )
    expect(within(card).getByText(/Available pages for facebook\/react/)).toBeInTheDocument()
  })

  it('shows connection errors and validates JSON arguments before calling a tool', async () => {
    connectMock.mockRejectedValueOnce(
      new PublicMcpError('Too many anonymous requests.', { status: 429, retryAfterSeconds: 20 }),
    )
    render(<PublicMcpPanel />)
    const context7 = screen.getByRole('article', { name: 'Context7' })
    fireEvent.click(within(context7).getByRole('button', { name: 'Test & list tools' }))
    expect(await within(context7).findByRole('alert')).toHaveTextContent(
      'Too many anonymous requests. Try again in about 20 seconds.',
    )

    connectMock.mockResolvedValueOnce(deepWikiConnection)
    const deepWiki = screen.getByRole('article', { name: 'DeepWiki' })
    fireEvent.click(within(deepWiki).getByRole('button', { name: 'Test & list tools' }))
    await within(deepWiki).findByText(/Connected to/)
    fireEvent.change(within(deepWiki).getByLabelText('Arguments (JSON)'), {
      target: { value: '{not json' },
    })
    fireEvent.click(within(deepWiki).getByRole('button', { name: 'Run tool' }))
    expect(await within(deepWiki).findByRole('alert')).toHaveTextContent(
      'Arguments must be valid JSON.',
    )
    expect(callMock).not.toHaveBeenCalled()
  })

  it('renders a tool-reported error as a visible result instead of crashing', async () => {
    connectMock.mockResolvedValue(deepWikiConnection)
    callMock.mockResolvedValue({
      isError: true,
      text: 'Repository not found.',
      contentParts: 1,
    })
    render(<PublicMcpPanel />)
    const card = screen.getByRole('article', { name: 'DeepWiki' })
    fireEvent.click(within(card).getByRole('button', { name: 'Test & list tools' }))
    await within(card).findByText(/Connected to/)
    fireEvent.click(within(card).getByRole('button', { name: 'Run tool' }))
    await waitFor(() => {
      expect(within(card).getByText('Tool reported an error')).toBeInTheDocument()
    })
    expect(within(card).getByText('Repository not found.')).toBeInTheDocument()
  })
})
