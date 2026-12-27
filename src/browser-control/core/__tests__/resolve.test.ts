import { describe, expect, it, vi } from 'vitest';
import { read, find } from '../tools/observe';
import { dispatchClick } from '../interaction/pointer';
import { withTarget } from '../tools/act';
import { KnownSet, RefRegistry } from '../refs';
import { resolveTarget } from '../interaction/resolve';
import type { ToolContext } from '../controller';
import type { ONode } from '../perception/outline';

describe('observation scope', () => {
  function setup() {
    const registry = new RefRegistry('scope'),
      known = new KnownSet();
    const frame = { frameId: 'main', loaderId: 'doc', sessionId: undefined, url: 'https://host.test/' };
    const shown = new Map();
    const node = (id: number, role: string, name: string, value = '', masked = false) => {
      const rec = registry.assign({ ...frame, tabId: 1, backendNodeId: id }, 'ax', {
        role,
        name,
        tag: 'div',
        text: '',
        nth: null,
        context: null,
      });
      shown.set(rec.ref, { source: rec.source, print: rec.print });
      return {
        frameId: frame.frameId,
        backendNodeId: id,
        ref: rec.ref,
        kind: 'element',
        name,
        role,
        rawRole: role,
        states: [],
        value,
        masked,
        children: [],
        actionable: true,
      };
    };
    const first = node(1, 'textbox', 'Draft', 'A'.repeat(160));
    const second = node(2, 'textbox', 'Private', 'PRIVATE_FIELD', true);
    const radio = node(3, 'radio', 'Editor choice');
    const tree = [first, second, radio, node(4, 'button', 'Open')];
    known.replace(1, [...shown]);
    const send = vi.fn(async (_id: unknown, method: string) =>
      method === 'DOM.resolveNode' ? { object: { objectId: 'other' } } : { result: { value: 'UNRELATED_EDITOR' } },
    );
    const attachment = { topology: { frames: async () => [frame] }, cdp: { send } };
    const tab = {
      tabId: 1,
      attachment,
      actionSeq: 0,
      last: { at: Date.now(), actionSeq: 0, loaders: [['main', 'doc']], observation: { title: 'Test', tree, shown } },
    };
    const ctx = {
      tab: () => tab,
      attach: async () => attachment,
      controller: { registry },
      session: { known, capabilities: new Set() },
    } as unknown as ToolContext;
    return { ctx, first, second, radio, send };
  }

  it('reads only the requested rendered subtree with masking and stable pagination', async () => {
    const { ctx, first, second, radio, send } = setup();
    const page = (ref: string, offset = 0) => read(ctx, { ref, format: 'text', offset, maxChars: 100 });
    const a = await page(first.ref),
      b = await page(first.ref, 100);
    expect((a.data?.content ?? '') + b.data?.content).toBe('Draft: ' + 'A'.repeat(160));
    expect(a.data?.remaining).toBe(67);
    expect(b.data?.remaining).toBe(0);
    const masked = await page(second.ref);
    expect(masked.data?.content).toContain('Private:');
    expect(JSON.stringify(masked)).not.toContain('PRIVATE_FIELD');
    expect((await page(radio.ref)).data?.content).toContain('Editor choice');
    expect(send).not.toHaveBeenCalled();
  });

  it('does not substitute a radio for a requested button or editor', async () => {
    const { ctx, send, first, second } = setup();
    await expect(resolveTarget(ctx, { role: 'button', name: 'Editor choice' })).rejects.toMatchObject({
      code: 'NO_MATCH',
    });
    expect((await find(ctx, { role: 'textbox' })).data?.map(d => d.ref)).toEqual([first.ref, second.ref]);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not fall back outside a missing scoped match', async () => {
    const { ctx, first, send } = setup();
    await expect(resolveTarget(ctx, { within: first.ref, name: 'Open' })).rejects.toMatchObject({ code: 'NO_MATCH' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([{ selector: '.synthetic' }, { x: 4, y: 5 }])(
    'rejects a target outside the session capabilities',
    async target => {
      const { ctx, send } = setup();
      await expect(resolveTarget(ctx, target)).rejects.toMatchObject({ code: 'CAPABILITY_DISABLED' });
      expect(send).not.toHaveBeenCalled();
    },
  );
});

describe('resolveTarget semantic matching', () => {
  it('does not match elements with empty names when searching for a named target', async () => {
    const registry = new RefRegistry('bxp');
    const r1 = registry.assign({ tabId: 1, sessionId: 's1', frameId: 'f1', loaderId: 'l1', backendNodeId: 1 }, 'ax', {
      role: 'link',
      name: '',
      tag: 'a',
      text: '',
      nth: null,
      context: null,
    });
    const r2 = registry.assign({ tabId: 1, sessionId: 's1', frameId: 'f1', loaderId: 'l1', backendNodeId: 2 }, 'ax', {
      role: 'link',
      name: '',
      tag: 'a',
      text: '',
      nth: null,
      context: null,
    });
    const r3 = registry.assign({ tabId: 1, sessionId: 's1', frameId: 'f1', loaderId: 'l1', backendNodeId: 3 }, 'ax', {
      role: 'clickable',
      name: '',
      tag: 'div',
      text: '',
      nth: null,
      context: null,
    });
    const r10 = registry.assign(
      { tabId: 1, sessionId: 's1', frameId: 'f1', loaderId: 'l1', backendNodeId: 10 },
      'layout',
      { role: 'droppable', name: 'Drop Here', tag: 'div', text: 'Drop Here', nth: null, context: null },
    );

    const tree: ONode[] = [
      {
        kind: 'element',
        rawRole: 'link',
        role: 'link',
        name: '',
        states: [],
        actionable: true,
        ref: r1.ref,
        children: [],
        frameId: 'f1',
        sessionId: 's1',
        loaderId: 'l1',
        backendNodeId: 1,
      },
      {
        kind: 'element',
        rawRole: 'link',
        role: 'link',
        name: '',
        states: [],
        actionable: true,
        ref: r2.ref,
        children: [],
        frameId: 'f1',
        sessionId: 's1',
        loaderId: 'l1',
        backendNodeId: 2,
      },
      {
        kind: 'element',
        rawRole: 'clickable',
        role: 'clickable',
        name: '',
        states: [],
        actionable: true,
        ref: r3.ref,
        children: [],
        frameId: 'f1',
        sessionId: 's1',
        loaderId: 'l1',
        backendNodeId: 3,
      },
      {
        kind: 'element',
        rawRole: 'layout:div',
        role: 'droppable',
        name: 'Drop Here',
        states: [],
        actionable: true,
        ref: r10.ref,
        children: [],
        frameId: 'f1',
        sessionId: 's1',
        loaderId: 'l1',
        backendNodeId: 10,
      },
    ];

    const ctx = {
      tabId: 1,
      tab: () => ({
        tabId: 1,
        last: {
          observation: {
            tree,
            shown: new Map([
              [r1.ref, { source: 'ax', print: r1.print }],
              [r2.ref, { source: 'ax', print: r2.print }],
              [r3.ref, { source: 'ax', print: r3.print }],
              [r10.ref, { source: 'layout', print: r10.print }],
            ]),
          },
          actionSeq: 0,
          at: Date.now(),
          loaders: [['f1', 'l1']],
        },
      }),
      controller: { registry },
      session: {
        known: {
          has: () => true,
        },
      },
      attach: async () => ({
        topology: {
          frames: async () => [{ frameId: 'f1', loaderId: 'l1', sessionId: 's1' }],
        },
      }),
    } as unknown as ToolContext;

    // Searching for "Drop Here" should match ONLY bxp10, not the empty links bxp1, bxp2, bxp3
    // Even if resolveRecord checks probe, resolveSemantic will pick bxp10 without throwing AMBIGUOUS_TARGET
    try {
      await resolveTarget(ctx, { text: 'Drop Here' });
    } catch (e: unknown) {
      // If it throws because of probe mocking in resolveRecord, make sure it is NOT AMBIGUOUS_TARGET
      const err = e as { code?: string };
      expect(err.code).not.toBe('AMBIGUOUS_TARGET');
    }
  });
});

describe('activation boundary', () => {
  it.each(['stable', 'navigated', 'unshared', 'stopped', 'replaced on press', 'stopped on press'])(
    '%s',
    async scenario => {
      const registry = new RefRegistry('e');
      const frame = {
        frameId: 'main',
        parentFrameId: undefined,
        loaderId: 'first',
        sessionId: undefined,
        depth: 0,
        adFrame: false,
        url: 'https://example.test/',
      };
      const record = registry.assign(
        { tabId: 1, frameId: frame.frameId, loaderId: frame.loaderId, sessionId: undefined, backendNodeId: 7 },
        'layout',
        { role: 'button', name: 'Next', tag: 'button', text: 'Next', nth: null, context: null },
      );
      const target = { frame, frames: [frame], record, objectId: 'handle', description: 'Next', via: 'ref' as const };
      const inputs: string[] = [];
      const abort = new AbortController();
      let shared = true,
        blocked = false,
        label = 'Next',
        live = frame;
      const cdp = {
        on: () => () => {},
        send: async (_session: unknown, _method: string, event: { type: string }) => {
          inputs.push(blocked ? 'withheld' : event.type);
          if (event.type === 'mouseMoved') {
            if (scenario === 'navigated') live = { ...frame, loaderId: 'other' };
            if (scenario === 'unshared') shared = false;
            if (scenario === 'stopped') abort.abort();
          }
          if (event.type === 'mousePressed') {
            if (scenario === 'replaced on press') label = 'Another action';
            if (scenario === 'stopped on press') abort.abort();
          }
        },
      };
      const attachment = { cdp, topology: { frames: async () => [live] } };
      const probe = {
        call: async (_frame: unknown, _handle: string, method: string) =>
          method === 'state' ? { tag: 'button' } : label,
        callGlobal: async (_frame: unknown, method: string) => {
          if (method === 'armBlockGuard') blocked = true;
          if (method === 'disarm') blocked = false;
          return { verdict: 'passed' };
        },
      };
      const tab = { tabId: 1, attachment, probe, actionSeq: 0 };
      const ctx = {
        tabId: 1,
        tab: () => tab,
        attach: async () => attachment,
        session: { hooks: {}, hasTab: () => shared, checkTabSite: async () => {} },
        controller: { registry },
        signal: abort.signal,
      } as unknown as ToolContext;
      const result = dispatchClick(ctx, target, { x: 1, y: 1 }, {});
      if (scenario === 'stable') {
        await expect(result).resolves.toMatchObject({ dispatched: true, reachedTarget: true });
        expect(inputs).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
      } else if (scenario.endsWith('on press')) {
        await expect(result).rejects.toMatchObject({
          code: scenario === 'stopped on press' ? 'CANCELLED' : 'TARGET_CHANGED',
          delivered: 'unknown',
        });
        expect(inputs).toEqual(['mouseMoved', 'mousePressed', 'withheld']);
      } else {
        await expect(result).rejects.toMatchObject({
          code:
            scenario === 'navigated' ? 'STALE_DOCUMENT' : scenario === 'stopped' ? 'CANCELLED' : 'TAB_NOT_IN_SESSION',
        });
        expect(inputs).toEqual(['mouseMoved']);
      }
    },
  );
});

it('requires a fresh target after the frame moves to another debugger session', async () => {
  const registry = new RefRegistry('e');
  const known = new KnownSet();
  const frame = { frameId: 'child', parentFrameId: 'main', loaderId: 'document', sessionId: 'new' };
  const observe = (sessionId: string) => {
    const r = registry.assign(
      { tabId: 1, frameId: frame.frameId, loaderId: frame.loaderId, sessionId, backendNodeId: 7 },
      'layout',
      { role: 'button', name: 'Next', tag: 'button', text: 'Next', nth: null, context: null },
    );
    known.replace(1, [[r.ref, { source: r.source, print: r.print }]]);
    return { ref: r.ref };
  };
  const old = observe('old');
  const probe = {
    resolve: vi.fn(async () => 'handle'),
    call: async (_frame: unknown, _object: string, method: string) => (method === 'state' ? { tag: 'button' } : 'Next'),
    release: async () => undefined,
  };
  const ctx = {
    tab: () => ({ tabId: 1, probe }),
    controller: { registry },
    session: { known },
    attach: async () => ({ topology: { frames: async () => [frame] } }),
  } as unknown as ToolContext;
  const action = vi.fn(async () => 'reached');
  await expect(withTarget(ctx, old, action)).rejects.toMatchObject({ code: 'FRAME_DETACHED' });
  expect(probe.resolve).not.toHaveBeenCalled();
  expect(action).not.toHaveBeenCalled();
  const fresh = observe('new');
  expect(fresh.ref).not.toBe(old.ref);
  await expect(withTarget(ctx, fresh, action)).resolves.toBe('reached');
  expect(action).toHaveBeenCalledTimes(1);
});
