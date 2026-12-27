import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { ScriptedModel, resolveProfile } from '@src/llm';
import { getConversation, getRun } from '@src/store/conversations';
import type { PanelConnection } from '../run-manager';
import type { PanelCommand } from '@src/ui/protocol';

vi.mock('../panel', () => ({ PANEL_PATH: 'sidepanel.html' }));
vi.mock('../layer', () => ({ addPromptRoute: vi.fn() }));
vi.mock('../agent-session', () => ({
  createAgentSession: vi.fn(() => {
    throw Error('unexpected agent session');
  }),
}));
vi.mock('../analytics', () => ({
  observe: vi.fn(),
  observeCommand: vi.fn(),
  noteActivity: vi.fn(),
  count: vi.fn(),
  runModel: vi.fn(),
  runEnded: vi.fn(),
}));
vi.mock('../models', () => ({ resolveModel: vi.fn(), livePair: vi.fn(), ModelUnavailable: Error }));

async function setup() {
  vi.clearAllMocks();
  const event = { addListener: vi.fn() };
  const area = { get: async () => ({}), set: async () => {}, onChanged: event };
  vi.stubGlobal('chrome', {
    storage: { session: area, local: area },
    debugger: { onDetach: event },
    webNavigation: { onCommitted: event },
    tabs: { onActivated: event, onRemoved: event, onUpdated: event },
  });
  const { RunManager } = await import('../run-manager');
  const { resolveModel } = await import('../models');
  const { createAgentSession } = await import('../agent-session');
  const scripted = new ScriptedModel([{ text: 'One.' }, { text: 'Two.' }]);
  const model = { providerId: 'offline', model: 'test' };
  vi.mocked(resolveModel).mockResolvedValue({
    ref: model,
    chat: scripted.chat(),
    profile: resolveProfile({ kind: 'openai-compatible', modelName: 'test' }),
    reasoning: 'none',
  });
  const manager = new RunManager();
  const share = vi.spyOn(manager.scope, 'add').mockRejectedValue(Error('unexpected tab'));
  const panel: PanelConnection = { tabId: 5, conversationId: null, sink: vi.fn() };
  const send: Extract<PanelCommand, { type: 'send' }> = {
    type: 'send',
    tabId: 5,
    conversationId: null,
    text: 'Hello',
    mode: 'chat',
    model,
    reasoning: 'none',
    attachments: [],
    context: [],
  };
  return { manager, panel, send, scripted, share, createAgentSession, resolveModel };
}

it('routes panel Chat through text-only generation without binding the tab, even on a follow-up', async () => {
  const { manager, panel, send, scripted, share, createAgentSession } = await setup();
  await manager.handle(panel, send);
  const id = panel.conversationId!;
  expect(id).toBeTruthy();
  await vi.waitFor(() => expect(manager.isRunning(id)).toBe(false));
  expect((await getRun(id))?.outcome).toBe('success');
  await manager.handle(panel, { ...send, conversationId: id, context: [{ kind: 'tab', tabId: 44 }] });
  await manager.handle(panel, { ...send, conversationId: id, mode: 'auto' });
  await manager.handle(panel, { type: 'set-mode', conversationId: id, mode: 'ask' });
  await manager.handle(panel, { ...send, conversationId: id, text: 'Again' });
  await vi.waitFor(() => expect(manager.isRunning(id)).toBe(false));
  expect(await getConversation(id)).toMatchObject({ mode: 'chat', tabs: [] });
  expect(scripted.calls).toHaveLength(2);
  expect(scripted.calls[1].prompt.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(scripted.calls.every(c => c.tools.length === 0)).toBe(true);
  expect(share).not.toHaveBeenCalled();
  expect(createAgentSession).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
}, 15000);

it('returns a delayed queue command instead of attaching it to a different run', async () => {
  const { manager, panel, send } = await setup();
  await manager.handle(panel, send);
  const conversationId = panel.conversationId!;
  await vi.waitFor(() => expect(manager.isRunning(conversationId)).toBe(false));
  await manager.handle(panel, {
    type: 'queue',
    conversationId,
    queueScope: 'old-run',
    id: 'late',
    text: 'stale instruction',
    attachments: [],
    context: [],
  });
  expect(await manager.snapshot(conversationId)).toMatchObject({ queue: [] });
  expect(panel.sink).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'queue', returned: [expect.objectContaining({ id: 'late' })] }),
  );
  vi.unstubAllGlobals();
});

it('keeps follow-ups as drafts if the original request fails', async () => {
  const { manager, panel, send, resolveModel } = await setup();
  let reject!: (reason: Error) => void;
  vi.mocked(resolveModel).mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  await manager.handle(panel, send);
  const conversationId = panel.conversationId!;
  await vi.waitFor(() => expect(reject).toBeDefined());
  const run = (await getRun(conversationId))!;
  await manager.handle(panel, {
    type: 'queue',
    conversationId,
    queueScope: run.runId,
    id: 'next',
    text: 'follow-up',
    attachments: [],
    context: [],
  });
  expect(await manager.snapshot(conversationId)).toMatchObject({ queue: [expect.objectContaining({ id: 'next' })] });
  reject(new Error('Offline'));
  await vi.waitFor(() => expect(manager.isRunning(conversationId)).toBe(false));
  expect(panel.sink).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'queue', returned: [expect.objectContaining({ id: 'next' })] }),
  );
  expect(resolveModel).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

it.each(['rejected', 'timeout', 'wrong completion', 'redirect', 'changed document', 'error', 'ready'])(
  'starts an Agent shortcut only for a verified page (%s)',
  async scenario => {
    const { manager, panel, send, share, resolveModel, createAgentSession } = await setup();
    const url = 'https://fixture.test/search?q=books';
    share.mockResolvedValue({ ok: true });
    vi.spyOn(manager.scope, 'conversationOf').mockImplementation(async () => panel.conversationId);
    vi.mocked(resolveModel).mockRejectedValue(new Error('Test ends at the model boundary'));
    const event = () => {
      const handlers = new Set<(...args: unknown[]) => void>();
      return {
        addListener: (fn: (...args: unknown[]) => void) => handlers.add(fn),
        removeListener: (fn: (...args: unknown[]) => void) => handlers.delete(fn),
        fire: (...args: unknown[]) => handlers.forEach(fn => fn(...args)),
        handlers,
      };
    };
    const onBeforeNavigate = event(),
      onCommitted = event(),
      onCompleted = event(),
      onErrorOccurred = event(),
      onUpdated = event(),
      onRemoved = event();
    const target = { tabId: 5, frameId: 0, url, documentId: 'page', documentLifecycle: 'active', errorOccurred: false };
    const frame = scenario === 'changed document' ? { ...target, documentId: 'replacement' } : target;
    Object.assign(chrome.webNavigation, {
      onBeforeNavigate,
      onCommitted,
      onCompleted,
      onErrorOccurred,
      getFrame: async () => frame,
    });
    const tab = { id: 5, status: 'complete', url };
    const update = vi.fn(async () => {
      if (scenario === 'rejected') throw Error('Update failed');
      onBeforeNavigate.fire(target);
      if (scenario === 'timeout') return tab;
      onCommitted.fire({ ...target, frameId: 4 });
      const destination = scenario === 'redirect' ? { ...target, url: 'https://other.test/' } : target;
      onCommitted.fire(destination);
      if (scenario === 'error') onErrorOccurred.fire(target);
      else onCompleted.fire(scenario === 'wrong completion' ? { ...target, documentId: 'previous' } : destination);
      onUpdated.fire(5, { status: 'complete' }, tab);
      return tab;
    });
    Object.assign(chrome.tabs, { update, get: async () => tab, onUpdated, onRemoved });
    try {
      if (scenario === 'timeout') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const attempt = manager.handle(panel, { ...send, mode: 'ask', startUrl: url, shortcut: true });
      if (scenario === 'timeout') {
        await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
        await vi.advanceTimersByTimeAsync(15001);
        vi.useRealTimers();
      }
      await attempt;
      await vi.waitFor(() => expect(manager.isRunning(panel.conversationId!)).toBe(false));
      expect(update).toHaveBeenCalledOnce();
      expect(resolveModel).toHaveBeenCalledTimes(scenario === 'ready' ? 1 : 0);
      expect(createAgentSession).not.toHaveBeenCalled();
      if (scenario !== 'ready')
        expect(panel.sink).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'error', message: expect.stringMatching(/shortcut/i) }),
        );
      for (const e of [onUpdated, onBeforeNavigate, onCommitted, onCompleted, onErrorOccurred, onRemoved])
        expect(e.handlers.size).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
  15000,
);

it.each([false, true])(
  'serializes two panel ports at the first write (Stop during startup: %s)',
  async stop => {
    const { manager, send, resolveModel, scripted } = await setup();
    const store = await import('@src/store/conversations');
    const { id: conversationId } = await store.createConversation({ mode: 'chat' });
    const { listenForPanels } = await import('../panel-port');
    const { PANEL_PORT_NAME } = await import('@src/ui/protocol');
    const connect = vi.fn();
    const url = 'chrome-extension://fixture/sidepanel.html';
    Object.assign(chrome, { runtime: { id: 'fixture', getURL: () => url, onConnect: { addListener: connect } } });
    listenForPanels(manager);
    const port = () => {
      const messages = vi.fn(),
        postMessage = vi.fn();
      connect.mock.calls[0][0]({
        name: PANEL_PORT_NAME,
        sender: { id: 'fixture', url },
        onDisconnect: { addListener: vi.fn() },
        onMessage: { addListener: messages },
        postMessage,
      });
      return { postMessage, send: (command: PanelCommand) => messages.mock.calls[0][0](command) };
    };
    const a = port(),
      b = port();
    const handle = vi.spyOn(manager, 'handle');
    const append = store.appendEntry;
    let release!: () => void;
    const paused = new Promise<void>(resolve => {
      release = resolve;
    });
    const write = vi.spyOn(store, 'appendEntry').mockImplementationOnce(async (...args) => {
      await paused;
      return append(...args);
    });
    try {
      for (const p of [a, b]) p.send({ type: 'subscribe', conversationId, tabId: 5 });
      await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(2));
      await Promise.all(handle.mock.results.map(r => r.value));
      a.send({ ...send, conversationId, text: 'First' });
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      b.send({ ...send, conversationId, text: 'Second' });
      await vi.waitFor(() => expect(handle.mock.calls.length).toBeGreaterThanOrEqual(4));
      await handle.mock.results[3].value;
      if (stop) a.send({ type: 'stop', conversationId });
      await Promise.resolve();
      release();
      await handle.mock.results[2].value;
      await vi.waitFor(() => expect(manager.isRunning(conversationId)).toBe(false));
      expect(resolveModel).toHaveBeenCalledTimes(stop ? 0 : 1);
      expect(scripted.calls).toHaveLength(stop ? 0 : 1);
      expect(b.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'queue', returned: [expect.objectContaining({ text: 'Second' })] }),
      );
      const branch = await store.activeBranch(conversationId);
      expect(JSON.stringify(branch)).not.toContain('Second');
      if (stop) expect(JSON.stringify(branch)).not.toContain('First');
      if (!stop) expect((await getRun(conversationId))?.outcome).toBe('success');
      await manager.handle([...manager.connections][1], { ...send, conversationId, text: 'Next' });
      await vi.waitFor(() => expect(manager.isRunning(conversationId)).toBe(false));
      expect(scripted.calls).toHaveLength(stop ? 1 : 2);
    } finally {
      release();
      write.mockRestore();
      handle.mockRestore();
      vi.unstubAllGlobals();
    }
  },
  15000,
);
