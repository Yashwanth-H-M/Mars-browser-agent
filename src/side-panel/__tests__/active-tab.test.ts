import { expect, it, vi } from 'vitest';
import { watchActiveTab } from '../active-tab';

it('follows the active tab in this window, ignores stale reads and stops on close', async () => {
  const listeners = new Set<() => void>();
  const event = {
    addListener: (fn: () => void) => listeners.add(fn),
    removeListener: (fn: () => void) => listeners.delete(fn),
  };
  let active = 1;
  let finish!: (value: { id: number }[]) => void;
  const query = vi.fn(async () => [{ id: active }]);
  query.mockImplementationOnce(() => new Promise<{ id: number }[]>(resolve => (finish = resolve)));
  const tabs = { onActivated: event, onAttached: event, onDetached: event, onReplaced: event, query };
  vi.stubGlobal('chrome', { tabs });
  try {
    const seen: (number | null)[] = [];
    const close = watchActiveTab(id => seen.push(id));
    const activate = async (id: number) => {
      active = id;
      listeners.forEach(fn => fn());
      await Promise.resolve();
    };
    await activate(2);
    finish([{ id: 1 }]);
    await activate(2);
    await activate(1);
    expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(seen).toEqual([2, 1]);
    void activate(3);
    close();
    await Promise.resolve();
    expect(seen).toEqual([2, 1]);
    expect(listeners.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
