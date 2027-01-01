import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiConfigState } from "../ai/settings";
import type { ContextDoc } from "../context/types";
import { saveLabAiMemory } from "../lab/labAiMemory";
import { LabApp } from "../lab/LabApp";

vi.mock("../lab/SourcesPanel", () => ({
  SourcesPanel: (props: { readonly onReadDoc: (doc: ContextDoc) => void }) => (
    <button
      type="button"
      onClick={() => {
        props.onReadDoc({ id: "doc-1", name: "Source.md", text: "# Source", addedAt: 1 });
      }}
    >
      Open source
    </button>
  ),
}));
vi.mock("../lab/AskPanel", () => ({ AskPanel: () => null }));
vi.mock("../lab/BenchmarkPanel", () => ({ BenchmarkPanel: () => null }));
vi.mock("../lab/SettingsPanel", () => ({ SettingsPanel: () => null }));

vi.mock("../context/extract", () => ({
  sha256Hex: vi.fn().mockResolvedValue("hash"),
  titleFromFileName: (name: string) => name,
  buildIndexFromMarkdownText: vi.fn(),
  extractEpubText: vi.fn(),
  buildIndexFromPdfDoc: vi.fn(),
  buildIndexFromBook: vi.fn(),
  buildIndexFromDoc: vi.fn(),
  describeRef: vi.fn(),
}));

vi.mock("../context/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/store")>();
  return {
    ...actual,
    listIndexSummaries: vi.fn().mockResolvedValue([]),
    listClusters: vi.fn().mockResolvedValue([]),
    listLocalChats: vi.fn().mockResolvedValue([]),
    replaceLocalChats: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("../components/MarkdownReader", async () => {
  const React = await import("react");
  return {
    MarkdownReader: () => React.createElement("div", { "data-testid": "markdown-reader" }),
  };
});

vi.mock("../components/AiPanel", () => ({
  AiPanelView: (props: { readonly ai: AiConfigState; readonly onClose: () => void }) => (
    <aside aria-label="Ask AI">
      <span data-testid="ai-config">
        {`${props.ai.config.providerId}|${props.ai.config.model}|${props.ai.config.apiKey}`}
      </span>
      <button
        type="button"
        onClick={() => {
          props.ai.updateConfig({ apiKey: "sk-lab-typed-key" });
        }}
      >
        Type lab key
      </button>
      <button type="button" onClick={props.onClose}>
        Close AI panel
      </button>
    </aside>
  ),
}));

async function openFullViewAskAi(): Promise<void> {
  render(<LabApp />);
  fireEvent.click(screen.getByRole("button", { name: "Open source" }));
  fireEvent.click(screen.getByRole("button", { name: "Ask AI" }));
  await screen.findByRole("complementary", { name: "Ask AI" });
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("Lab full-view Ask AI wiring", () => {
  it("passes the Lab provider, model, and tab key to the Ask AI panel", async () => {
    saveLabAiMemory({ providerId: "deepseek", model: "deepseek-flash", baseUrl: "" });
    window.sessionStorage.setItem(
      "xolio-lab-ai-keys",
      JSON.stringify({ deepseek: "sk-lab-session-key" }),
    );

    await openFullViewAskAi();
    expect(screen.getByTestId("ai-config")).toHaveTextContent(
      "deepseek|deepseek-flash|sk-lab-session-key",
    );
  });

  it("saves keys edited in the Ask AI settings into the Lab session key", async () => {
    await openFullViewAskAi();
    fireEvent.click(screen.getByRole("button", { name: "Type lab key" }));

    await waitFor(() => {
      expect(screen.getByTestId("ai-config")).toHaveTextContent("|sk-lab-typed-key");
    });
    expect(window.sessionStorage.getItem("xolio-lab-ai-keys")).toContain("sk-lab-typed-key");
  });
});
