import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    chats: [],
    activeChatId: null,
    contextChatIds: [],
    onToggleContextChat: vi.fn(),
    onClearContextChats: vi.fn(),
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

  it("shows selected clusters with a clear action and disabled controls while running", () => {
    const props = renderModal({ selectedClusterIds: ["cluster-1"], running: true });
    expect(screen.getByText(/1 selected · 2 files/)).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Use all active sources" });
    expect(clear).toBeDisabled();
    expect(screen.getByRole("button", { name: /3-agent review/i })).toBeDisabled();
    expect(props.onClearClusters).not.toHaveBeenCalled();
  });
});
