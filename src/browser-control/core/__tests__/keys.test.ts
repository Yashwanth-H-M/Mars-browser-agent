import { describe, expect, it } from 'vitest';
import { KeyGuard, KeyPresser } from '../interaction/key-guard';
import type { ToolContext } from '../controller';
import type { PagePort, FrameRecord } from '../ports';
import { dispatchedKey, keyMode, releaseActivates, splitChord, typedKey, typedMode } from '../interaction/keys';

const text = { tag: 'input', type: 'text' };
const button = { tag: 'button', type: 'submit' };
const link = { tag: 'a', type: '' };
const checkbox = { tag: 'input', type: 'checkbox' };
const textarea = { tag: 'textarea', type: 'textarea' };
const editable = { tag: 'div', type: '', contentEditable: true };

describe('keys the gate classifies', () => {
  it('splits a chord as the page port presses it', () => {
    expect(splitChord('Control+A')).toEqual({ modifiers: ['Control'], key: 'A' });
    expect(splitChord(' Shift + Enter ')).toEqual({ modifiers: ['Shift'], key: 'Enter' });
    expect(splitChord(' Enter')).toEqual({ modifiers: [], key: 'Enter' });
  });

  it('follows the key Puppeteer dispatches, not the name written', () => {
    for (const k of ['Enter', 'NumpadEnter', '\r', '\n']) expect(dispatchedKey(k)).toBe('Enter');
    for (const k of [' ', 'Space']) expect(dispatchedKey(k)).toBe('Space');
    expect(dispatchedKey('Escape')).toBe('Escape');
  });

  it('knows which key activates when it is released', () => {
    for (const k of [' ', 'Space']) expect(releaseActivates(k)).toBe(true);
    for (const k of ['Enter', 'NumpadEnter', '\n', 'Shift', 'a']) expect(releaseActivates(k)).toBe(false);
  });

  it('classifies a pressed key by the element it goes to', () => {
    expect(keyMode('NumpadEnter', text)).toBe('enter');
    expect(keyMode('Enter', textarea)).toBe('enter');
    expect(keyMode('Enter', { tag: 'select', type: 'select-one' })).toBe('enter');
    // Enter in a checkbox submits its form implicitly; Space toggles it.
    expect(keyMode('Enter', checkbox)).toBe('enter');
    expect(keyMode('Space', checkbox)).toBe('activate');
    expect(keyMode('NumpadEnter', button)).toBe('activate');
    expect(keyMode('Space', link)).toBe('activate');
    expect(keyMode('Space', text)).toBe('none');
    expect(keyMode('Escape', button)).toBe('none');
  });

  it('treats typed newlines and spaces as Enter and Space', () => {
    expect(typedKey('a\nb')).toBe('Enter');
    expect(typedKey('a\r')).toBe('Enter');
    expect(typedKey('hello world')).toBe('Space');
    expect(typedKey('hello')).toBeNull();
    expect(typedMode('4111\n', false, text)).toBe('enter');
    expect(typedMode(' ', false, button)).toBe('activate');
    expect(typedMode('hello world', false, text)).toBe('none');
    expect(typedMode('hello', false, text)).toBe('none');
    expect(typedMode('hello', true, text)).toBe('enter');
  });

  it('lets typed keys edit a textarea or contenteditable, but not submit:true', () => {
    expect(typedMode('line one\nline two', false, textarea)).toBe('none');
    expect(typedMode('a b\n', false, editable)).toBe('none');
    expect(typedMode('done', true, textarea)).toBe('enter');
  });

  it('takes the stronger mode when typed keys and submit differ', () => {
    expect(typedMode(' ', true, checkbox)).toBe('enter');
    expect(typedMode(' ', false, checkbox)).toBe('activate');
  });
});

it.each(['during check', 'between keys', 'during release check', 'last insertion'])(
  'Stop %s withholds further typing and activating releases',
  async when => {
    const abort = new AbortController();
    const events: string[] = [];
    let accepted = 0,
      blocked = false;
    const frame = { frameId: 'main' } as FrameRecord;
    const attachment = { topology: { frames: async () => [frame] }, cdp: { on: () => () => {} } };
    const tab = {
      attachment,
      probe: {
        callGlobal: async (_f: unknown, method: string) => {
          if (method === 'stepGuard' && when === 'during check') abort.abort();
          if (method === 'armBlockGuard') blocked = true;
          if (method === 'disarm') blocked = false;
          return { focusOk: true, armed: true, accepted };
        },
      },
    };
    const ctx = { tab: () => tab, attach: async () => attachment, signal: abort.signal } as unknown as ToolContext;
    const g = await KeyGuard.arm(ctx, { frame, description: 'search' }, { delivered: false, progress: () => '' });
    const keys = new KeyPresser(
      ctx,
      g,
      {
        keyDown: async (k: string) => {
          events.push(k);
          accepted++;
        },
        keyUp: async () => {
          events.push(blocked ? 'withheld' : 'up');
        },
      } as unknown as PagePort,
      async () => {
        abort.abort();
      },
    );
    const run = async () => {
      try {
        if (when === 'last insertion')
          await keys.unit(async () => {
            events.push('insert');
            accepted++;
            abort.abort();
          });
        else if (when === 'during release check') await keys.press('Space');
        else {
          await keys.press('a');
          abort.abort();
          await keys.press('b');
        }
        await g.finish();
      } catch (e) {
        await keys.releaseAll();
        throw e;
      } finally {
        await g.disarm();
      }
    };
    await expect(run()).rejects.toMatchObject({ code: 'CANCELLED', delivered: when !== 'during check' });
    expect(events).toEqual(
      when === 'during check'
        ? []
        : when === 'last insertion'
          ? ['insert']
          : when === 'between keys'
            ? ['a', 'up']
            : ['Space', 'withheld'],
    );
    expect(blocked).toBe(false);
  },
);
