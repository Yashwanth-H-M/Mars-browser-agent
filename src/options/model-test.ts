import { validateRoute } from '@src/llm/destination';
import { detectContext, probeAsk, readModelInfo, testConnection } from '@src/llm';
import type { ConnectionResult, LearntFacts } from '@src/llm';
import { providersStorage } from '@src/store/settings';
import type { ModelEntry, ProviderConfig } from '@src/store/settings';
import { t } from '@src/ui/i18n';

export interface ModelTest {
  result: ConnectionResult;
  patch: Pick<ModelEntry, 'fromApi' | 'detectedContext' | 'noToolCalling'> & { tested?: Omit<LearntFacts, 'at'> };
}

/**
 * What to show when listing a provider's models failed: the server-setup fix when a local server refused the extension,
 * a plain line when the provider refused the key (401), else the provider's own reason.
 */
export function listProblem(error: unknown, local: boolean): { message: string; originRefused: boolean } {
  const e = error as Error & { status?: number; originRefused?: boolean };
  if (e?.name === 'TimeoutError')
    return {
      originRefused: false,
      message: 'The request timed out. Check your connection or start the server, then retry.',
    };
  if (e?.status === 429) return { originRefused: false, message: 'Provider rate limit reached. Wait before retrying.' };
  return {
    originRefused: !!e?.originRefused && local,
    message:
      e?.status === 401
        ? t('models.keyRefused')
        : e?.status
          ? 'Provider returned HTTP ' + e.status + '. Check access and retry.'
          : 'Could not complete the request. Check the endpoint, key and server, then retry.',
  };
}

/** Only run extra capability probes when explicitly requested. */
export async function testModel(
  provider: ProviderConfig,
  modelName: string,
  apiKey: string,
  signal: AbortSignal,
  advanced = false,
): Promise<ModelTest> {
  const spec = { kind: provider.kind, modelName, apiKey, baseUrl: provider.baseUrl };
  const at = new Date().toISOString();
  try {
    validateRoute(spec);
  } catch {
    return {
      result: {
        ok: false,
        toolCalling: false,
        ms: 0,
        error: 'Use the official API, HTTPS for compatible APIs, or localhost for a local server.',
      },
      patch: {},
    };
  }
  const local = spec.kind === 'ollama' || spec.kind === 'lmstudio';
  const metadata = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const patch: ModelTest['patch'] = {};
  // Listing already fetched the catalogue. A basic connection check needs no repeat cloud lookup.
  if (advanced) {
    const api = await readModelInfo(spec, fetch, metadata);
    if (api) patch.fromApi = { ...api, at };
  }
  if (local) patch.detectedContext = await detectContext(spec, fetch, metadata);
  signal.throwIfAborted();
  const stored = provider.models.find(m => m.name === modelName);
  const ask = advanced
    ? probeAsk({ ...spec, overrides: stored?.overrides, tested: stored?.tested, fromApi: patch.fromApi })
    : {};
  const result = await testConnection(spec, {}, ask, signal, !advanced);
  signal.throwIfAborted();
  if (result.ok) {
    patch.noToolCalling = !result.toolCalling;
    if (result.tested) patch.tested = result.tested;
  }
  return { result, patch };
}

/**
 * Stores a test's patch on the model's entry, reading the list fresh. `tested` keeps its other answers: a field changes
 * only with a new answer to the same question. The old `reasoningSupport` field goes.
 */
export async function saveTest(provider: ProviderConfig, modelName: string, test: ModelTest, signal: AbortSignal) {
  const { tested, ...rest } = test.patch;
  await providersStorage.set(list =>
    list.map(p =>
      signal.aborted ||
      p.id !== provider.id ||
      p.kind !== provider.kind ||
      (p.baseUrl ?? '') !== (provider.baseUrl ?? '')
        ? p
        : {
            ...p,
            models: p.models.map(m => {
              if (m.name !== modelName) return m;
              // A whole test supersedes the old `reasoningSupport` probe value; reading the API alone does not.
              const { reasoningSupport, ...model } = m;
              const kept = test.result || !reasoningSupport ? model : { ...model, reasoningSupport };
              const merged =
                tested && Object.keys(tested).length
                  ? { ...m.tested, ...tested, at: new Date().toISOString() }
                  : m.tested;
              return { ...kept, ...rest, ...(merged ? { tested: merged } : {}) };
            }),
          },
    ),
  );
}
