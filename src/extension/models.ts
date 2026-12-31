// Resolves a conversation's live model and effort to a callable model and its profile, from the stored providers and
// keys. The key leaves storage only to build the provider client.
import { createModel, detectContext, makePair, resolveProfile } from '@src/llm';
import {
  capabilityOf,
  findModel,
  getLive,
  keySlot,
  modelDestination,
  keysStorage,
  learnFacts,
  learnt,
  LOCAL_KINDS,
  providersStorage,
  settingsStorage,
  usableModel,
} from '@src/store/settings';
import type { LivePair } from '@src/store/types';
import type { ResolvedModel } from '@src/agent/run';

export class ModelUnavailable extends Error {}

/** Existing conversations require a current selection for this exact destination, even after a browser restart. */
export async function livePair(conversationId: string | null, chat = false): Promise<LivePair | null> {
  const [stored, settings, providers, keys] = await Promise.all([
    conversationId ? getLive(conversationId) : undefined,
    settingsStorage.get(),
    providersStorage.get(),
    keysStorage.get(),
  ]);
  if (conversationId) {
    if (!stored) return null;
    const found = findModel(providers, stored.model);
    if (
      !found ||
      (!chat && found.model.noToolCalling) ||
      stored.model.destination !== modelDestination(found.provider, keys)
    )
      return null;
    return stored;
  }
  const model = usableModel(providers, settings.defaultModel);
  const found = findModel(providers, model);
  if (!model || !found) return null;
  return makePair(
    { ...model, destination: modelDestination(found.provider, keys) },
    settings.reasoning,
    capabilityOf(providers, model),
  );
}

export async function resolveModel(pair: LivePair | null, textOnly = false): Promise<ResolvedModel> {
  if (!pair)
    throw new ModelUnavailable(
      'Choose a model in this conversation before sending its history. Add models in Settings → Providers.',
    );
  const ref = pair.model;
  const [providers, keys] = await Promise.all([providersStorage.get(), keysStorage.get()]);
  const found = findModel(providers, ref);
  if (!found) throw new ModelUnavailable(`The model ${ref.model} is no longer configured. Choose another one.`);
  if (ref.destination !== modelDestination(found.provider, keys)) {
    throw new ModelUnavailable('The destination changed. Choose a model again before sending conversation history.');
  }
  if (!textOnly && found.model.noToolCalling) {
    throw new ModelUnavailable(`${ref.model} did not pass the tool-calling test and cannot run the agent.`);
  }

  if (['openai', 'anthropic', 'gemini', 'openrouter'].includes(found.provider.kind) && !keys[keySlot(found.provider)]) {
    throw new ModelUnavailable('Your session key is missing. Open Settings → Providers to add it again.');
  }
  // Ollama and LM Studio are asked again at the start of each run: the window a server loads can change. A slow or
  // silent server keeps the value found before.
  let detectedContext = found.model.detectedContext;
  if (found.provider.kind === 'ollama' || found.provider.kind === 'lmstudio') {
    const spec = { kind: found.provider.kind, modelName: found.model.name, baseUrl: found.provider.baseUrl };
    const fresh = await Promise.race([
      detectContext(spec),
      new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 2_000)),
    ]);
    if (fresh && fresh !== detectedContext) {
      detectedContext = fresh;
      // Stored only while the provider still has the address that was asked: a change of address clears what was learnt
      // about the old server.
      await providersStorage.set(list =>
        list.map(p =>
          p.id === found.provider.id && (p.baseUrl ?? '') === (found.provider.baseUrl ?? '')
            ? { ...p, models: p.models.map(m => (m.name === found.model.name ? { ...m, detectedContext: fresh } : m)) }
            : p,
        ),
      );
    }
  }
  const profile = resolveProfile({
    kind: found.provider.kind,
    modelName: found.model.name,
    baseUrl: found.provider.baseUrl,
    overrides: found.model.overrides,
    detectedContext,
    ...learnt(found.model),
  });
  const apiKey = keys[keySlot(found.provider)];
  const chat = createModel(
    {
      kind: found.provider.kind,
      modelName: found.model.name,
      apiKey,
      baseUrl: found.provider.baseUrl,
      maxOutputTokens: profile.maxOutput,
      // Ollama and LM Studio take one request at a time by default; more wait in the extension, not on the server.
      ...(LOCAL_KINDS.has(found.provider.kind) ? { maxConcurrent: 1 } : {}),
    },
    {
      // Recheck after a queue, compaction or retry. The existing providerFetch still checks origin and redirects.
      fetch: async (input, init) => {
        const [current, secrets] = await Promise.all([providersStorage.get(), keysStorage.get()]);
        const selected = findModel(current, ref);
        if (
          !selected ||
          (!textOnly && selected.model.noToolCalling) ||
          ref.destination !== modelDestination(selected.provider, secrets) ||
          secrets[keySlot(selected.provider)] !== apiKey
        ) {
          throw new ModelUnavailable('Provider access changed. Choose a model again.');
        }
        return globalThis.fetch(input, init);
      },
    },
  );
  const learn = (facts: Parameters<NonNullable<ResolvedModel['learn']>>[0]) =>
    void learnFacts(found.provider.id, found.provider.baseUrl, found.model.name, facts);
  return { ref, chat, profile, reasoning: pair.reasoning, learn };
}
