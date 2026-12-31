import { describe, expect, it } from 'vitest';
import type { SavedShortcut } from '@src/store/shortcuts';
import { launcherItems, shortcutOptions, submitsComposer } from '../Composer';

const shortcut = (name: string, pinned = false, description = ''): SavedShortcut => ({
  id: name,
  name,
  description,
  text: `text of ${name}`,
  pinned,
  updatedAt: '',
});

const names = (query: string, list: SavedShortcut[]) =>
  launcherItems(query, list).map(i => (i.kind === 'shortcut' ? i.shortcut.name : `/${i.command}`));

describe('the / launcher', () => {
  const list = [shortcut('alpha'), shortcut('news-digest', true), shortcut('compare', false, 'Compare prices')];

  it('lists pinned shortcuts, the others, then /new and /compact', () => {
    expect(names('', list)).toEqual(['news-digest', 'alpha', 'compare', '/new', '/compact']);
  });

  it('keeps focus traversal, newlines and IME commits out of shortcut execution', () => {
    const enter = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 };
    expect(submitsComposer(enter)).toBe(true);
    for (const event of [
      { key: 'Tab' },
      { key: 'Tab', shiftKey: true },
      { shiftKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ])
      expect(submitsComposer({ ...enter, ...event })).toBe(false);
  });

  it('requires an explicit Turbo choice for saved shortcuts without changing running tasks', () => {
    const turbo = { ...shortcut('daily', true), mode: 'auto' as const };
    expect(shortcutOptions(turbo, 'ask', false)).toBeNull();
    expect(shortcutOptions(turbo, 'auto', false)).toMatchObject({ mode: 'auto', shortcut: true });
    expect(shortcutOptions(turbo, 'ask', true)).toEqual({});
    expect(shortcutOptions({ ...turbo, mode: 'ask' }, 'auto', false)).toMatchObject({ mode: 'ask' });
  });

  it('filters by name and description, and commands by prefix', () => {
    expect(names('pri', list)).toEqual(['compare']);
    expect(names('comp', list)).toEqual(['compare', '/compact']);
    expect(names('ne', list)).toEqual(['news-digest', '/new']);
    expect(names('zzz', list)).toEqual([]);
  });
});
