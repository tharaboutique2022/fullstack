import { vi } from 'vitest';

/**
 * Lets a test simulate a concurrent write: the next call to `delegate[method]` runs normally, then
 * `mutate()` runs (e.g. a webhook marking the order paid) before the caller continues. The caller
 * therefore holds a stale row, exactly like a real race between a pre-read and the cancel step.
 */
export function afterNextRead<T extends object>(delegate: T, method: keyof T & string, mutate: () => Promise<unknown>) {
  const original = (delegate[method] as unknown as (...a: unknown[]) => Promise<unknown>).bind(delegate);
  return vi.spyOn(delegate as never, method as never).mockImplementationOnce(((...args: unknown[]) =>
    original(...args).then(async (result) => {
      await mutate();
      return result;
    })) as never);
}
