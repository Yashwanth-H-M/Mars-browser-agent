import { it, expect, vi } from 'vitest';
import { keySlot } from '../../src/store/settings';
import { Permissions } from '../../src/extension/permissions';
import { validateRoute, providerFetch } from '../../src/llm/destination';
import { testConnection } from '../../src/llm/connection';
import { toolsForRun } from '../../src/agent/tools';
import { confirmGate } from '../../src/browser-control/core/interaction/gate';

it('isolates keys across provider kinds, server edits and profile IDs', () => {
  const p = { kind: 'openai-compatible' as const, id: 'a', baseUrl: 'https://one.test/v1' };
  const secrets = { [keySlot(p)]: 'offline-only' };
  for (const variant of [
    { ...p, kind: 'openai' as const },
    { ...p, id: 'b' },
    { ...p, baseUrl: 'https://two.test/v1' },
  ])
    expect(secrets[keySlot(variant)]).toBeUndefined();
});
it('rejects cloud overrides, credential URLs, LAN local servers and insecure custom URLs', () => {
  for (const [kind, baseUrl] of [
    ['ollama', 'http://remote.test'],
    ['lmstudio', 'http://localhost:1234/private'],
    ['openai', 'https://other.test'],
    ['openai-compatible', 'http://example.test'],
    ['openai-compatible', 'https://example.test/v1?token=example'],
    ['openai-compatible', 'https://user@example.test/v1'],
  ] as const)
    expect(() => validateRoute({ kind, baseUrl })).toThrow();
});
it('uses the pinned destination, no redirects and no cookies', async () => {
  const t = vi.fn(async (_u: unknown, _i?: RequestInit) => new Response('ok'));
  const f = providerFetch({ kind: 'openai' }, t);
  await expect(f('https://other.test/v1')).rejects.toThrow();
  await f('https://api.openai.com/v1/models');
  expect(t).toHaveBeenCalledTimes(1);
  expect(t.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
});
it('rejects a textual tool probe', async () => {
  const chunk = {
    id: 'a',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'm',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'report_status status: ok' }, finish_reason: 'stop' }],
  };
  const r = await testConnection(
    { kind: 'ollama', modelName: 'm' },
    {
      fetch: async () =>
        new Response('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    },
  );
  expect(r.ok).toBe(true);
  expect(r.toolCalling).toBe(false);
});
it('masks an echoed credential in a provider failure', async () => {
  const r = await testConnection(
    { kind: 'openai-compatible', modelName: 'm', apiKey: 'synthetic-test', baseUrl: 'https://api.example.test/v1' },
    { fetch: async () => Response.json({ error: { message: 'denied synthetic-test' } }, { status: 401 }) },
  );
  expect(r.ok).toBe(false);
  expect(r.error).not.toContain('synthetic-test');
});
it('applies automatic actions only in Turbo and always hands off payment', async () => {
  const permissions = new Permissions();
  for (const mode of ['auto', 'ask'] as const) {
    const ctx = {
      session: {
        handover: true,
        confirmPolicy: 'sensitive',
        decideWrite: (q: Parameters<Permissions['decide']>[1]) => permissions.decide(mode, q),
      },
      tab: () => ({ tabId: 1 }),
      controller: { host: { tabs: { get: async () => ({ url: 'https://example.test' }) } } },
    } as unknown as Parameters<typeof confirmGate>[0];
    const control = { mode: 'none', description: 'filter' } as Parameters<typeof confirmGate>[1];
    expect((await confirmGate(ctx, control)).prompted).toBe(false);
    for (const category of ['submit', 'upload', 'delete'] as const) {
      expect(permissions.decide(mode, { category, site: 'example.test', tabId: 1 })).toMatchObject({
        decision: mode === 'auto' ? 'run' : 'ask',
        canRemember: false,
      });
      if (mode === 'auto')
        expect(await confirmGate(ctx, { ...control, category })).toMatchObject({
          prompted: false,
          allowedBy: 'auto',
          confirmedByUser: false,
        });
      else await expect(confirmGate(ctx, { ...control, category })).rejects.toMatchObject({ code: 'NEEDS_USER' });
    }
    if (mode === 'auto')
      expect(await confirmGate(ctx, { ...control, category: 'grant' })).toMatchObject({ allowedBy: 'auto' });
    for (const category of mode === 'auto' ? (['pay'] as const) : (['pay', 'grant'] as const))
      await expect(confirmGate(ctx, { ...control, category })).rejects.toMatchObject({ code: 'USER_STEP' });
  }
});
it('retains browser tool availability', () => {
  const names = toolsForRun({ vision: true }).map(t => t.name);
  console.log('Production tools', names.length, names.join(','));
  expect(names).toEqual(
    expect.arrayContaining(['navigate', 'click', 'snapshot', 'read', 'tabs', 'done', 'set', 'ask_user', 'save_file']),
  );
  expect(names).not.toContain('eval');
  expect(names).not.toContain('devtools');
});
