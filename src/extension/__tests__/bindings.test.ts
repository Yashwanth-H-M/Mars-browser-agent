import { expect, it, vi } from 'vitest';
import { TabScope } from '../bindings';

it('does not let group changes grant or move a tab between conversations', async () => {
  let update!: (id: number, info: { groupId: number }) => void;
  const stored = {
    tabs: { 1: { conversationId: 'a', origin: 'user' } },
    groups: { a: { groupId: 7, windowId: 1 }, b: { groupId: 8, windowId: 1 } },
  };
  const changed = vi.fn();
  const setOptions = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('chrome', {
    storage: { session: { get: async () => ({ 'nb.scope': stored }), set: async () => {} } },
    tabs: {
      onRemoved: { addListener: vi.fn() },
      onActivated: { addListener: vi.fn() },
      onUpdated: {
        addListener: (cb: typeof update) => {
          update = cb;
        },
      },
      get: async (id: number) => ({
        id,
        groupId: 8,
        windowId: 1,
        url: id === 3 ? 'https://private.test/' : 'https://public.test/',
      }),
      query: async () => [{}],
      group: async () => 8,
      ungroup: async () => {},
    },
    sidePanel: { setOptions },
    action: { setBadgeText: async () => {} },
  });
  try {
    const scope = new TabScope({ blocked: () => ['private.test'], changed });
    expect(await scope.add('b', 1, 'user')).toMatchObject({ reason: 'owned' });
    update(1, { groupId: 8 });
    update(2, { groupId: 8 });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(await scope.tabsOf('a')).toEqual([]);
    expect.soft(await scope.tabsOf('b')).toEqual([]);
    expect.soft(changed).not.toHaveBeenCalledWith('b', expect.anything(), []);
    expect(await scope.add('b', 3, 'user')).toMatchObject({ reason: 'blocked' });
    expect(await scope.add('b', 2, 'user')).toEqual({ ok: true });
    update(2, { groupId: 8 });
    expect(await scope.tabsOf('b')).toEqual([2]);
    expect(await scope.add('b', 4, 'agent')).toEqual({ ok: true });
    expect(await scope.conversationOf(4)).toBe('b');
    await scope.remove('b', 4);
    expect(setOptions).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
