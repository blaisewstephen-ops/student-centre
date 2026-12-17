import assert from 'node:assert/strict';
import test from 'node:test';

import { Timetable } from '../../src/models/Timetable';
import * as TimetableEventSync from '../../src/services/timetable-event-sync';
import { processPendingTimetableEventSyncs } from '../../src/workers/event-reminder.worker';

function mockPendingQuery(t: any, timetables: any[]) {
  let capturedFilter: any;

  t.mock.method(Timetable as any, 'find', (filter: any) => {
    capturedFilter = filter;

    return {
      sort(sortValue: any) {
        assert.deepEqual(sortValue, { updatedAt: 1 });

        return {
          limit(limitValue: number) {
            assert.equal(limitValue, 10);
            return Promise.resolve(timetables);
          },
        };
      },
    };
  });

  return () => capturedFilter;
}

test('recovery scans pending timetables with no active lease and requires pending status when syncing', async (t) => {
  const timetables = [
    { _id: 'timetable-1' },
    { _id: 'timetable-2' },
  ];

  const getFilter = mockPendingQuery(t, timetables);
  const synchronized: any[] = [];

  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async (timetable: any, requirePending: boolean) => {
      synchronized.push({ timetable, requirePending });
    },
  );

  await processPendingTimetableEventSyncs();

  const filter = getFilter();

  assert.equal(filter.eventSyncPending, true);
  assert.equal(filter.$or.length, 3);
  assert.deepEqual(synchronized, [
    { timetable: timetables[0], requirePending: true },
    { timetable: timetables[1], requirePending: true },
  ]);
});

test('one failed timetable recovery does not prevent later pending timetables from being attempted', async (t) => {
  const timetables = [
    { _id: 'timetable-fails' },
    { _id: 'timetable-succeeds' },
  ];

  mockPendingQuery(t, timetables);

  const attempted: string[] = [];
  const logged: any[] = [];

  t.mock.method(console, 'error', (...args: any[]) => {
    logged.push(args);
  });

  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async (timetable: any, requirePending: boolean) => {
      assert.equal(requirePending, true);
      attempted.push(timetable._id);

      if (timetable._id === 'timetable-fails') {
        throw new Error('Simulated synchronization failure');
      }
    },
  );

  await assert.doesNotReject(processPendingTimetableEventSyncs());

  assert.deepEqual(attempted, [
    'timetable-fails',
    'timetable-succeeds',
  ]);
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]), /Timetable Event recovery failed/);
});

test('recovery completes normally when no timetables are pending', async (t) => {
  mockPendingQuery(t, []);

  t.mock.method(
    TimetableEventSync as any,
    'synchronizeTimetableEvents',
    async () => {
      assert.fail('No timetable should be synchronized.');
    },
  );

  await assert.doesNotReject(processPendingTimetableEventSyncs());
});
