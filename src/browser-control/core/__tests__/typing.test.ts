import { expect, it, vi } from 'vitest';
import { fillForm } from '../tools/fill';
import { LayerError } from '../../protocol/errors';
import { press, set, type as typeText } from '../tools/text';
import type { ToolContext } from '../controller';
import type * as Gate from '../interaction/gate';
import type * as Evidence from '../interaction/evidence';
import * as observe from '../tools/observe';
import type * as KeyGuard from '../interaction/key-guard';

// Replace the browser boundary, keeping the real type dispatcher, key presser and pre-Enter classifier.
vi.mock('../interaction/resolve', () => ({
  resolveTarget: async (_ctx: unknown, target: { ref: string }) =>
    target.ref === 'q' || target.ref === 'go'
      ? {
          record: {
            ref: target.ref,
            backendNodeId: target.ref === 'q' ? 1 : 2,
            print: { name: 'Search', role: target.ref === 'q' ? 'combobox' : 'button' },
          },
          description: 'Search',
          objectId: target.ref,
          frame: { url: 'https://fixture.test/' },
        }
      : {
          record: { ref: 'e1', backendNodeId: 1, print: { name: 'Notes', role: 'textbox' } },
          description: 'Notes',
          objectId: 'input',
          frame: { url: 'https://fixture.test/' },
        },
  axIdentity: async () => ({ name: 'Notes', role: 'textbox' }),
}));
vi.mock('../interaction/actionability', () => ({
  waitForActionable: async (ctx: { covered?: boolean }, _target: unknown, needs: { pointer: boolean }) => {
    if (needs.pointer && ctx.covered) throw new LayerError('OBSCURED', 'Covered by autocomplete');
    return {};
  },
}));
vi.mock('../interaction/gate', async importOriginal => ({
  ...(await importOriginal<typeof Gate>()),
  gateTarget: async (_: unknown, state: unknown) => ({ state, gate: { category: null } }),
}));
vi.mock('../interaction/evidence', async importOriginal => {
  const real = await importOriginal<typeof Evidence>();
  return {
    ...real,
    withEvidence: async (...args: Parameters<typeof real.withEvidence>) =>
      args[0].controller
        ? real.withEvidence(...args)
        : { outcome: await args[4](), evidence: { effect: { verdict: 'changed', signals: [] } } },
  };
});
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
        if (method === 'state')
          return { tag: 'textarea', type: 'textarea', focused: true, connected: true, checked: null, value };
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
      if (method === 'Input.dispatchKeyEvent' && args.key === 'a') stop?.abort();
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
    replace: () => set(ctx, { target: { ref: 'e1' }, value: 'new' }),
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

/** Synthetic search page. Typing opens a list over the submit button. No network or real products. */
const query = 'iPhone 16 128GB price Amazon India';
const action = 'https://fixture.test/search';
const results = action + '?' + new URLSearchParams({ q: query, source: 'home' });
function autocomplete(
  fault?: 'replace' | 'truncate',
  route?: {
    url?: string;
    current?: string;
    sameDocument?: boolean;
    interim?: string;
    remount?: boolean;
    changedValue?: boolean;
    delayed?: boolean;
    wrongTab?: boolean;
    post?: boolean;
    generic?: boolean;
    failedCheck?: boolean;
    changedAction?: boolean;
    checkUrl?: boolean;
  },
) {
  let value = '',
    focused = false,
    writes = 0;
  const searches: string[] = [];
  let committed = false;
  const listeners = new Map<string, (event: unknown) => void>();
  const tab = {
    tabId: 1,
    pending: [],
    actionSeq: 0,
    probe: {
      resolve: async () => 'q',
      callGlobal: async (_frame: unknown, method: string) => (method === 'blockMutations' ? 0 : false),
      release: async () => {},
      async call(_f: unknown, _n: unknown, method: string) {
        if (method === 'navigationTarget')
          return {
            kind: 'form',
            url: writes && route?.changedAction ? action + '/changed' : action,
            method: route?.post ? 'POST' : 'GET',
            newTab: false,
          };
        if (method === 'state') {
          if (committed && !route?.sameDocument) throw Error('Old document is gone');
          return {
            name: 'q',
            role: 'combobox',
            connected: !(fault === 'replace' && writes) && !(committed && route?.remount),
            focused,
            value: committed && route?.changedValue ? 'other' : value,
            checked: null,
            tag: route ? 'textarea' : 'input',
            type: route ? '' : 'search',
            enabled: true,
            visible: true,
            editable: true,
          };
        }
        if (method === 'formFacts')
          return {
            textEntry: true,
            searchField: true,
            explicitSearch: !route?.generic,
            form: { action, search: true, method: route?.post ? 'post' : 'get', blockingFields: 1 },
          };
        if (method === 'isEditor') return false;
        if (method === 'selectContents') return true;
        throw Error(method);
      },
    },
  };
  const page = {
    chord: (key: string) => ({ key, modifiers: [] }),
    isKey: () => true,
    keyDown: async (key: string) => {
      if (key !== 'Enter' || !focused) return;
      searches.push(value);
      if (!route?.url) return;
      const commit = () => {
        committed = true;
        if (route.interim) listeners.get('Page.navigatedWithinDocument')?.({ frameId: 'main', url: route.interim });
        if (route.sameDocument) listeners.get('Page.navigatedWithinDocument')?.({ frameId: 'main', url: route.url });
        else listeners.get('Page.frameNavigated')?.({ frame: { id: 'main', url: route.url } });
        listeners.get('Page.lifecycleEvent')?.({ frameId: 'main', name: 'networkIdle' });
      };
      if (route.delayed) setTimeout(commit, 120);
      else commit();
    },
    keyUp: async () => {},
  };
  const cdp = {
    on(name: string, fn: (event: unknown) => void) {
      listeners.set(name, fn);
      return () => listeners.delete(name);
    },
    send: async (_s: unknown, method: string, p: { text: string }) => {
      if (method === 'DOM.focus') focused = true;
      if (method === 'Input.insertText') {
        writes++;
        value = fault === 'truncate' ? p.text.slice(0, -1) : p.text;
      }
    },
  };
  const ctx = {
    session: { confirmPolicy: 'sensitive', config: { observeDefault: 'none' } },
    tab: () => tab,
    attach: async () => ({
      page,
      cdp,
      topology: { mainFrameId: () => 'main', frames: async () => [{ frameId: 'main' }] },
    }),
    controller: {
      allowedFor: () => () => true,
      host: {
        tabs: {
          onCreated: () => () => {},
          onNavigationTarget: () => () => {},
          get: async () => ({
            tabId: committed && route?.wrongTab ? 2 : 1,
            url: committed ? (route?.current ?? route?.url) : 'https://fixture.test/',
          }),
        },
      },
    },
    get covered() {
      return writes > 0;
    },
  } as unknown as ToolContext;
  const target = { ref: 'q' };
  const fields = [{ target, value: query }];
  return {
    submit: (capture = false) =>
      set(ctx, {
        target,
        value: query,
        submit: true,
        observe: capture ? 'diff' : undefined,
        expect: route?.failedCheck ? { text: 'Missing result' } : route?.checkUrl ? { url: '/search?' } : undefined,
      }),
    sameRef: () => fillForm(ctx, { fields, submit: target }),
    fill: (submit = false) => fillForm(ctx, { fields, submit: submit ? { ref: 'go' } : undefined }),
    enter: () => press(ctx, { target, keys: 'Enter' }),
    blur: () => {
      focused = false;
    },
    result: () => ({ writes, searches }),
  };
}

it('separates a covered submit from a verified query and permits one targeted search without retyping', async () => {
  const page = autocomplete();
  await expect(page.fill(true)).rejects.toMatchObject({
    code: 'OBSCURED',
    delivered: true,
    partial: {
      data: { submission: 'not-dispatched', submitted: false, receipts: [{ postcondition: { status: 'met' } }] },
    },
  });
  page.blur();
  expect((await page.fill()).receipt).toMatchObject({ dispatched: false, postcondition: { status: 'met' } });
  await page.enter();
  expect(page.result()).toEqual({ writes: 1, searches: ['iPhone 16 128GB price Amazon India'] });
});
it.each(['truncate', 'replace'] as const)('never submits on %s after input', async fault => {
  const page = autocomplete(fault);
  await expect(page.fill(true)).rejects.toMatchObject({ code: 'STATE_UNCHANGED', delivered: true });
  expect(page.result()).toEqual({ writes: 1, searches: [] });
});

it('stops an editor reset after selection, before delete or insertion', async () => {
  const e = editor(false, new AbortController());
  await expect(e.replace()).rejects.toMatchObject({ code: 'CANCELLED', delivered: true });
  expect(e.result()).toEqual({ value: 'existing: ', enters: 0, clears: 1 });
});

it.each([
  { sameDocument: false },
  { sameDocument: true },
  { delayed: true },
  { checkUrl: true },
  { sameDocument: true, interim: action },
  { sameDocument: true, remount: true },
])('verifies the exact GET search after Enter %j', async route => {
  const page = autocomplete(undefined, { url: results, ...route });
  const { receipt } = await page.submit();
  expect(page.result()).toEqual({ writes: 1, searches: [query] });
  expect(receipt?.navigation?.url).toBe(results);
  expect(receipt?.postcondition).toMatchObject({ status: 'met', detail: expect.stringContaining('query') });
});

it.each([
  ['no navigation', {}],
  ['wrong path', { url: results.replace('/search', '/account') }],
  ['wrong origin', { url: results.replace('fixture.test', 'other.test') }],
  ['different query', { url: results.replace('128GB', '256GB') }],
  ['duplicate parameter', { url: results + '&q=other' }],
  ['wrong parameter', { url: results.replace('?q=', '?next=') }],
  ['different final page', { url: results, current: action }],
  ['other tab', { url: results, wrongTab: true }],
  ['unrelated history change', { url: action + '?q=other', sameDocument: true }],
  ['remount and wrong query', { url: action + '?q=other', sameDocument: true, remount: true }],
  ['still connected but edited', { url: results, sameDocument: true, changedValue: true }],
  ['only an interim match', { url: action + '?q=other', sameDocument: true, interim: results }],
  ['POST', { url: results, post: true }],
  ['unmet page condition', { url: results, failedCheck: true }],
] as const)('does not credit a search on %s', async (_name, route) => {
  const page = autocomplete(undefined, route);
  expect((await page.submit()).receipt?.postcondition?.status).not.toBe('met');
  expect(page.result()).toEqual({ writes: 1, searches: [query] });
});
it.each(['truncate', 'replace'] as const)('withholds search Enter on %s before dispatch', async fault => {
  const page = autocomplete(fault, { url: results });
  await expect(page.submit()).rejects.toMatchObject({ code: 'STATE_UNCHANGED', delivered: true });
  expect(page.result()).toEqual({ writes: 1, searches: [] });
});

it('withholds Enter if typing changed the search destination', async () => {
  const page = autocomplete(undefined, { url: results, changedAction: true });
  await expect(page.submit()).rejects.toMatchObject({ code: 'TARGET_CHANGED', delivered: true });
  expect(page.result()).toEqual({ writes: 1, searches: [] });
});

it.each([results, action + '?q=other'])(
  'checks the actual returned page against the navigation event (%s)',
  async url => {
    const snap = vi.spyOn(observe, 'snapshot').mockResolvedValueOnce({
      page: { tabId: 1, rev: 6, url, title: 'Results', changed: 'diff' },
    });
    try {
      const page = autocomplete(undefined, { url: results });
      const outcome = await page.submit(true);
      expect(outcome.page?.url).toBe(url);
      expect(outcome.receipt?.postcondition?.status).toBe(url === results ? 'met' : 'not_checked');
      expect(page.result()).toEqual({ writes: 1, searches: [query] });
    } finally {
      snap.mockRestore();
    }
  },
);

it.each([true, false])(
  'same-ref search uses one checked Enter and no submit click (same document %s)',
  async sameDocument => {
    const page = autocomplete(undefined, { sameDocument, url: results });
    const result = await page.sameRef();
    expect(page.result()).toEqual({ writes: 1, searches: [query] });
    expect(result.data).toMatchObject({
      submitted: true,
      submission: 'verified',
      receipts: [{ action: 'set', mechanism: 'insert-text', navigation: { url: results } }],
    });
  },
);
it.each([{ post: true }, { generic: true }])('same-ref search refuses ambiguous form before typing %j', async route => {
  const page = autocomplete(undefined, route);
  await expect(page.sameRef()).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  expect(page.result()).toEqual({ writes: 0, searches: [] });
});
it('same-ref search never treats another destination as verified or repeats Enter', async () => {
  const page = autocomplete(undefined, { url: action + '?q=wrong' });
  expect((await page.sameRef()).data).toMatchObject({ submitted: false, submission: 'unverified' });
  expect(page.result()).toEqual({ writes: 1, searches: [query] });
});
