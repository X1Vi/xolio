import { PROVIDERS } from "../ai/providers";
import type { ProviderId } from "../ai/types";

export interface LabProviderPreferences {
  readonly model: string;
  readonly baseUrl: string;
}

export interface LabAiMemory {
  readonly providerId: ProviderId | null;
  readonly model: string;
  readonly baseUrl: string;
  /** Lab override keys. Session-only; never written to localStorage. */
  readonly keysByProvider: Readonly<Partial<Record<ProviderId, string>>>;
  readonly preferencesByProvider: Readonly<Partial<Record<ProviderId, LabProviderPreferences>>>;
}

const STORAGE_KEY = "xolio-lab-ai-memory";
const SESSION_KEYS_KEY = "xolio-lab-ai-keys";
const LEGACY_OVERRIDE_KEY = "xolio-lab-ai-key";
const LEGACY_OVERRIDE_ENABLED_KEY = "xolio-lab-ai-key-enabled";

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDERS.some((provider) => provider.id === value);
}

function normalizeKeys(value: unknown): Partial<Record<ProviderId, string>> {
  if (typeof value !== "object" || value === null) return {};
  const source = value as Record<string, unknown>;
  const keys: Partial<Record<ProviderId, string>> = {};
  for (const provider of PROVIDERS) {
    const key = source[provider.id];
    if (typeof key === "string" && key.trim() !== "") keys[provider.id] = key;
  }
  return keys;
}

function normalizePreferences(value: unknown): Partial<Record<ProviderId, LabProviderPreferences>> {
  if (typeof value !== "object" || value === null) return {};
  const source = value as Record<string, unknown>;
  const preferences: Partial<Record<ProviderId, LabProviderPreferences>> = {};
  for (const provider of PROVIDERS) {
    const entry = source[provider.id];
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    preferences[provider.id] = {
      model: typeof record["model"] === "string" ? record["model"] : "",
      baseUrl: typeof record["baseUrl"] === "string" ? record["baseUrl"] : "",
    };
  }
  return preferences;
}

function readStoredPreferences(): Record<string, unknown> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function readSessionKeys(): Partial<Record<ProviderId, string>> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.sessionStorage.getItem(SESSION_KEYS_KEY);
    if (raw === null) return {};
    return normalizeKeys(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

function writeSessionKeys(keys: Partial<Record<ProviderId, string>>): void {
  try {
    if (typeof window === "undefined") return;
    if (Object.keys(keys).length === 0) {
      window.sessionStorage.removeItem(SESSION_KEYS_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_KEYS_KEY, JSON.stringify(keys));
    }
  } catch {
    // Keys stay available in memory for this page session when storage is unavailable.
  }
}

function writePreferences(
  memory: Pick<LabAiMemory, "providerId" | "model" | "baseUrl" | "preferencesByProvider">,
): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        providerId: memory.providerId,
        model: memory.model,
        baseUrl: memory.baseUrl,
        preferencesByProvider: memory.preferencesByProvider,
      }),
    );
  } catch {
    // Preferences remain usable in memory for this page session.
  }
}

/** Remove deprecated plaintext key locations from localStorage. */
function clearLegacyKeyStorage(raw: Record<string, unknown>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(LEGACY_OVERRIDE_KEY);
    window.localStorage.removeItem(LEGACY_OVERRIDE_ENABLED_KEY);
    if (raw["keysByProvider"] !== undefined) {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          providerId: raw["providerId"],
          model: raw["model"],
          baseUrl: raw["baseUrl"],
          preferencesByProvider: raw["preferencesByProvider"] ?? {},
        }),
      );
    }
  } catch {
    // Ignore storage failures; read paths still return sanitized data.
  }
}

export function loadLabAiMemory(): LabAiMemory {
  const raw = readStoredPreferences();
  const legacyKeys = normalizeKeys(raw["keysByProvider"]);
  clearLegacyKeyStorage(raw);
  let keysByProvider = readSessionKeys();
  if (Object.keys(keysByProvider).length === 0 && Object.keys(legacyKeys).length > 0) {
    keysByProvider = legacyKeys;
    writeSessionKeys(keysByProvider);
  }
  return {
    providerId: isProviderId(raw["providerId"]) ? raw["providerId"] : null,
    model: typeof raw["model"] === "string" ? raw["model"] : "",
    baseUrl: typeof raw["baseUrl"] === "string" ? raw["baseUrl"] : "",
    keysByProvider,
    preferencesByProvider: normalizePreferences(raw["preferencesByProvider"]),
  };
}

export function saveLabAiMemory(patch: Partial<LabAiMemory>): LabAiMemory {
  const current = loadLabAiMemory();
  const next: LabAiMemory = {
    providerId: patch.providerId ?? current.providerId,
    model: patch.model ?? current.model,
    baseUrl: patch.baseUrl ?? current.baseUrl,
    keysByProvider: patch.keysByProvider ?? current.keysByProvider,
    preferencesByProvider: patch.preferencesByProvider ?? current.preferencesByProvider,
  };
  writePreferences(next);
  if (patch.keysByProvider !== undefined) writeSessionKeys(next.keysByProvider);
  return next;
}

/** Clear Lab provider preferences and tab-session keys so Lab falls back to Reader settings. */
export function clearLabAiMemory(): LabAiMemory {
  const cleared: LabAiMemory = {
    providerId: null,
    model: "",
    baseUrl: "",
    keysByProvider: {},
    preferencesByProvider: {},
  };
  writePreferences(cleared);
  writeSessionKeys(cleared.keysByProvider);
  return cleared;
}

export function rememberLabAiKey(providerId: ProviderId, apiKey: string): LabAiMemory {
  const current = loadLabAiMemory();
  const trimmed = apiKey.trim();
  const keys = { ...current.keysByProvider };
  if (trimmed === "") Reflect.deleteProperty(keys, providerId);
  else keys[providerId] = trimmed;
  return saveLabAiMemory({ keysByProvider: keys });
}
