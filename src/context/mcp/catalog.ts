/**
 * Curated allowlist of public MCP servers that are free to use without an
 * account, API key, OAuth token, or payment. Every endpoint is read-only over
 * public data, so the connection code can live in a public repository without
 * shipping any credentials.
 *
 * Only add a server here after:
 *  1. Confirming the provider documents it as free and unauthenticated for the
 *     tools we expose.
 *  2. Sending a live `initialize` + `tools/list` request with no credentials.
 *  3. Checking that it cannot read private user data or perform writes.
 *
 * The proxy uses this list as its server-side allowlist. Never accept an
 * arbitrary upstream URL from the browser.
 */

export interface PublicMcpSample {
  readonly tool: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface PublicMcpConnector {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly maintainer: string
  readonly license: string
  /** Streamable HTTP endpoint called only by the same-origin proxy. */
  readonly endpoint: string
  readonly homepage: string
  readonly docsUrl: string
  readonly repositoryUrl?: string
  readonly summary: string
  /** What the user's query or identifiers send to the third-party service. */
  readonly dataSent: string
  readonly notes: string
  /** Tools observed during the audit; live `tools/list` remains authoritative. */
  readonly verifiedTools: readonly string[]
  readonly sample: PublicMcpSample
  /** Extra words that should match this connector in the Ask @ mention menu. */
  readonly keywords: readonly string[]
  /** Short guidance shown when explaining how an Ask question uses this connector. */
  readonly askHint: string
  readonly verifiedAt: string
}

export const PUBLIC_MCP_PROXY_PREFIX = '/api/context/mcp'
export const PUBLIC_MCP_VERIFIED_AT = '2027-01-01'

const CONNECTORS: readonly PublicMcpConnector[] = [
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    category: 'Code wiki',
    maintainer: 'Cognition (Devin)',
    license: 'Free hosted service (public repos)',
    endpoint: 'https://mcp.deepwiki.com/mcp',
    homepage: 'https://deepwiki.com',
    docsUrl: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp',
    summary:
      'Generated wiki structure, page content, and grounded Q&A for public GitHub repositories.',
    dataSent: 'Public GitHub repository names (owner/repo) and your question.',
    notes:
      'Official free, no-auth endpoint for public repositories. Only repos already indexed by DeepWiki work; private repositories require paid Devin auth and are not supported here. Rate limits are unpublished and full wiki pages can be large.',
    verifiedTools: ['ask_wiki_question', 'read_wiki_contents', 'read_wiki_structure'],
    sample: {
      tool: 'read_wiki_structure',
      arguments: { repoName: 'facebook/react' },
    },
    keywords: ['code', 'github', 'repo', 'repository', 'wiki', 'docs', 'architecture'],
    askHint: 'Include a public owner/repo in your question (for example facebook/react).',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
  {
    id: 'context7',
    name: 'Context7',
    category: 'Library docs',
    maintainer: 'Upstash',
    license: 'MIT',
    endpoint: 'https://mcp.context7.com/mcp',
    homepage: 'https://context7.com',
    docsUrl: 'https://context7.com/docs/overview',
    repositoryUrl: 'https://github.com/upstash/context7',
    summary:
      'Version-specific documentation and code examples for public libraries and frameworks.',
    dataSent: 'Library names, version hints, and documentation queries.',
    notes:
      'Works anonymously at low IP-based rate limits; no key or OAuth is required. A free account/API key (1,000 calls/month) or paid Pro plan raises limits, but this connector deliberately sends no credentials and uses public libraries only.',
    verifiedTools: ['resolve-library-id', 'query-docs'],
    sample: {
      tool: 'resolve-library-id',
      arguments: { query: 'TanStack Start', libraryName: 'TanStack Start' },
    },
    keywords: ['docs', 'library', 'libraries', 'framework', 'api', 'code', 'examples'],
    askHint: 'Ask about a library or framework (for example TanStack Start or React).',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
  {
    id: 'microsoft-learn',
    name: 'Microsoft Learn',
    category: 'Vendor docs',
    maintainer: 'Microsoft',
    license: 'CC-BY-4.0 (docs & repo)',
    endpoint: 'https://learn.microsoft.com/api/mcp',
    homepage: 'https://learn.microsoft.com',
    docsUrl: 'https://learn.microsoft.com/en-us/training/support/mcp',
    repositoryUrl: 'https://github.com/MicrosoftDocs/mcp',
    summary:
      'Official Microsoft Learn documentation search, full-page fetch, and Azure/Microsoft code sample search.',
    dataSent: 'Search queries, documentation URLs to fetch, and optional language filters.',
    notes:
      'Official free, unauthenticated endpoint. Microsoft Learn terms of use apply. It mints an opaque Mcp-Session-Id, which the proxy forwards only between this app and Microsoft. The endpoint is intended for MCP clients, not browser navigation.',
    verifiedTools: [
      'microsoft_docs_search',
      'microsoft_docs_fetch',
      'microsoft_code_sample_search',
    ],
    sample: {
      tool: 'microsoft_docs_search',
      arguments: { query: 'Azure Functions Node.js programming model' },
    },
    keywords: ['microsoft', 'azure', '.net', 'docs', 'samples', 'learn'],
    askHint: 'Ask a Microsoft or Azure documentation question.',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
  {
    id: 'cloudflare-docs',
    name: 'Cloudflare Docs',
    category: 'Vendor docs',
    maintainer: 'Cloudflare',
    license: 'Apache-2.0',
    endpoint: 'https://docs.mcp.cloudflare.com/mcp',
    homepage: 'https://developers.cloudflare.com',
    docsUrl: 'https://github.com/cloudflare/mcp-server-cloudflare/tree/main/apps/docs-ai-search',
    repositoryUrl: 'https://github.com/cloudflare/mcp-server-cloudflare',
    summary:
      'Official Cloudflare developer documentation search plus the Pages-to-Workers migration guide.',
    dataSent: 'Documentation search queries.',
    notes:
      'Official free, keyless, read-only server for public documentation. This is the docs server only, not the separately authenticated Cloudflare API server that can change account resources.',
    verifiedTools: ['search_cloudflare_documentation', 'migrate_pages_to_workers_guide'],
    sample: {
      tool: 'search_cloudflare_documentation',
      arguments: { query: 'Durable Objects WebSocket hibernation' },
    },
    keywords: ['cloudflare', 'workers', 'pages', 'r2', 'd1', 'durable', 'wrangler', 'docs'],
    askHint: 'Ask about Cloudflare products or Workers.',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
  {
    id: 'gitmcp',
    name: 'GitMCP',
    category: 'Repo docs & code',
    maintainer: 'GitMCP (Ido Salomon & Liad Yosef)',
    license: 'Apache-2.0',
    endpoint: 'https://gitmcp.io/docs',
    homepage: 'https://gitmcp.io',
    docsUrl: 'https://gitmcp.io/docs',
    repositoryUrl: 'https://github.com/idosal/git-mcp',
    summary:
      'Documentation fetch/search and code search for any public GitHub repository through one generic endpoint.',
    dataSent:
      'Public GitHub owner/repo names, search queries, and any URL passed to fetch_generic_url_content.',
    notes:
      'Free, keyless, open-source community service. The hosted endpoint was slow during the audit (roughly 10–16 seconds per call, with occasional connect timeouts), so treat it as best-effort. fetch_generic_url_content asks GitMCP to fetch a URL you supply, so only send links you are comfortable sharing.',
    verifiedTools: [
      'match_common_libs_owner_repo_mapping',
      'fetch_generic_documentation',
      'search_generic_documentation',
      'search_generic_code',
      'fetch_generic_url_content',
    ],
    sample: {
      tool: 'fetch_generic_documentation',
      arguments: { owner: 'idosal', repo: 'git-mcp' },
    },
    keywords: ['github', 'repo', 'repository', 'code', 'docs', 'search'],
    askHint:
      'Include a public owner/repo in your question; this connector is the slowest (often 20–40s).',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
  {
    id: 'inciteful',
    name: 'Inciteful Literature',
    category: 'Academic research',
    maintainer: 'Inciteful',
    license: 'MIT',
    endpoint: 'https://incitefulmed.com/academic/mcp',
    homepage: 'https://incitefulmed.com/academic/mcp',
    docsUrl: 'https://github.com/inciteful-xyz/inciteful-mcp',
    repositoryUrl: 'https://github.com/inciteful-xyz/inciteful-mcp',
    summary:
      'OpenAlex literature search, citation-graph exploration, open-access full text from PubMed Central, and BibTeX/RIS export.',
    dataSent: 'Research queries, seed papers, and paper identifiers (DOI, OpenAlex, PMID, PMCID).',
    notes:
      "Free, keyless, read-only community service with per-caller rate limits. OpenAlex metadata is CC0; full text from PubMed Central keeps each article's own license. Useful for Xolio's source discovery, but verify citations before relying on them.",
    verifiedTools: [
      'search_literature',
      'get_papers',
      'find_similar_papers',
      'explore_citation_network',
      'connect_papers',
      'query_citation_graph',
      'read_paper',
      'export_citations',
    ],
    sample: {
      tool: 'search_literature',
      arguments: { query: 'retrieval augmented generation', limit: 3 },
    },
    keywords: ['papers', 'research', 'literature', 'academic', 'citations', 'scholar', 'study'],
    askHint: 'Ask for papers, citations, or a literature search.',
    verifiedAt: PUBLIC_MCP_VERIFIED_AT,
  },
]

export const PUBLIC_MCP_CONNECTORS: readonly PublicMcpConnector[] = CONNECTORS

const BY_ID = new Map(CONNECTORS.map((connector) => [connector.id, connector]))

export function getPublicMcpConnector(id: string): PublicMcpConnector | undefined {
  return BY_ID.get(id)
}

export function isAllowedPublicMcpId(id: string): boolean {
  return BY_ID.has(id)
}

export function publicMcpProxyUrl(id: string): string {
  return `${PUBLIC_MCP_PROXY_PREFIX}/${encodeURIComponent(id)}`
}

/** Keep only real connector ids, de-duplicated and in catalog order. */
export function normalizePublicMcpIds(ids: readonly string[]): readonly string[] {
  const requested = new Set(ids)
  return CONNECTORS.filter((connector) => requested.has(connector.id)).map(
    (connector) => connector.id,
  )
}

/** Resolve selected connector ids to catalog entries in display order. */
export function publicMcpConnectorsForIds(ids: readonly string[]): readonly PublicMcpConnector[] {
  const requested = new Set(ids)
  return CONNECTORS.filter((connector) => requested.has(connector.id))
}
