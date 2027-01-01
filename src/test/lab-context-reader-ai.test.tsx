import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Ref } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiConfigState } from "../ai/settings";
import { useAiQuery } from "../ai/useAiQuery";
import { ContextReader } from "../lab/ContextReader";
import { DEFAULT_DISPLAY_SETTINGS } from "../lib/display";
import type { ReaderHandle, SelectionInfo } from "../lib/marks";

const ask = vi.fn(() => Promise.resolve());

vi.mock("../ai/useAiQuery", () => ({ useAiQuery: vi.fn() }));

interface MockMarkdownReaderProps {
  readonly book: { readonly name: string; readonly text: string };
  readonly onSelectionChange: (selection: SelectionInfo) => void;
  readonly ref?: Ref<ReaderHandle> | undefined;
}

vi.mock("../components/MarkdownReader", async () => {
  const React = await import("react");
  return {
    MarkdownReader: function MockMarkdownReader(props: MockMarkdownReaderProps) {
      React.useImperativeHandle(props.ref, () => ({
        getLocation: () => null,
        getAiContext: () => Promise.resolve(null),
        openSearch: () => undefined,
      }));
      return React.createElement(
        "div",
        { "data-testid": "markdown-reader" },
        React.createElement(
          "button",
          {
            type: "button",
            onClick: () => {
              props.onSelectionChange({
                text: "Selected passage",
                prefix: "",
                suffix: "",
                location: { kind: "markdown", page: 0, label: "Reading position" },
              });
            },
          },
          "Select passage",
        ),
      );
    },
  };
});

function makeAiConfig(): AiConfigState {
  return {
    config: {
      providerId: "openai",
      model: "gpt-4o-mini",
      apiKey: "test-key",
      baseUrl: "",
      remember: false,
    },
    vaultStatus: "none",
    vaultAvailable: false,
    updateConfig: vi.fn(),
    resetConfig: vi.fn(),
    saveToVault: vi.fn(),
    unlockVault: vi.fn(),
    lockVault: vi.fn(),
    forgetVault: vi.fn(),
  } as unknown as AiConfigState;
}

function renderReader(aiConfig: AiConfigState = makeAiConfig()) {
  return render(
    <ContextReader
      doc={{ id: "doc-1", name: "Answer.md", text: "# Answer", addedAt: 1 }}
      ai={aiConfig}
      theme="light"
      toggleTheme={vi.fn()}
      settings={DEFAULT_DISPLAY_SETTINGS}
      updateSettings={vi.fn()}
      resetSettings={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  ask.mockClear();
  vi.mocked(useAiQuery).mockReturnValue({
    answer: "",
    status: "idle",
    error: null,
    ask,
    stop: vi.fn(),
    clear: vi.fn(),
  });
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("Ask AI in the Lab full-view reader", () => {
  it("toggles the same Ask AI side panel from the full-view header", () => {
    renderReader();

    const toggle = screen.getByRole("button", { name: "Ask AI" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);

    const panel = screen.getByRole("complementary", { name: "Ask AI" });
    expect(panel).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Select a passage in the book to ask about it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simplify" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Close AI panel" }));
    expect(screen.queryByRole("complementary", { name: "Ask AI" })).not.toBeInTheDocument();
  });

  it("passes full-view text selections and the Lab AI config into the panel", () => {
    renderReader();

    fireEvent.click(screen.getByRole("button", { name: "Select passage" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask AI" }));

    const panel = screen.getByRole("complementary", { name: "Ask AI" });
    expect(panel).toHaveTextContent("Selected passage");
    expect(panel).toHaveTextContent("16 characters selected.");
    expect(panel).toHaveTextContent("OpenAI · gpt-4o-mini");
    expect(screen.getByRole("button", { name: "Simplify" })).toBeEnabled();
  });
});
