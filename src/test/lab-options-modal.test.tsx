import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Cluster } from "../context/types";
import { AskOptionsModal } from "../lab/AskOptionsModal";

const cluster: Cluster = {
  id: "cluster-1",
  name: "Strategy",
  description: "Answer through the lens of planning",
  sourceIds: ["doc-1", "doc-2"],
  createdAt: 1,
  updatedAt: 1,
};

function renderModal(overrides: Partial<Parameters<typeof AskOptionsModal>[0]> = {}) {
  const props: Parameters<typeof AskOptionsModal>[0] = {
    mode: "tutor",
    onModeChange: vi.fn(),
    engineKind: "native",
    onEngineChange: vi.fn(),
    webSearch: false,
    onWebSearchChange: vi.fn(),
    webSearchAvailable: true,
    clusters: [cluster],
    selectedClusterIds: [],
    onToggleCluster: vi.fn(),
    onClearClusters: vi.fn(),
    mcpConnectorIds: [],
    onToggleMcpConnector: vi.fn(),
    onClearMcpConnectors: vi.fn(),
    chats: [],
    activeChatId: null,
    contextChatIds: [],
    onToggleContextChat: vi.fn(),
    onClearContextChats: vi.fn(),
    contextClusterIds: null,
    autoContextChatIds: [],
    onFollowFocusClustersForContext: vi.fn(),
    onChooseContextClusters: vi.fn(),
    onToggleContextCluster: vi.fn(),
    onClearContextClusters: vi.fn(),
    running: false,
    onClose: vi.fn(),
    ...overrides,
  };
  render(<AskOptionsModal {...props} />);
  return props;
}

afterEach(() => {
  cleanup();
});

describe("AskOptionsModal", () => {
  it("contains mode, engine, web search, clusters, and previous chat context in one dialog", () => {
    renderModal();
    expect(screen.getByRole("dialog", { name: "Options" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Answer mode" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Deep research/i })).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Clusters to include in retrieval" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Strategy")).toBeInTheDocument();
    expect(screen.getByText(/Answer through the lens of planning/)).toBeInTheDocument();
    expect(screen.getByText(/Previous chat context/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Public MCP connectors" })).toBeInTheDocument();
  });

  it("reports mode, cluster, web-search, and close actions", () => {
    const props = renderModal();
    fireEvent.click(screen.getByRole("button", { name: /3-agent review/i }));
    expect(props.onModeChange).toHaveBeenCalledWith("team");

    fireEvent.click(screen.getByRole("button", { name: /Strategy/i }));
    expect(props.onToggleCluster).toHaveBeenCalledWith("cluster-1");

    fireEvent.click(screen.getByRole("checkbox", { name: /Search the web/i }));
    expect(props.onWebSearchChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("toggles public MCP connectors from Options", () => {
    const props = renderModal();
    const mcpRegion = screen.getByRole("region", { name: "Public MCP connectors" });
    expect(within(mcpRegion).getByText("Off · free · no auth")).toBeInTheDocument();
    fireEvent.click(within(mcpRegion).getByRole("button", { name: /DeepWiki/ }));
    expect(props.onToggleMcpConnector).toHaveBeenCalledWith("deepwiki");
    fireEvent.click(within(mcpRegion).getByRole("button", { name: /Context7/ }));
    expect(props.onToggleMcpConnector).toHaveBeenCalledWith("context7");
    expect(
      within(within(mcpRegion).getByRole("button", { name: /DeepWiki/ })).getByText(
        /Include a public owner\/repo/,
      ),
    ).toBeInTheDocument();
    expect(
      within(within(mcpRegion).getByRole("button", { name: /Context7/ })).getByText(
        /Ask about a library or framework/,
      ),
    ).toBeInTheDocument();
  });

  it("shows selected MCP connectors as active, counts them in the summary, and clears them", () => {
    const props = renderModal({ mcpConnectorIds: ["deepwiki", "context7"] });
    const mcpRegion = screen.getByRole("region", { name: "Public MCP connectors" });
    expect(within(mcpRegion).getByText("2 selected · free · no auth")).toBeInTheDocument();
    expect(within(mcpRegion).getByRole("button", { name: /DeepWiki/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(mcpRegion).getByRole("button", { name: /Context7/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(mcpRegion).getByRole("button", { name: /GitMCP/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByText(/2 MCPs/)).toBeInTheDocument();
    fireEvent.click(within(mcpRegion).getByRole("button", { name: "Turn off all MCPs" }));
    expect(props.onClearMcpConnectors).toHaveBeenCalledTimes(1);
  });

  it("shows selected clusters with a clear action and disabled controls while running", () => {
    const props = renderModal({ selectedClusterIds: ["cluster-1"], running: true });
    expect(screen.getByText(/1 selected · 2 files/)).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Use all active sources" });
    expect(clear).toBeDisabled();
    expect(screen.getByRole("button", { name: /3-agent review/i })).toBeDisabled();
    expect(props.onClearClusters).not.toHaveBeenCalled();
  });

  it("lets the user choose different clusters for chat context", () => {
    const otherCluster: Cluster = {
      id: "cluster-2",
      name: "Finance",
      description: "Money lens",
      sourceIds: ["doc-3"],
      createdAt: 2,
      updatedAt: 2,
    };
    const props = renderModal({
      clusters: [cluster, otherCluster],
      selectedClusterIds: ["cluster-1"],
      contextClusterIds: ["cluster-2"],
      autoContextChatIds: ["chat-1"],
      chats: [
        {
          id: "chat-1",
          createdAt: 1,
          sessionId: "session-1",
          mode: "tutor",
          useMemory: false,
          question: "What is cash flow?",
          answer: "Cash flow is money moving.",
          evidence: "",
          passages: [],
          steps: [],
          totals: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            costUsd: null,
            latencyMs: 0,
            remoteCalls: 0,
          },
          engine: "native",
          clusterIds: ["cluster-2"],
        },
      ],
    });
    expect(screen.getByText("Custom: Finance")).toBeInTheDocument();
    const contextGroup = screen.getByRole("group", { name: "Clusters to use for chat context" });
    expect(contextGroup).toBeInTheDocument();
    expect(screen.getByText(/Automatically holds the last 5 chats from/)).toBeInTheDocument();
    const autoCheckbox = screen.getByRole("checkbox", { name: /What is cash flow\?/ });
    expect(autoCheckbox).toBeChecked();
    expect(autoCheckbox).toBeDisabled();
    expect(screen.getByText(/auto context \(same clusters\)/)).toBeInTheDocument();

    fireEvent.click(within(contextGroup).getByRole("button", { name: /Strategy/ }));
    expect(props.onToggleContextCluster).toHaveBeenCalledWith("cluster-1");
    fireEvent.click(screen.getByRole("checkbox", { name: /Use the same clusters as focus clusters/ }));
    expect(props.onFollowFocusClustersForContext).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Turn off cluster context" }));
    expect(props.onClearContextClusters).toHaveBeenCalled();
  });

  it("shows a custom hold limit and reports when Hold context is off", () => {
    renderModal({
      selectedClusterIds: ["cluster-1"],
      clusterContextLimit: 20,
      holdClusterContext: true,
    });
    expect(
      screen.getByText(/Automatically holds the last 20 chats from Strategy/),
    ).toBeInTheDocument();
    cleanup();
    renderModal({
      selectedClusterIds: ["cluster-1"],
      autoContextChatIds: [],
      holdClusterContext: false,
    });
    expect(
      screen.getByText(/Hold context is off\. Turn it on next to the question box/),
    ).toBeInTheDocument();
  });

  it("follows focus clusters for context by default", () => {
    const props = renderModal({ selectedClusterIds: ["cluster-1"] });
    expect(screen.getByText("Same as focus: Strategy")).toBeInTheDocument();
    expect(
      screen.getByText(/Automatically holds the last 5 chats from Strategy/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /Use the same clusters as focus clusters/ }));
    expect(props.onChooseContextClusters).toHaveBeenCalled();
  });
});
