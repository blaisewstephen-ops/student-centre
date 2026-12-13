import assert from 'node:assert/strict';
import test from 'node:test';

import {
  areAcademicallyCompatible,
  mapAcademicDateToRecipientYear,
  type AcademicCompatibilityProfile,
} from '../../src/services/academic-calendar-compatibility.service';

function profile(overrides: Partial<AcademicCompatibilityProfile> = {}): AcademicCompatibilityProfile {
  return {
    country: 'Kenya',
    institution: 'Example University',
    semestersPerYear: 2,
    courseDurationYears: 4,
    courseDurationMonths: 0,
    ...overrides,
  };
}

test('canonical institution IDs establish identity when both profiles have IDs', () => {
  assert.equal(
    areAcademicallyCompatible(
      profile({ institutionId: 'institution-1' }),
      profile({ institutionId: 'institution-1' }),
    ),
    true,
  );

  assert.equal(
    areAcademicallyCompatible(
      profile({ institutionId: 'institution-1' }),
      profile({ institutionId: 'institution-2' }),
    ),
    false,
  );
});

test('legacy profiles match exact normalized country and institution names', () => {
  assert.equal(
    areAcademicallyCompatible(
      profile({ country: ' Kenya ', institution: 'Example   University' }),
      profile({ country: 'kenya', institution: 'example university' }),
    ),
    true,
  );

  assert.equal(
    areAcademicallyCompatible(
      profile({ institution: 'Example University' }),
      profile({ institution: 'Example University Main Campus' }),
    ),
    false,
  );

  assert.equal(
    areAcademicallyCompatible(
      profile({ country: '', institution: 'Example University' }),
      profile({ country: '', institution: 'Example University' }),
    ),
    false,
  );
});

test('canonical and legacy identities never match without a verified bridge', () => {
  assert.equal(
    areAcademicallyCompatible(
      profile({ institutionId: 'institution-1' }),
      profile(),
    ),
    false,
  );
});

test('different programmes and years of study do not affect compatibility', () => {
  const differentProgrammeAndYear = {
    ...profile({ institutionId: 'institution-1' }),
    program: 'Different programme',
    yearOfStudy: 4,
  };

  assert.equal(
    areAcademicallyCompatible(
      profile({ institutionId: 'institution-1' }),
      differentProgrammeAndYear,
    ),
    true,
  );
});

test('semester count and total course duration must match', () => {
  const base = profile({ institutionId: 'institution-1' });

  assert.equal(
    areAcademicallyCompatible(base, profile({
      institutionId: 'institution-1',
      semestersPerYear: 3,
    })),
    false,
  );

  assert.equal(
    areAcademicallyCompatible(base, profile({
      institutionId: 'institution-1',
      courseDurationYears: 3,
      courseDurationMonths: 11,
    })),
    false,
  );

  assert.equal(
    areAcademicallyCompatible(
      profile({
        institutionId: 'institution-1',
        courseDurationYears: 3,
        courseDurationMonths: 12,
      }),
      profile({
        institutionId: 'institution-1',
        courseDurationYears: 4,
        courseDurationMonths: 0,
      }),
    ),
    false,
  );
});

test('maps first academic-year calendar dates to recipient first year', () => {
  assert.equal(
    mapAcademicDateToRecipientYear(
      '2026-12-20',
      '2026/2027',
      '2028/2029',
    ),
    '2028-12-20',
  );
});

test('maps second academic-year calendar dates to recipient second year', () => {
  assert.equal(
    mapAcademicDateToRecipientYear(
      '2027-03-15',
      '2026/2027',
      '2028/2029',
    ),
    '2029-03-15',
  );
});

test('rejects impossible dates and leap days in non-leap recipient years', () => {
  assert.equal(
    mapAcademicDateToRecipientYear(
      '2024-02-29',
      '2023/2024',
      '2025/2026',
    ),
    null,
  );

  assert.equal(
    mapAcademicDateToRecipientYear(
      '2026-02-30',
      '2026/2027',
      '2028/2029',
    ),
    null,
  );
});

test('rejects malformed academic years and dates outside the donor cycle', () => {
  assert.equal(
    mapAcademicDateToRecipientYear('2026-12-20', '2026-2027', '2028/2029'),
    null,
  );

  assert.equal(
    mapAcademicDateToRecipientYear('2028-12-20', '2026/2027', '2028/2029'),
    null,
  );

  assert.equal(
    mapAcademicDateToRecipientYear('2026-12-20', '2026/2028', '2028/2029'),
    null,
  );
});
