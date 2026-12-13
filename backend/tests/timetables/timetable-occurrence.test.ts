import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateExamTimetableOccurrence,
  calculateNextTimetableOccurrence,
} from '../../src/services/timetable-occurrence';

const mondayEntry = {
  dayOfWeek: 1,
  startTime: '09:00',
};

test('calculates the next matching weekday in the timetable timezone', () => {
  const result = calculateNextTimetableOccurrence(
    mondayEntry,
    'Africa/Nairobi',
    new Date('2026-12-04T04:00:00.000Z')
  );

  assert.equal(result.localDateKey, '2026-12-07');
  assert.equal(result.startAt.toISOString(), '2026-12-07T06:00:00.000Z');
  assert.equal(result.endAt.toISOString(), '2026-12-07T09:00:00.000Z');
});

test('uses the next week when today’s lesson time has already passed', () => {
  const result = calculateNextTimetableOccurrence(
    mondayEntry,
    'Africa/Nairobi',
    new Date('2026-12-07T07:00:00.000Z')
  );

  assert.equal(result.localDateKey, '2026-12-14');
});

test('uses an individual duration override before explicit endTime', () => {
  const result = calculateNextTimetableOccurrence(
    {
      ...mondayEntry,
      endTime: '10:00',
      durationMinutes: 90,
    },
    'Africa/Nairobi',
    new Date('2026-12-04T04:00:00.000Z')
  );

  assert.equal(
    result.endAt.getTime() - result.startAt.getTime(),
    90 * 60_000
  );
});

test('uses explicit endTime when there is no individual override', () => {
  const result = calculateNextTimetableOccurrence(
    {
      ...mondayEntry,
      endTime: '10:30',
    },
    'Africa/Nairobi',
    new Date('2026-12-04T04:00:00.000Z'),
    240
  );

  assert.equal(
    result.endAt.getTime() - result.startAt.getTime(),
    90 * 60_000
  );
});

test('supports overnight lessons ending on the following local day', () => {
  const result = calculateNextTimetableOccurrence(
    {
      ...mondayEntry,
      startTime: '23:00',
      endTime: '02:00',
    },
    'Africa/Nairobi',
    new Date('2026-12-04T04:00:00.000Z')
  );

  assert.equal(result.localDateKey, '2026-12-07');
  assert.equal(result.startAt.toISOString(), '2026-12-07T20:00:00.000Z');
  assert.equal(result.endAt.toISOString(), '2026-12-07T23:00:00.000Z');
});

test('uses the general duration when endTime and override are absent', () => {
  const result = calculateNextTimetableOccurrence(
    mondayEntry,
    'Africa/Nairobi',
    new Date('2026-12-04T04:00:00.000Z'),
    240
  );

  assert.equal(
    result.endAt.getTime() - result.startAt.getTime(),
    240 * 60_000
  );
});

test('rejects equal start and end times', () => {
  assert.throws(
    () =>
      calculateNextTimetableOccurrence(
        { ...mondayEntry, endTime: '09:00' },
        'Africa/Nairobi',
        new Date('2026-12-04T04:00:00.000Z')
      ),
    /cannot be equal/
  );
});

test('rejects invalid duration values', () => {
  assert.throws(
    () =>
      calculateNextTimetableOccurrence(
        { ...mondayEntry, durationMinutes: 0 },
        'Africa/Nairobi',
        new Date('2026-12-04T04:00:00.000Z')
      ),
    /duration/
  );
});

test('rejects nonexistent local times during a DST spring transition', () => {
  assert.throws(
    () =>
      calculateNextTimetableOccurrence(
        { dayOfWeek: 0, startTime: '02:30' },
        'America/New_York',
        new Date('2027-03-08T12:00:00.000Z')
      ),
    /does not exist/
  );
});

test('chooses the earlier instant for an ambiguous local time during DST fall-back', () => {
  const result = calculateNextTimetableOccurrence(
    { dayOfWeek: 0, startTime: '01:30' },
    'America/New_York',
    new Date('2027-11-01T12:00:00.000Z')
  );

  assert.equal(result.localDateKey, '2027-11-07');
  assert.equal(result.startAt.toISOString(), '2027-11-07T05:30:00.000Z');
});

test('calculates a one-off exam occurrence using its saved local date and timezone', () => {
  const result = calculateExamTimetableOccurrence(
    {
      examDate: '2026-12-07',
      startTime: '09:00',
      durationMinutes: 120,
    },
    'Africa/Nairobi'
  );

  assert.equal(result.localDateKey, '2026-12-07');
  assert.equal(result.startAt.toISOString(), '2026-12-07T06:00:00.000Z');
  assert.equal(result.endAt.toISOString(), '2026-12-07T08:00:00.000Z');
});

test('does not move a past exam date to a future week', () => {
  const result = calculateExamTimetableOccurrence(
    {
      examDate: '2026-12-07',
      startTime: '09:00',
      durationMinutes: 60,
    },
    'Africa/Nairobi'
  );

  assert.equal(result.localDateKey, '2026-12-07');
  assert.equal(result.startAt.toISOString(), '2026-12-07T06:00:00.000Z');
});

test('rejects malformed and impossible exam dates', () => {
  for (const examDate of ['2026-2-07', '2026-02-30', '0999-12-01']) {
    assert.throws(
      () => calculateExamTimetableOccurrence(
        { examDate, startTime: '09:00', durationMinutes: 60 },
        'Africa/Nairobi'
      ),
      /Exam date/
    );
  }
});

test('rejects invalid exam start times and durations', () => {
  assert.throws(
    () => calculateExamTimetableOccurrence(
      { examDate: '2026-12-07', startTime: '24:00', durationMinutes: 60 },
      'Africa/Nairobi'
    ),
    /HH:mm/
  );

  for (const durationMinutes of [0, 1.5, 1441]) {
    assert.throws(
      () => calculateExamTimetableOccurrence(
        { examDate: '2026-12-07', startTime: '09:00', durationMinutes },
        'Africa/Nairobi'
      ),
      /duration/
    );
  }
});

test('rejects nonexistent local exam times during a DST spring transition', () => {
  assert.throws(
    () => calculateExamTimetableOccurrence(
      {
        examDate: '2027-03-14',
        startTime: '02:30',
        durationMinutes: 60,
      },
      'America/New_York'
    ),
    /does not exist/
  );
});
