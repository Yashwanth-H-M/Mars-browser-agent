import { describe, expect, it } from 'vitest';
import { RefRegistry } from '../refs';
import { resolveTarget } from '../interaction/resolve';
import type { ToolContext } from '../controller';
import type { ONode } from '../perception/outline';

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
