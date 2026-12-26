import { useCallback, useEffect, useRef, useState } from 'react';
import { listProblem } from './model-test';

type Stage = 'list' | 'test' | 'save';

/** One cancellable operation per setup form. Ignore late results even if storage or an SDK ignores AbortSignal. */
export function useProviderRequest(local: boolean) {
  const current = useRef<AbortController>();
  const [pending, setPending] = useState<Stage>();
  const [problem, setProblem] = useState<ReturnType<typeof listProblem> | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = undefined;
    setPending(undefined);
    setProblem(null);
  }, []);
  async function run(stage: Stage, action: (signal: AbortSignal) => Promise<void>) {
    current.current?.abort();
    const task = new AbortController();
    current.current = task;
    const ms = stage === 'test' ? (local ? 60000 : 30000) : 15000;
    const timer = setTimeout(() => task.abort(new DOMException('Timed out', 'TimeoutError')), ms);
    const { signal } = task;
    setPending(stage);
    setProblem(null);
    try {
      await Promise.race([
        action(signal),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
      ]);
      return !signal.aborted;
    } catch (error) {
      if (current.current === task && (!signal.aborted || signal.reason?.name === 'TimeoutError'))
        setProblem(listProblem(signal.aborted ? signal.reason : error, local));
      return false;
    } finally {
      clearTimeout(timer);
      if (current.current === task) {
        current.current = undefined;
        setPending(undefined);
      }
    }
  }
  return { pending, problem, setProblem, run, cancel };
}
