import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiConfig } from './types';
import type { AiThreadTurn } from './prompt';
import { useAiQuery, type AiStatus } from './useAiQuery';

export interface CompletedThreadTurn {
  readonly id: string;
  readonly request: string;
  readonly prompt: string;
  readonly label: string | null;
  readonly answer: string;
  readonly error: string | null;
}

export interface ActiveThreadTurn {
  readonly id: string;
  readonly request: string;
  readonly label: string | null;
  readonly answer: string;
  readonly error: string | null;
  readonly status: AiStatus;
}

export interface AiThreadState {
  readonly turns: readonly CompletedThreadTurn[];
  readonly active: ActiveThreadTurn | null;
  readonly busy: boolean;
  readonly ask: (selection: string, instructions: string, question: string, label?: string) => void;
  readonly stop: () => void;
  readonly clear: () => void;
}

interface PendingTurn {
  readonly id: string;
  readonly request: string;
  readonly prompt: string;
  readonly label: string | null;
}

/**
 * Multi-turn wrapper around the reader's streaming AI query. Completed turns
 * are sent as bounded history for follow-up questions while the selected
 * passage remains the primary source on every request.
 */
export function useAiThread(config: AiConfig): AiThreadState {
  const { answer, status, error, ask: askQuery, stop, clear: clearQuery } = useAiQuery(config);
  const [turns, setTurns] = useState<readonly CompletedThreadTurn[]>([]);
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const pendingRef = useRef<PendingTurn | null>(null);
  const sequenceRef = useRef(0);

  const nextId = useCallback((): string => {
    sequenceRef.current += 1;
    return `ai-thread-${String(sequenceRef.current)}`;
  }, []);

  useEffect(() => {
    const current = pendingRef.current;
    if (current === null || status === 'streaming') {
      return;
    }
    pendingRef.current = null;
    setPending(null);
    if (status === 'idle' && answer.trim() === '') {
      return;
    }
    const completed: CompletedThreadTurn = {
      ...current,
      answer,
      error: status === 'error' ? (error ?? 'The provider returned an error.') : null,
    };
    setTurns((previous) => [...previous, completed]);
  }, [answer, error, status]);

  const ask = useCallback(
    (selection: string, instructions: string, question: string, label?: string): void => {
      if (pendingRef.current !== null) {
        return;
      }
      const cleanQuestion = question.trim();
      const cleanLabel = label?.trim() ?? '';
      const promptText = cleanQuestion !== '' ? cleanQuestion : cleanLabel;
      if (promptText === '') {
        return;
      }
      const history: AiThreadTurn[] = turns.flatMap((turn) => {
        if (turn.error !== null || turn.answer.trim() === '') {
          return [];
        }
        return [
          { role: 'user' as const, content: turn.prompt },
          { role: 'assistant' as const, content: turn.answer },
        ];
      });
      const next: PendingTurn = {
        id: nextId(),
        request: label === undefined || cleanLabel === '' ? promptText : cleanLabel,
        prompt: promptText,
        label: label === undefined || cleanLabel === '' ? null : cleanLabel,
      };
      pendingRef.current = next;
      setPending(next);
      void askQuery(selection, instructions, cleanQuestion, history);
    },
    [askQuery, nextId, turns],
  );

  const clear = useCallback((): void => {
    pendingRef.current = null;
    setPending(null);
    setTurns([]);
    clearQuery();
  }, [clearQuery]);

  const active: ActiveThreadTurn | null =
    pending === null
      ? null
      : {
          id: pending.id,
          request: pending.request,
          label: pending.label,
          answer,
          error: status === 'error' ? (error ?? 'The provider returned an error.') : null,
          status,
        };

  return {
    turns,
    active,
    busy: pending !== null,
    ask,
    stop,
    clear,
  };
}
