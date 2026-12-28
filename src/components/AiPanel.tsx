import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { testAiConnection } from '../ai/connection';
import { describeAiError } from '../ai/errors';
import {
  CUSTOM_QUESTION_INSTRUCTION,
  PROMPT_ACTIONS,
  type PromptAction,
} from '../ai/prompt';
import { PROVIDERS, getPreset, resolveModelName } from '../ai/providers';
import { useAiConfig, validateConfig, type AiConfigState } from '../ai/settings';
import type { ProviderId } from '../ai/types';
import { useAiQuery } from '../ai/useAiQuery';
import { MIN_VAULT_PASSPHRASE_LENGTH } from '../ai/vault';
import type { SelectionInfo } from '../lib/marks';
import {
  MIN_AI_PANEL_WIDTH,
  clampAiPanelWidth,
  loadAiPanelWidth,
  maxAiPanelWidth,
  saveAiPanelWidth,
} from '../lib/panelWidth';
import { MarkdownText } from './MarkdownText';

type TestStatus = 'idle' | 'testing' | 'ok' | 'error';

const CUSTOM_MODEL_VALUE = '__custom__';

const KEYBOARD_RESIZE_STEP = 16;
const KEYBOARD_RESIZE_STEP_LARGE = 48;

interface AiPanelProps {
  readonly selection: SelectionInfo;
  readonly onClose: () => void;
}

interface AiPanelViewProps extends AiPanelProps {
  readonly ai: AiConfigState;
}

function simplifyPassage(selection: SelectionInfo): string {
  const before = selection.aiContextBefore ?? '';
  const after = selection.aiContextAfter ?? '';
  if (selection.location.kind !== 'epub' || (before === '' && after === '')) {
    return selection.text;
  }
  return [
    'Context before (reference only):',
    before,
    'Passage to simplify:',
    selection.text,
    'Context after (reference only):',
    after,
  ].join('\n\n');
}

export function AiPanel(props: AiPanelProps) {
  const ai = useAiConfig();
  return <AiPanelView {...props} ai={ai} />;
}

export function AiPanelView({ selection, onClose, ai }: AiPanelViewProps) {
  const {
    config,
    vaultStatus,
    vaultAvailable,
    updateConfig,
    resetConfig,
    saveToVault,
    unlockVault,
    lockVault,
    forgetVault,
  } = ai;
  const [settingsOpen, setSettingsOpen] = useState(() => validateConfig(config) !== null);
  const [question, setQuestion] = useState('');
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<TestStatus>('idle');
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [vaultMode, setVaultMode] = useState<'closed' | 'save' | 'unlock'>('closed');
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultConfirmation, setVaultConfirmation] = useState('');
  const [vaultMessage, setVaultMessage] = useState<string | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);
  const answerRef = useRef<HTMLElement>(null);
  const { answer, status, error, ask, stop } = useAiQuery(config);
  const [panelWidth, setPanelWidth] = useState(loadAiPanelWidth);
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [trackedSelection, setTrackedSelection] = useState(selection.text);
  if (trackedSelection !== selection.text) {
    setTrackedSelection(selection.text);
    setQuestion('');
    setLastAction(null);
  }

  const preset = getPreset(config.providerId);
  const validation = validateConfig(config);
  const modelName = resolveModelName(config);
  const hasSelection = selection.text.trim() !== '';
  const modelOptions = preset.suggestedModels;
  const modelInList = modelOptions.includes(config.model);
  const selectValue = modelInList
    ? config.model
    : config.model === '' && modelOptions.includes(preset.defaultModel)
      ? preset.defaultModel
      : CUSTOM_MODEL_VALUE;

  useEffect(() => {
    saveAiPanelWidth(panelWidth);
  }, [panelWidth]);

  const applyWidth = useCallback((next: number) => {
    setPanelWidth(clampAiPanelWidth(next));
  }, []);

  const startResize = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      dragStateRef.current = { startX: event.clientX, startWidth: panelWidth };
      const stopResize = () => {
        dragStateRef.current = null;
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', stopResize);
      };
      const handlePointerMove = (moveEvent: globalThis.PointerEvent) => {
        const drag = dragStateRef.current;
        if (drag === null) {
          return;
        }
        applyWidth(drag.startWidth + (drag.startX - moveEvent.clientX));
      };
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', stopResize);
    },
    [applyWidth, panelWidth],
  );

  const resizeWithKeyboard = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? KEYBOARD_RESIZE_STEP_LARGE : KEYBOARD_RESIZE_STEP;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        applyWidth(panelWidth + step);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        applyWidth(panelWidth - step);
      } else if (event.key === 'Home') {
        event.preventDefault();
        applyWidth(MIN_AI_PANEL_WIDTH);
      } else if (event.key === 'End') {
        event.preventDefault();
        applyWidth(maxAiPanelWidth());
      }
    },
    [applyWidth, panelWidth],
  );

  const run = useCallback(
    (instructions: string, label: string, customQuestion = '', passage = selection.text) => {
      if (validateConfig(config) !== null) {
        setSettingsOpen(true);
        return;
      }
      setLastAction(label);
      answerRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      void ask(passage, instructions, customQuestion);
    },
    [ask, config, selection.text],
  );

  const testConnection = useCallback(() => {
    const check = validateConfig(config);
    if (check !== null) {
      setTestStatus('error');
      setTestMessage(check);
      return;
    }
    setTestStatus('testing');
    setTestMessage(null);
    void (async () => {
      try {
        await testAiConnection(config);
        setTestStatus('ok');
        setTestMessage('Connected.');
      } catch (cause) {
        setTestStatus('error');
        setTestMessage(describeAiError(cause));
      }
    })();
  }, [config]);

  const closeVaultForm = useCallback(() => {
    setVaultMode('closed');
    setVaultPassword('');
    setVaultConfirmation('');
    setVaultMessage(null);
  }, []);

  const submitVault = useCallback(() => {
    if (vaultMode === 'save' && vaultPassword !== vaultConfirmation) {
      setVaultMessage('The vault passwords do not match.');
      return;
    }
    setVaultBusy(true);
    setVaultMessage(null);
    void (vaultMode === 'save' ? saveToVault(vaultPassword) : unlockVault(vaultPassword))
      .then(() => {
        closeVaultForm();
      })
      .catch((cause: unknown) => {
        setVaultMessage(cause instanceof Error ? cause.message : 'Could not update the encrypted vault.');
      })
      .finally(() => {
        setVaultBusy(false);
      });
  }, [closeVaultForm, saveToVault, unlockVault, vaultConfirmation, vaultMode, vaultPassword]);

  return (
    <aside
      className="ai-panel"
      aria-label="Ask AI"
      style={{ '--ai-panel-width': `${String(panelWidth)}px` } as CSSProperties}
    >
      <div
        className="ai-panel-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize AI panel"
        aria-valuenow={panelWidth}
        aria-valuemin={MIN_AI_PANEL_WIDTH}
        aria-valuemax={maxAiPanelWidth()}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeWithKeyboard}
      />
      <div className="ai-panel-header">
        <div className="ai-panel-title-block">
          <span className="ai-panel-title">Ask AI</span>
          <span className="ai-panel-subtitle">{`${preset.label} · ${modelName}`}</span>
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            className="icon-button"
            aria-expanded={settingsOpen}
            onClick={() => {
              setSettingsOpen((open) => !open);
            }}
          >
            Settings
          </button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close AI panel">
            Close
          </button>
        </div>
      </div>

      <div className="ai-panel-body">
        {settingsOpen && (
          <section className="ai-settings">
            <label className="ai-field">
              <span>Provider</span>
              <select
                value={config.providerId}
                onChange={(event) => {
                  updateConfig({ providerId: event.target.value as ProviderId, model: '' });
                  closeVaultForm();
                  setTestStatus('idle');
                  setTestMessage(null);
                }}
              >
                {PROVIDERS.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="ai-field">
              <span>Model</span>
              <select
                value={selectValue}
                onChange={(event) => {
                  const value = event.target.value;
                  updateConfig({ model: value === CUSTOM_MODEL_VALUE ? '' : value });
                }}
              >
                {modelOptions.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_VALUE}>Custom model…</option>
              </select>
            </label>
            {selectValue === CUSTOM_MODEL_VALUE && (
              <label className="ai-field">
                <span>Custom model name</span>
                <input
                  value={config.model}
                  placeholder={preset.defaultModel === '' ? 'model name' : preset.defaultModel}
                  spellCheck={false}
                  onChange={(event) => {
                    updateConfig({ model: event.target.value });
                  }}
                />
              </label>
            )}

            <label className="ai-field">
              <span>API key {preset.requiresApiKey ? '' : '(optional)'}</span>
              <input
                type="password"
                value={config.apiKey}
                disabled={vaultStatus !== 'none'}
                placeholder={preset.apiKeyHint}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  updateConfig({ apiKey: event.target.value });
                  setTestStatus('idle');
                  setTestMessage(null);
                }}
              />
            </label>

            {(preset.requiresBaseUrl || preset.baseUrlEditable) && (
              <label className="ai-field">
                <span>Base URL</span>
                <input
                  value={config.baseUrl}
                  placeholder={preset.defaultBaseUrl}
                  spellCheck={false}
                  onChange={(event) => {
                    updateConfig({ baseUrl: event.target.value });
                    closeVaultForm();
                    setTestStatus('idle');
                    setTestMessage(null);
                  }}
                />
              </label>
            )}

            {preset.corsNote !== undefined && <p className="ai-hint ai-warning">{preset.corsNote}</p>}

            <section className="ai-vault" aria-label="Secure key storage">
              {vaultStatus === 'none' && (
                <>
                  <p className="ai-hint">
                    Your key stays in memory for this tab only. Save it in the encrypted vault to
                    keep it across browser restarts.
                  </p>
                  {vaultAvailable ? (
                    <button
                      type="button"
                      className="icon-button"
                      disabled={config.apiKey.trim() === ''}
                      onClick={() => {
                        setVaultMode('save');
                        setVaultMessage(null);
                      }}
                    >
                      Save key securely
                    </button>
                  ) : (
                    <p className="ai-hint ai-warning">
                      Permanent encrypted storage becomes available on HTTPS. It is unavailable on
                      this development address, but the temporary tab key still works.
                    </p>
                  )}
                </>
              )}
              {vaultStatus === 'locked' && vaultAvailable && (
                <>
                  <p className="ai-hint">An encrypted key is saved on this device and is locked.</p>
                  <div className="ai-settings-actions">
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => {
                        setVaultMode('unlock');
                        setVaultMessage(null);
                      }}
                    >
                      Unlock saved key
                    </button>
                    <button type="button" className="icon-button" onClick={() => {
                      forgetVault();
                      closeVaultForm();
                    }}>
                      Forget saved key
                    </button>
                  </div>
                </>
              )}
              {vaultStatus === 'locked' && !vaultAvailable && (
                <>
                  <p className="ai-warning">
                    This saved key can only be unlocked over HTTPS. Nothing has been deleted.
                  </p>
                  <button type="button" className="icon-button" onClick={forgetVault}>
                    Forget saved key
                  </button>
                </>
              )}
              {vaultStatus === 'unlocked' && (
                <>
                  <p className="ai-ok">Encrypted key unlocked for this browser session.</p>
                  <div className="ai-settings-actions">
                    <button type="button" className="icon-button" onClick={() => {
                      lockVault();
                      closeVaultForm();
                    }}>
                      Lock now
                    </button>
                    <button type="button" className="icon-button" onClick={() => {
                      forgetVault();
                      closeVaultForm();
                    }}>
                      Forget saved key
                    </button>
                  </div>
                </>
              )}

              {vaultAvailable && vaultMode !== 'closed' && (
                <div className="ai-vault-form">
                  <label className="ai-field">
                    <span>Vault password</span>
                    <input
                      type="password"
                      value={vaultPassword}
                      autoComplete={vaultMode === 'save' ? 'new-password' : 'current-password'}
                      onChange={(event) => { setVaultPassword(event.target.value); }}
                    />
                  </label>
                  {vaultMode === 'save' && (
                    <label className="ai-field">
                      <span>Confirm vault password</span>
                      <input
                        type="password"
                        value={vaultConfirmation}
                        autoComplete="new-password"
                        onChange={(event) => { setVaultConfirmation(event.target.value); }}
                      />
                    </label>
                  )}
                  <p className="ai-hint">
                    {vaultMode === 'save'
                      ? `Use at least ${String(MIN_VAULT_PASSPHRASE_LENGTH)} characters. You will enter it once after reopening Xolio; it cannot be recovered.`
                      : 'Unlock once for this browser session.'}
                  </p>
                  <div className="ai-settings-actions">
                    <button
                      type="button"
                      className="primary-button"
                      disabled={vaultBusy || vaultPassword === ''}
                      onClick={submitVault}
                    >
                      {vaultBusy ? 'Working…' : vaultMode === 'save' ? 'Encrypt and save' : 'Unlock'}
                    </button>
                    <button type="button" className="icon-button" disabled={vaultBusy} onClick={closeVaultForm}>
                      Cancel
                    </button>
                  </div>
                  {vaultMessage !== null && <span className="ai-inline-error">{vaultMessage}</span>}
                </div>
              )}
            </section>

            <div className="ai-settings-actions">
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  stop();
                  resetConfig();
                  closeVaultForm();
                  setTestStatus('idle');
                  setTestMessage(null);
                }}
              >
                Clear AI settings
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={testConnection}
                disabled={testStatus === 'testing'}
              >
                {testStatus === 'testing' ? 'Testing…' : 'Test connection'}
              </button>
              {testStatus === 'ok' && testMessage !== null && (
                <span className="ai-ok">{testMessage}</span>
              )}
              {testStatus === 'error' && testMessage !== null && (
                <span className="ai-inline-error">{testMessage}</span>
              )}
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  setSettingsOpen(false);
                }}
              >
                Done
              </button>
            </div>

            <p className="ai-hint">
              Your selected passage and question are sent to the chosen provider or endpoint when
              you ask. Your key stays in memory for this tab only unless you save it in the
              encrypted vault. Only use an endpoint you trust.
            </p>
          </section>
        )}

        <section className="ai-selection">
          <span className="ai-section-label">Selected text</span>
          {hasSelection ? (
            <>
              <blockquote className="ai-quote">{selection.text}</blockquote>
              <p className="ai-hint">{`${selection.text.length.toLocaleString()} characters selected.`}</p>
            </>
          ) : (
            <p className="ai-hint">Select a passage in the book to ask about it.</p>
          )}
        </section>

        <section className="ai-question">
          <span className="ai-section-label">Ask about this passage</span>
          <div className="ai-action-grid">
            {PROMPT_ACTIONS.map((action: PromptAction) => (
              <button
                key={action.id}
                type="button"
                className="icon-button"
                disabled={!hasSelection}
                onClick={() => {
                  run(
                    action.id === 'simplify'
                      ? `${action.instruction} Rewrite only the marked passage; use the surrounding context only to preserve meaning.`
                      : action.instruction,
                    action.label,
                    question,
                    action.id === 'simplify' ? simplifyPassage(selection) : selection.text,
                  );
                }}
              >
                {action.label}
              </button>
            ))}
          </div>
          <label className="ai-field">
            <span>Custom question (optional)</span>
            <textarea
              rows={2}
              value={question}
              placeholder="e.g. Which assumptions does this argument rely on?"
              onChange={(event) => {
                setQuestion(event.target.value);
              }}
            />
          </label>
          <div className="ai-actions">
            {status === 'streaming' ? (
              <button type="button" className="icon-button" onClick={stop}>
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="primary-button ai-ask"
                onClick={() => {
                  run(CUSTOM_QUESTION_INSTRUCTION, 'Custom question', question);
                }}
                disabled={!hasSelection || question.trim() === ''}
              >
                Ask
              </button>
            )}
            {validation !== null && <span className="ai-inline-error">{validation}</span>}
          </div>
        </section>

        <section ref={answerRef} className="ai-answer-section" aria-live="polite">
          <span className="ai-section-label">
            {lastAction === null ? 'Answer' : `Answer · ${lastAction}`}
          </span>
          {error !== null && <div className="ai-error">{error}</div>}
          {answer === '' && error === null && (
            <p className="ai-hint">
              {status === 'streaming' ? 'Waiting for the model…' : 'The answer will appear here.'}
            </p>
          )}
          {answer !== '' && <MarkdownText text={answer} className="ai-answer" />}
        </section>
      </div>
    </aside>
  );
}
