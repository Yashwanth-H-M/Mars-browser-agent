import { describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '../controller';
import { assertJudged, confirmGate, type GateInput } from '../interaction/gate';
import * as resolve from '../interaction/resolve';
import * as actionability from '../interaction/actionability';
import { set } from '../tools/text';
import { screenshot } from '../tools/observe';
import { click as activateTarget, drag, hover } from '../tools/act';
import { DragArgsSchema } from '../../protocol/schemas';
import { handleDialog } from '../tools/dialog';
import { PROBE_SOURCE, type ProbeApi, type FormFacts } from '../../probe';
import { classify, enterSubmits } from '../interaction/classify';

const plain: FormFacts = {
  tag: 'button',
  type: 'button',
  classes: '',
  isLink: false,
  submitter: false,
  field: false,
  form: null,
  money: '',
  textEntry: false,
  searchField: false,
};
const form = (over: Partial<NonNullable<FormFacts['form']>> = {}): NonNullable<FormFacts['form']> => ({
  method: 'post',
  action: 'https://shop.test/order',
  search: false,
  fields: 2,
  blockingFields: 2,
  hasSubmitButton: true,
  defaultButton: { name: 'Save', disabled: false },
  ...over,
});
const activate = (name: string, facts: Partial<FormFacts> = {}) =>
  classify({ mode: 'activate', name, role: 'button', facts: { ...plain, ...facts } }).category;
const enter = (facts: Partial<FormFacts>) =>
  classify({
    mode: 'enter',
    name: 'Field',
    role: 'textbox',
    facts: { ...plain, tag: 'input', type: 'text', field: true, ...facts },
  }).category;

describe('unknown activation authority', () => {
  function setup() {
    const url = 'https://example.test/';
    const frame = { url } as GateInput['frame'];
    const input: GateInput & { mode: 'activate' } = {
      action: 'click',
      mode: 'activate',
      objectId: 'b',
      role: 'button',
      frame,
      name: 'Archivieren',
      description: 'button Archivieren',
    };
    const facts = { ...plain };
    const tab = {
      tabId: 1,
      secrets: new Set(),
      pending: [],
      actionSeq: 0,
      dialog: { type: 'confirm', message: 'Archivieren?', hasBrowserHandler: true },
      probe: {
        call: async (_frame: unknown, _node: unknown, method: string) =>
          method === 'formFacts' ? facts : facts.isLink ? { kind: 'link', url: url + 'docs', method: 'GET' } : null,
      },
    };
    const confirm = vi.fn(async () => 'decline');
    const dispatch = vi.fn();
    const decideWrite = vi.fn(async () => ({ decision: 'ask', canRemember: false }));
    const ctx = {
      tab: () => tab,
      session: {
        handover: true,
        confirmPolicy: 'sensitive',
        config: { confirmTimeoutMs: 1000 },
        decideWrite,
        rememberedSubmitOrigins: new Set([new URL(url).origin]),
      },
      controller: { host: { tabs: { get: async () => ({ url }) }, prompt: { confirm } }, audit: () => {} },
      attach: async () => ({
        cdp: {
          on: () => () => {},
          send: async () => {
            dispatch();
            throw new Error('synthetic dispatch');
          },
        },
      }),
    } as unknown as ToolContext;
    const click = async () => {
      const gate = await confirmGate(ctx, input);
      await assertJudged(ctx, input, gate, 'click');
      dispatch();
      return gate;
    };
    return { input, ctx, facts, dispatch, confirm, decideWrite, click };
  }
  it('does not dispatch an unrecognized localized control without a one-time approval', async () => {
    const s = setup();
    const result = await s.click().catch(e => e);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code: 'USER_DECLINED' });
    expect(s.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ canRemember: false, category: 'action' }),
      expect.anything(),
    );
    s.confirm.mockResolvedValue('approve');
    const gate = await s.click();
    expect(gate).toMatchObject({ prompted: true, allowedBy: 'user' });
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    await expect(assertJudged(s.ctx, { ...s.input, name: 'Anderes Ziel' }, gate, 'click')).rejects.toMatchObject({
      code: 'TARGET_CHANGED',
    });
  });
  it.each(['Filter', 'Delete', 'Send', 'Publish', 'Grant access'])(
    'Turbo binds %s to the active site and mode without opening a card',
    async name => {
      const s = setup();
      let enabled = true;
      Object.assign(s.ctx.session, {
        decideWrite: () => ({ decision: enabled ? 'run' : 'ask', canRemember: false, turbo: enabled }),
      });
      s.input.name = name;
      const gate = await s.click();
      expect(gate).toMatchObject({ confirmedByUser: false, allowedBy: 'auto', prompted: false });
      expect(s.confirm).not.toHaveBeenCalled();
      enabled = false;
      await expect(assertJudged(s.ctx, s.input, gate, 'click')).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
    },
  );
  it.each(['Pay now', 'भुगतान करें', '付款'])('Turbo leaves %s to the user', async name => {
    const s = setup();
    Object.assign(s.ctx.session, { decideWrite: () => ({ decision: 'run', turbo: true }) });
    s.input.name = name;
    await expect(s.click()).rejects.toMatchObject({ code: 'USER_STEP', details: { reason: 'pay' } });
    expect(s.dispatch).not.toHaveBeenCalled();
  });
  it.each(['password', 'one-time-code', 'cc-number'])('Turbo refuses secret input %s', async autocomplete => {
    const s = setup();
    Object.assign(s.ctx.session, { decideWrite: () => ({ decision: 'run', turbo: true }) });
    Object.assign(s.ctx.tab().probe!, { call: async () => ({ type: autocomplete, autocomplete }) });
    await expect(confirmGate(s.ctx, { ...s.input, mode: 'none', textInput: true })).rejects.toMatchObject({
      code: 'USER_STEP',
      details: { reason: 'secret' },
    });
  });
  it('skips restricted Turbo actions without an approval or a dispatch', async () => {
    const s = setup();
    Object.assign(s.ctx.session, { decideWrite: () => ({ decision: 'ask', turbo: true, siteAsks: true }) });
    for (const name of ['Send', 'ordinary filter']) {
      s.input.name = name;
      await expect(s.click()).rejects.toMatchObject({ code: 'URL_NOT_ALLOWED' });
    }
    expect(s.confirm).not.toHaveBeenCalled();
    expect(s.dispatch).not.toHaveBeenCalled();
  });
  it('keeps an observed web link routine but rechecks its conversion to a button', async () => {
    const s = setup();
    Object.assign(s.input, { name: 'Docs', role: 'link' });
    Object.assign(s.facts, { tag: 'a', isLink: true });
    const gate = await s.click();
    expect(s.confirm).not.toHaveBeenCalled();
    expect(s.dispatch).toHaveBeenCalledTimes(1);
    Object.assign(s.facts, plain);
    await expect(assertJudged(s.ctx, s.input, gate, 'click')).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
  });
  it('keeps classified submissions under the host policy and hands off payment', async () => {
    const s = setup();
    s.input.name = 'Publish';
    await expect(s.click()).rejects.toMatchObject({ code: 'USER_DECLINED' });
    expect(s.decideWrite).toHaveBeenCalledTimes(1);
    s.input.name = 'Pay now';
    await expect(s.click()).rejects.toMatchObject({ code: 'USER_STEP' });
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    'approved',
    'declined',
    'changed',
    'submit',
    'pay',
    'triple',
    'routine',
    'task',
    'right',
    'ask',
    'revoked',
    'paint',
    'paint-deny',
    'paint-stale',
    'paint-moved',
    'paint-overlap',
    'paint-unverified',
    'paint-ref',
    'paint-task',
    'paint-unrelated',
    'tooltip static',
    'tooltip hidden',
    'tooltip shown',
    'tooltip left',
    'tooltip status',
    'tooltip ordinary',
  ])('bounds a mouse gesture and checks its effect (%s)', async scenario => {
    const { ctx, facts, confirm, input, decideWrite } = setup();
    const paint = scenario.startsWith('paint');
    if (paint) facts.tag = 'div';
    const right = scenario === 'right';
    const demo = ['task', 'right', 'ask', 'revoked'].includes(scenario);
    const name = paint
      ? 'Fill With Color'
      : scenario === 'pay'
        ? 'Pay now'
        : right
          ? 'Right Click Me'
          : 'Double Click Me';
    if (demo) {
      Object.assign(facts, { localFeedback: true });
      decideWrite.mockResolvedValue({ decision: 'ask', canRemember: false, siteAsks: scenario === 'ask' } as Awaited<
        ReturnType<typeof decideWrite>
      >);
    }
    if (scenario === 'submit') Object.assign(facts, { form: form(), submitter: true });
    if (scenario === 'routine') facts.tag = 'summary';
    const frame = { ...input.frame, frameId: 'main', loaderId: 'doc', depth: 0 };
    const target = {
      frame,
      frames: [frame],
      objectId: 'b',
      description: name,
      via: 'ref',
      record: {
        source: 'layout',
        ref: 'e1',
        tabId: 1,
        backendNodeId: 7,
        stale: null,
        print: { name, tag: facts.tag, role: paint ? 'paint-tool' : 'button', text: name, context: null },
      },
    } as resolve.ResolvedTarget;
    const off = () => () => {};
    const releases: number[] = [];
    const tooltip = scenario.startsWith('tooltip ');
    let moves = 0;
    let status = tooltip ? 'Tool Tip Text' : 'Waiting';
    const attachment = {
      topology: { frames: async () => [frame] },
      cdp: {
        on: off,
        send: async (_: unknown, method: string, event: { type: string; clickCount: number }) => {
          if (method === 'Page.getLayoutMetrics') return { cssLayoutViewport: { pageX: 0, pageY: 0 } };
          if (method === 'DOM.getContentQuads')
            return {
              quads: [
                (event as { backendNodeId?: number }).backendNodeId === 7 || scenario === 'paint-overlap'
                  ? [0, 0, 20, 0, 20, 20, 0, 20]
                  : [40, 0, 140, 0, 140, 90, 40, 90],
              ],
            };
          if (method === 'Input.dispatchMouseEvent' && event.type === 'mouseMoved') moves++;
          if (method !== 'Input.dispatchMouseEvent' || event.type !== 'mouseReleased') return;
          releases.push(event.clickCount);
          if (scenario === 'changed') Object.assign(facts, { form: form(), submitter: true });
          if (event.clickCount === 2 || right) status = 'Gesture received';
          return undefined;
        },
      },
    };
    Object.assign(ctx.controller.host.tabs, { onCreated: off, onNavigationTarget: off });
    Object.assign(ctx.controller, { registry: { get: () => target.record } });
    Object.assign(ctx.session, { hooks: {}, hasTab: () => true, checkTabSite: async () => {} });
    Object.assign(ctx, { tabId: 1, attach: async () => attachment });
    Object.assign(ctx.tab(), {
      dialog: null,
      attachment,
      probe: {
        release: async () => {},
        call: async (_f: unknown, _n: unknown, method: string) => {
          if (method === 'formFacts') return facts;
          if (method === 'hoverFeedback')
            return {
              associated: scenario !== 'tooltip ordinary',
              over: moves === 2 && scenario !== 'tooltip left',
              visible: scenario === 'tooltip static' || (moves === 2 && scenario !== 'tooltip hidden'),
              status: scenario === 'tooltip status' ? (moves === 2 ? 'shown' : 'hidden') : null,
            };
          if (method === 'paintSelection')
            return {
              x: scenario === 'paint-moved' ? 25 : 10,
              y: 10,
              selected: scenario !== 'paint-unverified' && releases.length > 0,
            };
          if (method === 'state') return { tag: facts.tag, connected: true };
          return method === 'textDigest' ? name : null;
        },
        callGlobal: async (_f: unknown, method: string, arg: string) => {
          if (method === 'viewport') return { width: 200, height: 100 };
          if (method === 'hasText') return arg === status;
          if (method === 'readGuard') return { verdict: 'passed' };
          return null;
        },
      },
    });
    const mocks = [
      vi.spyOn(resolve, 'resolveTarget').mockResolvedValue(target),
      vi.spyOn(resolve, 'resolveRecord').mockResolvedValue(target),
      vi.spyOn(actionability, 'waitForActionable').mockResolvedValue({
        point: paint ? { x: 10, y: 10 } : { x: 1, y: 1 },
        state: { tag: facts.tag },
      } as actionability.Actionable),
    ];
    try {
      if (tooltip) {
        const expected = scenario === 'tooltip shown' || scenario === 'tooltip status';
        const result = await hover(ctx, {
          target: { ref: 'e1' },
          observe: 'none',
          ...(scenario === 'tooltip hidden' || scenario === 'tooltip ordinary' || scenario === 'tooltip status'
            ? {}
            : { expect: { text: 'Tool Tip Text' } }),
        });
        expect(moves).toBe(2);
        expect(releases).toEqual([]);
        if (scenario === 'tooltip ordinary') expect(result.receipt?.postcondition?.status).not.toBe('met');
        else expect(result.receipt?.postcondition?.status).toBe(expected ? 'met' : 'unmet');
        return;
      }
      const claim = vi.fn(async (_tab: number, _url: string, kind: string) =>
        kind === (right ? 'right' : 'double') ? async () => scenario !== 'revoked' : undefined,
      );
      if (demo) Object.assign(ctx.session.hooks, { claimGesture: claim });
      if (!demo && scenario !== 'declined') confirm.mockResolvedValue('approve');
      if (paint) {
        if (scenario === 'paint-task') {
          Object.assign(facts, { drawingSurface: true });
          Object.assign(ctx.session.hooks, {
            claimGesture: async (_tab: number, _url: string, kind: string) =>
              kind === 'drawing' ? async () => true : undefined,
          });
          decideWrite.mockResolvedValue({ ...(await decideWrite()), siteAsks: false } as Awaited<
            ReturnType<typeof decideWrite>
          >);
        }
        const entries = [
          { ref: 'e1', role: 'paint-tool', backendNodeId: 7, name, frameId: 'main' },
          { ref: 'e2', role: 'canvas', backendNodeId: 8, name: 'Pad', frameId: 'main' },
        ];
        Object.assign(attachment, {
          page: { screenshot: async () => ({ base64: 'synthetic', width: 400, height: 200 }) },
        });
        Object.assign(ctx.session, { known: { add: () => {} }, capabilities: new Set() });
        Object.assign(ctx.tab(), {
          last: {
            at: Date.now(),
            actionSeq: 0,
            loaders: [['main', 'doc']],
            observation: {
              unplaced: [],
              tree: [],
              entries,
              shown: new Map(entries.map(e => [e.ref, { source: 'layout' }])),
            },
          },
        });
        const take = () => activateTarget(ctx, { target: { x: 10, y: 10 }, observe: 'none' });
        await expect(take()).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
        if (scenario !== 'paint-ref') expect((await screenshot(ctx, {})).pageText).toContain(name);
        if (scenario === 'paint-stale') ctx.tab().actionSeq++;
        if (scenario === 'paint-deny') confirm.mockResolvedValue('decline');
        if (scenario === 'paint-ref' || scenario === 'paint-unrelated' || scenario === 'paint-task') {
          const out = await activateTarget(ctx, {
            target: { ref: 'e1' },
            observe: 'none',
            ...(scenario === 'paint-unrelated' ? { expect: { text: 'Gesture received' } } : {}),
          });
          expect(out.receipt?.postcondition?.status).toBe(scenario === 'paint-unrelated' ? 'unmet' : 'met');
          expect(confirm).toHaveBeenCalledTimes(scenario === 'paint-task' ? 0 : 1);
          if (scenario === 'paint-task') expect(out.receipt?.allowedBy).toBe('auto');
          expect(releases).toEqual([1]);
          return;
        }
        if (scenario === 'paint' || scenario === 'paint-unverified') {
          await expect(take()).resolves.toMatchObject({
            receipt: { dispatched: true, postcondition: { status: scenario === 'paint' ? 'met' : 'unmet' } },
          });
          expect(confirm).toHaveBeenCalledOnce();
          expect(releases).toEqual([1]);
        } else {
          await expect(take()).rejects.toMatchObject({
            code:
              scenario === 'paint-moved'
                ? 'TARGET_CHANGED'
                : scenario === 'paint-deny'
                  ? 'USER_DECLINED'
                  : 'CAPABILITY_DISABLED',
          });
          expect(releases).toEqual([]);
        }
        await expect(take()).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
        return;
      }
      const run = activateTarget(ctx, {
        target: { ref: 'e1' },
        count: right ? 1 : scenario === 'triple' ? 3 : 2,
        button: right ? 'right' : 'left',
        expect: { text: 'Gesture received' },
        observe: 'none',
      });
      if (scenario === 'ask' || scenario === 'revoked') {
        await expect(run).rejects.toMatchObject({ code: scenario === 'ask' ? 'USER_DECLINED' : 'TARGET_CHANGED' });
        expect(releases).toHaveLength(0);
        if (scenario === 'ask') expect(claim).not.toHaveBeenCalled();
      } else if (scenario === 'approved' || scenario === 'routine' || demo) {
        await expect(run).resolves.toMatchObject({
          receipt: { dispatched: true, reachedTarget: true, postcondition: { status: 'met' } },
        });
        expect(releases).toEqual(right ? [1] : [1, 2]);
        expect(status).toBe('Gesture received');
        expect(confirm).toHaveBeenCalledTimes(scenario === 'routine' || demo ? 0 : 1);
        if (demo) expect(claim).toHaveBeenCalledTimes(1);
        if (scenario === 'approved') {
          expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({ action: expect.stringMatching(/double.click.*two/i), canRemember: false }),
            expect.anything(),
          );
          expect(decideWrite).toHaveBeenCalledTimes(1);
        }
      } else {
        await expect(run).rejects.toMatchObject({
          code:
            scenario === 'declined' ? 'USER_DECLINED' : scenario === 'changed' ? 'TARGET_CHANGED' : 'INVALID_ARGUMENT',
        });
        expect(releases).toEqual(scenario === 'changed' ? [1] : []);
        if (scenario !== 'declined' && scenario !== 'changed') expect(confirm).not.toHaveBeenCalled();
      }
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });

  it.each([
    'exact',
    'rounded',
    'recoverable',
    'unattainable',
    'continuous',
    'off-step',
    'changed-step',
    'covered',
    'changed',
    'declined',
    'outside',
    'stop',
  ])('sets a live custom slider once with readback (%s)', async scenario => {
    const { ctx, facts, input, confirm } = setup();
    Object.assign(facts, { tag: 'div', type: '', slider: true });
    const frame = { ...input.frame, frameId: 'main', loaderId: 'doc', depth: 0 };
    const target = {
      frame,
      frames: [frame],
      objectId: 'thumb',
      description: 'slider',
      via: 'ref',
      record: {
        source: 'layout',
        ref: 'e1',
        tabId: 1,
        backendNodeId: 7,
        stale: null,
        print: { name: '', tag: 'div', role: 'slider', text: '', context: null },
      },
    } as resolve.ResolvedTarget;
    const off = () => () => {};
    const stop = new AbortController();
    let value = '1000',
      moved = false;
    const width =
      scenario === 'recoverable' || scenario === 'continuous' ? 1920 : scenario === 'unattainable' ? 810 : 650;
    const integerPointer = ['recoverable', 'rounded', 'unattainable'].includes(scenario);
    const scope = {} as { __nbProbe: ProbeApi };
    const x = () => (width * (Number(value) - 250)) / 2750;
    const doc = { elementFromPoint: (px: number) => (Math.abs(px - x()) < 14 ? thumb : track) };
    const track = {
      getBoundingClientRect: () => ({ left: 0, width }),
      querySelectorAll: () => [thumb],
      querySelector: () => null,
      contains: (hit: unknown) => hit === track || hit === thumb,
      closest: () => null,
    };
    const thumb = {
      tagName: 'DIV',
      isConnected: true,
      parentElement: track,
      parentNode: null,
      closest: () => null,
      matches: () => true,
      getRootNode: () => doc,
      getAttribute: (key: string) => {
        const attrs: Record<string, string | null> = {
          'aria-valuemin': '250',
          'aria-valuemax': '3000',
          'aria-valuenow': value,
          'data-step':
            scenario === 'off-step'
              ? '100'
              : scenario === 'changed-step'
                ? moved
                  ? '5'
                  : '1'
                : scenario === 'continuous'
                  ? 'any'
                  : null,
        };
        return attrs[key] ?? null;
      },
      getBoundingClientRect: () => ({ left: x() - 14, width: 28, height: 28, top: 18 }),
      contains: (hit: unknown) => hit === thumb,
    } as unknown as Element;
    new Function('globalThis', 'document', 'ShadowRoot', 'getComputedStyle', PROBE_SOURCE)(
      scope,
      doc,
      class {},
      () => ({ direction: 'ltr' }),
    );
    const events: string[] = [];
    const attachment = {
      topology: { frames: async () => [frame] },
      cdp: {
        on: off,
        send: async (_: unknown, method: string, event: { type: string; x: number; buttons?: number }) => {
          if (method !== 'Input.dispatchMouseEvent') return;
          events.push(event.type);
          if (event.type === 'mouseMoved') {
            moved = true;
            if (scenario === 'stop') stop.abort();
            if (event.buttons === 1)
              value = String(
                scenario === 'continuous'
                  ? 250 + (event.x * 2750) / width
                  : Math.round(250 + ((integerPointer ? Math.floor(event.x) : event.x) * 2750) / width),
              );
          }
        },
      },
    };
    Object.assign(ctx.controller.host.tabs, { onCreated: off, onNavigationTarget: off });
    Object.assign(ctx.controller, { registry: { get: () => target.record } });
    Object.assign(ctx.session, { hooks: {}, hasTab: () => true, checkTabSite: async () => {} });
    Object.assign(ctx, { tabId: 1, signal: stop.signal, attach: async () => attachment });
    Object.assign(ctx.tab(), {
      dialog: null,
      attachment,
      probe: {
        release: async () => {},
        callGlobal: async () => null,
        call: async (_f: unknown, _n: unknown, method: string, requested: number) => {
          if (method === 'formFacts') return facts;
          if (method === 'state')
            return {
              tag: 'div',
              role: 'slider',
              checked: null,
              connected: true,
              enabled: true,
              visible: true,
              value,
            };
          if (method === 'sliderTrack')
            return scenario === 'covered' || (scenario === 'changed' && moved)
              ? null
              : scope.__nbProbe.sliderTrack(thumb, requested);
          return method === 'textDigest' ? '' : null;
        },
      },
    });
    const mocks = [
      vi.spyOn(resolve, 'resolveTarget').mockResolvedValue(target),
      vi.spyOn(resolve, 'resolveRecord').mockResolvedValue(target),
      vi
        .spyOn(actionability, 'waitForActionable')
        .mockResolvedValue({ point: { x: 177, y: 32 }, state: { tag: 'div' } } as actionability.Actionable),
    ];
    try {
      if (scenario !== 'declined') confirm.mockResolvedValue('approve');
      const run = set(ctx, {
        target: { ref: 'e1' },
        value: scenario === 'outside' ? '3400' : '1500',
        observe: 'none',
      });
      if (['exact', 'rounded', 'recoverable', 'unattainable', 'continuous'].includes(scenario)) {
        const r = await run;
        const expected = scenario === 'rounded' ? '1498' : scenario === 'unattainable' ? '1499' : '1500';
        expect(value).toBe(expected);
        expect(r.receipt?.postcondition?.status).toBe(expected === '1500' ? 'met' : 'unmet');
        if (scenario === 'unattainable') expect(r.receipt?.postcondition?.detail).toMatch(/1499.*1500.*pixel/i);
        expect(events.filter(t => t === 'mousePressed')).toHaveLength(1);
        expect(events.filter(t => t === 'mouseReleased')).toHaveLength(1);
      } else {
        await expect(run).rejects.toMatchObject({
          code:
            scenario === 'stop'
              ? 'CANCELLED'
              : scenario === 'changed' || scenario === 'changed-step'
                ? 'TARGET_CHANGED'
                : scenario === 'declined'
                  ? 'USER_DECLINED'
                  : scenario === 'outside' || scenario === 'off-step'
                    ? 'INVALID_ARGUMENT'
                    : 'NOT_INTERACTABLE',
        });
        expect(events).not.toContain('mousePressed');
      }
    } finally {
      for (const mock of mocks) mock.mockRestore();
    }
  });

  it.each([
    'hull',
    'task-stroke',
    'task-revoked',
    'task-ask',
    'task-unknown',
    'task-unchanged',
    'unchanged',
    'overlaid',
    'declined',
    'frame',
    'mixed',
    'plain',
    'stop',
    'intercepted',
    'sensitive',
  ])('one bounded canvas stroke (%s)', async scenario => {
    const { ctx, input, facts, confirm, decideWrite } = setup();
    const frame = {
      ...input.frame,
      frameId: 'main',
      loaderId: 'page',
      depth: 0,
      parentFrameId: scenario === 'frame' ? 'parent' : undefined,
    };
    const target = {
      frame,
      frames: [frame],
      objectId: 'pad',
      via: 'ref',
      description: 'canvas',
      record: {
        ref: 'e1',
        tabId: 1,
        backendNodeId: 7,
        stale: null,
        source: 'layout',
        print: {
          role: 'canvas',
          tag: 'canvas',
          name: scenario === 'sensitive' ? 'Pay now' : 'Sketch pad',
          text: '',
          context: null,
        },
      },
    } as resolve.ResolvedTarget;
    facts.tag = 'canvas';
    facts.type = '';
    const abort = new AbortController(),
      events: string[] = [];
    const points = [
      { x: 100, y: 40 },
      { x: 150, y: 110 },
      { x: 300, y: 40 },
    ];
    const off = () => () => {};
    const attachment = {
      topology: { frames: async () => [frame] },
      cdp: {
        on: off,
        send: async (_: unknown, method: string, e: { x: number; y: number; type: string; buttons?: number }) => {
          if (method !== 'Input.dispatchMouseEvent') return;
          events.push(e.type + ':' + e.x + ',' + e.y);
          if (scenario === 'stop' && e.type === 'mouseMoved' && e.buttons === 1) abort.abort();
        },
      },
    };
    Object.assign(ctx.controller.host.tabs, { onCreated: off, onNavigationTarget: off });
    Object.assign(ctx.controller, { registry: { get: () => target.record } });
    Object.assign(ctx.session, { hooks: {}, hasTab: () => true, checkTabSite: async () => {} });
    Object.assign(ctx, { tabId: 1, signal: abort.signal, attach: async () => attachment });
    Object.assign(ctx.tab(), {
      dialog: null,
      attachment,
      probe: {
        release: async () => {},
        callGlobal: async (_: unknown, m: string) =>
          m === 'readGuard'
            ? {
                verdict: scenario === 'intercepted' ? 'cancelled' : 'passed',
                accepted: 1,
                seen: ['pointerdown', 'pointerup'],
              }
            : m === 'renewGuard'
              ? true
              : null,
        call: async (_: unknown, _o: unknown, m: string) => {
          if (m === 'state')
            return { tag: 'canvas', connected: true, enabled: true, visible: true, value: '', checked: null };
          if (m === 'formFacts') return facts;
          if (m === 'canvasPath')
            return {
              geometry: scenario === 'overlaid' && events.length ? 'other' : 'same',
              points,
              changed: scenario !== 'unchanged' && scenario !== 'task-unchanged',
            };
          return m === 'textDigest' ? '' : null;
        },
      },
    });
    const mocks = [
      vi.spyOn(resolve, 'resolveTarget').mockResolvedValue(target),
      vi.spyOn(resolve, 'resolveRecord').mockResolvedValue(target),
      vi
        .spyOn(actionability, 'waitForActionable')
        .mockResolvedValue({ point: { x: 150, y: 60 }, state: { tag: 'canvas' } } as actionability.Actionable),
    ];
    try {
      if (scenario !== 'declined') confirm.mockResolvedValue('approve');
      const ask = { decision: 'ask', siteAsks: true, canRemember: false };
      decideWrite.mockResolvedValue(ask);
      const task = scenario.startsWith('task-');
      if (task) {
        const check = async () => scenario !== 'task-revoked';
        Object.assign(ctx.session.hooks, {
          claimGesture: async (_id: number, _url: string, kind: string) => (kind === 'drawing' ? check : undefined),
        });
        Object.assign(facts, { drawingSurface: scenario !== 'task-unknown' });
        const policy = { ...ask, siteAsks: scenario === 'task-ask' };
        decideWrite.mockResolvedValue(policy);
      }
      const stroke = [
        { x: 100, y: 400 },
        { x: 350, y: 900 },
        { x: 900, y: 400 },
      ];
      const args = {
        from: { ref: 'e1' },
        to: { ref: scenario === 'mixed' ? 'e2' : 'e1' },
        stroke: scenario === 'plain' ? undefined : stroke,
        observe: 'none' as const,
      };
      expect(DragArgsSchema.safeParse({ ...args, stroke: [stroke[0], { x: 1001, y: 300 }] }).success).toBe(false);
      if (scenario === 'hull') {
        await expect(activateTarget(ctx, { target: { ref: 'e1' }, observe: 'none' })).rejects.toMatchObject({
          code: 'INVALID_ARGUMENT',
          hint: expect.stringContaining('stroke'),
        });
        expect(events).toEqual([]);
        expect(confirm).not.toHaveBeenCalled();
      }
      const run = drag(ctx, DragArgsSchema.parse(args));
      if (task) {
        if (scenario === 'task-revoked') {
          await expect(run).rejects.toMatchObject({ code: 'TARGET_CHANGED' });
          expect(events.some(e => e.startsWith('mousePressed'))).toBe(false);
          expect(confirm).not.toHaveBeenCalled();
        } else {
          const prompt = scenario === 'task-ask' || scenario === 'task-unknown';
          const result = await run;
          expect(result.receipt).toMatchObject({
            allowedBy: prompt ? 'user' : 'auto',
            postcondition: { status: scenario === 'task-unchanged' ? 'unmet' : 'met' },
          });
          if (scenario === 'task-stroke') await drag(ctx, DragArgsSchema.parse(args));
          expect(confirm).toHaveBeenCalledTimes(prompt ? 1 : 0);
          expect(events.filter(e => e.startsWith('mouseReleased'))).toHaveLength(scenario === 'task-stroke' ? 2 : 1);
        }
      } else if (scenario === 'hull' || scenario === 'unchanged') {
        const out = await run;
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledWith(
          expect.objectContaining({ siteAsks: true, canRemember: false, category: 'action' }),
          expect.anything(),
        );
        expect(events).toEqual([
          'mouseMoved:100,40',
          'mousePressed:100,40',
          'mouseMoved:150,110',
          'mouseMoved:300,40',
          'mouseReleased:300,40',
        ]);
        expect(out.receipt?.postcondition?.status).toBe(scenario === 'hull' ? 'met' : 'unmet');
        expect(out.receipt?.effect.verdict).toBe(scenario === 'hull' ? 'changed' : 'unattributable');
      } else {
        await expect(run).rejects.toMatchObject({
          code:
            (
              {
                stop: 'CANCELLED',
                declined: 'USER_DECLINED',
                intercepted: 'INTERCEPTED',
                overlaid: 'TARGET_CHANGED',
                frame: 'NOT_INTERACTABLE',
                sensitive: 'NEEDS_USER',
              } as Record<string, string>
            )[scenario] ?? 'INVALID_ARGUMENT',
        });
        if (scenario === 'stop' || scenario === 'intercepted') {
          expect(events.filter(e => e.startsWith('mouseReleased'))).toHaveLength(1);
          expect(events).not.toContain('mouseMoved:300,40');
        } else expect(events.some(e => e.startsWith('mousePressed'))).toBe(false);
      }
    } finally {
      for (const m of mocks) m.mockRestore();
    }
  });
  it.each(['Pay now', 'Enter OTP', 'Password'])('keeps protected Turbo dialogs with the user (%s)', async message => {
    const s = setup();
    Object.assign(s.ctx.session, { decideWrite: () => ({ decision: 'run', turbo: true }) });
    s.ctx.tab().dialog!.message = message;
    await expect(handleDialog(s.ctx, { accept: true, observe: 'none' })).rejects.toMatchObject({ code: 'USER_STEP' });
    expect(s.dispatch).not.toHaveBeenCalled();
  });

  it.each(['replaced', 'stopped', 'stable', 'automatic'])(
    'only handles a stable alert or ordinary Turbo confirmation after attach (%s)',
    async scenario => {
      const { ctx } = setup();
      const abort = new AbortController();
      const tab = ctx.tab();
      const original = { ...tab.dialog!, type: scenario === 'automatic' ? 'confirm' : 'alert' };
      if (scenario === 'automatic')
        Object.assign(ctx.session, { decideWrite: () => ({ decision: 'run', turbo: true }) });
      tab.dialog = original;
      let close: () => void = () => {};
      const sent = vi.fn(async () => {
        tab.dialog = null;
        close();
      });
      const attachment = {
        cdp: {
          on: (_name: string, cb: () => void) => {
            close = cb;
            return () => {};
          },
          send: sent,
        },
      };
      Object.assign(tab, { attachment });
      Object.assign(ctx.session, { hasTab: () => true, checkTabSite: async () => {} });
      Object.assign(ctx, {
        tabId: 1,
        signal: abort.signal,
        attach: async () => {
          if (scenario === 'replaced') tab.dialog = { ...original, type: 'confirm' };
          if (scenario === 'stopped') abort.abort();
          return attachment;
        },
      });
      const run = handleDialog(ctx, { accept: true, observe: 'none' });
      if (scenario === 'stable' || scenario === 'automatic') {
        await expect(run).resolves.toMatchObject({ data: { accepted: true } });
        expect(sent).toHaveBeenCalledTimes(1);
      } else {
        await expect(run).rejects.toMatchObject({
          code: scenario === 'stopped' ? 'CANCELLED' : 'TARGET_CHANGED',
          delivered: false,
        });
        expect(sent).not.toHaveBeenCalled();
      }
    },
  );

  it('leaves accepting a page confirmation to the user before sending any browser command', async () => {
    const s = setup();
    const result = await handleDialog(s.ctx, { accept: true, observe: 'none' }).catch(e => e);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code: 'USER_STEP' });
  });
});

describe('sensitivity classifier', () => {
  it('classifies payment, deletion and submission vocabulary, pay first', () => {
    expect(activate('Pay now')).toBe('pay');
    expect(activate('Place order')).toBe('pay');
    expect(activate('Checkout')).toBe('pay');
    expect(activate('立即购买')).toBe('pay');
    expect(activate('结账')).toBe('pay');
    expect(activate('Top up')).toBe('pay');
    expect(activate('Delete')).toBe('delete');
    expect(activate('Cancel subscription')).toBe('delete');
    expect(activate('Remove item')).toBe('delete');
    expect(activate('Publish')).toBe('submit');
    expect(activate('Send message')).toBe('submit');
    expect(activate('Show details')).toBeNull();
    expect(activate('Cancel')).toBeNull();
  });

  it('treats a generic confirm label next to a money amount as pay', () => {
    expect(activate('Confirm', { money: '$49.00' })).toBe('pay');
    expect(activate('Confirm')).toBe('submit');
    expect(activate('OK', { money: '¥1,280' })).toBe('pay');
  });

  it('classifies by class or test ID when the name is neutral', () => {
    expect(activate('', { classes: 'btn btn-delete' })).toBe('delete');
    expect(activate('🗑', { classes: 'icon trash-button' })).toBe('delete');
    expect(activate('Edit', { classes: 'deleted-items-link' })).toBeNull();
  });

  it('counts a submit button only with a form owner, and not for a search form', () => {
    expect(activate('Continue', { submitter: true, form: form() })).toBe('submit');
    // A typeless <button> outside any form: no form owner, so not submit by type alone.
    expect(activate('Continue', { submitter: false, form: null })).toBeNull();
    expect(activate('Go', { submitter: true, form: form({ search: true }) })).toBeNull();
  });

  it('follows implicit submission for Enter in a field', () => {
    // A default button that is not disabled submits, and its name decides the category.
    expect(enter({ form: form({ defaultButton: { name: 'Place order', disabled: false } }) })).toBe('pay');
    expect(enter({ form: form({ defaultButton: { name: 'Delete account', disabled: false } }) })).toBe('delete');
    expect(enter({ form: form() })).toBe('submit');
    // A disabled default button: Enter does not submit.
    expect(enter({ form: form({ defaultButton: { name: 'Save', disabled: true } }) })).toBeNull();
    // No submit button and one blocking field: Enter submits; two blocking fields: it does not.
    expect(enter({ form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 1, fields: 1 }) })).toBe(
      'submit',
    );
    expect(enter({ form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 2 }) })).toBeNull();
    // A single-field POST form is not a search form; a search form is exempt from submit only.
    expect(
      enter({
        form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 1, fields: 1, method: 'post' }),
      }),
    ).toBe('submit');
    expect(enter({ form: form({ search: true }) })).toBeNull();
    expect(enter({ form: form({ search: true, defaultButton: { name: 'Pay now', disabled: false } }) })).toBe('pay');
    expect(enter({ form: form({ search: true, defaultButton: { name: 'Delete all', disabled: false } }) })).toBe(
      'delete',
    );
    expect(
      enter({ money: '$15.00', form: form({ search: true, defaultButton: { name: 'Confirm', disabled: false } }) }),
    ).toBe('pay');
    // The accessible name (aria-labelledby) counts as well as the probe's approximation of it.
    expect(
      enter({
        form: form({ search: true, defaultButton: { name: 'Continue', accessibleName: 'Pay now', disabled: false } }),
      }),
    ).toBe('pay');
    expect(
      enter({ form: form({ defaultButton: { name: 'Delete', accessibleName: 'Continue', disabled: false } }) }),
    ).toBe('delete');
    expect(enter({ form: null })).toBeNull();
  });

  it('exposes the implicit-submission rule', () => {
    expect(
      enterSubmits({ ...plain, form: form({ hasSubmitButton: false, defaultButton: null, blockingFields: 0 }) }),
    ).toBe(true);
    expect(enterSubmits({ ...plain, form: null })).toBe(false);
  });
});

describe('enrichments', () => {
  const field: FormFacts = { ...plain, tag: 'textarea', type: 'textarea', textEntry: true };

  it('item 3: access vocabulary is grant, and an affirmative label on a consent page', () => {
    expect(classify({ mode: 'activate', name: 'Authorize', role: 'button', facts: plain }).category).toBe('grant');
    expect(classify({ mode: 'activate', name: '授权', role: 'button', facts: plain }).category).toBe('grant');
    expect(
      classify({
        mode: 'activate',
        name: 'Allow',
        role: 'button',
        facts: plain,
        url: 'https://acct.example/oauth/consent?x',
      }).category,
    ).toBe('grant');
    // A cookie banner's "Allow" elsewhere is not.
    expect(
      classify({ mode: 'activate', name: 'Allow', role: 'button', facts: plain, url: 'https://shop.example/' })
        .category,
    ).toBe(null);
  });

  it('item 3: a consent form submit button is grant, before submit', () => {
    const facts = { ...plain, submitter: true, form: form() };
    expect(
      classify({ mode: 'activate', name: 'Continue', role: 'button', facts, url: 'https://id.example/authorize' })
        .category,
    ).toBe('grant');
  });

  it('item 6: Enter in a text field with no form sends, unless it is a search field', () => {
    expect(classify({ mode: 'enter', name: 'Message', role: 'textbox', facts: field }).category).toBe('submit');
    expect(
      classify({ mode: 'enter', name: 'Search', role: 'searchbox', facts: { ...field, searchField: true } }).category,
    ).toBe(null);
    expect(classify({ mode: 'enter', name: 'Price', role: 'slider', facts: plain }).category).toBe(null);
  });

  it('item 7: "save" and "update" are submission vocabulary', () => {
    expect(classify({ mode: 'activate', name: 'Save changes', role: 'button', facts: plain }).category).toBe('submit');
    expect(classify({ mode: 'activate', name: 'Update profile', role: 'button', facts: plain }).category).toBe(
      'submit',
    );
    expect(classify({ mode: 'activate', name: '保存', role: 'button', facts: plain }).category).toBe('submit');
  });

  it('"create", "approve" and "reject" are submission vocabulary', () => {
    expect(activate('Create')).toBe('submit');
    expect(activate('Create issue')).toBe('submit');
    expect(activate('Approve')).toBe('submit');
    expect(activate('Reject')).toBe('submit');
    expect(activate('Reject all changes')).toBe('submit');
    expect(activate('创建')).toBe('submit');
    expect(activate('批准')).toBe('submit');
    expect(activate('驳回')).toBe('submit');
    expect(activate('Recreate')).toBeNull();
    // On a consent page, "Approve" is still a grant.
    expect(
      classify({ mode: 'activate', name: 'Approve', role: 'button', facts: plain, url: 'https://id.example/oauth' })
        .category,
    ).toBe('grant');
  });

  it("a cookie banner's refusal is not a write", () => {
    expect(activate('Reject all')).toBeNull();
    expect(activate('Reject All')).toBeNull();
    expect(activate('Reject cookies')).toBeNull();
    expect(activate('Reject non-essential cookies')).toBeNull();
    expect(activate('拒绝所有')).toBeNull();
    expect(activate('拒绝 Cookie')).toBeNull();
    // Only the word list is set aside: a refusal that submits its form still asks.
    expect(activate('Reject all', { submitter: true, form: form() })).toBe('submit');
  });

  it('Enter in a form whose default button is "Create" submits it', () => {
    expect(enter({ form: form({ defaultButton: { name: 'Create', disabled: false } }) })).toBe('submit');
  });
});
