import type { Logger } from "@symbolon/core";

/**
 * Purges at once and then every `every` seconds, each run starting after the last one ended, so a slow purge never
 * overlaps the next. A failed purge is logged and tried again next time. The timer does not keep the process alive.
 *
 * @returns A function that stops it.
 */
export function startPurging(options: {
  readonly purge: (now: number) => Promise<void>;
  readonly logger: Logger;
  readonly every: number;
}): () => void {
  let timer: NodeJS.Timeout | undefined;
  let isStopped = false;
  const run = async (): Promise<void> => {
    try {
      await options.purge(Math.floor(Date.now() / 1000));
    } catch (error) {
      options.logger.error("purge_failed", { error });
    }
    if (!isStopped) {
      timer = setTimeout(() => void run(), options.every * 1000);
      timer.unref();
    }
  };
  void run();
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}
