import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LabApp } from "../lab/LabApp";
import type { AiConfig } from "../ai/types";
import { encryptVault, VAULT_STORAGE_KEY } from "../ai/vault";

vi.mock("../lab/SourcesPanel", () => ({ SourcesPanel: () => null }));
vi.mock("../lab/AskPanel", () => ({ AskPanel: () => null }));
vi.mock("../lab/BenchmarkPanel", () => ({ BenchmarkPanel: () => null }));

// pdf.js needs canvas APIs that jsdom does not provide; mock extraction at the module boundary.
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

configure({ asyncUtilTimeout: 15_000 });

const PASSWORD = "shared-vault-password";
const deepseekOnlyConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "sk-deepseek-secret",
  baseUrl: "",
  remember: true,
};

const originalSecureContext = Object.getOwnPropertyDescriptor(window, "isSecureContext");

beforeAll(() => {
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
});

afterAll(() => {
  if (originalSecureContext === undefined) {
    Reflect.deleteProperty(window, "isSecureContext");
  } else {
    Object.defineProperty(window, "isSecureContext", originalSecureContext);
  }
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

function openLabSettings(): void {
  render(<LabApp />);
  fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
}

function inputValue(label: string): string {
  return screen.getByLabelText<HTMLInputElement>(label).value;
}

describe("Lab Settings encrypted key vault", () => {
  it("unlocks the saved DeepSeek key and Meko key with the same password", async () => {
    window.localStorage.setItem(
      "reader-ai-config",
      JSON.stringify({
        providerId: "deepseek",
        model: "deepseek-flash",
        baseUrl: "",
        remember: true,
      }),
    );
    window.localStorage.setItem(
      VAULT_STORAGE_KEY,
      await encryptVault(deepseekOnlyConfig, PASSWORD, "mko_tkn_secret"),
    );

    openLabSettings();

    expect(screen.getByRole("heading", { name: /Encrypted key vault/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unlock saved keys" }));

    fireEvent.change(screen.getByLabelText("Vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("sk-deepseek-secret");
    });
    expect(inputValue("Meko API key (yours)")).toBe("mko_tkn_secret");

    const labKeyInput = screen.getByLabelText("Lab key override (optional)");
    const mekoKeyInput = screen.getByLabelText("Meko API key (yours)");
    expect(labKeyInput).toHaveAttribute("type", "password");
    expect(mekoKeyInput).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show Lab API key" }));
    fireEvent.click(screen.getByRole("button", { name: "Show Meko API key" }));
    expect(labKeyInput).toHaveAttribute("type", "text");
    expect(mekoKeyInput).toHaveAttribute("type", "text");

    expect(screen.getByText("Vault unlocked for this tab.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText(/Unlocked DeepSeek API key \+ Meko API key/)).toBeInTheDocument();
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toContain("sk-deepseek-secret");
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toContain("mko_tkn_secret");
    expect(window.localStorage.getItem("reader-ai-config")).not.toContain("sk-deepseek-secret");
  }, 30_000);

  it("creates a vault from Lab keys and restores both after a fresh tab session", async () => {
    const first = render(<LabApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));

    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "deepseek" } });
    fireEvent.change(screen.getByLabelText("Lab key override (optional)"), {
      target: { value: "sk-deepseek-created" },
    });
    fireEvent.change(screen.getByLabelText("Meko API key (yours)"), {
      target: { value: "mko_created" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save keys to vault" }));
    fireEvent.change(screen.getByLabelText("New vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.change(screen.getByLabelText("Confirm vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Encrypt & save keys" }));

    await waitFor(() => {
      expect(
        screen.getByText("Vault unlocked for this tab.", { exact: false }),
      ).toBeInTheDocument();
    });
    const envelope = window.localStorage.getItem(VAULT_STORAGE_KEY);
    expect(envelope).not.toBeNull();
    expect(envelope).not.toContain("sk-deepseek-created");
    expect(envelope).not.toContain("mko_created");

    first.unmount();
    // A new tab session has no tab keys, only the encrypted vault.
    window.sessionStorage.clear();

    openLabSettings();
    expect(screen.getByRole("button", { name: "Unlock saved keys" })).toBeInTheDocument();
    expect(inputValue("Lab key override (optional)")).toBe("");
    expect(inputValue("Meko API key (yours)")).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Unlock saved keys" }));
    fireEvent.change(screen.getByLabelText("Vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("sk-deepseek-created");
    });
    expect(inputValue("Meko API key (yours)")).toBe("mko_created");
  }, 30_000);

  it("adds the Meko key to an existing DeepSeek vault using the same password", async () => {
    window.localStorage.setItem(
      "reader-ai-config",
      JSON.stringify({
        providerId: "deepseek",
        model: "deepseek-flash",
        baseUrl: "",
        remember: true,
      }),
    );
    window.localStorage.setItem(
      VAULT_STORAGE_KEY,
      await encryptVault(deepseekOnlyConfig, PASSWORD),
    );

    const first = render(<LabApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Unlock saved keys" }));
    fireEvent.change(screen.getByLabelText("Vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("sk-deepseek-secret");
    });
    expect(inputValue("Meko API key (yours)")).toBe("");

    fireEvent.change(screen.getByLabelText("Meko API key (yours)"), {
      target: { value: "mko_added_later" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes to vault" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Saved DeepSeek API key \+ Meko API key in the encrypted vault/),
      ).toBeInTheDocument();
    });

    first.unmount();
    window.sessionStorage.clear();

    openLabSettings();
    fireEvent.click(screen.getByRole("button", { name: "Unlock saved keys" }));
    fireEvent.change(screen.getByLabelText("Vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("sk-deepseek-secret");
    });
    expect(inputValue("Meko API key (yours)")).toBe("mko_added_later");
  }, 30_000);

  it("locks the unlocked keys out of the tab without deleting the vault", async () => {
    window.localStorage.setItem(
      "reader-ai-config",
      JSON.stringify({
        providerId: "deepseek",
        model: "deepseek-flash",
        baseUrl: "",
        remember: true,
      }),
    );
    window.localStorage.setItem(
      VAULT_STORAGE_KEY,
      await encryptVault(deepseekOnlyConfig, PASSWORD, "mko_tkn_secret"),
    );

    openLabSettings();
    fireEvent.click(screen.getByRole("button", { name: "Unlock saved keys" }));
    fireEvent.change(screen.getByLabelText("Vault password"), {
      target: { value: PASSWORD },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("sk-deepseek-secret");
    });
    expect(inputValue("Meko API key (yours)")).toBe("mko_tkn_secret");

    fireEvent.click(screen.getByRole("button", { name: "Lock now" }));

    await waitFor(() => {
      expect(inputValue("Lab key override (optional)")).toBe("");
      expect(inputValue("Meko API key (yours)")).toBe("");
    });
    expect(screen.getByRole("button", { name: "Unlock saved keys" })).toBeInTheDocument();
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toContain("sk-deepseek-secret");
    expect(window.sessionStorage.getItem("xolio-lab-ai-keys") ?? "").not.toContain(
      "sk-deepseek-secret",
    );
    expect(window.sessionStorage.getItem("xolio-context-meko-key") ?? "").not.toContain(
      "mko_tkn_secret",
    );
  }, 30_000);
});
