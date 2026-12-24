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
  readonly keysByProvider: Readonly<Partial<Record<ProviderId, string>>>;
  readonly preferencesByProvider: Readonly<Partial<Record<ProviderId, LabProviderPreferences>>>;
}

const STORAGE_KEY = "xolio-lab-ai-memory";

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

function normalizePreferences(
  value: unknown,
): Partial<Record<ProviderId, LabProviderPreferences>> {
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

function readStored(): Record<string, unknown> {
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

export function loadLabAiMemory(): LabAiMemory {
  const raw = readStored();
  return {
    providerId: isProviderId(raw["providerId"]) ? raw["providerId"] : null,
    model: typeof raw["model"] === "string" ? raw["model"] : "",
    baseUrl: typeof raw["baseUrl"] === "string" ? raw["baseUrl"] : "",
    keysByProvider: normalizeKeys(raw["keysByProvider"]),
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
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Keep the in-memory value for this session if storage is unavailable.
  }
  return next;
}

export function rememberLabAiKey(providerId: ProviderId, apiKey: string): LabAiMemory {
  const current = loadLabAiMemory();
  const trimmed = apiKey.trim();
  const keys = { ...current.keysByProvider };
  if (trimmed === "") Reflect.deleteProperty(keys, providerId);
  else keys[providerId] = trimmed;
  return saveLabAiMemory({ keysByProvider: keys });
}
