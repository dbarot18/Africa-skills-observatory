/**
 * Run a bounded number of tasks at once, pulling from a shared cursor.
 *
 * Deliberately not resumable: a crash loses in-flight companies rather than
 * leaving claim rows to reconcile. Whatever finished is already committed.
 */
export async function pool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  shouldStop: () => boolean = () => false,
): Promise<number> {
  let cursor = 0, completed = 0;
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (true) {
      if (shouldStop()) return;
      const index = cursor++;
      if (index >= items.length) return;
      await worker(items[index], index);
      completed++;
    }
  }));
  return completed;
}
