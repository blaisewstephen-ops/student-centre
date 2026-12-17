import assert from 'node:assert/strict';
import test from 'node:test';

import { Types } from 'mongoose';
import { AcademicCalendarDelivery } from '../../src/models/AcademicCalendarDelivery';

function fixture(overrides: Record<string, any> = {}) {
  return new AcademicCalendarDelivery({
    recipient: new Types.ObjectId(),
    calendar: new Types.ObjectId(),
    taskType: 'semester_completion_campaign',
    targetField: 'currentSemesterEndDate',
    targetDate: '2026-12-20',
    scheduledFor: new Date('2026-12-20T00:00:00.000Z'),
    dedupeKey: 'campaign:test:2026/2027-S1',
    academicYear: '2026/2027',
    semesterNumber: 1,
    yearOfStudy: 'Year 2',
    ...overrides,
  });
}

test('semester completion campaign accepts its academic-period snapshot', () => {
  const error = fixture().validateSync();
  assert.equal(error, undefined);
});

test('semester commencement campaign accepts its academic-period snapshot', () => {
  const error = fixture({
    taskType: 'semester_commencement_campaign',
    targetField: 'nextSemesterStartDate',
    targetDate: '2027-01-10',
  }).validateSync();

  assert.equal(error, undefined);
});

test('campaign delivery requires all academic-period snapshot fields', () => {
  const delivery = fixture({
    academicYear: undefined,
    semesterNumber: undefined,
    yearOfStudy: undefined,
  });

  const error = delivery.validateSync();

  assert.ok(error);
  assert.ok(error.errors.academicYear);
  assert.ok(error.errors.semesterNumber);
  assert.ok(error.errors.yearOfStudy);
});

test('campaign delivery rejects a blank year-of-study snapshot', () => {
  const error = fixture({ yearOfStudy: '   ' }).validateSync();

  assert.ok(error?.errors.yearOfStudy);
});

test('campaign delivery rejects an invalid academic year', () => {
  const error = fixture({ academicYear: '2026-2027' }).validateSync();

  assert.ok(error?.errors.academicYear);
});

test('existing reminder delivery remains valid without campaign metadata', () => {
  const error = fixture({
    taskType: 'semester_start_7d',
    academicYear: undefined,
    semesterNumber: undefined,
    yearOfStudy: undefined,
  }).validateSync();

  assert.equal(error, undefined);
});
