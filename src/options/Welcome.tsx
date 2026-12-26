import { useEffect, useRef, useState } from 'react';
import { listModels, resolveProfile } from '@src/llm';
import type { ModelList, ProviderKind } from '@src/llm';
import { newId } from '@src/store/conversations';
import { DEFAULT_SETTINGS, keySlot, keysStorage, providersStorage, settingsStorage } from '@src/store/settings';
import type { ModelEntry, ProviderConfig } from '@src/store/settings';
import { Button, Input, Notice, Select } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { setLanguage, t, useLanguage } from '@src/ui/i18n';
import { applyTheme } from '@src/ui/theme';
import { KeyInput, KINDS, ListedCount, OriginFix } from './ProvidersSection';
import { SettingsCard, SettingsRow } from './SettingsCard';
import { BrowserFeaturesCard } from './BrowserFeaturesCard';
import { testModel } from './model-test';
import { useProviderRequest } from './useProviderRequest';

const stages = ['Welcome', 'Model', 'Access'];
const titles = ['Meet Mars.', 'Choose your model.', 'Choose your access.'];
export function Welcome() {
  useLanguage();
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<'local' | 'cloud'>('cloud');
  const [connected, setConnected] = useState('');
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState('');
  const tabId = useRef<number>();
  useEffect(() => void setLanguage(settings.uiLanguage), [settings.uiLanguage]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);
  useEffect(() => {
    void chrome.tabs
      .getCurrent()
      .then(async tab => {
        if (tab?.id !== undefined) {
          await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: true, path: 'sidepanel.html' });
          tabId.current = tab.id;
        }
      })
      .catch(() => setOpened('Use the Mars toolbar icon to open your workspace.'));
  }, []);
  const finish = () => {
    const fallback = () => setOpened('Open Mars from the Extensions menu or press Alt + Shift + N on a website.');
    if (tabId.current !== undefined)
      void chrome.sidePanel
        .open({ tabId: tabId.current })
        .then(() => setOpened('Workspace open. Switch to any public page and open Mars there to start a task.'))
        .catch(fallback);
    else fallback();
    void settingsStorage.set(s => ({ ...s, onboarded: true }));
  };
  const choose = (kind: 'cloud' | 'local') => {
    if (kind !== choice) {
      setChoice(kind);
      setConnected('');
    }
  };
  return (
    <main className="mars-setup">
      <aside className="mars-sky">
        <div className="mars-brand">
          <img src="/mars.svg" alt="" width="34" />
          Mars
        </div>
        <div className="mars-planet" aria-hidden="true" />
        <div className="mars-caption">Autonomous Browser Intelligence</div>
      </aside>
      <div className="mars-setup-body">
        <div className="mars-steps" aria-label="Setup progress">
          {stages.map((s, i) => (
            <span key={s} aria-current={step === i ? 'step' : undefined} data-past={step > i}>
              {s}
            </span>
          ))}
        </div>
        <div
          className="mars-stage"
          key={step}
          ref={el => {
            if (el && el.dataset.entered !== 'yes') {
              el.dataset.entered = 'yes';
              el.querySelector('h1')?.focus();
            }
          }}>
          <h1 tabIndex={-1}>{titles[step]}</h1>
          {step === 0 ? (
            <>
              <p className="mars-lead">
                Give Mars a goal. It can research across tabs, compare sources and work through browser tasks with you.
              </p>
              <div className="setup-intro">
                <h2>Bring your own model</h2>
                <p>Connect a cloud API with a session key or run a local model on your computer.</p>
                <h2>Stay in control</h2>
                <p>Follow actions as they happen. Steer or stop at any time. Handle logins and payments yourself.</p>
              </div>
              <p className="mars-caution">Private preview · Use a separate profile without sensitive accounts.</p>
            </>
          ) : null}
          {step === 1 ? (
            <>
              <div className="mars-choice" role="group" aria-label="Model location">
                <button type="button" aria-pressed={choice === 'cloud'} onClick={() => choose('cloud')}>
                  Cloud API
                </button>
                <button type="button" aria-pressed={choice === 'local'} onClick={() => choose('local')}>
                  Local model
                </button>
              </div>
              <p className="mars-note">
                {choice === 'cloud'
                  ? 'Your chosen provider receives the task and relevant page content, including images when used. Testing and running a model can incur charges.'
                  : 'Start Ollama or LM Studio on this computer. Load a model with tool support and enable the local server. Only loopback addresses are accepted.'}
              </p>
              <ModelSetup key={choice} local={choice === 'local'} report={setConnected} lock={setBusy} />
            </>
          ) : null}
          {step === 2 ? (
            <>
              <p className="mars-lead">{connected || 'Configure a model later in Settings → Providers.'}</p>
              <p className="mars-note">
                The browser grants broad website, tab and debugger access at installation. Mars uses this to inspect
                pages and control tasks. The features below are optional. Denying one leaves the others available.
              </p>
              <details className="mars-note">
                <summary className="cursor-pointer font-medium">What can Mars access?</summary>
                <p className="mt-2">
                  Website access covers all URLs. Tabs and navigation track task pages. Debugger access reads and acts
                  on those pages. Scripting draws the task indicator. Mars can see sensitive content on pages it
                  controls.
                </p>
                <p className="mt-2">
                  The side panel and selection menu start tasks. Storage and increased local capacity hold settings,
                  history and attachments. Alarms support background work. An offscreen page prepares files. New API
                  keys last only for this browser session.
                </p>
              </details>
              <BrowserFeaturesCard />
              <p className="mars-note">
                Routine searches, navigation and page controls run directly. Classified sends, uploads and deletions
                require review. Detection can miss actions. Stay present.
              </p>
              {opened && <Notice tone="ok">{opened}</Notice>}
            </>
          ) : null}
        </div>
        <footer className="mars-footer">
          {step > 0 ? (
            <Button
              disabled={busy}
              onClick={() => {
                setStep(step - 1);
                setConnected('');
              }}>
              Back
            </Button>
          ) : null}
          {step === 1 && !connected ? (
            <button type="button" className="mars-later" disabled={busy} onClick={() => setStep(2)}>
              Configure later
            </button>
          ) : null}
          <Button
            variant="primary"
            disabled={busy || (step === 1 && !connected)}
            onClick={() => (step === 2 ? finish() : setStep(step + 1))}>
            {['Connect a model', 'Review access', 'Open workspace'][step]} <span aria-hidden>→</span>
          </Button>
        </footer>
      </div>
    </main>
  );
}

const LOCAL: ProviderKind[] = ['ollama', 'lmstudio'];
// The cloud providers in the welcome page's order, OpenAI first.
const CLOUD: ProviderKind[] = ['openai', 'anthropic', 'gemini', 'openrouter', 'openai-compatible'];

/** Connect to a server or a provider, pick a model, test its tool calling and make it the default. */
function ModelSetup({
  local,
  report,
  lock,
}: {
  local: boolean;
  report: (name: string) => void;
  lock: (busy: boolean) => void;
}) {
  const kinds = (local ? LOCAL : CLOUD).map(kind => KINDS.find(k => k.kind === kind)!);
  const [kind, setKind] = useState<ProviderKind>(kinds[0].kind);
  const info = kinds.find(k => k.kind === kind)!;
  const [baseUrl, setBaseUrl] = useState(info.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [found, setFound] = useState<ModelList | null>(null);
  const [showAll, setShowAll] = useState(false);
  const listed = found && (showAll ? [...found.models, ...found.hidden] : found.models);
  const [name, setName] = useState('');
  const { pending, problem, setProblem, run, cancel } = useProviderRequest(local);
  const busy = !!pending;
  useEffect(() => {
    lock(busy);
    return () => lock(false);
  }, [busy, lock]);
  const [result, setResult] = useState<{ model: string; toolCalling: boolean; window?: number } | null>(null);
  const custom = kind === 'openai-compatible';
  const base = local || custom ? baseUrl.trim() : undefined;
  const reset = () => {
    cancel();
    report('');
    setFound(null);
    setResult(null);
    setProblem(null);
    setName('');
  };
  const connect = async () => {
    report('');
    setResult(null);
    setFound({ models: [], hidden: [] });
    setName('');
    await run('list', async signal => {
      const list = await listModels({ kind, apiKey, baseUrl: base }, fetch, signal);
      signal.throwIfAborted();
      setFound(list);
      setShowAll(!list.models.length);
      setName(list.models[0] ?? list.hidden[0] ?? '');
    });
  };

  const use = async (signal: AbortSignal) => {
    const model = name.trim();
    if (!model) return;
    report('');
    setResult(null);
    const test = await testModel({ id: '', kind, name: '', baseUrl: base, models: [] }, model, apiKey, signal);
    const tested = test.result;
    if (!tested.ok) {
      setProblem({ originRefused: !!tested.originRefused && local, message: tested.error ?? '' });
      return;
    }
    const detected = test.patch.detectedContext;
    // One provider per kind and address: a second model joins the first's card.
    const existing = (await providersStorage.get()).find(p => p.kind === kind && (p.baseUrl ?? '') === (base ?? ''));
    signal.throwIfAborted();
    const provider: ProviderConfig = existing ?? {
      id: newId(),
      kind,
      name: info.label,
      ...(base ? { baseUrl: base } : {}),
      models: [],
    };
    const at = new Date().toISOString();
    const entry: ModelEntry = {
      name: model,
      noToolCalling: !tested.toolCalling,
      ...(detected ? { detectedContext: detected } : {}),
      ...(test.patch.fromApi ? { fromApi: test.patch.fromApi } : {}),
      ...(test.patch.tested ? { tested: { ...test.patch.tested, at } } : {}),
    };
    await providersStorage.set(list =>
      signal.aborted
        ? list
        : [
            ...list.filter(p => p.id !== provider.id),
            { ...provider, models: [...provider.models.filter(m => m.name !== model), entry] },
          ],
    );
    signal.throwIfAborted();
    if (apiKey || existing)
      await keysStorage.set(k => {
        if (signal.aborted) return k;
        const next = { ...k };
        if (apiKey) next[keySlot(provider)] = apiKey.trim();
        else delete next[keySlot(provider)];
        return next;
      });
    signal.throwIfAborted();
    if (tested.toolCalling) {
      await settingsStorage.set(s => (signal.aborted ? s : { ...s, defaultModel: { providerId: provider.id, model } }));
    }
    signal.throwIfAborted();
    if (tested.toolCalling) report(info.label + ' · ' + model);
    const window =
      detected ?? (local ? undefined : resolveProfile({ kind, modelName: model, baseUrl: base }).contextWindow);
    setResult({ model, toolCalling: tested.toolCalling, window });
  };

  const serverLabel = local ? t('welcome.model.server') : t('welcome.model.provider');
  return (
    <SettingsCard className="flex flex-col gap-4">
      <fieldset data-setup="model" aria-busy={busy} className="flex min-w-0 flex-col gap-4">
        {!local ? <Notice tone="ok">{t('models.keysNote')}</Notice> : null}
        <SettingsRow label={serverLabel}>
          <Select
            aria-label={serverLabel}
            value={kind}
            onChange={e => {
              const next = e.target.value as ProviderKind;
              setApiKey('');
              reset();
              setKind(next);
              setBaseUrl(KINDS.find(k => k.kind === next)?.baseUrl ?? '');
              setFound(null);
              setProblem(null);
              setResult(null);
            }}>
            {kinds.map(k => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </Select>
        </SettingsRow>
        {local || custom ? (
          <SettingsRow label={t('models.baseUrl')}>
            <Input
              aria-label={t('models.baseUrl')}
              className="w-72 max-w-full"
              value={baseUrl}
              onChange={e => {
                reset();
                setApiKey('');
                setBaseUrl(e.target.value);
              }}
            />
          </SettingsRow>
        ) : null}
        {!local ? (
          <SettingsRow label={custom ? t('models.apiKeyOptional') : t('models.apiKey')}>
            <KeyInput
              label={t('models.apiKey')}
              className="w-72 max-w-full"
              value={apiKey}
              onChange={v => {
                reset();
                setApiKey(v.trim());
              }}
            />
          </SettingsRow>
        ) : null}
        <Button
          className="self-end"
          disabled={busy || (local || custom ? !baseUrl.trim() : !apiKey.trim())}
          onClick={() => void connect()}>
          {pending === 'list' ? t('welcome.model.connecting') : t('welcome.model.connect')}
        </Button>
        {listed ? (
          <SettingsRow
            label={t('welcome.model.choose')}
            description={
              found ? <ListedCount list={found} showAll={showAll} onShowAll={() => setShowAll(true)} /> : undefined
            }>
            <Input
              list="setup-models"
              autoComplete="off"
              disabled={busy}
              aria-label={t('welcome.model.choose')}
              placeholder={t('welcome.model.typeName')}
              value={name}
              onChange={e => {
                report('');
                setResult(null);
                setProblem(null);
                setName(e.target.value);
              }}
            />
            <datalist id="setup-models">
              {listed.map(n => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </SettingsRow>
        ) : null}
        {listed ? (
          <Button
            className="self-end"
            variant="primary"
            disabled={busy || !name.trim() || (info.needsKey && !apiKey) || ((local || custom) && !base)}
            onClick={() => void run('test', use)}>
            {pending === 'test' ? t('models.testing') : t('welcome.model.use')}
          </Button>
        ) : null}
        {!found && <Button onClick={() => setFound({ models: [], hidden: [] })}>Enter model ID</Button>}
        {busy && <Button onClick={cancel}>{t('common.cancel')}</Button>}
        {listed && !busy && !problem && !listed.length && local ? (
          <Notice tone="warn">{t('welcome.model.noneListed')}</Notice>
        ) : null}
        {problem ? (
          problem.originRefused ? (
            <OriginFix kind={kind} />
          ) : (
            <Notice tone="error">{problem.message}</Notice>
          )
        ) : null}
        {result ? (
          result.toolCalling ? (
            <>
              <Notice tone="ok">{t('welcome.model.ready', { model: result.model })}</Notice>
              {local && (result.window ?? 0) < 16_384 ? (
                <Notice tone="warn">
                  {result.window
                    ? t('welcome.model.small', { tokens: result.window.toLocaleString() })
                    : t('welcome.model.smallUnknown')}
                </Notice>
              ) : null}
            </>
          ) : (
            <Notice tone="warn">{t('welcome.model.noTools', { model: result.model })}</Notice>
          )
        ) : null}
      </fieldset>
    </SettingsCard>
  );
}
