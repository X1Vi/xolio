import { act, renderHook } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { useAiConfig } from "../ai/settings";
import type { AiConfig } from "../ai/types";
import { VAULT_STORAGE_KEY, type VaultPayload } from "../ai/vault";

const PASSWORD = "shared-vault-password";
const deepseekConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "sk-deepseek-secret",
  baseUrl: "",
  remember: false,
};
const deepseekMekoPayload = {
  apiKey: "sk-deepseek-secret",
  providerId: "deepseek",
  baseUrl: "",
  mekoApiKey: "mko_tkn_secret",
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

describe("useAiConfig vault with Lab keys", () => {
  it("saves a provider key and Meko key together and unlocks both from a fresh session", async () => {
    const first = renderHook(() => useAiConfig());
    act(() => {
      first.result.current.updateConfig({ providerId: "deepseek", model: "deepseek-flash" });
    });
    expect(first.result.current.vaultStatus).toBe("none");

    let saved: VaultPayload | null = null;
    await act(async () => {
      saved = await first.result.current.saveToVault(PASSWORD, {
        config: deepseekConfig,
        mekoApiKey: "mko_tkn_secret",
      });
    });
    expect(saved).toEqual(deepseekMekoPayload);
    expect(first.result.current.vaultStatus).toBe("unlocked");
    expect(first.result.current.config.apiKey).toBe("sk-deepseek-secret");
    expect(window.localStorage.getItem("reader-ai-config") ?? "").not.toContain(
      "sk-deepseek-secret",
    );

    const envelope = window.localStorage.getItem(VAULT_STORAGE_KEY);
    expect(envelope).not.toBeNull();
    expect(envelope).not.toContain("sk-deepseek-secret");
    expect(envelope).not.toContain("mko_tkn_secret");
    first.unmount();

    const second = renderHook(() => useAiConfig());
    expect(second.result.current.vaultStatus).toBe("locked");
    expect(second.result.current.config.apiKey).toBe("");

    let unlocked: VaultPayload | null = null;
    await act(async () => {
      unlocked = await second.result.current.unlockVault(PASSWORD);
    });
    expect(unlocked).toEqual(deepseekMekoPayload);
    expect(second.result.current.vaultStatus).toBe("unlocked");
    expect(second.result.current.config.apiKey).toBe("sk-deepseek-secret");
  }, 30_000);

  it("applies the vault's provider settings when unlocking for another provider", async () => {
    const first = renderHook(() => useAiConfig());
    await act(async () => {
      await first.result.current.saveToVault(PASSWORD, {
        config: deepseekConfig,
        mekoApiKey: "mko_tkn_secret",
      });
    });
    expect(first.result.current.config.providerId).toBe("openai");
    first.unmount();

    const second = renderHook(() => useAiConfig());
    expect(second.result.current.vaultStatus).toBe("locked");
    expect(second.result.current.config.providerId).toBe("openai");

    let unlocked: VaultPayload | null = null;
    await act(async () => {
      unlocked = await second.result.current.unlockVault(PASSWORD);
    });
    expect(unlocked).toEqual(deepseekMekoPayload);
    expect(second.result.current.vaultStatus).toBe("unlocked");
    expect(second.result.current.config.providerId).toBe("deepseek");
    expect(second.result.current.config.model).toBe("");
    expect(second.result.current.config.baseUrl).toBe("");
    expect(second.result.current.config.apiKey).toBe("sk-deepseek-secret");
  }, 30_000);

  it("locks and forgets the vault", async () => {
    const hook = renderHook(() => useAiConfig());
    await act(async () => {
      await hook.result.current.saveToVault(PASSWORD, {
        config: deepseekConfig,
        mekoApiKey: "mko_tkn_secret",
      });
    });

    act(() => {
      hook.result.current.lockVault();
    });
    expect(hook.result.current.vaultStatus).toBe("locked");
    expect(hook.result.current.config.apiKey).toBe("");
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).not.toBeNull();

    act(() => {
      hook.result.current.forgetVault();
    });
    expect(hook.result.current.vaultStatus).toBe("none");
    expect(window.localStorage.getItem(VAULT_STORAGE_KEY)).toBeNull();
  }, 30_000);
});
