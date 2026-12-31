// Settings and the live pair: the setting's default, the session key, the pair a run uses, the conversation record
// without a model, and the clearing on a base URL change.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { getConversation, updateConversation } from '@src/store/conversations';
import { closeDb, db } from '@src/store/db';
import {
  capabilityOf,
  getLive,
  keySlot,
  setSessionKey,
  mergeSettings,
  removeLive,
  setLive,
  usableModel,
  withBaseUrl,
  type ProviderConfig,
  type Settings,
} from '@src/store/settings';
import { livePair, resolveModel } from '../models';
import { streamTurn } from '@src/llm/stream';
import { summarise } from '@src/agent/compaction';
import { voiceSender } from '@src/ui/voice';

/** A chrome.storage with a local and a session area, as plain maps. */
function fakeChrome(local: Record<string, unknown> = {}) {
  const area = (data: Record<string, unknown>) => ({
    get: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter(k => k in data).map(k => [k, data[k]]));
    }),
    set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
    remove: vi.fn(async (key: string) => void delete data[key]),
    onChanged: { addListener: () => undefined },
  });
  const session: Record<string, unknown> = {};
  vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });
  return { local, session };
}

const PROVIDERS: ProviderConfig[] = [
  { id: 'a', kind: 'anthropic', name: 'Anthropic', models: [{ name: 'claude-sonnet-5-5' }, { name: 'claude-x' }] },
  { id: 'o', kind: 'openai', name: 'OpenAI', models: [{ name: 'gpt-4o' }, { name: 'unknown-model' }] },
  {
    id: 'l',
    kind: 'ollama',
    name: 'Ollama',
    models: [
      { name: 'mystery', reasoningSupport: 'optional' },
      { name: 'tested', tested: { reasons: true, acceptsNone: true, at: '' } },
    ],
  },
];

function settings(patch: Partial<Settings>): Settings {
  return { ...mergeSettings({}), ...patch };
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

describe('settings', () => {
  it('gives None to stored settings without the field', () => {
    expect(mergeSettings({ defaultMode: 'auto' }).reasoning).toBe('none');
    expect(mergeSettings({ reasoning: 'high' }).reasoning).toBe('high');
  });

  it('clears what was learnt about the models when the base URL changes', () => {
    const provider: ProviderConfig = {
      id: 'p',
      kind: 'openai-compatible',
      name: 'P',
      baseUrl: 'http://a/v1',
      models: [
        {
          name: 'm',
          detectedContext: 8192,
          noToolCalling: true,
          reasoningSupport: 'none',
          overrides: { vision: true },
        },
      ],
    };
    expect(withBaseUrl(provider, 'http://a/v1')).toBe(provider);
    expect(withBaseUrl(provider, 'http://b/v1').models).toEqual([{ name: 'm', overrides: { vision: true } }]);
  });

  it('reads the capability from the probe, then the catalogue', () => {
    expect(capabilityOf(PROVIDERS, { providerId: 'a', model: 'claude-sonnet-5-5' })).toBe('optional');
    expect(capabilityOf(PROVIDERS, { providerId: 'o', model: 'gpt-4o' })).toBe('none');
    // An unknown Claude name reaches the Claude family: it reasons.
    expect(capabilityOf(PROVIDERS, { providerId: 'a', model: 'claude-x' })).toBe('always');
    expect(capabilityOf(PROVIDERS, { providerId: 'o', model: 'unknown-model' })).toBeUndefined();
    // An older version's stored `optional` reads as "reasons" only, since that probe never proved None.
    expect(capabilityOf(PROVIDERS, { providerId: 'l', model: 'mystery' })).toBe('always');
    expect(capabilityOf(PROVIDERS, { providerId: 'l', model: 'tested' })).toBe('optional');
    expect(capabilityOf(PROVIDERS, { providerId: 'gone', model: 'x' })).toBeUndefined();
  });
});

describe('the live pair', () => {
  it('is kept under nb.live.<id> in storage.session and removed with the conversation', async () => {
    const { session } = fakeChrome();
    const pair = { model: { providerId: 'a', model: 'claude-sonnet-5-5' }, reasoning: 'high' as const };
    await setLive('c1', pair);
    expect(session['nb.live.c1']).toEqual(pair);
    expect(await getLive('c1')).toEqual(pair);
    await removeLive('c1');
    expect(await getLive('c1')).toBeUndefined();
  });

  it('uses defaults for new work only, requiring a fresh choice after session loss', async () => {
    fakeChrome({
      'nb.settings': settings({ defaultModel: { providerId: 'a', model: 'claude-sonnet-5-5' }, reasoning: 'medium' }),
      'nb.providers': PROVIDERS,
    });
    expect(await livePair('c1')).toBeNull();
    expect(await livePair(null)).toEqual({
      model: { providerId: 'a', model: 'claude-sonnet-5-5', destination: keySlot(PROVIDERS[0]) },
      reasoning: 'medium',
    });
    // The key wins over the settings, whatever its model.
    const pair = {
      model: { providerId: 'o', model: 'gpt-4o', destination: keySlot(PROVIDERS[1]) },
      reasoning: 'low' as const,
    };
    await setLive('c1', pair);
    expect(await livePair('c1')).toEqual(pair);
  });

  it('makes None for a model that does not reason or is unknown, and nothing without any model', async () => {
    fakeChrome({
      'nb.settings': settings({ defaultModel: { providerId: 'o', model: 'gpt-4o' }, reasoning: 'high' }),
      'nb.providers': PROVIDERS,
    });
    expect((await livePair(null))?.reasoning).toBe('none');
    fakeChrome({
      'nb.settings': settings({ defaultModel: { providerId: 'o', model: 'unknown-model' }, reasoning: 'high' }),
      'nb.providers': PROVIDERS,
    });
    expect((await livePair(null))?.reasoning).toBe('none');
    fakeChrome({ 'nb.settings': settings({ defaultModel: null }), 'nb.providers': [] });
    expect(await livePair('c1')).toBeNull();
  });
});

describe('a model that is no longer configured', () => {
  it('never redirects Agent or Chat history to the default after model removal', async () => {
    fakeChrome({
      'nb.settings': settings({ defaultModel: { providerId: 'o', model: 'gpt-4o' }, reasoning: 'low' }),
      'nb.providers': PROVIDERS,
    });
    await setLive('c1', { model: { providerId: 'gone', model: 'x' }, reasoning: 'high' });
    expect(await livePair('c1')).toBeNull();
    expect(await livePair('c1', true)).toBeNull();
    fakeChrome({ 'nb.settings': settings({ defaultModel: null, reasoning: 'medium' }), 'nb.providers': PROVIDERS });
    expect(await livePair(null)).toEqual({
      model: { providerId: 'a', model: 'claude-sonnet-5-5', destination: keySlot(PROVIDERS[0]) },
      reasoning: 'medium',
    });
  });

  it('rejects a replaced endpoint on resume and at dispatch until explicitly reselected', async () => {
    const provider: ProviderConfig = {
      id: 'p',
      kind: 'openai-compatible',
      name: 'Test',
      baseUrl: 'https://second.invalid/v1',
      models: [{ name: 'm' }],
    };
    fakeChrome({ 'nb.providers': [provider] });
    const pair = {
      model: {
        providerId: 'p',
        model: 'm',
        destination: keySlot({ ...provider, baseUrl: 'https://first.invalid/v1' }),
      },
      reasoning: 'none' as const,
    };
    await setLive('c', pair);
    expect(await livePair('c')).toBeNull();
    await expect(resolveModel(pair)).rejects.toThrow(/destination/i);
    const approved = { ...pair, model: { ...pair.model, destination: keySlot(provider) } };
    await setLive('c', approved);
    expect(await livePair('c')).toEqual(approved);
    expect((await resolveModel(approved)).ref.model).toBe('m');
  });

  it('requires a fresh choice for history after same-profile replacement or clear and re-add', async () => {
    const p = PROVIDERS[1];
    const { session } = fakeChrome({ 'nb.providers': [p] });
    session['nb.keys'] = { [keySlot(p)]: 'synthetic-A' };
    const pair = (await livePair(null))!;
    await setLive('thread', pair);
    expect(await livePair('thread')).toEqual(pair);
    await setSessionKey(p, 'synthetic-B');
    expect(await livePair('thread')).toBeNull();
    expect(await livePair('thread', true)).toBeNull();
    await expect(resolveModel(pair)).rejects.toThrow(/destination/i);
    const next = (await livePair(null))!;
    await setLive('thread', next);
    expect((await resolveModel(next)).ref.model).toBe(p.models[0].name);
    expect(JSON.stringify(next)).not.toContain('synthetic');
    await setSessionKey(p, '');
    await setSessionKey(p, 'synthetic-B');
    expect(await livePair('thread')).toBeNull();
  });

  it.each(['key', 'endpoint'])('prevents a resolved model sending after a change of %s', async change => {
    const p: ProviderConfig = {
      id: 'custom',
      kind: 'openai-compatible',
      name: 'Test',
      baseUrl: 'https://first.invalid/v1',
      models: [{ name: 'm' }],
    };
    const { local, session } = fakeChrome({ 'nb.providers': [p] });
    session['nb.keys'] = { [keySlot(p)]: 'synthetic-A' };
    const send = vi.fn(async () => Response.json({ error: { message: 'synthetic' } }, { status: 401 }));
    vi.stubGlobal('fetch', send);
    const model = await resolveModel(await livePair(null));
    const request = () =>
      streamTurn({
        chat: model.chat,
        system: '',
        messages: [{ role: 'user', content: 'synthetic-history' }],
        sleep: async () => {},
      });
    await request();
    expect(send).toHaveBeenCalledTimes(1);
    send.mockClear();
    if (change === 'key') session['nb.keys'] = {};
    else local['nb.providers'] = [{ ...p, baseUrl: 'https://second.invalid/v1' }];
    expect((await request()).finish).toBe('error');
    expect(await summarise(model, [], 'synthetic-history')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('checks the recorded voice destination again after a session key change', async () => {
    const p = PROVIDERS[1];
    const config = settings({ voiceModel: { providerId: p.id, model: 'gpt-transcribe' } });
    const { session } = fakeChrome({ 'nb.settings': config, 'nb.providers': [p] });
    const keys = { [keySlot(p)]: 'synthetic-A' };
    session['nb.keys'] = keys;
    const transport = vi.fn(async () => Response.json({ text: 'synthetic transcript' }));
    vi.stubGlobal('fetch', transport);
    const send = voiceSender(config, [p], keys)!;
    const clip = new Uint8Array([82, 73, 70, 70, 36, 0, 0, 0, 87, 65, 86, 69, ...new Array(32).fill(0)]);
    expect(await send(clip)).toBe('synthetic transcript');
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockClear();
    await setSessionKey(p, 'synthetic-B');
    await expect(send(clip)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });

  it('skips a model that failed the tool test', () => {
    const providers: ProviderConfig[] = [
      { id: 'p', kind: 'ollama', name: 'P', models: [{ name: 'bad', noToolCalling: true }, { name: 'good' }] },
    ];
    expect(usableModel(providers, { providerId: 'p', model: 'bad' })).toEqual({ providerId: 'p', model: 'good' });
    expect(usableModel([])).toBeNull();
  });
});

describe('the conversation record', () => {
  it('loses the model field of an older record on its next write', async () => {
    const old = {
      id: 'c',
      title: 't',
      createdAt: 'x',
      updatedAt: 'x',
      leafId: null,
      mode: 'ask',
      model: { providerId: 'p', model: 'm' },
      tabs: [],
      status: 'idle',
    };
    await (await db()).put('conversations', old as never);
    await updateConversation('c', { title: 'u' });
    const stored = await getConversation('c');
    expect(stored?.title).toBe('u');
    expect(stored).not.toHaveProperty('model');
  });
});
