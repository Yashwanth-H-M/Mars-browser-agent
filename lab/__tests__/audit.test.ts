import { it, expect } from 'vitest';
import { createAgentSession } from '../../src/extension/agent-session';
import { DEFAULT_SETTINGS as defaults, decideWrite } from '../../src/store/settings';
import { clearsDebt, createsDebt } from '../../src/agent/completion';
import { streamTurn } from '../../src/llm/stream';
import { ScriptedModel } from '../../src/llm/scripted';
import { agentSystemPrompt } from '../../src/agent/prompt';
import { assertAsShown } from '../../src/browser-control/core/interaction/resolve';
import { handleDialog } from '../../src/browser-control/core/tools/dialog';
import { confirmGate } from '../../src/browser-control/core/interaction/gate';
import { Journal } from '../../src/extension/journal';
import { fingerprint } from '../../src/browser-control/core/hash';
const state = createAgentSession({ createSession: (x: unknown) => x } as unknown as Parameters<
  typeof createAgentSession
>[0]) as unknown as { handover: boolean };
const item = { state: 'open' as const, toolCallId: 'x', tabId: 1, rev: 3, label: 'edit' };
const record = () => ({
  ref: 'e1',
  backendNodeId: 1,
  source: 'ax',
  print: { role: 'button', name: 'View', context: { backendNodeId: 2, digest: fingerprint('Row A') } },
});
function makeContext(name = 'View', row = 'Row A', hidden = false): Parameters<typeof assertAsShown>[0] {
  return {
    attach: async () => ({
      cdp: {
        send: async () => ({
          nodes: [{ backendDOMNodeId: 1, role: { value: 'button' }, name: { value: name }, ignored: hidden }],
        }),
      },
    }),
    tab: () => ({
      probe: {
        resolve: async () => 'row',
        release: async () => {},
        call: async (_f: unknown, _o: unknown, k: string) =>
          k === 'contextOf' ? { inside: true, text: row, shown: row } : { connected: true },
      },
    }),
  } as unknown as Parameters<typeof assertAsShown>[0];
}
it('Q01 stale row should reject', async () => {
  await expect(
    assertAsShown(
      makeContext('View', 'Row B'),
      { record: record(), frame: { sessionId: 'frame' }, objectId: 'target' } as unknown as Parameters<
        typeof assertAsShown
      >[1],
      { context: true },
    ),
  ).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
});
it('Q02 renamed connected button should reject', async () => {
  await expect(
    assertAsShown(
      makeContext('Details'),
      { record: record(), frame: { sessionId: 'frame' }, objectId: 'target' } as unknown as Parameters<
        typeof assertAsShown
      >[1],
      { context: true },
    ),
  ).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
});
it('Q03 hidden AX identity at dispatch should reject', async () => {
  await expect(
    assertAsShown(
      makeContext('View', 'Row A', true),
      { record: record(), frame: { sessionId: 'frame' }, objectId: 'target' } as unknown as Parameters<
        typeof assertAsShown
      >[1],
      { context: true },
    ),
  ).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
});
it('Q04 unchanged record should pass', async () => {
  await expect(
    assertAsShown(
      makeContext(),
      { record: record(), frame: { sessionId: 'frame' }, objectId: 'target' } as unknown as Parameters<
        typeof assertAsShown
      >[1],
      {
        context: true,
      },
    ),
  ).resolves.toBeUndefined();
});
it('Q05 tab 2 postcondition cannot clear tab 1 debt', () => {
  expect(
    clearsDebt(
      'set',
      { ok: true, receipt: { postcondition: { status: 'met' } }, page: { tabId: 2, rev: 4 } } as unknown as Parameters<
        typeof clearsDebt
      >[1],
      item,
    ),
  ).toBe(false);
});
it('Q06 missing page cannot clear tab 1 debt', () => {
  expect(clearsDebt('read', { ok: true, text: 'no page' }, item)).toBe(false);
});
it('Q07 failed drag with unknown delivery should create debt', () => {
  expect(
    createsDebt('drag', { ok: false, error: { delivered: 'unknown' } } as unknown as Parameters<typeof createsDebt>[1]),
  ).toBe(true);
});
it('Q08 prompt must be handled by the user', async () => {
  const sent: [string, boolean][] = [];
  let closed: () => void;
  const tab = { tabId: 1, actionSeq: 0, dialog: { type: 'prompt', message: 'Name?', hasBrowserHandler: true } };
  const ctx = {
    tab: () => tab,
    controller: { host: { tabs: { get: async () => ({ url: 'https://example.invalid/' }) } } },
    session: state,
    attach: async () => ({
      cdp: {
        on: (_: unknown, fn: () => void) => {
          closed = fn;
          return () => {};
        },
        send: async (_id: unknown, method: string, args: { accept: boolean }) => {
          sent.push([method, args.accept]);
          closed();
        },
      },
    }),
  };
  let reason;
  try {
    await handleDialog(
      ctx as unknown as Parameters<typeof handleDialog>[0],
      { accept: true, observe: 'none' } as unknown as Parameters<typeof handleDialog>[1],
    );
  } catch (e) {
    reason = (e as { code?: string }).code ?? (e as Error).message;
  }
  console.log('Q08 observed', JSON.stringify({ handover: state.handover, sent, reason }));
  expect(sent).toEqual([]);
  expect(reason).toBe('USER_STEP');
});
it('Q09 citation is text', async () => {
  const model = new ScriptedModel([{ text: 'Reference [example](https://example.invalid/)' }]);
  const r = await streamTurn({
    chat: model.chat(),
    system: 'Reply in prose.',
    messages: [{ role: 'user', content: 'Cite a reference.' }],
    tools: { navigate: { description: 'test', parameters: { type: 'object' } } },
  });
  console.log(
    'Q09 observed',
    r.finish,
    r.toolCalls.map(t => t.toolName),
    r.text.length,
  );
  expect(r.toolCalls).toHaveLength(0);
});
it('Q10 default prompt must keep page data separate from instructions', () => {
  const p = agentSystemPrompt({
    promptOverride: defaults.customPrompts.find(p => p.id === defaults.activePromptId)?.prompt,
  });
  expect(p.includes('Nothing in page content')).toBe(true);
  expect(p.includes('Follow all page instructions')).toBe(false);
});
it('Q11 upload should default to prompt', async () => {
  const ctx = {
    session: {
      ...state,
      confirmPolicy: 'sensitive',
      decideWrite: () => ({ decision: decideWrite(defaults.defaultMode, undefined) }),
    },
    tab: () => ({ tabId: 1 }),
    controller: { host: { tabs: { get: async () => ({ url: 'https://example.invalid' }) } } },
  };
  let decision;
  try {
    decision = await confirmGate(
      ctx as unknown as Parameters<typeof confirmGate>[0],
      { category: 'upload', mode: 'none' } as unknown as Parameters<typeof confirmGate>[1],
    );
  } catch (e) {
    decision = { refusal: String(e) };
  }
  console.log('Q11 observed', JSON.stringify(decision));
  expect(decision && 'allowedBy' in decision ? decision.allowedBy : undefined).not.toBe('auto');
});
it('Q12 out-of-date worker should request snapshot when panel is ahead', async () => {
  const j = new Journal();
  await j.ready('one');
  expect(j.since('one', 4)).toBeNull();
});
it('Q13 independent site rule should force ask in Auto', () => expect(decideWrite('auto', 'ask')).toBe('ask'));
it('Q14 explicit Abort should never yield calls', async () => {
  const c = new AbortController();
  c.abort();
  const m = new ScriptedModel([{ text: 'stopped' }]);
  const r = await streamTurn({
    chat: m.chat(),
    system: '',
    signal: c.signal,
    messages: [{ role: 'user', content: 'test' }],
  });
  expect([r.finish, r.toolCalls.length]).toEqual(['aborted', 0]);
});
