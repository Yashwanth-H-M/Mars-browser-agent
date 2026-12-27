// The side panel. A view: it draws the worker's events and sends commands; it holds no state a run depends on, and it
// never reads the conversation stores.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  capabilityOf,
  keySlot,
  modelDestination,
  DEFAULT_SETTINGS,
  keysStorage,
  providersStorage,
  settingsStorage,
} from '@src/store/settings';
import type { ProviderConfig } from '@src/store/settings';
import type { LivePair, ModelRef, PermissionMode } from '@src/store/types';
import { makePair } from '@src/llm/profiles';
import type { ReasoningEffort } from '@src/llm/catalogue';
import { useStorage } from '@src/ui/hooks';
import { setLanguage, t, useLanguage } from '@src/ui/i18n';
import { applyTheme } from '@src/ui/theme';
import { PanelClient, panelTabId } from './client';
import { Composer, pickModel, sameModel, shortcutOptions } from './Composer';
import type { LauncherItem, ModelChoice, PendingFile } from './Composer';
import { attachmentKind, MAX_FILE, MAX_FILES } from '@src/store/attachments';
import { voiceSender } from '@src/ui/voice';
import { discardDraftBlobs, newId, putBlob } from '@src/store/conversations';
import { INITIAL, isActive, reduce } from './state';
import { Transcript } from './Transcript';
import { HistoryDrawer } from './History';
import { Cards, containsCardNumber } from './Cards';
import { NoticeCard } from './NoticeCard';
import { WhatsNewCard, useWhatsNew } from './WhatsNewCard';

import { TabBar } from './TabBar';
import { QueueList, RunBar } from './RunControls';
import type { MessageKey } from '@src/ui/i18n';
import type { PanelCommand } from '@src/ui/protocol';
import en from '@src/ui/locales/en.json';
import { installTestHook } from './test-hook';
import type { SavedShortcut } from '@src/store/shortcuts';
import { useShortcuts } from '@src/ui/shortcuts';
import { AutoNotice } from '@src/ui/auto-notice';
import { ChevronIcon, FileIcon, HistoryIcon, NewChatIcon, PromptIcon, SettingsIcon } from '@src/ui/icons';

import { PromptDashboard } from './PromptDashboard';

const NO_PROVIDERS: ProviderConfig[] = [];
const NO_KEYS: Record<string, string> = {};

const STARTERS = [
  { label: 'Summarize this page', text: 'Summarize this page and cite the key evidence.' },
  { label: 'Compare sources', text: 'Compare the selected sources, cite differences and flag gaps.' },
  { label: 'Research a topic', text: 'Find reliable sources and compare their conclusions about ' },
];

/**
 * Brings a conversation's own tab to the front with its panel open. `sidePanel.open` needs the user's gesture, so it is
 * called before any await; the conversation's panel is already enabled on its tabs.
 */
function showTab(tabId: number): void {
  chrome.sidePanel.open({ tabId }).catch(() => undefined);
  void chrome.tabs
    .update(tabId, { active: true })
    .then(tab => (tab ? chrome.windows.update(tab.windowId, { focused: true }) : undefined))
    .catch(() => undefined);
}

/** Saves text as a file from the panel, through an anchor's download. */
function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Local summary omits raw prompts, model reasoning, page text and tool arguments. */
function saveSummary(state: typeof INITIAL) {
  const counts = new Map<string, number>();
  for (const entry of state.entries) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
  downloadText(
    'mars-task-summary.md',
    [
      '# Mars task summary',
      'Status · ' + state.status,
      'Tabs · ' + state.tabs.length,
      ...Array.from(counts, ([k, n]) => k + ' · ' + n),
    ].join('\n'),
  );
}
export function App() {
  const [client, setClient] = useState<PanelClient | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [state, dispatch] = useReducer(reduce, INITIAL);
  // Mode, model and effort chosen before the first message of a new conversation.
  const [draftMode, setDraftMode] = useState<PermissionMode | null>(null);
  useEffect(() => {
    let created: PanelClient | null = null;
    panelTabId()
      .then(tabId => {
        installTestHook(tabId);
        created = new PanelClient(tabId);
        created.onEvent(event => {
          // An export arrives as Markdown for this panel, and is saved as a file.
          if (event.type === 'export') downloadText(event.filename, event.markdown);
          dispatch(event);
        });
        created.subscribe();
        setClient(created);
      })
      .catch(error => setFailure(String(error)));
    return () => created?.close();
  }, []);
  return (
    <Workspace
      key={state.draftId}
      state={state}
      client={client}
      failure={failure}
      draftMode={draftMode}
      setDraftMode={setDraftMode}
      resetDraft={() => dispatch({ type: 'new-draft' })}
    />
  );
}

// Keep the port alive across binds, but never reuse a composer's local state in another conversation.
function Workspace({
  state,
  client,
  failure,
  draftMode,
  setDraftMode,
  resetDraft,
}: {
  state: typeof INITIAL;
  client: PanelClient | null;
  failure: string | null;
  draftMode: PermissionMode | null;
  setDraftMode: (value: PermissionMode | null) => void;
  resetDraft: () => void;
}) {
  useLanguage();
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const providers = useStorage(providersStorage, NO_PROVIDERS);
  // The no-model card waits for the providers to be read, so it does not flash while the panel opens.
  const providersRead = useSyncExternalStore(providersStorage.subscribe, () => providersStorage.getSnapshot() !== null);
  const apiKeys = useStorage(keysStorage, NO_KEYS);
  const whatsNew = useWhatsNew();
  const transcribe = useMemo(() => {
    const send = voiceSender(settings, providers, apiKeys);
    return send
      ? (audio: Uint8Array) => {
          client?.send({ type: 'voice-used' });
          return send(audio);
        }
      : null;
  }, [settings, providers, apiKeys, client]);
  const [draftPair, setDraftPair] = useState<LivePair | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [promptDashboardOpen, setPromptDashboardOpen] = useState(false);
  const activePromptName = useMemo(() => {
    const presets =
      settings.customPrompts && settings.customPrompts.length > 0
        ? settings.customPrompts
        : DEFAULT_SETTINGS.customPrompts;
    const active = presets.find(p => p.id === (settings.activePromptId || 'default'));
    return active?.name || 'Default';
  }, [settings.customPrompts, settings.activePromptId]);
  const shortcuts = useShortcuts();
  const [autoNotice, setAutoNotice] = useState(false);
  const [needsTurbo, setNeedsTurbo] = useState(false);
  /** A message held back because it looks like a card number. */
  const [held, setHeld] = useState<string | null>(null);
  /** Tabs picked with @ before the conversation exists; shared with the first message. */
  const [pendingTabs, setPendingTabs] = useState<Array<{ tabId: number; title: string }>>([]);
  const [confirmNewChat, setConfirmNewChat] = useState(false);
  /** Text to put back into the composer: queued messages returned on Stop, or one taken back to edit. */
  const [draft, setDraft] = useState('');
  /** Files attached to the next message, already in the blob store. */
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  // Selections arrive from the context menu as quote chips for the next message.
  const [quotes, setQuotes] = useState<Array<{ text: string; url: string; title: string }>>([]);
  const quotesTaken = useRef(0);
  // A screenshot of the tab arrives from the worker as a file for the next message.
  const taken = useRef(0);

  const pending = useRef(new Map<string, string | undefined>());
  const generation = useRef(0);
  const releaseFiles = useCallback((sent = false) => {
    generation.current++;
    for (const preview of pending.current.values()) if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
    if (!sent) void discardDraftBlobs([...pending.current.keys()]).catch(() => undefined);
    pending.current.clear();
  }, []);
  useLayoutEffect(() => () => releaseFiles(), [releaseFiles]);

  useEffect(() => {
    const fresh = state.selections.slice(Math.min(quotesTaken.current, state.selections.length));
    quotesTaken.current = state.selections.length;
    if (fresh.length) setQuotes(current => [...current, ...fresh]);
  }, [state.selections]);
  useEffect(() => {
    const fresh = state.attached.slice(Math.min(taken.current, state.attached.length));
    taken.current = state.attached.length;
    for (const f of fresh) pending.current.set(f.ref.id, f.preview);
    // Never past the cap, even when a screenshot arrives after other files filled the message.
    if (fresh.length) setFiles(current => [...current, ...fresh].slice(0, MAX_FILES));
  }, [state.attached]);
  const clearFiles = (sent = false) => {
    releaseFiles(sent);
    setFiles([]);
    setAttachError(null);
  };
  /**
   * The panel writes an attached file to the blob store itself, since a port carries JSON, and sends its id; the
   * worker checks it again and moves it to the conversation when the message is sent.
   */
  const attach = async (list: File[]) => {
    setAttachError(null);
    const started = generation.current;
    let room = MAX_FILES - files.length;
    for (const file of list) {
      if (room <= 0) {
        setAttachError(t('composer.attachFull', { count: MAX_FILES }));
        break;
      }
      const kind = attachmentKind(file.name, file.type);
      if ('refused' in kind) {
        setAttachError(t(`attach.refused.${kind.reason}`, { name: file.name }));
        continue;
      }
      if (file.size > MAX_FILE) {
        setAttachError(t('composer.attachTooLarge', { name: file.name }));
        continue;
      }
      const ref = { id: newId(), name: file.name || 'pasted-image.png', mimeType: file.type, size: file.size };
      try {
        await putBlob({ ...ref, conversationId: '', data: file, createdAt: new Date().toISOString() });
      } catch {
        if (started !== generation.current) return;
        setAttachError(t('composer.attachFailed', { name: file.name }));
        continue;
      }
      if (started !== generation.current || pending.current.size >= MAX_FILES) {
        void discardDraftBlobs([ref.id]).catch(() => undefined);
        return;
      }
      room--;
      const preview = kind.kind === 'image' ? URL.createObjectURL(file) : undefined;
      pending.current.set(ref.id, preview);
      setFiles(current => [...current, { ref, preview }]);
    }
  };
  useEffect(() => {
    if (state.returned.length) setDraft(state.returned.map(q => q.text).join('\n'));
  }, [state.returned]);
  const queryHistory = useCallback((query: string) => client?.send({ type: 'history', query }), [client]);

  useEffect(() => void setLanguage(settings.uiLanguage), [settings.uiLanguage]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);

  const conversation = state.conversation;
  const mode: PermissionMode = conversation?.mode ?? draftMode ?? settings.defaultMode;
  const chat = mode === 'chat';
  useEffect(() => setNeedsTurbo(false), [mode, state.conversationId]);
  const models: ModelChoice[] = useMemo(
    () =>
      providers.flatMap(p =>
        p.models
          .filter(m => chat || !m.noToolCalling)
          .map(m => {
            const ref = { providerId: p.id, model: m.name, destination: modelDestination(p, apiKeys) };
            return { ref, label: `${m.name} · ${p.name}`, name: m.name, capability: capabilityOf(providers, ref) };
          }),
      ),
    [providers, chat, apiKeys],
  );

  // Defaults are for new tasks. Never silently re-route an existing conversation.
  const fallback = pickModel(models, settings.defaultModel);
  const made = fallback ? makePair(fallback, settings.reasoning, capabilityOf(providers, fallback)) : null;
  const pair = state.conversationId ? state.live : (draftPair ?? made);
  // A new chat makes its pair once, when the settings and providers are read, and holds it as its draft until the first
  // message, even if another tab changes the defaults meanwhile.
  const settingsRead = useSyncExternalStore(settingsStorage.subscribe, () => settingsStorage.getSnapshot() !== null);
  useEffect(() => {
    if (state.conversationId) setDraftPair(null);
    else if (!draftPair && made && settingsRead && providersRead) setDraftPair(made);
  }, [state.conversationId, draftPair, made, settingsRead, providersRead]);
  const model =
    models.find(m => sameModel(m.ref, pair?.model) && m.ref.destination === pair?.model.destination)?.ref ?? null;
  const selected = providers.find(p => p.id === model?.providerId);
  const missingKey =
    selected && ['openai', 'anthropic', 'openrouter', 'gemini'].includes(selected.kind) && !apiKeys[keySlot(selected)];
  const reasoning: ReasoningEffort = pair?.reasoning ?? 'none';
  /** A model or effort chosen in the picker: the conversation's, or the draft's; the latest is the default too. */
  const choose = (next: LivePair) => {
    if (state.conversationId) {
      client?.send({ type: 'set-model', conversationId: state.conversationId, ...next });
      return;
    }
    setDraftPair(next);
    void settingsStorage.set(s => ({ ...s, defaultModel: next.model, reasoning: next.reasoning }));
  };
  const active = isActive(state.status);
  const startRun = (command: PanelCommand) => {
    client?.send(command);
  };
  const history = state.entries.filter(e => e.kind === 'user').map(e => (e as { text: string }).text);

  /**
   * The mode for this conversation, or the next one; the latest choice is the default for new conversations too. The
   * first switch to Auto explains it once.
   */
  const changeMode = (next: PermissionMode) => {
    if (chat !== (next === 'chat')) {
      if (active) return;
      if (state.conversationId) newChat();
      setPendingTabs([]);
      setHeld(null);
      setQuotes([]);
      clearFiles();
      setAutoNotice(false);
      setDraftMode(next);
      void settingsStorage.set(s => ({ ...s, defaultMode: next }));
      return;
    }
    if (next === 'auto' && !settings.autoNoticeShown) setAutoNotice(true);
    if (state.conversationId) {
      client?.send({ type: 'set-mode', conversationId: state.conversationId, mode: next });
      return;
    }
    setDraftMode(next);
    void settingsStorage.set(s => ({ ...s, defaultMode: next }));
  };
  const keys = useRef({ changeMode, mode });
  keys.current = { changeMode, mode };

  // The panel's keys. Esc stops the run; a focused write card, the launcher, a menu or a dialog takes it first.
  // Ctrl/Cmd+/ focuses the input, and Ctrl/Cmd+Shift+P switches the mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key === '/') {
        e.preventDefault();
        document.querySelector<HTMLTextAreaElement>('#nb-composer-input')?.focus();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        keys.current.changeMode(keys.current.mode === 'ask' ? 'auto' : 'ask');
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]') || document.activeElement?.closest('[role="menu"]')) return;
      if (isActive(state.status) && state.conversationId && client) {
        client.send({ type: 'stop', conversationId: state.conversationId });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state.status, state.conversationId, client]);

  const newChat = (confirmed = false) => {
    if (isActive(state.status) && !confirmed) {
      setConfirmNewChat(true);
      return;
    }
    setConfirmNewChat(false);
    setDraftMode(null);
    setDraftPair(null);
    setPendingTabs([]);
    if (!state.conversationId) resetDraft();
    if (client) client.send({ type: 'new-chat', tabId: client.tabId });
  };

  /**
   * Sends what the composer holds with `text`. A shortcut adds its start page, mode and model; while the agent works,
   * the text joins the queue and the start page is not opened.
   */
  const sendMessage = (
    text: string,
    extra: { mode?: PermissionMode; model?: ModelRef; startUrl?: string; shortcut?: true } = {},
  ): void => {
    if (!client) return;
    // `/compact` compacts the conversation now, or at the next turn boundary of a run.
    if (!chat && text.trim() === '/compact') {
      if (state.conversationId) client.send({ type: 'compact', conversationId: state.conversationId });
      return;
    }
    if (text.trim() === '/new') return newChat();
    if (held !== text && containsCardNumber(text)) {
      setHeld(text);
      return;
    }
    setHeld(null);
    if (active && state.conversationId) {
      client.send({
        type: 'queue',
        conversationId: state.conversationId,
        queueScope: state.queueScope,
        id: crypto.randomUUID(),
        text,
        attachments: [],
        context: [],
      });
      return;
    }
    if (!model) return;
    const chosenModel =
      !state.conversationId && extra.model ? (models.find(m => sameModel(m.ref, extra.model))?.ref ?? model) : model;
    startRun({
      type: 'send',
      tabId: client.tabId,
      conversationId: state.conversationId,
      text,
      attachments: chat ? [] : files.map(f => f.ref),
      context: chat
        ? []
        : [
            ...pendingTabs.map(p => ({ kind: 'tab' as const, tabId: p.tabId })),
            ...quotes.map(q => ({ kind: 'selection' as const, ...q })),
          ],
      mode: chat ? 'chat' : (extra.mode ?? mode),
      model: chosenModel,
      reasoning,
      ...(!chat && extra.startUrl ? { startUrl: extra.startUrl } : {}),
      ...(!chat && extra.shortcut ? { shortcut: true as const } : {}),
    });
    setPendingTabs([]);
    setQuotes([]);
    clearFiles(true);
  };

  const runShortcut = (s: SavedShortcut) => {
    if (!model) return false;
    const options = shortcutOptions(s, mode, active);
    setNeedsTurbo(options === null);
    if (!options) return false;
    sendMessage(s.text, options);
    return true;
  };

  const onLaunch = (item: LauncherItem) => {
    if (item.kind === 'shortcut') return runShortcut(item.shortcut);
    sendMessage(`/${item.command}`);
    return true;
  };

  const [site, setSite] = useState('');
  useEffect(() => {
    if (!client || chat) return;
    let alive = true,
      revision = 0;
    const read = async (id: number) => {
      if (id !== client.tabId) return;
      const tag = ++revision;
      const tab = await chrome.tabs.get(id).catch(() => null);
      if (!alive || revision !== tag) return;
      try {
        const u = new URL(tab?.url ?? '');
        setSite(['https:', 'http:'].includes(u.protocol) ? u.hostname : '');
      } catch {
        setSite('');
      }
    };
    void read(client.tabId);
    chrome.tabs.onUpdated.addListener(read);
    return () => {
      alive = false;
      chrome.tabs.onUpdated.removeListener(read);
    };
  }, [client, chat]);
  if (failure) return <p className="p-4 text-sm text-red-700 dark:text-red-300">{failure}</p>;
  // The quick start above the composer: at most three pinned shortcuts, or the fixed starters.
  const pinned = shortcuts.filter(s => s.pinned).slice(0, 3);
  const starters = pinned.length
    ? pinned.map(s => ({ key: s.id, label: s.description || `/${s.name}`, title: s.text, run: () => runShortcut(s) }))
    : STARTERS.map(s => ({
        key: s.label,
        label: s.label,
        title: s.text,
        run: () => {
          setDraft(s.text);
          requestAnimationFrame(() => document.getElementById('nb-composer-input')?.focus());
        },
      }));
  const empty = !state.entries.length && !state.streaming;

  return (
    <div className="workshop flex h-full flex-col">
      <header className="work-head">
        <div className="mars-brand">
          <img src="/mars.svg" alt="" width="26" />
          Mars
        </div>
        <h1 className="sr-only">{conversation?.title || t('panel.newChat')}</h1>
        <div className="work-actions">
          {!empty && (
            <IconButton label="Save task summary" onClick={() => saveSummary(state)}>
              <FileIcon size={16} />
            </IconButton>
          )}
          <IconButton label={t('panel.newChat')} onClick={() => newChat(confirmNewChat)}>
            <NewChatIcon size={15} />
          </IconButton>
          {/* Recent tasks opens once the conversation in this tab stops; other tabs' panels are free. */}
          <IconButton
            label={t('history.title')}
            title={active ? t('history.busy') : undefined}
            disabled={active}
            onClick={() => setHistoryOpen(true)}>
            <HistoryIcon size={15} />
          </IconButton>
          <IconButton label={t('panel.settings')} onClick={() => void chrome.runtime.openOptionsPage()}>
            <SettingsIcon size={15} />
          </IconButton>
        </div>
      </header>
      <div className="scope-line">
        <span className="scope-title">
          <span className="scope-dot" data-ready={!chat && !!site} />
          {chat ? 'Chat · No page access' : site || 'No web page selected'}
        </span>
        {!chat && (
          <button
            className="persona"
            aria-label={'System prompt · ' + activePromptName}
            onClick={() => setPromptDashboardOpen(true)}>
            <PromptIcon size={14} />
            <span>{activePromptName}</span>
            <ChevronIcon size={12} />
          </button>
        )}
      </div>
      {active && (
        <div className="run-strip" role="status">
          <span className="pulse" />
          {state.status === 'awaiting_user' ? 'Waiting for your input' : 'Working'}
          <span>{chat ? 'Chat' : mode === 'auto' ? 'Turbo' : 'Agent'} · Esc to stop</span>
        </div>
      )}
      {confirmNewChat ? (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <span className="flex-1">{t('panel.newChatRunning')}</span>
          <button type="button" className="underline" onClick={() => newChat(true)}>
            {t('panel.newChatConfirm')}
          </button>
          <button type="button" className="underline" onClick={() => setConfirmNewChat(false)}>
            {t('common.cancel')}
          </button>
        </div>
      ) : null}
      {!empty ? (
        <Transcript
          entries={state.entries}
          streaming={state.streaming}
          live={
            state.status === 'running' || state.status === 'awaiting_user'
              ? { startedAt: state.startedAt, waiting: state.status === 'awaiting_user' }
              : undefined
          }
          actions={
            state.conversationId && client
              ? {
                  idle: !active,
                  edit: (entryId, text) =>
                    startRun({ type: 'edit', conversationId: state.conversationId!, entryId, text }),
                  restart: entryId => startRun({ type: 'restart', conversationId: state.conversationId!, entryId }),
                  retry: () => startRun({ type: 'retry', conversationId: state.conversationId! }),
                }
              : undefined
          }
        />
      ) : (
        <div className="mars-main">
          {state.loaded && providersRead ? (
            <div className="mars-home">
              <div className="orbit-print" aria-hidden="true">
                <i />
              </div>
              <h2>
                {!model
                  ? 'Connect a model'
                  : missingKey
                    ? 'Reconnect your key'
                    : chat
                      ? 'What’s on your mind?'
                      : 'What’s the goal?'}
              </h2>
              <p>
                {!model
                  ? 'Choose a cloud API or local model.'
                  : missingKey
                    ? 'Session keys expire when the browser closes.'
                    : chat
                      ? 'Chat sends text to your model. Switch to Agent in a new thread to use browser tools.'
                      : 'Work across tabs. Steer the task or stop at any time.'}
              </p>
              {!model || missingKey ? (
                <button
                  className="connect-link"
                  onClick={() =>
                    void chrome.tabs.create({
                      url: chrome.runtime.getURL(!model ? '/welcome.html' : '/options.html#providers'),
                    })
                  }>
                  {!model ? 'Open setup' : 'Add a session key'} →
                </button>
              ) : null}
              {!chat && model && !missingKey && !whatsNew ? (
                <div className="starter-list">
                  <h3 className="mars-caption-label">{pinned.length ? 'Pinned shortcuts' : 'Try a task'}</h3>
                  {starters.map((s, i) => (
                    <button type="button" key={s.key} title={s.title} onClick={s.run}>
                      <span aria-hidden="true">
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 20 20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round">
                          <path
                            d={
                              pinned.length
                                ? 'M8 3h7l-1 5 2 3H6l2-3zM11 11v6'
                                : [
                                    'M3 5h14M3 10h14M3 15h9',
                                    'M3 6h14l-3-3M17 14H3l3 3',
                                    'M14 14l4 4M15 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0',
                                  ][i]
                            }
                          />
                        </svg>
                      </span>
                      <b>{s.label}</b>
                      <span aria-hidden="true">{pinned.length ? '↗' : '↖'}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <p role="status" className="loading-panel">
              <span className="pulse" />
              {t('panel.loading')}
            </p>
          )}
        </div>
      )}
      <HistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        items={state.history}
        currentId={state.conversationId}
        onQuery={queryHistory}
        onOpen={id => {
          setHistoryOpen(false);
          if (!client) return;
          // A conversation with tabs in this session is shown in its own tab, not copied here (the worker sets that
          // tab's panel back to it); any other is only shown in this panel until the user takes it up.
          const tabs = state.history.find(item => item.id === id)?.tabs ?? [];
          if (tabs.length && !tabs.includes(client.tabId)) showTab(tabs[0]);
          client.send({ type: 'open', conversationId: id, tabId: client.tabId });
        }}
        onRename={(id, title) => client?.send({ type: 'rename', conversationId: id, title })}
        agentTabsOnEnd={settings.agentTabsOnEnd}
        onExport={id => client?.send({ type: 'export', conversationId: id })}
        onDelete={(id, closeAgentTabs, remember) => {
          if (remember) void settingsStorage.set(s => ({ ...s, agentTabsOnEnd: closeAgentTabs ? 'close' : 'keep' }));
          client?.send({ type: 'delete', conversationId: id, closeAgentTabs });
        }}
      />
      <PromptDashboard open={promptDashboardOpen} onOpenChange={setPromptDashboardOpen} settings={settings} />
      <div role="status" aria-live="polite" className="sr-only">
        {t(`status.${state.status}`)}
      </div>
      <Cards
        prompts={state.prompts}
        answer={(promptId, answer) => client?.send({ type: 'answer', promptId, answer })}
      />
      {!chat &&
        state.progress &&
        (active || state.status === 'interrupted' || state.status === 'capped' || state.progress.pending > 0) && (
          <div role="status" className="px-3 py-1 text-xs">
            {t('activity.progress', {
              verified: state.progress.verified,
              pending: state.progress.pending,
              remaining: state.progress.remaining,
            })}
          </div>
        )}
      <RunBar
        status={state.status}
        onContinue={() => state.conversationId && startRun({ type: 'continue', conversationId: state.conversationId })}
        onResume={() => state.conversationId && startRun({ type: 'resume', conversationId: state.conversationId })}
      />
      <QueueList
        items={state.queue}
        onEdit={item => {
          if (!state.conversationId) return;
          client?.send({ type: 'unqueue', conversationId: state.conversationId, id: item.id });
          setDraft(item.text);
        }}
        onDelete={item =>
          state.conversationId && client?.send({ type: 'unqueue', conversationId: state.conversationId, id: item.id })
        }
      />
      {!chat && (
        <TabBar
          tabs={state.conversationId ? state.tabs : pendingTabs.map(p => ({ ...p, url: '', origin: 'user' as const }))}
          onUnshare={tabId => {
            if (state.conversationId)
              client?.send({ type: 'unshare-tab', conversationId: state.conversationId, tabId });
            else setPendingTabs(tabs => tabs.filter(p => p.tabId !== tabId));
          }}
        />
      )}
      <Composer
        active={active}
        mode={mode}
        model={model}
        models={models}
        noModel={!active && providersRead && (!models.length || !!missingKey)}
        history={history}
        notice={
          <>
            {whatsNew ? <WhatsNewCard release={whatsNew} /> : null}

            {needsTurbo && mode === 'ask' && !active ? (
              <NoticeCard alert title="This shortcut uses Turbo" onClose={() => setNeedsTurbo(false)}>
                Nothing was sent. To allow routine actions with fewer prompts, select Turbo in the mode menu and run the
                shortcut again.
              </NoticeCard>
            ) : attachError ? (
              <p className="text-xs text-amber-700 dark:text-amber-300" role="alert">
                {attachError}
              </p>
            ) : autoNotice ? (
              <AutoNotice onDone={() => setAutoNotice(false)} />
            ) : !empty && providersRead && (!models.length || missingKey) ? (
              <NoticeCard
                title={t('composer.needModelTitle')}
                action={{
                  label: t('composer.setUpModel'),
                  run: () => void chrome.tabs.create({ url: chrome.runtime.getURL('/options.html#providers') }),
                }}>
                {t('composer.needModel')}
              </NoticeCard>
            ) : !model && providersRead && models.length > 0 ? (
              <p role="status" className="text-xs text-nb-muted">
                {t('composer.reselect')}
              </p>
            ) : held ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {t('composer.cardWarning')}{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    const text = held;
                    setHeld(null);
                    if (client && text)
                      startRun({
                        type: 'send',
                        tabId: client.tabId,
                        conversationId: state.conversationId,
                        text,
                        attachments: [],
                        context: [],
                        mode,
                        model,
                        reasoning,
                      });
                  }}>
                  {t('composer.sendAnyway')}
                </button>
              </p>
            ) : state.error ? (
              <p className="text-xs text-red-700 dark:text-red-300">
                {state.error in en ? t(state.error as MessageKey) : state.error}
              </p>
            ) : null}
          </>
        }
        draft={draft}
        onDraftUsed={() => setDraft('')}
        onSend={sendMessage}
        shortcuts={chat ? [] : shortcuts}
        onLaunch={chat ? undefined : onLaunch}
        files={chat ? [] : files}
        quotes={chat ? [] : quotes}
        onRemoveQuote={index => setQuotes(current => current.filter((_, i) => i !== index))}
        transcribe={chat ? undefined : transcribe}
        voiceThread={state.conversationId}
        onOpenSettings={section => void chrome.tabs.create({ url: chrome.runtime.getURL(`/options.html#${section}`) })}
        onAttach={chat ? undefined : list => void attach(list)}
        onScreenshot={
          chat
            ? undefined
            : () =>
                client?.send({
                  type: 'screenshot-tab',
                  tabId: client.tabId,
                  conversationId: state.conversationId,
                  draftId: state.draftId,
                })
        }
        onRemoveFile={id => {
          const preview = pending.current.get(id);
          if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
          pending.current.delete(id);
          void discardDraftBlobs([id]).catch(() => undefined);
          setFiles(current => current.filter(f => f.ref.id !== id));
          setAttachError(null);
        }}
        sharedTabs={[client?.tabId ?? -1, ...state.tabs.map(x => x.tabId), ...pendingTabs.map(p => p.tabId)]}
        onShareTab={
          chat
            ? undefined
            : tab => {
                if (state.conversationId)
                  client?.send({ type: 'share-tab', conversationId: state.conversationId, tabId: tab.tabId });
                else setPendingTabs(tabs => [...tabs, tab]);
              }
        }
        onStop={() => state.conversationId && client?.send({ type: 'stop', conversationId: state.conversationId })}
        onMode={changeMode}
        reasoning={reasoning}
        onModel={next => choose({ model: next, reasoning })}
        onReasoning={next => model && choose({ model, reasoning: next })}
      />
    </div>
  );
}

function IconButton({
  label,
  title,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** The tooltip, when it says more than the label. */
  title?: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      disabled={disabled}
      className="flex size-7 items-center justify-center rounded-lg text-nb-muted transition-colors hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-nb-muted"
      onClick={onClick}>
      {children}
    </button>
  );
}
