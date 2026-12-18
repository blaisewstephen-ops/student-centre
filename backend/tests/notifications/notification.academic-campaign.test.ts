import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';
import { Notification } from '../../src/models/Notification';

function fixture(overrides: Record<string, any> = {}) {
  return new Notification({
    recipient: new Types.ObjectId(),
    type: 'academic_calendar',
    content: 'Congratulations on completing the first semester.',
    academicCampaignType: 'semester_completion',
    academicYear: '2026/2027',
    semesterNumber: 1,
    yearOfStudy: 'Year 2',
    academicPeriodKey: '2026/2027-S1',
    dedupeKey: 'academic-campaign:user:completion:2026/2027-S1',
    ...overrides,
  });
}

test('valid semester completion campaign notification passes validation', () => {
  assert.equal(fixture().validateSync(), undefined);
});

test('valid semester commencement campaign notification passes validation', () => {
  assert.equal(
    fixture({ academicCampaignType: 'semester_commencement' }).validateSync(),
    undefined
  );
});

test('campaign notification requires its period key', () => {
  const error = fixture({ academicPeriodKey: undefined }).validateSync();
  assert.ok(error?.errors.academicPeriodKey);
});

test('campaign notification requires academic snapshot fields', () => {
  const error = fixture({
    academicYear: undefined,
    semesterNumber: undefined,
    yearOfStudy: undefined,
  }).validateSync();

  assert.ok(error?.errors.academicYear);
  assert.ok(error?.errors.semesterNumber);
  assert.ok(error?.errors.yearOfStudy);
});

test('campaign notification rejects blank year of study', () => {
  const error = fixture({ yearOfStudy: '   ' }).validateSync();
  assert.ok(error?.errors.yearOfStudy);
});

test('campaign notification rejects invalid academic year', () => {
  const error = fixture({ academicYear: '2026-2027' }).validateSync();
  assert.ok(error?.errors.academicYear);
});

test('period key requires a campaign discriminator', () => {
  const error = fixture({
    academicCampaignType: undefined,
  }).validateSync();

  assert.ok(error?.errors.academicCampaignType);
});

test('ordinary academic-calendar notification remains valid without campaign metadata', () => {
  const error = fixture({
    academicCampaignType: undefined,
    academicYear: undefined,
    semesterNumber: undefined,
    yearOfStudy: undefined,
    academicPeriodKey: undefined,
    dedupeKey: undefined,
  }).validateSync();

  assert.equal(error, undefined);
});
