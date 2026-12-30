import { useCallback, useEffect, useState } from "react";
import { PROVIDERS, getPreset, resolveModelName } from "./providers";
import type { AiConfig, ProviderId } from "./types";
import {
  clearStoredVault,
  decryptVault,
  encryptVault,
  isVaultCryptoAvailable,
  readStoredVault,
  storeVault,
  type VaultPayload,
} from "./vault";

const STORAGE_KEY = "reader-ai-config";
const LEGACY_SESSION_KEY = "reader-ai-session-key";

/**
 * Non-secret provider/model preferences persist in localStorage. API keys are
 * memory-only unless the user explicitly saves them in the encrypted vault.
 */
function removeLegacyPlaintextKeyFields(record: Record<string, unknown>): void {
  try {
    const hasLegacyKey = typeof record["apiKey"] === "string" && record["apiKey"] !== "";
    if (hasLegacyKey) {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          providerId: record["providerId"],
          model: record["model"],
          baseUrl: record["baseUrl"],
          remember: record["remember"] === true,
        }),
      );
    }
    window.sessionStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Storage may be unavailable; the in-memory config still works.
  }
}

export function defaultConfig(): AiConfig {
  return {
    providerId: "openai",
    model: "",
    apiKey: "",
    baseUrl: "",
    remember: false,
  };
}

function isProviderId(value: string): value is ProviderId {
  return PROVIDERS.some((preset) => preset.id === value);
}

function parseStoredConfig(value: unknown): AiConfig | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const providerId = record["providerId"];
  if (typeof providerId !== "string" || !isProviderId(providerId)) {
    return null;
  }
  const model = record["model"];
  const baseUrl = record["baseUrl"];
  return {
    providerId,
    model: typeof model === "string" ? model : "",
    apiKey: "",
    baseUrl: typeof baseUrl === "string" ? baseUrl : "",
    remember: record["remember"] === true,
  };
}

export function loadStoredConfig(): AiConfig | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      window.sessionStorage.removeItem(LEGACY_SESSION_KEY);
      return null;
    }
    const parsedValue = JSON.parse(raw) as unknown;
    if (typeof parsedValue === "object" && parsedValue !== null) {
      removeLegacyPlaintextKeyFields(parsedValue as Record<string, unknown>);
    }
    return parseStoredConfig(parsedValue);
  } catch {
    return null;
  }
}

export function saveStoredConfig(config: AiConfig): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        providerId: config.providerId,
        model: config.model,
        baseUrl: config.baseUrl,
        remember: config.remember,
      }),
    );
  } catch {
    // storage can be unavailable; the config still works for this session
  }
}

export function validateConfig(config: AiConfig): string | null {
  const preset = getPreset(config.providerId);
  if (preset.requiresApiKey && config.apiKey.trim() === "") {
    return `Add an API key for ${preset.label}.`;
  }
  if (preset.requiresBaseUrl && config.baseUrl.trim() === "") {
    return `Add a base URL for ${preset.label}.`;
  }
  if (config.baseUrl.trim() !== "") {
    try {
      const url = new URL(config.baseUrl.trim());
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
        return "Use HTTPS for remote endpoints, or HTTP on localhost for a local model.";
      }
      if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
        return "Use a base URL without credentials, query parameters, or fragments. Enter your key in the API key field.";
      }
    } catch {
      return "Enter a valid absolute base URL.";
    }
  }
  if (resolveModelName(config) === "") {
    return "Enter a model name.";
  }
  return null;
}

export interface SaveVaultOptions {
  /** Provider config to encrypt instead of this hook's current config. */
  readonly config?: AiConfig;
  /** Optional Meko API key encrypted in the same vault under the same password. */
  readonly mekoApiKey?: string;
}

export interface AiConfigState {
  readonly config: AiConfig;
  readonly vaultStatus: "none" | "locked" | "unlocked";
  readonly vaultAvailable: boolean;
  readonly updateConfig: (patch: Partial<AiConfig>) => void;
  readonly resetConfig: () => void;
  readonly saveToVault: (passphrase: string, options?: SaveVaultOptions) => Promise<VaultPayload>;
  readonly unlockVault: (passphrase: string) => Promise<VaultPayload>;
  readonly lockVault: () => void;
  readonly forgetVault: () => void;
}

export function useAiConfig(): AiConfigState {
  const vaultAvailable = isVaultCryptoAvailable();
  const [initial] = useState(() => {
    try {
      // Legacy desktop versions stored the vault passphrase in plaintext; remove it.
      window.localStorage.removeItem("reader-ai-vault-auto");
    } catch {
      // Storage may be unavailable; nothing else needs the removed value.
    }
    const storedVault = readStoredVault();
    const storedConfig = loadStoredConfig() ?? defaultConfig();
    return {
      config: {
        ...storedConfig,
        apiKey: "",
        remember: storedVault !== null,
      },
      vaultStatus: storedVault === null ? ("none" as const) : ("locked" as const),
    };
  });
  const [config, setConfig] = useState<AiConfig>(initial.config);
  const [vaultStatus, setVaultStatus] = useState<"none" | "locked" | "unlocked">(
    initial.vaultStatus,
  );

  useEffect(() => {
    saveStoredConfig(config);
  }, [config]);

  const updateConfig = useCallback((patch: Partial<AiConfig>) => {
    setConfig((current) => {
      const providerChanged =
        patch.providerId !== undefined && patch.providerId !== current.providerId;
      // Switching providers resets provider-specific fields (model/base URL)
      // but the API key the reader already entered is always preserved, so
      // connecting to a provider never forces them to paste the key again.
      if (providerChanged) {
        return { ...current, model: "", baseUrl: "", ...patch };
      }
      return { ...current, ...patch };
    });
  }, []);

  const resetConfig = useCallback(() => {
    clearStoredVault();
    setVaultStatus("none");
    setConfig({ providerId: "openai", model: "", apiKey: "", baseUrl: "", remember: false });
  }, []);

  const saveToVault = useCallback(
    async (passphrase: string, options?: SaveVaultOptions): Promise<VaultPayload> => {
      const target = options?.config ?? config;
      const mekoApiKey = options?.mekoApiKey ?? "";
      const envelope = await encryptVault(target, passphrase, mekoApiKey);
      storeVault(envelope);
      const matches = target.providerId === config.providerId && target.baseUrl === config.baseUrl;
      const targetKey = target.apiKey.trim();
      setConfig((current) => ({
        ...current,
        apiKey: matches && targetKey !== "" ? targetKey : current.apiKey,
        remember: true,
      }));
      setVaultStatus("unlocked");
      return {
        apiKey: targetKey,
        providerId: target.providerId,
        baseUrl: target.baseUrl,
        mekoApiKey: mekoApiKey.trim(),
      };
    },
    [config],
  );

  const unlockVault = useCallback(async (passphrase: string): Promise<VaultPayload> => {
    const envelope = readStoredVault();
    if (envelope === null) throw new Error("No encrypted vault was found on this device.");
    const payload = await decryptVault(envelope, passphrase);
    if (payload.apiKey.trim() !== "") {
      // Apply the saved provider identity with its key so unlocking works even
      // if the current provider settings changed while the vault was locked.
      setConfig((current) => {
        const providerChanged = payload.providerId !== current.providerId;
        return {
          ...current,
          providerId: payload.providerId,
          model: providerChanged ? "" : current.model,
          baseUrl: payload.baseUrl,
          apiKey: payload.apiKey,
          remember: true,
        };
      });
    }
    setVaultStatus("unlocked");
    return payload;
  }, []);

  const lockVault = useCallback(() => {
    setConfig((current) => ({ ...current, apiKey: "", remember: true }));
    setVaultStatus("locked");
  }, []);

  const forgetVault = useCallback(() => {
    clearStoredVault();
    setConfig((current) => ({ ...current, apiKey: "", remember: false }));
    setVaultStatus("none");
  }, []);

  return {
    config,
    vaultStatus,
    vaultAvailable,
    updateConfig,
    resetConfig,
    saveToVault,
    unlockVault,
    lockVault,
    forgetVault,
  };
}
