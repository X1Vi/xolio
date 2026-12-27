import type { ChatRecord, DesktopFolderInfo } from "../context/desktopStore";
import type {
  Cluster,
  ContextConfig,
  ContextDoc,
  IndexSummary,
} from "../context/types";
import type { AiConfigState } from "../ai/settings";
import type { Book } from "../lib/books";
import type { ReaderDisplaySettings } from "../lib/display";
import type { Theme } from "../hooks/useTheme";

export type LabTab = "sources" | "ask" | "settings";
export type NoticeTone = "info" | "error" | "success";

export interface LabPanelProps {
  readonly ai: AiConfigState;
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
  readonly useSeparateAiKey: boolean;
  readonly setSeparateAiKey: (key: string) => void;
  readonly setUseSeparateAiKey: (enabled: boolean) => void;
  readonly onReadDoc: (doc: ContextDoc) => void;
  readonly onReadBook: (book: Book) => void;
  readonly theme: Theme;
  readonly toggleTheme: () => void;
  readonly displaySettings: ReaderDisplaySettings;
  readonly updateDisplaySettings: (
    patch: Partial<ReaderDisplaySettings>,
  ) => void;
  readonly resetDisplaySettings: () => void;
}
