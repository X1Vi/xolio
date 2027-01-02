import type { ChatRecord, DesktopFolderInfo } from "../context/desktopStore";
import type {
  Cluster,
  ContextConfig,
  ContextDoc,
  IndexSummary,
  RetrievedPassage,
} from "../context/types";
import type { AiConfigState } from "../ai/settings";
import type { VaultPayload } from "../ai/vault";
import type { Book } from "../lib/books";
import type { ReaderDisplaySettings } from "../lib/display";
import type { Theme } from "../hooks/useTheme";

export type LabTab = "sources" | "ask" | "atlas" | "eval" | "settings";
export type NoticeTone = "info" | "error" | "success";

export interface LabVaultControls {
  readonly status: "none" | "locked" | "unlocked";
  readonly available: boolean;
  /** Decrypt the vault and load its provider key and Meko key into this tab. */
  readonly unlock: (passphrase: string) => Promise<VaultPayload>;
  /** Encrypt the current provider key and Meko key in a new vault with this password. */
  readonly save: (passphrase: string) => Promise<VaultPayload>;
  /**
   * Re-encrypt the current keys with the existing vault password. Pass the
   * password when it is not already cached from an unlock in this tab.
   */
  readonly update: (passphrase?: string) => Promise<VaultPayload>;
  /** Lock the vault and clear vault-loaded keys from this tab. */
  readonly lock: () => void;
  /** Delete the saved vault and clear vault-loaded keys from this tab. */
  readonly forget: () => void;
}

export interface LabPanelProps {
  readonly ai: AiConfigState;
  readonly vault: LabVaultControls;
  readonly contextConfig: ContextConfig;
  readonly summaries: readonly IndexSummary[];
  readonly clusters: readonly Cluster[];
  readonly refreshSources: () => Promise<void>;
  readonly refreshClusters: () => Promise<void>;
  readonly updateContext: (patch: Partial<ContextConfig>) => void;
  readonly setContextConfig: (next: ContextConfig) => void;
  readonly notify: (message: string, tone?: NoticeTone) => void;
  readonly goTab: (tab: LabTab) => void;
  readonly chats: readonly ChatRecord[];
  readonly lastChatId: string | null;
  readonly setLastChatId: (id: string | null) => void;
  readonly desktop: DesktopFolderInfo;
  /** Grant permission to the remembered Desktop folder, or pick one. */
  readonly connectDesktopFolder: () => Promise<void>;
  /** Pick a different Desktop folder and merge its chats into this workspace. */
  readonly changeDesktopFolder: () => Promise<void>;
  readonly appendChat: (chat: ChatRecord) => void;
  readonly updateChat: (chat: ChatRecord) => void;
  readonly aiForRequests: AiConfigState["config"];
  readonly separateAiKey: string;
  readonly setSeparateAiKey: (key: string) => void;
  readonly onReadDoc: (doc: ContextDoc) => void;
  readonly onReadBook: (book: Book) => void;
  readonly onOpenPassage: (passage: RetrievedPassage) => void;
  readonly theme: Theme;
  readonly toggleTheme: () => void;
  readonly displaySettings: ReaderDisplaySettings;
  readonly updateDisplaySettings: (
    patch: Partial<ReaderDisplaySettings>,
  ) => void;
  readonly resetDisplaySettings: () => void;
}
