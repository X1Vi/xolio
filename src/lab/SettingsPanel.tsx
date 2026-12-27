import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "./icons";
import { useMemo, useState } from "react";
import { XOLIO_LAB_FILE } from "../context/desktopStore";
import { callLlm } from "../context/llm";
import {
  MekoError,
  createDatapack,
  listDatapacks,
  type MekoDatapack,
} from "../context/meko/client";
import { isPreparedForMeko } from "../context/service";
import type { EngineKind } from "../context/types";
import { errorMessage } from "../context/util";
import { PROVIDERS, getPreset, resolveModelName } from "../ai/providers";
import { validateConfig } from "../ai/settings";
import type { ProviderId } from "../ai/types";
import { formatUsd } from "../context/trace";
import { downloadText, formatMs } from "./format";
import type { LabPanelProps } from "./panelTypes";

type TestStatus = "idle" | "testing" | "ok" | "error";

interface AiTestResult {
  readonly status: TestStatus;
  readonly message: string;
}

interface MekoTestResult {
  readonly status: TestStatus;
  readonly message: string;
}

const ENGINE_COPY: Record<
  EngineKind,
  { readonly title: string; readonly body: string }
> = {
  native: {
    title: "Native Context engine (recommended default)",
    body: "Builds a private search index in this browser. BM25 keyword ranking is boosted by chapter and section headings and by concepts mentioned more than once, so chapter-sized passages that best match the question rise to the top. Shared memory is stored in IndexedDB on this device. No API calls, no tokens, works offline.",
  },
  meko: {
    title: "Meko Context engine (cloud)",
    body: "Uploads indexed source text to your Meko datapack and uses Meko's context_search, memory_search, and memory_add tools through this app's same-origin proxy. Retrieval and shared memory run on Meko's servers; answer generation still uses your chosen AI provider and model. Requires a Meko API key and account ID; Connect & prepare reuses an existing datapack or asks Meko to create one.",
  },
};

function datapackCreationHint(cause: unknown): string {
  const base = errorMessage(cause, "Datapack creation failed.");
  if (!(cause instanceof MekoError)) {
    return `${base} Paste an existing or shared datapack ID above, or retry later.`;
  }
  if (cause.status === 402 || cause.code === "FREE_TIER_DATAPACK_LIMIT") {
    return `${base} This Free Meko account has used all 10 lifetime datapack slots (deleting a datapack does not free one). Paste an existing or shared datapack ID, or upgrade the Meko plan.`;
  }
  if (cause.status === 409 || cause.code === "CONFLICT") {
    return `${base} A datapack with that name already exists — run Connect & prepare again to list and select it, or paste its ID above.`;
  }
  if (cause.status === 500 || cause.code === "INTERNAL_ERROR") {
    return `${base} Meko Cloud is currently failing to provision datapacks for some accounts (known upstream issue). Retry later, paste an existing or shared datapack ID, or run against local Meko with the MEKO_API_BASE / MEKO_MCP_URL proxy settings.`;
  }
  return `${base} Paste an existing or shared datapack ID above, or retry later.`;
}

export function SettingsPanel(props: LabPanelProps) {
  const {
    ai,
    aiForRequests,
    separateAiKey,
    useSeparateAiKey,
    setSeparateAiKey,
    setUseSeparateAiKey,
    contextConfig,
    updateContext,
    summaries,
    notify,
    goTab,
    desktop,
    connectDesktopFolder,
    changeDesktopFolder,
    chats,
  } = props;
  const preset = getPreset(ai.config.providerId);
  const validation = validateConfig(aiForRequests);

  const [aiTest, setAiTest] = useState<AiTestResult>({
    status: "idle",
    message: "",
  });
  const [mekoTest, setMekoTest] = useState<MekoTestResult>({
    status: "idle",
    message: "",
  });
  const [datapacks, setDatapacks] = useState<MekoDatapack[] | null>(null);

  const mekoClient = useMemo(
    () => ({
      apiKey: contextConfig.mekoApiKey,
      datapackId: contextConfig.mekoDatapackId,
      ...(contextConfig.mekoProxyUrl.trim() !== ""
        ? { proxyBase: contextConfig.mekoProxyUrl.trim() }
        : {}),
    }),
    [
      contextConfig.mekoApiKey,
      contextConfig.mekoDatapackId,
      contextConfig.mekoProxyUrl,
    ],
  );

  const testAi = async (): Promise<void> => {
    setAiTest({ status: "testing", message: "Sending a small test prompt…" });
    try {
      const result = await callLlm({
        config: aiForRequests,
        system: "Connectivity check. Reply with the single word: pong.",
        prompt: "Reply with the single word: pong.",
        maxOutputTokens: 200,
        temperature: 0,
        abortSignal: AbortSignal.timeout(60_000),
      });
      setAiTest({
        status: "ok",
        message: `Connected to ${result.provider} · ${result.model} — replied “${result.text.slice(
          0,
          60,
        )}” in ${formatMs(result.latencyMs)} · ${result.inputTokens.toLocaleString()} in / ${result.outputTokens.toLocaleString()} out · ${formatUsd(result.costUsd)}`,
      });
    } catch (cause) {
      setAiTest({
        status: "error",
        message: errorMessage(cause, "Connection test failed."),
      });
    }
  };

  const loadDatapacks = async (): Promise<void> => {
    if (contextConfig.mekoApiKey.trim() === "") {
      setMekoTest({ status: "error", message: "Add your Meko API key first." });
      return;
    }
    setMekoTest({
      status: "testing",
      message: "Connecting to Meko and listing datapacks…",
    });
    let list: MekoDatapack[];
    try {
      list = await listDatapacks(mekoClient);
    } catch (cause) {
      setMekoTest({
        status: "error",
        message: errorMessage(cause, "Meko connection failed."),
      });
      return;
    }
    setDatapacks(list);
    const current = contextConfig.mekoDatapackId.trim();
    if (current !== "") {
      const matched = list.find((item) => item.id === current);
      setMekoTest({
        status: "ok",
        message: matched
          ? `Meko connection OK — using datapack “${matched.name ?? matched.id}” (${current}).`
          : `Meko connection OK — keeping the saved datapack ID (${current}); ${list.length} datapack${list.length === 1 ? "" : "s"} listed.`,
      });
      return;
    }
    const existing = list[0];
    if (existing !== undefined) {
      updateContext({ mekoDatapackId: existing.id });
      setMekoTest({
        status: "ok",
        message: `Meko connection OK — selected existing datapack “${existing.name ?? existing.id}” (${existing.id}).`,
      });
      return;
    }
    setMekoTest({
      status: "testing",
      message: "No datapack found — asking Meko to create one…",
    });
    try {
      const name = `xolio-lab-${contextConfig.profileId.slice(0, 12) || "workspace"}`;
      const created = await createDatapack(
        mekoClient,
        name,
        "Xolio 2.0 lab context",
        contextConfig.mekoAccountId.trim(),
      );
      const id = created.id.trim();
      if (id === "") throw new Error("Meko returned a datapack without an ID.");
      updateContext({ mekoDatapackId: id });
      setDatapacks([...list, created]);
      setMekoTest({
        status: "ok",
        message: `Created datapack “${created.name ?? name}” (${id}) and selected it.`,
      });
    } catch (cause) {
      setMekoTest({
        status: "error",
        message: `Connected to Meko, but no datapack was found and creation failed: ${datapackCreationHint(
          cause,
        )}`,
      });
    }
  };

  const preparedCount = summaries.filter((summary) =>
    isPreparedForMeko(summary, contextConfig),
  ).length;

  const downloadChatBackup = (): void => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      chats,
    };
    downloadText(
      "xolio-chats-backup.json",
      `${JSON.stringify(payload, null, 2)}\n`,
      "application/json;charset=utf-8",
    );
  };

  return (
    <div className="lab-panel">
      <section className="lab-card">
        <h2>
          <KeyRound size={18} /> AI provider &amp; model
        </h2>
        <p className="lab-muted">
          Lab remembers its own provider/model choice and the last key for each
          provider. On first use it starts from the regular Reader AI settings,
          and it reuses the Reader key automatically when one exists. You can
          also enter a separate Lab-only key below. Keys stay in browser storage
          and are never copied into chats or Markdown files.
        </p>

        <div className="lab-form-grid">
          <label className="lab-field">
            <span className="lab-field-label">Provider</span>
            <select
              value={ai.config.providerId}
              onChange={(event) => {
                ai.updateConfig({
                  providerId: event.target.value as ProviderId,
                });
              }}
            >
              {PROVIDERS.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label}
                </option>
              ))}
            </select>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Model</span>
            <input
              type="text"
              list="lab-model-suggestions"
              value={ai.config.model}
              placeholder={preset.defaultModel}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => {
                ai.updateConfig({ model: event.target.value });
              }}
            />
            <datalist id="lab-model-suggestions">
              {preset.suggestedModels.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
            <span className="lab-field-hint">
              Resolved model: <code>{resolveModelName(ai.config)}</code>
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">
              Base URL{preset.baseUrlEditable ? "" : " (built in)"}
            </span>
            <input
              type="url"
              value={ai.config.baseUrl}
              placeholder={
                preset.defaultBaseUrl !== ""
                  ? preset.defaultBaseUrl
                  : "Built into this provider"
              }
              disabled={!preset.baseUrlEditable}
              spellCheck={false}
              onChange={(event) => {
                ai.updateConfig({ baseUrl: event.target.value });
              }}
            />
            {preset.baseUrlEditable && (
              <span className="lab-field-hint">
                Leave blank to use{" "}
                {preset.defaultBaseUrl || "the provider default"}.
              </span>
            )}
          </label>
        </div>
        <div className="lab-alert lab-alert-info">
          {useSeparateAiKey
            ? `Lab is using the remembered Lab key for ${preset.label}.`
            : ai.config.apiKey.trim() !== ""
              ? `Lab automatically synced the saved key for ${preset.label}.`
              : ai.vaultStatus === "locked"
                ? "The Reader's saved API key is locked. Unlock it in the Reader, or enable a separate Lab key below."
                : `No saved key for ${preset.label} yet. Enter one in the Reader's AI settings, or enable a separate Lab key below.`}
        </div>
        <label className="lab-check-inline">
          <input
            type="checkbox"
            checked={useSeparateAiKey}
            onChange={(event) => {
              setUseSeparateAiKey(event.target.checked);
            }}
          />
          <span>
            <strong>Use a separate API key for Lab</strong>{" "}
            <span className="lab-muted lab-small">
              — optional; provider, model, and base URL still come from the
              Reader settings.
            </span>
          </span>
        </label>
        {useSeparateAiKey && (
          <label className="lab-field">
            <span className="lab-field-label">Lab-only API key</span>
            <input
              type="password"
              value={separateAiKey}
              placeholder={preset.apiKeyHint}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setSeparateAiKey(event.target.value);
              }}
            />
            <span className="lab-field-hint">
              Kept separately in this browser and never included in the Desktop
              chat file.
            </span>
          </label>
        )}
        {preset.suggestedModels.length > 0 && (
          <div className="lab-row lab-row-wrap">
            <span className="lab-muted lab-small">Suggested models:</span>
            {preset.suggestedModels.map((model) => (
              <button
                key={model}
                type="button"
                className="lab-sample-btn"
                onClick={() => {
                  ai.updateConfig({ model });
                }}
              >
                {model}
              </button>
            ))}
          </div>
        )}
        {preset.corsNote !== undefined && preset.corsNote !== "" && (
          <div className="lab-alert lab-alert-info">
            <Info size={15} /> {preset.corsNote}
          </div>
        )}
        {validation !== null && (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> {validation}
          </div>
        )}
        <div className="lab-row lab-row-wrap">
          <button
            type="button"
            className="lab-btn lab-btn-primary"
            disabled={validation !== null || aiTest.status === "testing"}
            onClick={() => void testAi()}
          >
            {aiTest.status === "testing" ? (
              <Loader2 size={15} className="lab-spin" />
            ) : (
              <PlugZap size={15} />
            )}
            Test model connection
          </button>
          {useSeparateAiKey && (
            <button
              type="button"
              className="lab-btn lab-btn-danger"
              disabled={separateAiKey === ""}
              onClick={() => {
                setSeparateAiKey("");
                setUseSeparateAiKey(false);
                setAiTest({ status: "idle", message: "" });
                notify("Cleared the separate Lab API key.", "info");
              }}
            >
              <Trash2 size={15} /> Clear Lab-only key
            </button>
          )}
        </div>
        {aiTest.message !== "" && (
          <div
            className={`lab-alert ${
              aiTest.status === "ok"
                ? "lab-alert-ok"
                : aiTest.status === "error"
                  ? "lab-alert-error"
                  : "lab-alert-info"
            }`}
          >
            {aiTest.status === "ok" && <CheckCircle2 size={15} />}
            {aiTest.status === "error" && <XCircle size={15} />}
            {aiTest.status === "testing" && (
              <Loader2 size={15} className="lab-spin" />
            )}
            {aiTest.message}
          </div>
        )}
      </section>

      <section className="lab-card">
        <h2>
          <Cpu size={18} /> Context engine
        </h2>
        <p className="lab-muted">
          Both engines sit behind the same <code>ContextEngine</code> interface.
          Switching engines never changes your AI provider or model.
        </p>
        <div className="lab-engine-choices">
          {(["native", "meko"] as const).map((kind) => {
            const selected = contextConfig.engine === kind;
            return (
              <button
                key={kind}
                type="button"
                className={`lab-engine-choice ${selected ? "is-selected" : ""}`}
                aria-pressed={selected}
                onClick={() => {
                  updateContext({ engine: kind });
                }}
              >
                <span className="lab-engine-choice-head">
                  {kind === "native" ? <Cpu size={16} /> : <Cloud size={16} />}
                  <strong>{ENGINE_COPY[kind].title}</strong>
                  {selected && (
                    <span className="lab-badge lab-badge-ok">Default</span>
                  )}
                </span>
                <span className="lab-muted lab-small">
                  {ENGINE_COPY[kind].body}
                </span>
              </button>
            );
          })}
        </div>
        <p className="lab-small lab-muted">
          Individual runs can still pick either engine in the Ask tab; this
          setting is the default.
        </p>
      </section>

      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h2>
              <Cloud size={18} /> Meko connection
            </h2>
            <p className="lab-muted">
              Optional. Needed for the Meko engine and for uploading sources to
              Meko. Requests go through same-origin proxy routes; your key is
              forwarded per request and never stored on the server. Get a key
              and datapack from{" "}
              <a href="https://mekodata.ai" target="_blank" rel="noreferrer">
                mekodata.ai
              </a>
              .
            </p>
          </div>
        </div>

        <div className="lab-form-grid">
          <label className="lab-field">
            <span className="lab-field-label">Meko API key (yours)</span>
            <input
              type="password"
              value={contextConfig.mekoApiKey}
              placeholder="mko_tkn_…"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                updateContext({ mekoApiKey: event.target.value });
              }}
            />
            <span className="lab-field-hint">
              Stored only in this browser. Never in app code.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Meko account ID</span>
            <input
              type="text"
              value={contextConfig.mekoAccountId}
              placeholder="Your Meko account UUID"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                updateContext({ mekoAccountId: event.target.value });
              }}
            />
            <span className="lab-field-hint">
              Passed as user_id when Lab asks Meko to create a datapack.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">
              Datapack ID (auto-filled or paste existing)
            </span>
            <input
              type="text"
              value={contextConfig.mekoDatapackId}
              placeholder="Auto-created on connect, or paste an existing/shared ID"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                updateContext({ mekoDatapackId: event.target.value });
              }}
            />
            <span className="lab-field-hint">
              Required for Meko retrieval, shared memory, and source uploads.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Profile ID</span>
            <input
              type="text"
              value={contextConfig.profileId}
              spellCheck={false}
              onChange={(event) => {
                updateContext({ profileId: event.target.value });
              }}
            />
            <span className="lab-field-hint">
              Meko shared agent id{" "}
              <code>xolio:{contextConfig.profileId || "local"}</code>; separates
              experiments.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Proxy URL (advanced)</span>
            <input
              type="url"
              value={contextConfig.mekoProxyUrl}
              placeholder="Blank = same origin /api/context/meko/*"
              spellCheck={false}
              onChange={(event) => {
                updateContext({ mekoProxyUrl: event.target.value });
              }}
            />
            <span className="lab-field-hint">
              Only set this if another origin hosts the same proxy routes.
            </span>
          </label>
        </div>

        <div className="lab-row lab-row-wrap">
          <button
            type="button"
            className="lab-btn lab-btn-primary"
            disabled={
              mekoTest.status === "testing" ||
              contextConfig.mekoApiKey.trim() === ""
            }
            onClick={() => void loadDatapacks()}
          >
            {mekoTest.status === "testing" ? (
              <Loader2 size={15} className="lab-spin" />
            ) : (
              <RefreshCw size={15} />
            )}
            Connect &amp; prepare datapack
          </button>
          <button
            type="button"
            className="lab-btn lab-btn-danger"
            disabled={contextConfig.mekoApiKey === ""}
            onClick={() => {
              updateContext({ mekoApiKey: "" });
              setDatapacks(null);
              setMekoTest({ status: "idle", message: "" });
              notify(
                "Cleared the stored Meko API key from this browser.",
                "info",
              );
            }}
          >
            <Trash2 size={15} /> Clear stored Meko key
          </button>
        </div>

        {mekoTest.message !== "" && (
          <div
            className={`lab-alert ${
              mekoTest.status === "ok"
                ? "lab-alert-ok"
                : mekoTest.status === "error"
                  ? "lab-alert-error"
                  : "lab-alert-info"
            }`}
          >
            {mekoTest.status === "ok" && <CheckCircle2 size={15} />}
            {mekoTest.status === "error" && <XCircle size={15} />}
            {mekoTest.status === "testing" && (
              <Loader2 size={15} className="lab-spin" />
            )}
            {mekoTest.message}
          </div>
        )}

        {datapacks !== null && (
          <label className="lab-field">
            <span className="lab-field-label">
              Pick a datapack from your account
            </span>
            <select
              value={
                datapacks.some(
                  (item) => item.id === contextConfig.mekoDatapackId,
                )
                  ? contextConfig.mekoDatapackId
                  : ""
              }
              onChange={(event) => {
                updateContext({ mekoDatapackId: event.target.value });
              }}
            >
              <option value="">
                {datapacks.length === 0
                  ? "No datapacks found in this account"
                  : "Choose a datapack…"}
              </option>
              {datapacks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name !== undefined && item.name !== ""
                    ? `${item.name} — ${item.id}`
                    : item.id}
                </option>
              ))}
            </select>
          </label>
        )}

        <p className="lab-muted lab-small">
          Connect &amp; prepare lists your datapacks and selects one. If none
          exist, Lab asks Meko to create a new datapack using your API key and
          account ID. If Meko rejects creation, you can paste an existing or
          shared datapack ID above.
        </p>

        <div className="lab-note-row">
          <span className="lab-chip">
            {preparedCount} of {summaries.length} indexed sources uploaded to
            the selected datapack
          </span>
          <button
            type="button"
            className="lab-link-btn"
            onClick={() => {
              goTab("sources");
            }}
          >
            Manage/uploads in Sources
          </button>
        </div>
      </section>

      <section className="lab-card">
        <h2>
          <FolderOpen size={18} /> Desktop chat history
        </h2>
        <p className="lab-muted">
          To save chat history on your computer, Xolio asks your browser for
          read/write permission to one folder you choose (the picker starts in
          Desktop). It writes <code>{XOLIO_LAB_FILE}</code> there and leaves
          other files alone. A copy of every chat is also kept in this browser,
          so history survives reloads even when Desktop permission expires.
        </p>
        {desktop.connected ? (
          <div className="lab-alert lab-alert-ok">
            <CheckCircle2 size={15} /> Permission granted — saving chats to{" "}
            <code>
              {desktop.folderName}/{XOLIO_LAB_FILE}
            </code>
            .
          </div>
        ) : desktop.needsPermission ? (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> Your browser needs permission again to
            write to the remembered Desktop folder{" "}
            <code>{desktop.folderName}</code>.
          </div>
        ) : desktop.supported ? (
          <div className="lab-alert lab-alert-info">
            <Info size={15} /> No Desktop folder is connected yet. Chats are
            saved in this browser until you grant folder access.
          </div>
        ) : (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> This browser cannot write directly to
            Desktop folders. Use Chrome or Edge on localhost or HTTPS, or
            download a chat backup below.
          </div>
        )}
        <div className="lab-row lab-row-wrap">
          {desktop.supported && !desktop.connected && (
            <button
              type="button"
              className="lab-btn lab-btn-primary"
              onClick={() => {
                void connectDesktopFolder();
              }}
            >
              <ShieldCheck size={15} />{" "}
              {desktop.needsPermission
                ? "Grant Desktop permission"
                : "Choose Desktop folder & allow saving"}
            </button>
          )}
          {desktop.supported && desktop.needsPermission && (
            <button
              type="button"
              className="lab-btn"
              onClick={() => {
                void changeDesktopFolder();
              }}
            >
              <RefreshCw size={15} /> Choose different folder
            </button>
          )}
          {desktop.supported && desktop.connected && (
            <button
              type="button"
              className="lab-btn"
              onClick={() => {
                void changeDesktopFolder();
              }}
            >
              <RefreshCw size={15} /> Change folder
            </button>
          )}
          <button
            type="button"
            className="lab-btn"
            disabled={chats.length === 0}
            onClick={downloadChatBackup}
          >
            <Download size={15} /> Download chat backup
          </button>
        </div>
        {desktop.supported && desktop.needsPermission && (
          <p className="lab-muted lab-small">
            Click “Grant Desktop permission”, then choose <strong>Allow</strong>{" "}
            when your browser asks. If the folder was moved or deleted, choose a
            different folder instead.
          </p>
        )}
      </section>

      <section className="lab-card">
        <h2>
          <ShieldCheck size={18} /> Privacy &amp; data
        </h2>
        <ul className="lab-plain-list">
          <li>
            <strong>No keys in the code.</strong> API keys are entered by you
            and stored in this browser only (AI config in{" "}
            <code>reader-ai-config</code>; Meko config in{" "}
            <code>xolio-context-config</code>). Clear them above at any time.
          </li>
          <li>
            <strong>Separate context storage.</strong> Indexes, uploaded context
            docs, and a local chat mirror live in IndexedDB database{" "}
            <code>xolio-context</code>; chats, memories, and context links are
            also saved to <code>xolio-lab.json</code> in the Desktop folder you
            pick. Your original library in <code>reader-library</code> is never
            modified by the lab.
          </li>
          <li>
            <strong>Meko uploads are explicit.</strong> Source text leaves this
            device only when you click “Upload to Meko” or use the Meko engine
            in Ask. Native mode stays local.
          </li>
          <li>
            <strong>Chats on Desktop.</strong> Old chats, memory links, and
            retrieved context are written to <code>xolio-lab.json</code> in the
            Desktop folder chosen in the Ask tab; reopen them from Old chats
            there.
          </li>
        </ul>
      </section>
    </div>
  );
}
