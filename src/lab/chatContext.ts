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
