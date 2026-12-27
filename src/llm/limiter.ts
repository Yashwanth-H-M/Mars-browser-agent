// Concurrent calls per local server: many local servers handle one request at a time, so the gateway queues requests
// to the same server rather than sending them together and timing out.
const slots = new Map<string, { active: number; queue: Array<() => void> }>();

/** Runs `fn` when one of `max` slots for `key` is free. */
export async function withSlot<T>(key: string, max: number, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  let slot = slots.get(key);
  if (!slot) slots.set(key, (slot = { active: 0, queue: [] }));
  const s = slot;
  if (s.active >= max) {
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        const i = s.queue.indexOf(go);
        if (i >= 0) s.queue.splice(i, 1);
        reject(Object.assign(new Error('aborted while waiting for the server'), { name: 'AbortError' }));
      };
      s.queue.push(go);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  } else s.active++;
  try {
    // Stop may arrive after the slot was granted but before the waiting task resumes.
    signal?.throwIfAborted();
    return await fn();
  } finally {
    const next = s.queue.shift();
    if (next) next();
    else if (--s.active === 0) slots.delete(key);
  }
}
