import { describe, expect, it } from 'vitest';
import { PROBE_SOURCE } from '../index';
import type { ProbeApi } from '../source';

describe('probe string', () => {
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
