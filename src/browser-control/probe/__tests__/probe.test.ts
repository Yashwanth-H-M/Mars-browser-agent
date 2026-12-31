import { describe, expect, it } from 'vitest';
import { PROBE_SOURCE } from '../index';
import type { ProbeApi } from '../source';

describe('probe string', () => {
  it('compares ancestor offsets by identity, including a slotted control', () => {
    const scope = {} as { __nbProbe: ProbeApi };
    new Function('globalThis', 'ShadowRoot', PROBE_SOURCE)(scope, class {});
    const panel = { nodeType: 1, scrollTop: 0, scrollLeft: 0, parentNode: null };
    const child = { assignedSlot: panel };
    const read = () => scope.__nbProbe.scrollInfo(child as unknown as Element, true).ancestors![0];
    const start = read();
    panel.scrollTop = 90;
    expect(read()).toEqual({ ...start, top: 90 });
    child.assignedSlot = { ...panel };
    expect(read().id).not.toEqual(start.id);
  });

  it('samples the target pointer, rendered tooltip and local status independently of static text', () => {
    const scope = {} as { __nbProbe: ProbeApi };
    const doc = { body: {}, documentElement: {} };
    new Function('globalThis', 'document', 'innerWidth', 'innerHeight', PROBE_SOURCE)(scope, doc, 640, 480);
    let opaque = false,
      over = false,
      left = 80;
    const node = {
      isConnected: true,
      closest: () => null,
      contains: () => false,
      getBoundingClientRect: () => ({ width: 80, height: 18, left, right: left + 80, top: 30, bottom: 48 }),
      checkVisibility: () => true,
    };
    const tip = {
      ...node,
      innerText: 'Tool Tip Text',
      checkVisibility: (o: { checkOpacity: boolean }) => !o.checkOpacity || opaque,
    };
    const status = { ...node, innerText: 'Tooltip Hidden' };
    const target = {
      ...node,
      getAttribute: () => null,
      matches: (s: string) => s === ':hover' && over,
      parentElement: {
        parentElement: doc.body,
        querySelectorAll: (s: string) =>
          s.startsWith('output') ? [status] : s.startsWith('[role=tooltip]') ? [tip] : [],
      },
    };
    const sample = () => scope.__nbProbe.hoverFeedback(target as unknown as Element);
    expect(sample()).toEqual({ associated: true, over: false, visible: false, status: 'hidden' });
    over = true;
    expect(sample().visible).toBe(false);
    opaque = true;
    status.innerText = 'Tooltip Visible ✅';
    expect(sample()).toEqual({ associated: true, over: true, visible: true, status: 'shown' });
    left = 700;
    expect(sample()).toMatchObject({ visible: false, over: false, status: null });
  });

  it('is self-contained: it runs with nothing from the module in scope', () => {
    const scope = {} as Record<string, unknown>;
    // Evaluate with a fresh global object, as the isolated world would; no DOM APIs are needed to install.
    new Function('globalThis', PROBE_SOURCE)(scope);
    const probe = scope.__nbProbe as { version: number; mutations(): number };
    expect(probe.version).toBe(1);
    expect(probe.mutations()).toBe(0);
  });

  it('installs once and cannot be replaced by later scripts in the same world', () => {
    const scope = {} as Record<string, unknown>;
    new Function('globalThis', PROBE_SOURCE)(scope);
    const first = scope.__nbProbe;
    new Function('globalThis', PROBE_SOURCE)(scope);
    expect(scope.__nbProbe).toBe(first);
    expect(() => {
      'use strict';
      (scope as { __nbProbe: unknown }).__nbProbe = 1;
    }).toThrow();
  });
});

describe('approximateName, the classifier’s fallback name', () => {
  const scope = {} as Record<string, unknown>;
  new Function('globalThis', PROBE_SOURCE)(scope);
  const probe = scope.__nbProbe as { approximateName(el: unknown): string };
  /** An element as approximateName reads it: tag, type, value, rendered text and attributes; no labels. */
  const element = (tagName: string, props: Record<string, unknown>, attrs: Record<string, string> = {}) => ({
    tagName,
    innerText: '',
    labels: [],
    getAttribute: (name: string) => attrs[name] ?? null,
    ...props,
  });

  it('never names a control that holds a value by what it holds', () => {
    expect(probe.approximateName(element('INPUT', { type: 'password', value: 'hunter2' }))).toBe('');
    expect(probe.approximateName(element('INPUT', { type: 'text', value: '4111111111111111' }))).toBe('');
    expect(probe.approximateName(element('SELECT', { innerText: '4111 1111 1111 1111', value: 'c1' }))).toBe('');
    expect(probe.approximateName(element('TEXTAREA', { innerText: '654321', value: '654321' }))).toBe('');
    expect(
      probe.approximateName(element('INPUT', { type: 'password', value: 'hunter2' }, { 'aria-label': 'Password' })),
    ).toBe('Password');
  });

  it('still names buttons by their text or caption', () => {
    expect(probe.approximateName(element('INPUT', { type: 'submit', value: 'Pay now' }))).toBe('Pay now');
    expect(probe.approximateName(element('BUTTON', { innerText: 'Delete', value: '' }))).toBe('Delete');
  });
});

it('keeps pointer hits and keyboard focus bound to the exact editor or document', () => {
  const scope = {} as { __nbProbe: ProbeApi };
  const doc = {
    activeElement: null as Element | null,
    body: { contains: () => true, getRootNode: (): object => doc, closest: () => null, matches: () => false },
  };
  let key: ((e: unknown) => void) | undefined;
  const win = {
    addEventListener(name: string, handler: typeof key) {
      if (name === 'keydown') key = handler;
    },
    removeEventListener() {},
  };
  new Function('globalThis', 'document', 'window', 'ShadowRoot', PROBE_SOURCE)(scope, doc, win, class {});
  const probe = scope.__nbProbe;
  const editor = () => {
    const container = { contains: () => false };
    return {
      nodeType: 1,
      tagName: 'TEXTAREA',
      getAttribute: () => null,
      matches: (sel: string) => sel.includes('textarea'),
      closest: (sel: string) => (sel.includes('monaco-') ? container : null),
      contains: () => false,
      getRootNode: () => doc,
      parentNode: null,
    } as unknown as Element;
  };
  const first = editor(),
    other = editor();
  expect(probe.hitAccepts(first, first).accepted).toBe(true);
  expect.soft(probe.hitAccepts(first, other).accepted).toBe(false);
  try {
    probe.armDocumentGuard();
    expect(probe.stepGuard().focusOk).toBe(true);
    doc.activeElement = other;
    expect.soft(probe.stepGuard().focusOk).toBe(false);
    doc.activeElement = first;
    probe.armGuard(first, 'text');
    expect(probe.stepGuard().focusOk).toBe(true);
    doc.activeElement = other;
    expect.soft(probe.stepGuard().focusOk).toBe(false);
    let cancelled = false;
    key!({
      isTrusted: true,
      type: 'keydown',
      preventDefault() {
        cancelled = true;
      },
      stopImmediatePropagation() {},
    });
    expect(cancelled).toBe(true);
  } finally {
    probe.disarm();
  }
});

it('starts a clean file after interruption and discards cancelled upload bytes', async () => {
  const scope = {} as { __nbProbe: ProbeApi };
  class Transfer {
    files: File[] = [];
    items = { add: (file: File) => this.files.push(file) };
  }
  new Function('globalThis', 'DataTransfer', PROBE_SOURCE)(scope, Transfer);
  const p = scope.__nbProbe;
  const input = { dispatchEvent: () => true } as unknown as HTMLInputElement;
  const spec = { key: 'f0-0', name: 'new.txt', mimeType: 'text/plain' };
  p.fileChunk(input, spec.key, btoa('old'), 0);
  // Interrupted before setFiles. An attempted transfer restarts at the same file index.
  p.fileChunk(input, spec.key, btoa('new'), 0);
  p.fileChunk(input, spec.key, btoa('!'), 4);
  p.setFiles(input, [spec]);
  expect(await input.files![0].text()).toBe('new!');
  p.fileChunk(input, spec.key, btoa('old'), 0);
  p.discardFiles(input, [spec.key]);
  expect(() => p.setFiles(input, [spec])).toThrow();
  expect(await input.files![0].text()).toBe('new!');
});

it('isolated slider probe requires a single aligned thumb and a clear horizontal path', () => {
  const scope = {} as { __nbProbe: ProbeApi };
  let obstructed = false,
    x = (650 * 750) / 2750;
  const track = {
    getBoundingClientRect: () => ({ left: 0, width: 650 }),
    querySelectorAll: () => [thumb],
    querySelector: () => null,
    contains: (hit: unknown) => hit === track || hit === thumb,
    closest: () => null,
  };
  const attrs: Record<string, string> = { 'aria-valuemin': '250', 'aria-valuemax': '3000', 'aria-valuenow': '1000' };
  const doc = { elementFromPoint: (px: number) => (Math.abs(px - x) < 14 ? thumb : obstructed ? null : track) };
  const thumb = {
    tagName: 'DIV',
    isConnected: true,
    parentElement: track,
    parentNode: null,
    closest: () => null,
    matches: () => true,
    getRootNode: () => doc,
    getAttribute: (key: string) => attrs[key] ?? null,
    getBoundingClientRect: () => ({ left: x - 14, width: 28, height: 28, top: 19 }),
    contains: (hit: unknown) => hit === thumb,
  } as unknown as Element;
  new Function('globalThis', 'document', 'ShadowRoot', 'getComputedStyle', PROBE_SOURCE)(scope, doc, class {}, () => ({
    direction: 'ltr',
  }));
  const read = () => scope.__nbProbe.sliderTrack(thumb, 1500);
  expect(read()).toMatchObject({
    left: 0,
    width: 650,
    min: 250,
    max: 3000,
    now: 1000,
    y: 33,
    step: null,
    pixelGap: true,
  });
  obstructed = true;
  expect(read()).toBeNull();
  obstructed = false;
  x += 42;
  expect(read()).toBeNull();
});

it('canvas stroke uses intrinsic geometry, clear hit targets and a local change check', () => {
  const scope = {} as { __nbProbe: ProbeApi };
  const doc = { elementFromPoint: (x: number) => (blocked && x > 109 && x < 150 ? null : pad) };
  let blocked = false,
    painted = false,
    sensitive = false;
  const pad = {
    tagName: 'CANVAS',
    width: 400,
    height: 200,
    offsetWidth: 200,
    offsetHeight: 100,
    clientLeft: 0,
    clientTop: 0,
    clientWidth: 200,
    clientHeight: 100,
    isConnected: true,
    parentNode: null,
    parentElement: null,
    getRootNode: () => doc,
    getAttribute: () => null,
    closest: () => (sensitive ? {} : null),
    getBoundingClientRect: () => ({ left: 30, top: 50, width: 200, height: 100 }),
    getContext: () => ({
      getImageData: (x: number, y: number) => ({
        data: Uint8ClampedArray.of(painted && x === 299 && y === 99 ? 9 : 0, 0, 0, 255),
      }),
    }),
  } as unknown as Element;
  new Function('globalThis', 'document', 'ShadowRoot', 'getComputedStyle', PROBE_SOURCE)(scope, doc, class {}, () => ({
    transform: 'none',
    rotate: 'none',
    scale: 'none',
    paddingLeft: '0',
    paddingTop: '0',
    paddingRight: '0',
    paddingBottom: '0',
    opacity: '1',
    visibility: 'visible',
  }));
  const read = (phase: 'check' | 'start' | 'end') =>
    scope.__nbProbe.canvasPath(
      pad,
      [
        { x: 250, y: 500 },
        { x: 750, y: 500 },
      ],
      phase,
    );
  expect(read('start')?.points).toEqual([
    { x: 80, y: 100 },
    { x: 180, y: 100 },
  ]);
  expect(read('end')?.changed).toBe(false);
  read('start');
  painted = true;
  expect(read('end')?.changed).toBe(true);
  expect(read('end')?.changed).toBe(false);
  blocked = true;
  expect(read('check')).toBeNull();
  blocked = false;
  sensitive = true;
  expect(read('check')).toBeNull();
});
