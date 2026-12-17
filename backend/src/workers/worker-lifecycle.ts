export type WorkerTask = () => Promise<unknown>;

export function startWorkerLoop(
  task: WorkerTask,
  intervalMs: number,
  workerName: string,
): () => Promise<void> {
  let stopped = false;
  let activeRun: Promise<void> | null = null;

  const run = (): void => {
    if (stopped || activeRun) return;

    activeRun = Promise.resolve()
      .then(() => (stopped ? undefined : task()))
      .then(() => undefined)
      .catch((error) => {
        console.error(`[${workerName}] Unhandled worker cycle error:`, error);
      })
      .finally(() => {
        activeRun = null;
      });
  };

  run();

  const timer = setInterval(run, intervalMs);
  timer.unref();

  return async (): Promise<void> => {
    stopped = true;
    clearInterval(timer);

    if (activeRun) {
      await activeRun;
    }
  };
}
