import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import { startWorkerLoop } from '../../src/workers/worker-lifecycle';

type ScheduledCallback = (...args: any[]) => void;

function mockInterval(t: TestContext) {
  let callback: ScheduledCallback | undefined;
  let requestedInterval: number | undefined;
  let clearedTimer: ReturnType<typeof setInterval> | undefined;
  let unrefCalled = false;

  const fakeTimer = {
    unref() {
      unrefCalled = true;
    },
  } as ReturnType<typeof setInterval>;

  t.mock.method(globalThis, 'setInterval', ((handler: ScheduledCallback, delay?: number) => {
    callback = handler;
    requestedInterval = delay;
    return fakeTimer;
  }) as typeof setInterval);

  t.mock.method(globalThis, 'clearInterval', ((timer: ReturnType<typeof setInterval>) => {
    clearedTimer = timer;
  }) as typeof clearInterval);

  return {
    tick() {
      assert.ok(callback, 'worker interval callback should have been registered');
      callback();
    },
    get requestedInterval() {
      return requestedInterval;
    },
    get clearedTimer() {
      return clearedTimer;
    },
    get fakeTimer() {
      return fakeTimer;
    },
    get unrefCalled() {
      return unrefCalled;
    },
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('worker starts immediately and registers an unreferenced interval', async (t) => {
  const interval = mockInterval(t);
  let runs = 0;

  const stop = startWorkerLoop(async () => {
    runs += 1;
  }, 12_345, 'worker-lifecycle-test');

  assert.equal(interval.requestedInterval, 12_345);
  assert.equal(interval.unrefCalled, true);

  await flushMicrotasks();
  assert.equal(runs, 1, 'the first task run should start without waiting for an interval tick');

  await stop();
  assert.equal(interval.clearedTimer, interval.fakeTimer);
});

test('worker does not overlap task executions', async (t) => {
  const interval = mockInterval(t);
  const firstRun = deferred<void>();
  const secondRun = deferred<void>();
  let runs = 0;

  const stop = startWorkerLoop(() => {
    runs += 1;
    return runs === 1 ? firstRun.promise : secondRun.promise;
  }, 1_000, 'worker-no-overlap-test');

  await flushMicrotasks();
  assert.equal(runs, 1);

  interval.tick();
  interval.tick();
  await flushMicrotasks();
  assert.equal(runs, 1, 'ticks during an active task must not start another execution');

  firstRun.resolve();
  await flushMicrotasks();
  interval.tick();
  await flushMicrotasks();
  assert.equal(runs, 2, 'a later tick may start after the previous task has completed');

  const stopping = stop();
  secondRun.resolve();
  await stopping;
});

test('stop clears the interval and waits for an active task to finish', async (t) => {
  const interval = mockInterval(t);
  const activeRun = deferred<void>();
  let runs = 0;
  let stopSettled = false;

  const stop = startWorkerLoop(async () => {
    runs += 1;
    await activeRun.promise;
  }, 1_000, 'worker-stop-wait-test');

  await flushMicrotasks();
  assert.equal(runs, 1);

  const stopping = stop().then(() => {
    stopSettled = true;
  });

  assert.equal(interval.clearedTimer, interval.fakeTimer);
  await Promise.resolve();
  assert.equal(stopSettled, false, 'stop must remain pending while the task is active');

  activeRun.resolve();
  await stopping;
  assert.equal(stopSettled, true);
});

test('stopping before the initial task microtask prevents that task from starting', async (t) => {
  const interval = mockInterval(t);
  let runs = 0;

  const stop = startWorkerLoop(async () => {
    runs += 1;
  }, 1_000, 'worker-stop-before-start-test');

  await stop();
  await flushMicrotasks();

  assert.equal(runs, 0, 'a queued initial run must check the stopped flag before executing');
  assert.equal(interval.clearedTimer, interval.fakeTimer);
});
