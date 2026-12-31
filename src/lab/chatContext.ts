import type { ChatRecord } from "../context/desktopStore";
import type { ChatTurn } from "../context/types";

/** Turn a saved Q&A pair into conversation turns for the model. */
export function chatToTurns(chat: ChatRecord): readonly ChatTurn[] {
  return [
    { role: "user", content: chat.question },
    { role: "assistant", content: chat.answer },
  ];
}

/** Reconstruct the follow-up thread stored on a saved chat (oldest first). */
export function historyFromChat(chat: ChatRecord): readonly ChatTurn[] {
  const prior = chat.history ?? [];
  return [...prior, ...chatToTurns(chat)].slice(-6);
}

export interface BuildRunHistoryInput {
  /** Saved chats the user explicitly selected as extra context. */
  readonly contextChats: readonly ChatRecord[];
  /** Earlier turns from the currently open thread. */
  readonly threadHistory: readonly ChatTurn[];
}

/**
 * Build the conversation history sent to the agents for one question:
 * selected previous chats first (oldest first), then the open thread.
 * Exact duplicate turns are dropped so a chat selected while it is also the
 * active thread is not repeated.
 */
export function buildRunHistory(
  input: BuildRunHistoryInput,
): readonly ChatTurn[] {
  const seen = new Set<string>();
  const turns: ChatTurn[] = [];
  const push = (turn: ChatTurn): void => {
    const content = turn.content.trim();
    if (content === "") return;
    const key = `${turn.role}\u0000${content}`;
    if (seen.has(key)) return;
    seen.add(key);
    turns.push({ role: turn.role, content });
  };
  const orderedChats = [...input.contextChats].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  for (const chat of orderedChats) {
    for (const turn of chatToTurns(chat)) push(turn);
  }
  for (const turn of input.threadHistory) push(turn);
  return turns;
}

/** Keep only ids that still exist in the saved chat list. */
export function existingContextChatIds(
  ids: readonly string[],
  chats: readonly ChatRecord[],
): readonly string[] {
  const available = new Set(chats.map((chat) => chat.id));
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of ids) {
    if (!available.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept;
}

/** Default number of recent same-cluster chats held as automatic context. */
export const DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT = 5;
/** Largest number of recent same-cluster chats the user can hold as context. */
export const MAX_CLUSTER_CONTEXT_CHAT_LIMIT = 20;
/** Smallest number of recent same-cluster chats the user can hold as context. */
export const MIN_CLUSTER_CONTEXT_CHAT_LIMIT = 1;

/** Clamp a stored or edited same-cluster context limit to the supported range. */
export function clampClusterContextLimit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT;
  return Math.min(
    MAX_CLUSTER_CONTEXT_CHAT_LIMIT,
    Math.max(MIN_CLUSTER_CONTEXT_CHAT_LIMIT, Math.round(value)),
  );
}

/**
 * Resolve the clusters whose recent chats should be remembered as context.
 * `null` follows the retrieval focus clusters; an explicit array (including
 * an empty one) overrides them.
 */
export function resolveContextClusterIds(
  focusClusterIds: readonly string[],
  contextClusterOverride: readonly string[] | null,
): readonly string[] {
  const source = contextClusterOverride ?? focusClusterIds;
  return [...new Set(source)];
}

export interface RecentClusterContextInput {
  /** Saved chats to pick from. */
  readonly chats: readonly ChatRecord[];
  /** Cluster ids whose recent chats should be included. */
  readonly clusterIds: readonly string[];
  /** Open chat, which is already carried by the live thread. */
  readonly activeChatId?: string | null;
  /** Maximum number of chats to hold, clamped to 1..20. */
  readonly limit?: number;
}

/**
 * Pick the most recent saved chats that belong to at least one of the same
 * clusters, returned oldest first so they prepend cleanly to the open thread.
 */
export function recentClusterContextChats(
  input: RecentClusterContextInput,
): readonly ChatRecord[] {
  const scope = new Set(input.clusterIds);
  if (scope.size === 0) return [];
  const requestedLimit = input.limit ?? DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT;
  if (!Number.isFinite(requestedLimit) || requestedLimit <= 0) return [];
  const limit = Math.min(Math.round(requestedLimit), MAX_CLUSTER_CONTEXT_CHAT_LIMIT);
  const matching = input.chats.filter((chat) => {
    if (input.activeChatId !== undefined && chat.id === input.activeChatId) return false;
    const ids = chat.clusterIds ?? [];
    return ids.some((clusterId) => scope.has(clusterId));
  });
  return [...matching]
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    .slice(0, limit)
    .reverse();
}

export interface ResolveContextChatsInput {
  readonly chats: readonly ChatRecord[];
  readonly activeChatId: string | null;
  /** Saved chats explicitly picked by the user. */
  readonly manualChatIds: readonly string[];
  /** Retrieval focus clusters, used when no context override is set. */
  readonly focusClusterIds: readonly string[];
  /** Explicit context cluster selection, or `null` to follow the focus clusters. */
  readonly contextClusterOverride: readonly string[] | null;
  /** Whether recent same-cluster chats are held automatically (default true). */
  readonly holdClusterContext?: boolean;
  /** How many recent same-cluster chats to hold (default 5, clamped 1..20). */
  readonly limit?: number;
}

export interface ResolvedContextChats {
  /** Effective clusters whose recent chats are remembered automatically. */
  readonly contextClusterIds: readonly string[];
  /** Recent same-cluster chats picked automatically, oldest first. */
  readonly autoChats: readonly ChatRecord[];
  /** Manually picked chats not already in the auto context, oldest first. */
  readonly manualChats: readonly ChatRecord[];
  /** Auto + manual chats, de-duplicated and oldest first. */
  readonly chats: readonly ChatRecord[];
}

/**
 * Combine automatic same-cluster chat memory with manual extra chat picks,
 * excluding the open thread (which is appended separately).
 */
export function resolveContextChats(input: ResolveContextChatsInput): ResolvedContextChats {
  const hold = input.holdClusterContext !== false;
  const contextClusterIds = hold
    ? resolveContextClusterIds(input.focusClusterIds, input.contextClusterOverride)
    : [];
  const autoChats = hold
    ? recentClusterContextChats({
        chats: input.chats,
        clusterIds: contextClusterIds,
        activeChatId: input.activeChatId,
        limit: clampClusterContextLimit(
          input.limit ?? DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
        ),
      })
    : [];
  const autoIds = new Set(autoChats.map((chat) => chat.id));
  const manualChats = existingContextChatIds(input.manualChatIds, input.chats)
    .map((id) => input.chats.find((chat) => chat.id === id))
    .filter(
      (chat): chat is ChatRecord =>
        chat !== undefined &&
        chat.id !== input.activeChatId &&
        !autoIds.has(chat.id),
    )
    .sort((a, b) => a.createdAt - b.createdAt);
  const chats = [...autoChats, ...manualChats].sort((a, b) => a.createdAt - b.createdAt);
  return { contextClusterIds, autoChats, manualChats, chats };
}
