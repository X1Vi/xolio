import type { AgentMode } from "../context/agents";
import { normalizePublicMcpIds } from "../context/mcp/catalog";
import type { EngineKind } from "../context/types";
import {
  DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
  clampClusterContextLimit,
} from "./chatContext";

export type LabTabId = "sources" | "ask" | "atlas" | "eval" | "settings";

export interface LabUiState {
  readonly lastChatId: string | null;
  readonly mode: AgentMode;
  readonly engineOverride: EngineKind | null;
  readonly useMemory: boolean;
  readonly sessionId: string;
  readonly lastTab: LabTabId;
  /** Selected concept clusters for the next/current question. */
  readonly clusterIds: readonly string[];
  /** Previous saved chats to include as context for future questions. */
  readonly contextChatIds: readonly string[];
  /**
   * Clusters whose recent chats are remembered as context automatically.
   * `null` follows `clusterIds` (the retrieval focus clusters); an array
   * (including an empty one) overrides it.
   */
  readonly contextClusterIds: readonly string[] | null;
  /** Whether recent chats from the same cluster are held as context automatically. */
  readonly holdClusterContext: boolean;
  /** How many recent same-cluster chats are held as context (1-20). */
  readonly clusterContextLimit: number;
  /** Whether new questions should use the provider's online search tool. */
  readonly webSearch: boolean;
  /** Public MCP connector ids selected for the next/current question. */
  readonly mcpConnectorIds: readonly string[];
}

const STORAGE_KEY = "xolio-lab-ui";
const LEGACY_SESSION_KEY = "xolio-lab-session";
/**
 * v2 changed the default answer mode from the 3-agent team to the single direct
 * answer, and disabled shared agent memory in interactive chats. Stored v1
 * choices are migrated once so existing users get the fixed defaults.
 */
const STATE_VERSION = 2;

function isAgentMode(value: unknown): value is AgentMode {
  return (
    value === "team" ||
    value === "tutor" ||
    value === "researcher" ||
    value === "examiner" ||
    value === "deep"
  );
}

function isEngineKind(value: unknown): value is EngineKind {
  return value === "native" || value === "meko";
}

function isLabTab(value: unknown): value is LabTabId {
  return (
    value === "sources" ||
    value === "ask" ||
    value === "atlas" ||
    value === "eval" ||
    value === "settings"
  );
}

function readStored(): Record<string, unknown> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function createSessionId(): string {
  return `lab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadLabUiState(): LabUiState {
  const raw = readStored();
  const currentVersion =
    typeof raw["version"] === "number" ? raw["version"] : 1;
  const migrated = currentVersion >= STATE_VERSION;
  let sessionId =
    typeof raw["sessionId"] === "string" ? raw["sessionId"].trim() : "";
  if (sessionId === "") {
    try {
      if (typeof window !== "undefined") {
        sessionId =
          window.sessionStorage.getItem(LEGACY_SESSION_KEY)?.trim() ?? "";
      }
    } catch {
      sessionId = "";
    }
  }
  if (sessionId === "") sessionId = createSessionId();
  return {
    lastChatId:
      typeof raw["lastChatId"] === "string" && raw["lastChatId"] !== ""
        ? raw["lastChatId"]
        : null,
    mode: migrated && isAgentMode(raw["mode"]) ? raw["mode"] : "tutor",
    engineOverride: isEngineKind(raw["engineOverride"])
      ? raw["engineOverride"]
      : null,
    useMemory: migrated ? raw["useMemory"] === true : false,
    sessionId,
    lastTab: isLabTab(raw["lastTab"]) ? raw["lastTab"] : "sources",
    clusterIds: Array.isArray(raw["clusterIds"])
      ? raw["clusterIds"].filter((id): id is string => typeof id === "string")
      : [],
    contextChatIds: Array.isArray(raw["contextChatIds"])
      ? raw["contextChatIds"].filter(
          (id): id is string => typeof id === "string",
        )
      : [],
    contextClusterIds: Array.isArray(raw["contextClusterIds"])
      ? raw["contextClusterIds"].filter(
          (id): id is string => typeof id === "string",
        )
      : null,
    holdClusterContext: raw["holdClusterContext"] !== false,
    clusterContextLimit:
      typeof raw["clusterContextLimit"] === "number"
        ? clampClusterContextLimit(raw["clusterContextLimit"])
        : DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
    webSearch: raw["webSearch"] === true,
    mcpConnectorIds: Array.isArray(raw["mcpConnectorIds"])
      ? normalizePublicMcpIds(
          raw["mcpConnectorIds"].filter((id): id is string => typeof id === "string"),
        )
      : [],
  };
}

export function saveLabUiState(patch: Partial<LabUiState>): LabUiState {
  const merged = { ...loadLabUiState(), ...patch };
  const next: LabUiState = {
    ...merged,
    clusterContextLimit: clampClusterContextLimit(merged.clusterContextLimit),
  };
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...next, version: STATE_VERSION }),
      );
    }
  } catch {
    // The current page session still keeps the new values in memory.
  }
  return next;
}
