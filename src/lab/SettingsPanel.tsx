import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  Lock,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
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
import { MIN_VAULT_PASSPHRASE_LENGTH, type VaultPayload } from "../ai/vault";
import { formatUsd } from "../context/trace";
import { downloadText, formatMs } from "./format";
import type { LabPanelProps } from "./panelTypes";
import { PublicMcpPanel } from "./PublicMcpPanel";

type TestStatus = "idle" | "testing" | "ok" | "error";
type VaultFormMode = "closed" | "unlock" | "save" | "update";

function vaultKeysLabel(payload: VaultPayload): string {
  const keys: string[] = [];
  if (payload.apiKey.trim() !== "") {
    keys.push(`${getPreset(payload.providerId).label} API key`);
  }
  if (payload.mekoApiKey.trim() !== "") keys.push("Meko API key");
  return keys.length > 0 ? keys.join(" + ") : "saved keys";
}

interface AiTestResult {
  readonly status: TestStatus;
  readonly message: string;
}

interface MekoTestResult {
  readonly status: TestStatus;
  readonly message: string;
}

const ENGINE_COPY: Record<EngineKind, { readonly title: string; readonly body: string }> = {
  native: {
    title: "Native Context engine (recommended default)",
    body: "Builds a private search index in this browser. BM25 keyword ranking is boosted by chapter and section headings so chapter-sized passages that best match the question rise to the top. No API calls, no tokens, works offline; retrieval covers the active sources or selected clusters.",
  },
  meko: {
    title: "Meko Context engine (cloud)",
    body: "Uploads indexed source text to your Meko datapack and uses Meko's context_search tool through this app's same-origin proxy. Retrieval runs on Meko's servers; answer generation still uses your chosen AI provider and model. Requires a Meko API key and datapack ID; Connect & prepare reuses an existing datapack or asks Meko to create one.",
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
    vault,
    aiForRequests,
    separateAiKey,
    setSeparateAiKey,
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

  const [aiTest, setAiTest] = useState<AiTestResult>({ status: "idle", message: "" });
  const [mekoTest, setMekoTest] = useState<MekoTestResult>({ status: "idle", message: "" });
  const [datapacks, setDatapacks] = useState<MekoDatapack[] | null>(null);
  const [showLabKey, setShowLabKey] = useState(false);
  const [showMekoKey, setShowMekoKey] = useState(false);
  const [vaultFormMode, setVaultFormMode] = useState<VaultFormMode>("closed");
  const [vaultPassword, setVaultPassword] = useState("");
  const [vaultConfirmation, setVaultConfirmation] = useState("");
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultMessage, setVaultMessage] = useState<string | null>(null);

  const hasProviderKey = aiForRequests.apiKey.trim() !== "";
  const hasMekoKey = contextConfig.mekoApiKey.trim() !== "";
  const hasCurrentKeys = hasProviderKey || hasMekoKey;

  const mekoClient = useMemo(
    () => ({
      apiKey: contextConfig.mekoApiKey,
      datapackId: contextConfig.mekoDatapackId,
      ...(contextConfig.mekoProxyUrl.trim() !== ""
        ? { proxyBase: contextConfig.mekoProxyUrl.trim() }
        : {}),
    }),
    [contextConfig.mekoApiKey, contextConfig.mekoDatapackId, contextConfig.mekoProxyUrl],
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
      setAiTest({ status: "error", message: errorMessage(cause, "Connection test failed.") });
    }
  };

  const loadDatapacks = async (): Promise<void> => {
    if (contextConfig.mekoApiKey.trim() === "") {
      setMekoTest({ status: "error", message: "Add your Meko API key first." });
      return;
    }
    setMekoTest({ status: "testing", message: "Connecting to Meko and listing datapacks…" });
    let list: MekoDatapack[];
    try {
      list = await listDatapacks(mekoClient);
    } catch (cause) {
      setMekoTest({ status: "error", message: errorMessage(cause, "Meko connection failed.") });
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
    setMekoTest({ status: "testing", message: "No datapack found — asking Meko to create one…" });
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

  const openVaultForm = (mode: Exclude<VaultFormMode, "closed">): void => {
    setVaultFormMode(mode);
    setVaultPassword("");
    setVaultConfirmation("");
    setVaultMessage(null);
  };

  const closeVaultForm = (): void => {
    setVaultFormMode("closed");
    setVaultPassword("");
    setVaultConfirmation("");
    setVaultMessage(null);
  };

  const submitVaultForm = (): void => {
    if (vaultFormMode === "closed") return;
    if (vaultFormMode === "save" && vaultPassword !== vaultConfirmation) {
      setVaultMessage("The vault passwords do not match.");
      return;
    }
    const mode = vaultFormMode;
    setVaultBusy(true);
    setVaultMessage(null);
    const action =
      mode === "unlock"
        ? vault.unlock(vaultPassword)
        : mode === "save"
          ? vault.save(vaultPassword)
          : vault.update(vaultPassword);
    void action
      .then((payload) => {
        const label = vaultKeysLabel(payload);
        if (mode === "unlock") {
          const mismatchHint =
            payload.apiKey.trim() !== "" && payload.providerId !== ai.config.providerId
              ? ` Select ${getPreset(payload.providerId).label} as the provider to use its key.`
              : "";
          notify(`Unlocked ${label} for this tab.${mismatchHint}`, "success");
        } else {
          notify(`Saved ${label} in the encrypted vault.`, "success");
        }
        closeVaultForm();
      })
      .catch((cause: unknown) => {
        setVaultMessage(
          cause instanceof Error ? cause.message : "Could not update the encrypted vault.",
        );
      })
      .finally(() => {
        setVaultBusy(false);
      });
  };

  const saveVaultChanges = (): void => {
    setVaultBusy(true);
    setVaultMessage(null);
    void vault
      .update()
      .then((payload) => {
        notify(
          `Saved ${vaultKeysLabel(payload)} in the encrypted vault with the same password.`,
          "success",
        );
      })
      .catch((cause: unknown) => {
        notify(errorMessage(cause, "Could not update the encrypted vault."), "error");
      })
      .finally(() => {
        setVaultBusy(false);
      });
  };

  const lockVault = (): void => {
    vault.lock();
    closeVaultForm();
    notify("Locked the vault and cleared its keys from this tab.", "info");
  };

  const forgetVault = (): void => {
    vault.forget();
    closeVaultForm();
    notify("Deleted the saved vault from this device.", "info");
  };

  return (
    <div className="lab-panel">
      <section className="lab-card">
        <h2>
          <KeyRound size={18} /> AI provider &amp; model
        </h2>
        <p className="lab-muted">
          Lab remembers provider/model preferences on this device. API keys stay in this tab only,
          unless you save them in the encrypted key vault below and unlock it. Lab keys are never
          copied into chats, Desktop files, or Markdown exports.
        </p>

        <div className="lab-form-grid">
          <label className="lab-field">
            <span className="lab-field-label">Provider</span>
            <select
              value={ai.config.providerId}
              onChange={(event) => { ai.updateConfig({ providerId: event.target.value as ProviderId }); }
              }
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
              onChange={(event) => { ai.updateConfig({ model: event.target.value }); }}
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
                preset.defaultBaseUrl !== "" ? preset.defaultBaseUrl : "Built into this provider"
              }
              disabled={!preset.baseUrlEditable}
              spellCheck={false}
              onChange={(event) => { ai.updateConfig({ baseUrl: event.target.value }); }}
            />
            {preset.baseUrlEditable && (
              <span className="lab-field-hint">
                Leave blank to use {preset.defaultBaseUrl || "the provider default"}.
              </span>
            )}
          </label>
        </div>
        <div className="lab-alert lab-alert-info">
          {separateAiKey.trim() !== ""
            ? `Lab is using the tab key for ${preset.label}.`
            : ai.config.apiKey.trim() !== ""
              ? `Lab is using the unlocked key for ${preset.label} in this tab.`
              : vault.status === "locked"
                ? "Saved keys are locked. Unlock them in the encrypted key vault below, or enter a Lab key here."
                : `No key for ${preset.label} in this tab yet. Enter one below or in the Reader's AI settings.`}
        </div>
        <div className="lab-field">
          <label className="lab-field-label" htmlFor="lab-ai-key">
            Lab key override (optional)
          </label>
          <div className="lab-key-input">
            <input
              id="lab-ai-key"
              type={showLabKey ? "text" : "password"}
              value={separateAiKey}
              placeholder={preset.apiKeyHint}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => { setSeparateAiKey(event.target.value); }}
            />
            <button
              type="button"
              className="lab-key-toggle"
              aria-label={showLabKey ? "Hide Lab API key" : "Show Lab API key"}
              aria-pressed={showLabKey}
              onClick={() => { setShowLabKey((shown) => !shown); }}
            >
              {showLabKey ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            </button>
          </div>
          <span className="lab-field-hint">
            Stored for this tab session only — never in localStorage, chats, Desktop files, or
            Markdown exports. Unlocking the vault loads your saved provider key here; clear it to
            fall back to the Reader’s current key for this provider.
          </span>
        </div>
        {preset.suggestedModels.length > 0 && (
          <div className="lab-row lab-row-wrap">
            <span className="lab-muted lab-small">Suggested models:</span>
            {preset.suggestedModels.map((model) => (
              <button
                key={model}
                type="button"
                className="lab-sample-btn"
                onClick={() => { ai.updateConfig({ model }); }}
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
          <button
            type="button"
            className="lab-btn lab-btn-danger"
            disabled={separateAiKey === ""}
            onClick={() => {
              setSeparateAiKey("");
              setAiTest({ status: "idle", message: "" });
              notify("Cleared the Lab session key.", "info");
            }}
          >
            <Trash2 size={15} /> Clear Lab key
          </button>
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
            {aiTest.status === "testing" && <Loader2 size={15} className="lab-spin" />}
            {aiTest.message}
          </div>
        )}
      </section>

      <section className="lab-card">
        <h2>
          <ShieldCheck size={18} /> Encrypted key vault
        </h2>
        <p className="lab-muted">
          Save your AI provider API key (for example DeepSeek) and your Meko API key together on
          this device under one password. Unlocking loads both keys into this tab; the password and
          keys are never sent anywhere or included in chats, Desktop files, or Markdown exports.
        </p>

        {!vault.available && (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> Encrypted storage requires HTTPS. You can still enter keys
            for this tab, but the vault cannot be saved or unlocked on this address.
          </div>
        )}

        {!vault.available && vault.status !== "none" && (
          <div className="lab-row lab-row-wrap">
            <button type="button" className="lab-btn lab-btn-danger" onClick={forgetVault}>
              <Trash2 size={15} /> Forget saved keys
            </button>
          </div>
        )}

        {vault.available && vault.status === "none" && (
          <>
            <div className="lab-alert lab-alert-info">
              <Info size={15} /> No encrypted vault yet. Enter a provider key and/or Meko key above,
              then protect both with one password.
            </div>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-primary"
                disabled={!hasCurrentKeys || vaultBusy}
                onClick={() => {
                  openVaultForm("save");
                }}
              >
                <Lock size={15} /> Save keys to vault
              </button>
            </div>
            {!hasCurrentKeys && (
              <p className="lab-muted lab-small">
                Add an AI provider key or a Meko API key first, then save them here.
              </p>
            )}
          </>
        )}

        {vault.available && vault.status === "locked" && (
          <>
            <div className="lab-alert lab-alert-info">
              <Unlock size={15} /> Saved keys are locked on this device. Unlock with your vault
              password to load them into this tab.
            </div>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-primary"
                disabled={vaultBusy}
                onClick={() => {
                  openVaultForm("unlock");
                }}
              >
                <Unlock size={15} /> Unlock saved keys
              </button>
              {hasCurrentKeys && (
                <button
                  type="button"
                  className="lab-btn"
                  disabled={vaultBusy}
                  onClick={() => {
                    openVaultForm("update");
                  }}
                >
                  <Lock size={15} /> Update saved keys
                </button>
              )}
              <button
                type="button"
                className="lab-btn lab-btn-danger"
                disabled={vaultBusy}
                onClick={forgetVault}
              >
                <Trash2 size={15} /> Forget saved keys
              </button>
            </div>
          </>
        )}

        {vault.available && vault.status === "unlocked" && (
          <>
            <div className="lab-alert lab-alert-ok">
              <CheckCircle2 size={15} /> Vault unlocked for this tab. Saved provider and Meko keys
              are available above; new keys you enter can be saved with the same password.
            </div>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-primary"
                disabled={!hasCurrentKeys || vaultBusy}
                onClick={saveVaultChanges}
              >
                <Lock size={15} /> Save changes to vault
              </button>
              <button type="button" className="lab-btn" disabled={vaultBusy} onClick={lockVault}>
                <Lock size={15} /> Lock now
              </button>
              <button
                type="button"
                className="lab-btn lab-btn-danger"
                disabled={vaultBusy}
                onClick={forgetVault}
              >
                <Trash2 size={15} /> Forget saved keys
              </button>
            </div>
          </>
        )}

        {vault.available && vaultFormMode !== "closed" && (
          <div className="lab-vault-form">
            <div className="lab-form-grid">
              <label className="lab-field">
                <span className="lab-field-label">
                  {vaultFormMode === "save" ? "New vault password" : "Vault password"}
                </span>
                <input
                  type="password"
                  value={vaultPassword}
                  placeholder={
                    vaultFormMode === "save"
                      ? `At least ${String(MIN_VAULT_PASSPHRASE_LENGTH)} characters`
                      : "Password used for the vault"
                  }
                  autoComplete={vaultFormMode === "save" ? "new-password" : "current-password"}
                  onChange={(event) => {
                    setVaultPassword(event.target.value);
                  }}
                />
              </label>
              {vaultFormMode === "save" && (
                <label className="lab-field">
                  <span className="lab-field-label">Confirm vault password</span>
                  <input
                    type="password"
                    value={vaultConfirmation}
                    autoComplete="new-password"
                    onChange={(event) => {
                      setVaultConfirmation(event.target.value);
                    }}
                  />
                </label>
              )}
            </div>
            <p className="lab-muted lab-small">
              {vaultFormMode === "save"
                ? `Use at least ${String(MIN_VAULT_PASSPHRASE_LENGTH)} characters. One password encrypts both your provider key and Meko key; it cannot be recovered.`
                : vaultFormMode === "update"
                  ? "Enter your existing vault password. Your current provider and Meko keys are saved under that same password."
                  : "Unlock once for this browser tab."}
            </p>
            <div className="lab-row lab-row-wrap">
              <button
                type="button"
                className="lab-btn lab-btn-primary"
                disabled={vaultBusy || vaultPassword === ""}
                onClick={submitVaultForm}
              >
                {vaultBusy ? (
                  <Loader2 size={15} className="lab-spin" />
                ) : vaultFormMode === "unlock" ? (
                  <Unlock size={15} />
                ) : (
                  <Lock size={15} />
                )}
                {vaultFormMode === "unlock"
                  ? "Unlock"
                  : vaultFormMode === "save"
                    ? "Encrypt & save keys"
                    : "Save to vault"}
              </button>
              <button
                type="button"
                className="lab-btn"
                disabled={vaultBusy}
                onClick={closeVaultForm}
              >
                Cancel
              </button>
            </div>
            {vaultMessage !== null && (
              <div className="lab-alert lab-alert-error">
                <XCircle size={15} /> {vaultMessage}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="lab-card">
        <h2>
          <Cpu size={18} /> Context engine
        </h2>
        <p className="lab-muted">
          Both engines sit behind the same <code>ContextEngine</code> interface. Switching engines
          never changes your AI provider or model.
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
                onClick={() => { updateContext({ engine: kind }); }}
              >
                <span className="lab-engine-choice-head">
                  {kind === "native" ? <Cpu size={16} /> : <Cloud size={16} />}
                  <strong>{ENGINE_COPY[kind].title}</strong>
                  {selected && (
                    <span className="lab-badge lab-badge-ok">
                      {kind === "native" ? "Default" : "Selected"}
                    </span>
                  )}
                </span>
                <span className="lab-muted lab-small">{ENGINE_COPY[kind].body}</span>
              </button>
            );
          })}
        </div>
        <p className="lab-small lab-muted">
          Individual runs can still pick either engine in the Ask tab; this setting is the default.
        </p>
      </section>

      <PublicMcpPanel />

      <section className="lab-card">
        <div className="lab-card-head">
          <div>
            <h2>
              <Cloud size={18} /> Meko connection
            </h2>
            <p className="lab-muted">
              Optional. Needed for the Meko engine and for uploading sources to Meko. Requests go
              through same-origin proxy routes; your key is forwarded per request, never stored on
              the server, and kept in this tab only (or unlocked from the encrypted vault above).
              Get a key and datapack from{" "}
              <a href="https://mekodata.ai" target="_blank" rel="noreferrer">
                mekodata.ai
              </a>
              .
            </p>
          </div>
        </div>

        <div className="lab-form-grid">
          <div className="lab-field">
            <label className="lab-field-label" htmlFor="lab-meko-key">
              Meko API key (yours)
            </label>
            <div className="lab-key-input">
              <input
                id="lab-meko-key"
                type={showMekoKey ? "text" : "password"}
                value={contextConfig.mekoApiKey}
                placeholder="mko_tkn_…"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  updateContext({ mekoApiKey: event.target.value });
                }}
              />
              <button
                type="button"
                className="lab-key-toggle"
                aria-label={showMekoKey ? "Hide Meko API key" : "Show Meko API key"}
                aria-pressed={showMekoKey}
                onClick={() => {
                  setShowMekoKey((shown) => !shown);
                }}
              >
                {showMekoKey ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
              </button>
            </div>
            <span className="lab-field-hint">
              Kept for this tab session only. Never written to localStorage, app code, or Desktop
              files. Unlocking the vault loads the saved Meko key here.
            </span>
          </div>
          <label className="lab-field">
            <span className="lab-field-label">Meko account ID</span>
            <input
              type="text"
              value={contextConfig.mekoAccountId}
              placeholder="Your Meko account UUID"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => { updateContext({ mekoAccountId: event.target.value }); }}
            />
            <span className="lab-field-hint">
              Passed as user_id when Lab asks Meko to create a datapack.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Datapack ID (auto-filled or paste existing)</span>
            <input
              type="text"
              value={contextConfig.mekoDatapackId}
              placeholder="Auto-created on connect, or paste an existing/shared ID"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => { updateContext({ mekoDatapackId: event.target.value }); }}
            />
            <span className="lab-field-hint">Required for Meko retrieval and source uploads.</span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Profile ID</span>
            <input
              type="text"
              value={contextConfig.profileId}
              spellCheck={false}
              onChange={(event) => { updateContext({ profileId: event.target.value }); }}
            />
            <span className="lab-field-hint">
              Meko shared agent id <code>xolio:{contextConfig.profileId || "local"}</code>;
              separates experiments.
            </span>
          </label>
          <label className="lab-field">
            <span className="lab-field-label">Proxy URL (advanced)</span>
            <input
              type="url"
              value={contextConfig.mekoProxyUrl}
              placeholder="Blank = same origin /api/context/meko/*"
              spellCheck={false}
              onChange={(event) => { updateContext({ mekoProxyUrl: event.target.value }); }}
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
            disabled={mekoTest.status === "testing" || contextConfig.mekoApiKey.trim() === ""}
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
              notify("Cleared the Meko API key from this tab.", "info");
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
            {mekoTest.status === "testing" && <Loader2 size={15} className="lab-spin" />}
            {mekoTest.message}
          </div>
        )}

        {datapacks !== null && (
          <label className="lab-field">
            <span className="lab-field-label">Pick a datapack from your account</span>
            <select
              value={
                datapacks.some((item) => item.id === contextConfig.mekoDatapackId)
                  ? contextConfig.mekoDatapackId
                  : ""
              }
              onChange={(event) => { updateContext({ mekoDatapackId: event.target.value }); }}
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
          Connect &amp; prepare lists your datapacks and selects one. If none exist, Lab asks Meko
          to create a new datapack using your API key and account ID. If Meko rejects creation, you
          can paste an existing or shared datapack ID above.
        </p>

        <div className="lab-note-row">
          <span className="lab-chip">
            {preparedCount} of {summaries.length} indexed sources uploaded to the selected datapack
          </span>
          <button type="button" className="lab-link-btn" onClick={() => { goTab("sources"); }}>
            Manage/uploads in Sources
          </button>
        </div>
      </section>

      <section className="lab-card">
        <h2>
          <FolderOpen size={18} /> Desktop chat history
        </h2>
        <p className="lab-muted">
          To save chat history on your computer, Xolio asks your browser for read/write permission
          to one folder you choose (the picker starts in Desktop). It writes{" "}
          <code>{XOLIO_LAB_FILE}</code> there and leaves other files alone. A copy of every chat is
          also kept in this browser, so history survives reloads even when Desktop permission
          expires.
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
            <AlertTriangle size={15} /> Your browser needs permission again to write to the
            remembered Desktop folder <code>{desktop.folderName}</code>.
          </div>
        ) : desktop.supported ? (
          <div className="lab-alert lab-alert-info">
            <Info size={15} /> No Desktop folder is connected yet. Chats are saved in this browser
            until you grant folder access.
          </div>
        ) : (
          <div className="lab-alert lab-alert-warn">
            <AlertTriangle size={15} /> This browser cannot write directly to Desktop folders. Use
            Chrome or Edge on localhost or HTTPS, or download a chat backup below.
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
            Click “Grant Desktop permission”, then choose <strong>Allow</strong> when your browser
            asks. If the folder was moved or deleted, choose a different folder instead.
          </p>
        )}
      </section>

      <section className="lab-card">
        <h2>
          <ShieldCheck size={18} /> Privacy &amp; data
        </h2>
        <ul className="lab-plain-list">
          <li>
            <strong>Keys stay in this tab unless you vault them.</strong> The encrypted vault can
            hold your AI provider key and Meko key together under one password (AES-GCM,
            PBKDF2-SHA-256). Unlocked keys live in this tab’s session storage until you lock or
            clear them, or close the tab. Nothing is stored on Xolio’s server.
          </li>
          <li>
            <strong>Separate local context storage.</strong> Indexes, uploaded context docs, and a
            local chat mirror live in IndexedDB database <code>xolio-context</code>. Your original
            library in <code>reader-library</code> is never modified by the Lab.
          </li>
          <li>
            <strong>Desktop snapshots are plain files.</strong> When you connect a Desktop folder,{" "}
            <code>xolio-lab.json</code> saves chats, source text, clusters, summaries, and context
            links in that folder. It never contains API keys. Treat the folder like any other
            document backup.
          </li>
          <li>
            <strong>Network boundaries.</strong> Native retrieval and indexing stay on this device.
            Questions and retrieved context are sent only to your chosen AI provider. Source text
            leaves for Meko only when you upload it or use the Meko engine.
          </li>
        </ul>
      </section>
    </div>
  );
}
