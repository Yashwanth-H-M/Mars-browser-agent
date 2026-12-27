import { expect, it, vi } from 'vitest';
import { type as typeText } from '../tools/text';
import type { ToolContext } from '../controller';
import type * as Gate from '../interaction/gate';
import type * as KeyGuard from '../interaction/key-guard';

// Replace the browser boundary, keeping the real type dispatcher, key presser and pre-Enter classifier.
vi.mock('../interaction/resolve', () => ({
  resolveTarget: async () => ({
    record: { ref: 'e1', backendNodeId: 1, print: { name: 'Notes', role: 'textbox' } },
    description: 'Notes',
    objectId: 'input',
    frame: { url: 'https://fixture.test/' },
  }),
  axIdentity: async () => ({ name: 'Notes', role: 'textbox' }),
}));
vi.mock('../interaction/actionability', () => ({ waitForActionable: async () => ({}) }));
vi.mock('../interaction/preflight', () => ({ preflightNavigation: async () => {} }));
vi.mock('../interaction/gate', async importOriginal => ({
  ...(await importOriginal<typeof Gate>()),
  gateTarget: async (_: unknown, state: unknown) => ({ state, gate: { category: null } }),
}));
vi.mock('../interaction/evidence', () => ({
  withEvidence: async (
    _ctx: unknown,
    _t: unknown,
    _expect: unknown,
    _options: unknown,
    dispatch: () => Promise<unknown>,
  ) => ({ outcome: await dispatch(), evidence: {} }),
}));
vi.mock('../interaction/key-guard', async importOriginal => {
  const run = async (send: () => Promise<void>) => send();
  return {
    ...(await importOriginal<typeof KeyGuard>()),
    KeyGuard: { arm: async () => ({ unit: run, release: run, finish: async () => {}, disarm: async () => {} }) },
  };
});

function editor(changeOnInput = false, stop?: AbortController) {
  let value = 'existing: ',
    enters = 0,
    clears = 0;
  const tab = {
    pending: [],
    actionSeq: 0,
    probe: {
      resolve: async () => 'input',
      release: async () => {},
      async call(_frame: unknown, _node: unknown, method: string) {
        if (method === 'state') return { tag: 'textarea', type: 'textarea', focused: true, connected: true, value };
        if (method === 'isEditor') return true;
        if (method === 'selectContents') {
          clears++;
          return true;
        }
        if (method === 'formFacts') return { textEntry: true, searchField: !(changeOnInput && value !== 'existing: ') };
        throw Error(method);
      },
    },
  };
  const page = {
    isKey: () => true,
    keyDown: async (k: string) => {
      if (k === 'Enter') enters++;
      else value += k;
    },
    keyUp: async () => {},
  };
  const cdp = {
    send: async (_sid: unknown, method: string, args: { key?: string; text?: string }) => {
      if (method === 'Input.insertText') {
        value += args.text;
        stop?.abort();
      }
      if (method === 'Input.dispatchKeyEvent' && args.key === 'Backspace') value = '';
    },
  };
  const ctx = {
    signal: stop?.signal,
    session: { confirmPolicy: 'sensitive', config: { observeDefault: 'none' } },
    tab: () => tab,
    attach: async () => ({ page, cdp }),
  } as unknown as ToolContext;
  return {
    type: (text: string, submit = false) => typeText(ctx, { target: { ref: 'e1' }, text, submit }),
    result: () => ({ value, enters, clears }),
  };
}

it.each(['x'.repeat(50), 'x'.repeat(51), 'a\nb'])('preserves existing editor text on insertion of %s', async input => {
  const e = editor();
  await e.type(input);
  expect(e.result()).toEqual({ value: 'existing: ' + input, enters: 0, clears: 0 });
});
it.each(['x'.repeat(51), 'a\nb'])('withholds Enter if input changed what it would submit for %s', async input => {
  const e = editor(true);
  await expect(e.type(input, true)).rejects.toMatchObject({ code: 'TARGET_CHANGED', delivered: true });
  expect(e.result()).toEqual({ value: 'existing: ' + input, enters: 0, clears: 0 });
});
it('still dispatches an authorized, unchanged Enter once', async () => {
  const e = editor();
  await e.type('x'.repeat(51), true);
  expect(e.result().enters).toBe(1);
});

it('stops after insertion without sending Enter or reporting an undelivered action', async () => {
  const e = editor(false, new AbortController());
  await expect(e.type('a\nb', true)).rejects.toMatchObject({ code: 'CANCELLED', delivered: true });
  expect(e.result()).toEqual({ value: 'existing: a\nb', enters: 0, clears: 0 });
});
