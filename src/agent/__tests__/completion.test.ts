import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ScriptedModel, resolveProfile } from '@src/llm';
import type { ScriptedReply } from '@src/llm';
import { activeBranch, appendEntry, createConversation } from '@src/store/conversations';
import { closeDb } from '@src/store/db';
import { EMPTY_GUARDS } from '@src/store/types';
import { RunWriter, storedResult } from '../records';
import { AgentLoop } from '../loop';
import type { LoopOptions } from '../loop';
import { clearsDebt, createsDebt, pageCheck } from '../completion';
import { toolsForRun } from '../tools';
import { FakeHost, FakeLayer, failed, ok, receipt } from '../testing/fake-layer';

afterEach(async () => {
  await closeDb();
  globalThis.indexedDB = new IDBFactory();
});

const page = (rev: number, changed: 'none' | 'diff' | 'full' = 'diff') => ({
  tabId: 1,
  url: 'https://x/',
  title: 'X',
  rev,
  changed,
});
const noEffect = ok('n', { receipt: receipt({ effect: { verdict: 'none', signals: [] } }), page: page(3, 'none') });
const effect = (rev: number) => ok('e', { receipt: receipt(), page: page(rev) });
const call = (name: string, input: unknown, id: string) => ({ name, input, id });
const doneCall = (outcome: string, id: string, summary = 'Summary.') => ({
  toolCalls: [call('done', { outcome, summary }, id)],
});

async function run(
  script: ScriptedReply[],
  layer: FakeLayer,
  extra: Partial<LoopOptions> = {},
  prior?: { tool: string; result: ReturnType<typeof ok> },
  task = 'Task',
) {
  const c = await createConversation({ mode: 'ask' });
  await appendEntry(c.id, { type: 'message', message: { role: 'user', parts: [{ type: 'text', text: task }] } });
  if (prior) {
    await new RunWriter(c.id, 'previous').toolResult(
      'first',
      prior.tool,
      prior.result.text,
      !prior.result.ok,
      storedResult(prior.result),
    );
  } else if (extra.restore) {
    await new RunWriter(c.id, 'previous').toolResult('first', 'click', 'interrupted', true, {
      ok: false,
      error: { code: 'INTERRUPTED', delivered: 'unknown' },
    });
  }
  const scripted = new ScriptedModel(script);
  const loop = new AgentLoop({
    conversationId: c.id,
    runId: 'r1',
    model: {
      ref: { providerId: 'p', model: 'm' },
      chat: scripted.chat(),
      profile: resolveProfile({ kind: 'openai-compatible', modelName: 'm' }),
      reasoning: 'none',
    },
    system: 'sys',
    tools: toolsForRun({ disabled: [], vision: false }),
    layer,
    host: new FakeHost(),
    signal: new AbortController().signal,
    emit: () => undefined,
    turnCap: 100,
    ...extra,
  });
  const end = await loop.run();
  const texts: Record<string, string> = {};
  for (const e of await activeBranch(c.id)) {
    if (e.type === 'message' && e.message.role === 'tool')
      for (const p of e.message.parts) if (p.type === 'tool-result') texts[p.toolCallId] = p.text;
  }
  const notes = (await activeBranch(c.id)).filter(e => e.type === 'message' && e.appOwned?.kind === 'notice').length;
  return { end, texts, notes, scripted, loop };
}

describe('what creates and clears debt', () => {
  it.each([
    ['a dispatched click that changed the page', 'click', effect(4), false],
    ['no effect', 'click', noEffect, true],
    [
      'no effect, postcondition met',
      'click',
      ok('m', { receipt: receipt({ effect: { verdict: 'none', signals: [] }, postcondition: { status: 'met' } }) }),
      false,
    ],
    [
      'unattributable',
      'click',
      ok('u', { receipt: receipt({ effect: { verdict: 'unattributable', signals: [] } }) }),
      true,
    ],
    ['postcondition unmet', 'set', ok('s', { receipt: receipt({ postcondition: { status: 'unmet' } }) }), true],
    [
      'verified file assignment',
      'upload',
      ok('a', { receipt: receipt({ action: 'upload', fileReadback: 'met', postcondition: { status: 'met' } }) }),
      false,
    ],
    [
      'unreadable file list despite a page change',
      'upload',
      ok('u', {
        receipt: receipt({
          action: 'upload',
          effect: { verdict: 'changed', signals: [] },
          postcondition: { status: 'not_checked' },
        }),
      }),
      true,
    ],
    ['dispatch unknown', 'press', ok('p', { receipt: receipt({ dispatched: 'unknown' }) }), true],
    ['an error after delivery', 'click', failed('INTERCEPTED', 'x', { delivered: true }), true],
    ['an error before dispatch', 'click', failed('NOT_VISIBLE'), false],
    [
      'a page error',
      'click',
      ok('pe', { receipt: receipt(), pageError: { code: 'CAPTURE_FAILED', message: '', delivered: false, hint: '' } }),
      true,
    ],
    ['a pending dialog', 'click', ok('d', { receipt: receipt(), pending: [{ kind: 'dialog', detail: 'x' }] }), true],
    ['tabs open', 'tabs', ok('t'), false],
  ])('%s', (_name, tool, result, debt) => {
    expect(createsDebt(tool, result)).toBe(debt);
  });

  it('keeps an unspecified effect open across unrelated observations and other actions', () => {
    const item = { toolCallId: 'a', tabId: 1, state: 'open' as const, label: 'click', rev: 3 };
    for (const read of ['read', 'snapshot', 'find', 'screenshot'])
      expect(clearsDebt(read, ok('unrelated', { page: page(4, 'full') }), item)).toBe(false);
    expect(
      clearsDebt(
        'set',
        ok('other field', { page: page(4), receipt: receipt({ postcondition: { status: 'met' } }) }),
        item,
      ),
    ).toBe(false);
    expect(clearsDebt('scroll', effect(4), item)).toBe(false);
    expect(clearsDebt('scroll', effect(3), item)).toBe(false);
    expect(clearsDebt('wait', ok('w', { data: { met: 'text' } }), item)).toBe(false);
    expect(clearsDebt('wait', ok('w', { page: page(4, 'full'), data: { met: 'text' } }), item)).toBe(false);
    expect(clearsDebt('wait', ok('w', { data: { met: 'time' } }), item)).toBe(false);
    expect(clearsDebt('snapshot', failed('MODAL_PENDING'), item)).toBe(false);
    expect(clearsDebt('snapshot', ok('s', { page: { ...page(4, 'full'), tabId: 2 } }), item)).toBe(false);
  });
});

describe('done and verification debt', () => {
  it.each(['snapshot', 'wait'])('does not certify a missed hover using a later %s', async tool => {
    const check = { text: 'Tool Tip Text' };
    const layer = new FakeLayer({
      hover: () =>
        ok('tooltip not observed', {
          receipt: receipt({ action: 'hover', postcondition: { status: 'unmet' } }),
          page: page(3),
        }),
      snapshot: () => ok('Tool Tip Text', { page: page(4) }),
      wait: () => ok('Tool Tip Text', { page: page(4), data: { met: 'text' } }),
    });
    const { end, texts } = await run(
      [
        { toolCalls: [call('hover', { target: { ref: 'a1' }, ...(tool === 'wait' ? { expect: check } : {}) }, 'h')] },
        { toolCalls: [call(tool, tool === 'wait' ? check : {}, 'later')] },
        doneCall('success', 'finish'),
        doneCall('partial', 'fallback'),
      ],
      layer,
    );
    expect(end.outcome).toBe('partial');
    expect(texts.finish).toContain('refused');
    expect(layer.started).toEqual(['hover', tool]);
  });
  it.each(['unmet', 'not_checked', 'met'] as const)(
    'ties completion to the actual field readback (%s)',
    async status => {
      const layer = new FakeLayer({
        set: () => ok('field', { receipt: receipt({ postcondition: { status } }), page: page(3) }),
        snapshot: () => ok('unrelated change', { page: page(4, 'full') }),
      });
      const { end, texts } = await run(
        [
          { toolCalls: [call('set', { target: { ref: 'e1' }, value: 'Draft' }, 'edit')] },
          { toolCalls: [call('snapshot', {}, 'snap')] },
          doneCall('success', 'finish'),
          doneCall('partial', 'fallback'),
        ],
        layer,
      );
      if (status === 'met') expect(end.outcome).toBe('success');
      else {
        expect(texts.finish).toMatch(/^refused:.*field/i);
        expect(end.outcome).toBe('partial');
        expect(end.summary).toContain('not verified');
      }
      expect(layer.calls.filter(c => c.tool === 'set')).toHaveLength(1);
    },
  );
  it.each(['not_checked', 'met'] as const)(
    'binds result navigation to a %s search and records a pre-dispatch refusal',
    async status => {
      const layer = new FakeLayer({
        set: () =>
          ok('set', {
            receipt: receipt({
              action: 'set',
              mechanism: 'insert-text',
              navigation: { kind: 'same-document', url: 'https://x/results?q=test' },
              postcondition: { status },
            }),
            page: page(2),
          }),
        find: () => ok('result', { page: page(3) }),
        click: () => effect(4),
      });
      let blocked: unknown;
      const { end, texts } = await run(
        [
          { toolCalls: [call('set', { target: { ref: 'c5' }, value: 'test', submit: true }, 'field')] },
          { toolCalls: [call('find', { name: 'Result' }, 'lookup')] },
          { toolCalls: [call('click', { target: { ref: 'c265' } }, 'open')] },
          doneCall(status === 'met' ? 'success' : 'partial', 'end'),
        ],
        layer,
        {
          emit: event => {
            if (event.type === 'tool_execution_end' && event.row.toolCallId === 'open') blocked = event.row.result;
          },
        },
      );
      expect(layer.calls.filter(c => c.tool === 'find')).toHaveLength(1);
      expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(status === 'met' ? 1 : 0);
      if (status === 'met') expect(end.outcome).toBe('success');
      else {
        expect(end.outcome).toBe('partial');
        expect(texts.open).toContain('refused');
        expect(blocked).toEqual({ ok: false, blockedBy: 'FIELD_UNVERIFIED' });
      }
    },
  );
  it.each(['resumed', 'live'])('allows inspection but blocks replay after an uncertain %s action', async mode => {
    const layer = new FakeLayer({
      click: () => ok('unknown', { receipt: receipt({ dispatched: 'unknown' }), page: page(2) }),
      snapshot: () => ok('unrelated', { page: page(3, 'full') }),
    });
    const edit = (id: string) => ({ toolCalls: [call('click', { target: { ref: 'a1' } }, id)] });
    const { end, texts } = await run(
      [
        ...(mode === 'live' ? [edit('first')] : []),
        { toolCalls: [call('snapshot', {}, 'look')] },
        edit('again'),
        doneCall('success', 'd'),
        doneCall('partial', 'p'),
      ],
      layer,
      mode === 'live' ? {} : { restore: { guards: EMPTY_GUARDS, debt: [] } },
    );
    expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(mode === 'live' ? 1 : 0);
    expect(texts.again).toContain('refused');
    expect(end.outcome).toBe('partial');
    expect(end.summary).toContain('delivery unknown');
  });

  it.each(['set', 'fill_form'])(
    'restores field verification from the %s journal before a follow-up click',
    async tool => {
      for (const status of ['unmet', 'met'] as const) {
        const field = receipt({ postcondition: { status } });
        const result = ok('field result', {
          page: page(2),
          ...(tool === 'set' ? { receipt: field } : { data: { receipts: [field] } }),
        });
        const layer = new FakeLayer({
          snapshot: () => ok('unrelated update', { page: page(3, 'full') }),
          click: () => effect(4),
        });
        const { end, texts } = await run(
          [
            { toolCalls: [call('snapshot', {}, 'look')] },
            { toolCalls: [call('click', { target: { ref: 'a1' } }, 'next')] },
            doneCall('success', 'done'),
            doneCall('partial', 'fallback'),
          ],
          layer,
          { restore: { guards: EMPTY_GUARDS, debt: [] } },
          { tool, result },
        );
        expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(status === 'met' ? 1 : 0);
        expect(end.outcome).toBe(status === 'met' ? 'success' : 'partial');
        if (status === 'unmet') expect(texts.next).toMatch(/^refused:.*field/);
      }
    },
  );

  it('honors Stop while recording intent, before dispatch', async () => {
    const controller = new AbortController();
    const layer = new FakeLayer({ click: () => effect(3) });
    const intent = RunWriter.prototype.intent;
    const spy = vi.spyOn(RunWriter.prototype, 'intent').mockImplementationOnce(async function (
      this: RunWriter,
      ...args
    ) {
      const saved = await intent.apply(this, args);
      controller.abort();
      return saved;
    });
    try {
      const { end } = await run([{ toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] }], layer, {
        signal: controller.signal,
      });
      expect(end.status).toBe('stopped');
      expect(layer.calls.some(c => c.tool === 'click')).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps explicit proof bound to the page and predicate across journal serialization', async () => {
    const check = { text: 'Draft ready', textGone: 'Saving' };
    const proof = await pageCheck(check, 'https://x/');
    const saved = JSON.stringify({
      toolCallId: 'c',
      tabId: 1,
      state: 'open',
      label: 'click',
      rev: 3,
      pageCheck: proof,
    });
    expect(saved).not.toContain('Draft ready');
    const debt = JSON.parse(saved);
    const wait = ok('w', { page: page(4), data: { met: 'text' } });
    expect(clearsDebt('wait', wait, debt, await pageCheck(check, 'https://other.test/'))).toBe(false);
    expect(clearsDebt('wait', wait, debt, await pageCheck({ text: check.text }, 'https://x/'))).toBe(false);
    expect(clearsDebt('wait', wait, debt, proof)).toBe(true);
    expect(clearsDebt('click', effect(5), debt)).toBe(false);
  });

  it('requires a matching page check after an unmet expectation, even after a snapshot or a different wait', async () => {
    const layer = new FakeLayer({
      click: () => ok('c', { receipt: receipt({ postcondition: { status: 'unmet' } }), page: page(3) }),
      snapshot: () => ok('s', { page: page(4, 'full') }),
      wait: args => ok('w', { data: { met: 'text ' + args.text }, page: page(5, 'none') }),
    });
    const expectPage = { text: 'Draft ready' };
    const { end, texts } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' }, expect: expectPage }, 'c')] },
        { toolCalls: [call('snapshot', {}, 's')] },
        { toolCalls: [call('wait', { text: 'Menu' }, 'w')] },
        doneCall('success', 'premature'),
        { toolCalls: [call('wait', expectPage, 'proof')] },
        doneCall('success', 'verified'),
      ],
      layer,
    );
    expect(texts.premature).toMatch(/^refused:.*wait/);
    expect(texts.verified).toMatch(/^done/);
    expect(end.outcome).toBe('success');
    expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(1);
  });
  it.each(['click', 'drag', 'scroll'])(
    'distinguishes ordinary inspection from unverified %s after a same-tab read',
    async tool => {
      const layer = new FakeLayer({
        [tool]: () => noEffect,
        snapshot: () => ok('different part of the page', { page: page(4, 'full') }),
      });
      const target = { ref: 'a1' };
      const input =
        tool === 'drag' ? { from: target, to: { ref: 'a2' } } : tool === 'scroll' ? { direction: 'down' } : { target };
      const { end, texts, loop } = await run(
        [
          { toolCalls: [call(tool, input, 'a')] },
          { toolCalls: [call('snapshot', {}, 'look')] },
          doneCall('success', 'claim'),
          doneCall('partial', 'fallback'),
        ],
        layer,
      );
      expect(layer.calls.filter(c => c.tool === tool)).toHaveLength(1);
      expect(end.outcome).toBe(tool === 'scroll' ? 'success' : 'partial');
      if (tool !== 'scroll') {
        expect(texts.claim).toMatch(/^refused/);
        expect(end.summary).toContain('not verified');
        expect(loop.debt).toHaveLength(1);
      }
    },
  );

  it('ends as partial after two refusals in a row', async () => {
    const layer = new FakeLayer({ click: () => noEffect });
    const { end } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] },
        doneCall('success', 'd1'),
        doneCall('success', 'd2', 'I think it worked.'),
      ],
      layer,
    );
    expect(end).toMatchObject({ status: 'done', outcome: 'partial' });
    expect(end.summary).toContain('not verified');
    expect(end.summary).not.toContain('I think it worked.');
  });

  it('refuses to close a tab with debt', async () => {
    const layer = new FakeLayer({ click: () => noEffect });
    const { texts } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] },
        { toolCalls: [call('tabs', { action: 'close', tabId: 1 }, 't')] },
        doneCall('partial', 'd'),
      ],
      layer,
    );
    expect(texts.t).toBe('refused: verify the last action on this tab before closing it.');
    expect(layer.calls.some(c => c.tool === 'tabs' && c.args.action === 'close')).toBe(false);
  });

  it('makes debt on a tab that disappeared unverifiable, and lists it in the answer', async () => {
    const layer = new FakeLayer({ click: () => noEffect });
    const script = [{ toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] }, doneCall('success', 'd', 'Sent.')];
    const c = run(script, layer);
    // The tab closes itself after the click.
    setTimeout(() => (layer.tabsData = { tabs: [], activeTabId: null }), 0);
    const { end } = await c;
    expect(end.outcome).toBe('partial');
    expect(end.summary).toMatch(/not verified, the tab closed/);
  });

  it('leaves the debt after a wait that only let time pass', async () => {
    const layer = new FakeLayer({ click: () => noEffect, wait: () => ok('w', { data: { met: 'time' } }) });
    const { texts } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] },
        { toolCalls: [call('wait', { ms: 0 }, 'w')] },
        doneCall('success', 'd'),
        doneCall('partial', 'd2'),
      ],
      layer,
    );
    expect(texts.d).toMatch(/^refused/);
  });
});

describe('ending with plain text', () => {
  it('a run that only read ends with its answer', async () => {
    const { end, notes } = await run(
      [{ toolCalls: [call('read', {}, 'r')] }, { text: 'The answer.' }],
      new FakeLayer(),
    );
    expect(end).toMatchObject({ status: 'done', outcome: 'success' });
    expect(notes).toBe(0);
  });

  it('after a mutation: one note, then partial', async () => {
    const layer = new FakeLayer({ click: () => effect(4) });
    const { end, notes } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] },
        { text: 'Done, I think.' },
        { text: 'Really done.' },
      ],
      layer,
    );
    expect(notes).toBe(1);
    expect(end).toMatchObject({ status: 'done', outcome: 'partial' });
  });
});

describe('guards', () => {
  it('nudges after the same call and outcome three times in six', async () => {
    const layer = new FakeLayer({ find: () => ok('nothing') });
    const same = (id: string) => ({ toolCalls: [call('find', { name: 'Checkout' }, id)] });
    const { texts } = await run([same('a'), same('b'), same('c'), { text: 'Not found.' }], layer);
    expect(texts.b).not.toMatch(/(?:Nanobrowser|Mars) note/);
    expect(texts.c).toMatch(/\[(?:Nanobrowser|Mars) note: you made the same call with the same outcome 3 times/);
  });

  it('nudges at two no-effect actions on a target, stops at three, and salvages with done', async () => {
    const layer = new FakeLayer({ click: () => noEffect });
    const click = (id: string) => ({ toolCalls: [call('click', { target: { ref: 'a1' } }, id)] });
    const { end, texts, scripted } = await run(
      [click('a'), click('b'), click('c'), doneCall('partial', 's', 'The button did nothing.')],
      layer,
    );
    expect(texts.b).toMatch(/had no effect 2 times/);
    expect(scripted.calls.at(-1)!.tools.map(t => t.name)).toEqual(['done']);
    expect(end).toMatchObject({ status: 'done', outcome: 'partial' });
    expect(end.summary).toContain('The button did nothing.');
  });

  it('stops after five errors in a row; a salvage call with no done fails the run', async () => {
    const layer = new FakeLayer({ click: () => failed('NOT_VISIBLE') });
    const err = (id: string) => ({ toolCalls: [call('click', { target: { ref: id } }, id)] });
    const { end } = await run([err('a'), err('b'), err('c'), err('d'), err('e'), { text: 'Giving up.' }], layer);
    expect(end).toMatchObject({ status: 'failed', outcome: 'failed', reason: '5 calls in a row failed.' });
  });

  it('caps the run at its turn limit, with the salvage summary', async () => {
    const layer = new FakeLayer();
    const read = (id: string) => ({ toolCalls: [call('read', { ref: id }, id)] });
    const { end } = await run([read('a'), read('b'), doneCall('partial', 's', 'Half way.')], layer, { turnCap: 2 });
    expect(end).toMatchObject({ status: 'capped', outcome: 'partial', summary: 'Half way.' });
  });
});

describe('the hand-over', () => {
  const userStep = failed('USER_STEP', 'button «Pay» is a payment', {
    details: { reason: 'pay', target: 'button «Pay»', site: 'shop.example' },
  } as never);

  it('stores the partial result, opens the card, and answers the call with a fresh observation on Done', async () => {
    const layer = new FakeLayer({
      click: () => userStep,
      snapshot: () => ok('snapshot · after the user paid', { page: page(9, 'full') }),
    });
    const host = new FakeHost();
    const { end, texts } = await run(
      [
        { toolCalls: [call('click', { target: { ref: 'a1' } }, 'c'), call('click', { target: { ref: 'a2' } }, 'x')] },
        doneCall('success', 'd'),
      ],
      layer,
      { host },
    );
    expect(host.handovers[0]).toMatchObject({ toolCallId: 'c', details: { reason: 'pay' } });
    expect(texts.c).toMatch(
      /hand-over: the user did the step \(pay\) and gave the tab back\.\nsnapshot · after the user paid/,
    );
    // The hand-over stops the batch; the call is never sent again.
    expect(texts.x).toMatch(/^skipped/);
    expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(1);
    expect(end.outcome).toBe('success');
  });

  it('tells the model when the user cancels', async () => {
    const layer = new FakeLayer({ click: () => userStep });
    const host = new FakeHost();
    host.answer = 'cancelled';
    const { texts } = await run(
      [{ toolCalls: [call('click', { target: { ref: 'a1' } }, 'c')] }, doneCall('partial', 'd')],
      layer,
      { host },
    );
    expect(texts.c).toMatch(/hand-over: the user cancelled the step/);
  });
});

it.each(['unverified', 'awaiting-check', 'verified', 'legacy'])(
  'verifies a form without resubmitting (%s)',
  async scenario => {
    const check = { text: 'Draft received' };
    const field = receipt({ action: 'set', postcondition: { status: 'met' } });
    const activation = receipt({
      reachedTarget: true,
      postcondition: { status: scenario === 'awaiting-check' ? 'unmet' : 'met' },
    });
    const result = ok('form', {
      page: page(3),
      ...(scenario === 'legacy' ? {} : { receipt: activation }),
      data: {
        receipts: [field, activation],
        submitted: scenario === 'verified' || scenario === 'legacy',
        ...(scenario === 'legacy' ? {} : { submission: scenario }),
      },
    });
    const layer = new FakeLayer({
      fill_form: () => result,
      snapshot: () => ok('other change', { page: page(4, 'full') }),
      wait: () => ok('wait', { data: { met: 'text' }, page: page(5) }),
      click: () => effect(4),
    });
    const blocked = scenario === 'unverified' || scenario === 'legacy';
    const input = { fields: [{ target: { ref: 'a1' }, value: 'draft' }], submit: { ref: 'a2' }, expect: check };
    const { end, texts } = await run(
      [
        ...(scenario === 'legacy' ? [] : [{ toolCalls: [call('fill_form', input, 'submit')] }]),
        { toolCalls: [call('snapshot', {}, 'read')] },
        ...(scenario === 'awaiting-check' ? [doneCall('success', 'early')] : []),
        { toolCalls: [call('wait', check, 'check')] },
        ...(blocked ? [{ toolCalls: [call('click', { target: { ref: 'a2' } }, 'again')] }] : []),
        doneCall('success', 'finish'),
        doneCall('partial', 'partial'),
      ],
      layer,
      scenario === 'legacy' ? { restore: { guards: EMPTY_GUARDS, debt: [] } } : {},
      scenario === 'legacy' ? { tool: 'fill_form', result } : undefined,
    );
    expect(end.outcome).toBe(blocked ? 'partial' : 'success');
    if (scenario === 'awaiting-check') expect(texts.early).toMatch(/^refused/);
    expect(layer.calls.filter(c => c.tool === 'fill_form')).toHaveLength(scenario === 'legacy' ? 0 : 1);
    expect(layer.calls.filter(c => c.tool === 'click')).toHaveLength(0);
  },
);

it.each(['press', 'navigate', 'uncertain', 'mismatch', 'unknown', 'other origin'] as const)(
  'recovers only from a proven pre-dispatch obstruction (%s)',
  async scenario => {
    const safe = scenario === 'press' || scenario === 'navigate';
    const next = scenario === 'navigate' || scenario === 'other origin' ? 'navigate' : 'press';
    const destination =
      scenario === 'other origin' ? 'https://other.test/search?q=device' : 'https://x/search?q=device';
    const check = { text: 'Search results for device' };
    const blocked = {
      ...failed('OBSCURED', 'covered', { delivered: scenario === 'unknown' ? 'unknown' : true }),
      data: {
        receipts: [receipt({ action: 'set', postcondition: { status: scenario === 'mismatch' ? 'unmet' : 'met' } })],
        submitted: false,
        ...(scenario === 'uncertain' ? {} : { submission: 'not-dispatched' }),
      },
    };
    const layer = new FakeLayer({
      fill_form: () => blocked,
      snapshot: () => ok('autocomplete', { page: page(4, 'full') }),
      [next]: () =>
        ok('results', {
          page: { ...page(5), url: destination },
          ...(next === 'press' ? { receipt: receipt({ action: next, postcondition: { status: 'met' } }) } : {}),
        }),
      wait: () => ok('results matched', { data: { met: 'text' }, page: { ...page(5), url: destination } }),
    });
    layer.tabsData.tabs[0].url = 'https://x/';
    const { end, texts } = await run(
      [
        {
          toolCalls: [
            call(
              'fill_form',
              { fields: [{ target: { ref: 'a1' }, value: 'device' }], submit: { ref: 'a2' }, expect: check },
              'query',
            ),
          ],
        },
        { toolCalls: [call('snapshot', {}, 'look')] },
        ...(safe ? [doneCall('success', 'premature')] : []),
        {
          toolCalls: [
            call(
              next,
              next === 'press' ? { keys: 'Enter', target: { ref: 'a1' }, expect: check } : { url: destination },
              'recover',
            ),
          ],
        },
        ...(next === 'press' ? [] : [{ toolCalls: [call('wait', check, 'read')] }]),
        doneCall('success', 'finish'),
        doneCall('partial', 'fallback'),
      ],
      layer,
    );
    if (safe) expect(texts.premature).toMatch(/^refused/);
    expect(layer.calls.filter(c => c.tool === next)).toHaveLength(safe || scenario === 'other origin' ? 1 : 0);
    expect(layer.calls.filter(c => c.tool === 'fill_form')).toHaveLength(1);
    expect(end.outcome).toBe(safe ? 'success' : 'partial');
  },
);

it.each(['met', 'not_checked', 'unknown'] as const)(
  'keeps search navigation proof separate from result reads after a stale form ref (%s)',
  async status => {
    const value = 'sample device 128GB';
    const url = 'https://x/search?q=sample+device+128GB';
    const answer = 'One https://a.test/ · Two https://b.test/ · Three https://c.test/';
    const resultsPage = { ...page(6, 'full'), url };
    const layer = new FakeLayer({
      snapshot: () => ok('combobox Search', { page: page(4, 'full') }),
      fill_form: () => failed('REF_UNKNOWN', 'stale field', { delivered: status === 'unknown' ? 'unknown' : false }),
      set: () =>
        ok('search address', {
          page: resultsPage,
          receipt: receipt({
            action: 'set',
            mechanism: 'insert-text',
            target: '[b13] combobox «Search»',
            navigation: { kind: 'new-document', url },
            postcondition: { status: status === 'met' ? 'met' : 'not_checked' },
          }),
        }),
      read: () => ok(answer, { page: resultsPage }),
    });
    layer.tabsData.tabs[0].url = 'https://x/';
    const { end, loop, texts } = await run(
      [
        { toolCalls: [call('snapshot', {}, 'start')] },
        {
          toolCalls: [
            call('fill_form', { fields: [{ target: { ref: 'a1' }, value }], submit: { ref: 'a2' } }, 'stale'),
          ],
        },
        { toolCalls: [call('snapshot', {}, 'refresh')] },
        { toolCalls: [call('set', { target: { ref: 'b13' }, value, submit: true }, 'search')] },
        { toolCalls: [call('read', {}, 'titles')] },
        doneCall('success', 'report', answer),
        doneCall('partial', 'partial'),
      ],
      layer,
    );
    expect(layer.calls.filter(c => c.tool === 'set')).toHaveLength(status === 'unknown' ? 0 : 1);
    expect(texts.titles).toContain(answer);
    expect(loop.progress).toMatchObject(status === 'met' ? { verified: 1, pending: 0 } : { verified: 0, pending: 1 });
    expect(end.outcome).toBe(status === 'met' ? 'success' : 'partial');
    if (status === 'met') expect(end.summary).toBe(answer);
    else expect(texts.report).toMatch(/^refused/);
  },
);

it('requires the checked field and navigation together on a single search receipt', () => {
  const r = receipt({
    action: 'set',
    mechanism: 'insert-text',
    reachedTarget: true,
    postcondition: { status: 'met' },
    navigation: { kind: 'new-document', url: 'https://fixture.test/search?q=demo' },
  });
  const result = ok('search', { receipt: r, data: { receipts: [r], submitted: true, submission: 'verified' } });
  expect(createsDebt('fill_form', result)).toBe(false);
  expect(createsDebt('fill_form', { ...result, receipt: { ...r, reachedTarget: false } })).toBe(true);
  expect(
    createsDebt('fill_form', {
      ...result,
      data: { receipts: [{ ...r, navigation: undefined }], submitted: true, submission: 'verified' },
    }),
  ).toBe(true);
});

describe('named price comparisons', () => {
  const task =
    'Find the lowest current price for a new iPhone 16 128GB in India across Amazon, Flipkart, Croma and Reliance Digital. Open separate tabs as needed, verify exact variants and available prices, then present links and a comparison. Separate bank/exchange discounts from unconditional prices. Do not log in, add to cart or purchase.';
  const shops = ['amazon.in', 'flipkart.com', 'croma.com', 'reliancedigital.in'];
  const visit = (host: string, i: number) => ({
    toolCalls: [call('navigate', { url: 'https://' + host + '/item/1' }, 'n' + i)],
  });
  const extract = (i: number) => ({ toolCalls: [call('read', { tabId: 1 }, 'r' + i)] });
  const title = 'Apple iPhone 16 (128 GB) Black';
  const listing = (host: string, price: string, product = title, path = '/item/1') =>
    ok(product + '\n' + price, {
      data: {
        content: product + '\n' + price,
        offset: 0,
        remaining: 0,
        readSource: { tabId: 1, url: 'https://' + host + path, title: product },
      },
    });
  const nav = (_: unknown, i: number) =>
    ok('visited', {
      page: { ...page(i + 1), url: 'https://' + shops[i] + '/item/1', title, snapshot: title + '\n₹39,999' },
    });
  it('refuses the four-visit success trace, even with snippets in automatic observations', async () => {
    const { end, texts, loop } = await run(
      [...shops.map(visit), doneCall('success', 'try', 'Only ₹1'), doneCall('success', 'again', 'Only ₹1')],
      new FakeLayer({ navigate: nav }),
      {},
      undefined,
      task,
    );
    expect(texts.try).toMatch(/read/i);
    expect(end.outcome).toBe('partial');
    expect(end.summary).toMatch(/Reliance Digital/i);
    expect(end.summary).not.toContain('₹1');
    expect(loop.progress).toMatchObject({ verified: 0, pending: 4 });
  });
  it('counts exact independent product reads on the same tab once, and only then accepts supported prices', async () => {
    const reads = [
      listing(shops[0], '₹59,900'),
      listing(shops[0], '₹59,900'),
      listing(shops[1], 'Price: ₹58,000'),
      listing(shops[2], '₹60,000'),
      listing(shops[3], '₹59,999'),
    ];
    const answer = 'Amazon ₹59,900\nFlipkart ₹58,000\nCroma ₹60,000\nReliance Digital ₹59,999';
    const { loop, end } = await run(
      [...reads.map((_, i) => extract(i)), doneCall('success', 'last', answer)],
      new FakeLayer({ read: (_, i) => reads[i] }),
      { adaptiveTurns: true, turnCap: null },
      undefined,
      task,
    );
    expect(end.outcome).toBe('success');
    expect(loop.progress).toMatchObject({ verified: 4, pending: 0, idleRemaining: 7 });
  });
  it('keeps missing stores open for results, lookalikes, wrong variants, unavailable and conditional prices', async () => {
    const reads = [
      listing(shops[0], '₹59,900'),
      listing(shops[1], '₹59,000', title, '/search?q=phone'),
      listing('flipkart.example.test', '₹59,000'),
      listing(shops[2], '₹58,000', 'Apple iPhone 16 Pro 128GB'),
      listing(shops[2], '₹58,000', 'Apple iPhone 16 256GB'),
      listing(shops[3], '₹60,000 with bank card'),
      listing(shops[3], 'Exchange offer\n₹58,000'),
      listing(shops[3], 'Case for this model ₹599'),
      listing(shops[3], '₹60,000\nOut of stock'),
    ];
    const { loop, end } = await run(
      [...reads.map((_, i) => extract(i)), doneCall('partial', 'report', 'Croma wins at ₹1')],
      new FakeLayer({ read: (_, i) => reads[i] }),
      {},
      undefined,
      task,
    );
    expect(loop.progress).toMatchObject({ verified: 1, pending: 3 });
    expect(end.summary).toMatch(/Amazon.*59,900/i);
    expect(end.summary).toMatch(/Croma/i);
    expect(end.summary).not.toContain('₹1');
  });
  it('does not extend progress by repeating the same source or accept a plain unsupported ending', async () => {
    const { end, loop } = await run(
      [extract(0), extract(1), { text: 'All good.' }, { text: 'Croma costs ₹1.' }],
      new FakeLayer({ read: () => listing(shops[0], '₹59,900') }),
      { adaptiveTurns: true, turnCap: null },
      undefined,
      task,
    );
    expect(loop.progress).toMatchObject({ verified: 1, pending: 3, idleRemaining: 5 });
    expect(end.outcome).toBe('partial');
  });
  it('rejects an invented price for an unrelated product comparison and preserves single-store handling', async () => {
    const reads = ['north.test', 'south.test'].map(host => listing(host, '$240', 'Orbit X2 64GB'));
    const { end, loop } = await run(
      [
        extract(0),
        extract(1),
        doneCall('success', 'bad', 'North $240\nSouth $12'),
        doneCall('success', 'bad2', 'North $240\nSouth $12'),
      ],
      new FakeLayer({ read: (_, i) => reads[i] }),
      {},
      undefined,
      'Compare prices for Orbit X2 64 GB at North and South.',
    );
    expect(loop.progress.verified).toBe(2);
    expect(end.summary).not.toContain('$12');
    const single = await run(
      [doneCall('success', 'ok')],
      new FakeLayer(),
      {},
      undefined,
      'Look up the price for Orbit X2 at North and report it.',
    );
    expect(single.end.outcome).toBe('success');
  });
});
