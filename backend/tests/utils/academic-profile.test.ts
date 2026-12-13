import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAcademicProfileInput } from '../../src/utils/academic-profile';

const validProfile = {
  country: ' Kenya ',
  institution: ' KeMU ',
  levelOfStudy: 'Undergraduate',
  yearOfStudy: 'Year 2',
  program: 'Software Engineering',
  mainUnits: [' BCS 214 '],
  commonUnits: ['Communication Skills'],
  otherUnits: ['Elective Research'],
};

test('normalizes profile strings and selects the first main unit by default', () => {
  const result = validateAcademicProfileInput(validProfile);

  assert.equal(result.valid, true);
  if (!result.valid) return;
  assert.deepEqual(result.value, {
    country: 'Kenya',
    institution: 'KeMU',
    levelOfStudy: 'Undergraduate',
    yearOfStudy: 'Year 2',
    program: 'Software Engineering',
    mainUnits: ['BCS 214'],
    commonUnits: ['Communication Skills'],
    otherUnits: ['Elective Research'],
  });
  assert.equal(result.activeUnit, 'BCS 214');
});

test('uses the first common unit when no main units were supplied', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    mainUnits: [],
    commonUnits: ['Communication Skills'],
    otherUnits: [],
  });

  assert.equal(result.valid, true);
  if (result.valid) assert.equal(result.activeUnit, 'Communication Skills');
});

test('uses the first other unit when no main or common units were supplied', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    mainUnits: [],
    commonUnits: [],
    otherUnits: ['Elective Research'],
  });

  assert.equal(result.valid, true);
  if (result.valid) assert.equal(result.activeUnit, 'Elective Research');
});

test('rejects a non-object profile and incomplete academic details', () => {
  assert.equal(validateAcademicProfileInput(null).valid, false);
  assert.equal(validateAcademicProfileInput([]).valid, false);
  assert.equal(validateAcademicProfileInput({ ...validProfile, institution: ' ' }).valid, false);
});

test('requires at least one valid unit and caps each unit list at twenty', () => {
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, mainUnits: [], commonUnits: [], otherUnits: [] }).valid,
    false
  );
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, mainUnits: Array(21).fill('Unit') }).valid,
    false
  );
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, commonUnits: Array(21).fill('Unit') }).valid,
    false
  );
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, otherUnits: Array(21).fill('Unit') }).valid,
    false
  );
});

test('rejects empty, overlong, and duplicate units, including cross-list duplicates', () => {
  assert.equal(validateAcademicProfileInput({ ...validProfile, mainUnits: [' '] }).valid, false);
  assert.equal(validateAcademicProfileInput({ ...validProfile, mainUnits: ['x'.repeat(61)] }).valid, false);
  assert.equal(validateAcademicProfileInput({ ...validProfile, mainUnits: ['BCS 214', 'bcs 214'] }).valid, false);
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, commonUnits: [' bcs 214 '] }).valid,
    false
  );
  assert.equal(
    validateAcademicProfileInput({ ...validProfile, otherUnits: [' communication skills '] }).valid,
    false
  );
});

test('accepts and normalizes subject combinations for Education programmes', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    program: 'Bachelor of Education',
    subjectCombinations: [' Mathematics / Physics ', 'English / Literature'],
  });

  assert.equal(result.valid, true);
  if (result.valid) {
    assert.deepEqual(result.value.subjectCombinations, [
      'Mathematics / Physics',
      'English / Literature',
    ]);
  }
});

test('rejects subject combinations for non-Education programmes', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    subjectCombinations: ['Mathematics / Physics'],
  });

  assert.equal(result.valid, false);
});

test('rejects invalid subject combinations', () => {
  assert.equal(
    validateAcademicProfileInput({
      ...validProfile,
      program: 'Bachelor of Education',
      subjectCombinations: [' '],
    }).valid,
    false
  );

  assert.equal(
    validateAcademicProfileInput({
      ...validProfile,
      program: 'Bachelor of Education',
      subjectCombinations: Array(21).fill('Combination'),
    }).valid,
    false
  );
});

test('accepts Education profiles without subject combinations', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    program: 'Bachelor of Education',
  });

  assert.equal(result.valid, true);
});


test('accepts valid course unit names and codes for existing units', () => {
  const result = validateAcademicProfileInput({
    ...validProfile,
    unitDetails: [
      {
        category: 'mainUnits',
        unit: 'BCS 214',
        fullName: 'Data Structures and Algorithms',
        code: 'BCS 214',
      },
      {
        category: 'commonUnits',
        unit: 'Communication Skills',
        code: 'COM 101',
      },
      {
        category: 'otherUnits',
        unit: 'Elective Research',
        fullName: 'Research Methods',
      },
    ],
  });

  assert.equal(result.valid, true);
  if (result.valid) {
    assert.deepEqual(result.value.unitDetails, [
      {
        category: 'mainUnits',
        unit: 'BCS 214',
        fullName: 'Data Structures and Algorithms',
        code: 'BCS 214',
      },
      {
        category: 'commonUnits',
        unit: 'Communication Skills',
        code: 'COM 101',
      },
      {
        category: 'otherUnits',
        unit: 'Elective Research',
        fullName: 'Research Methods',
      },
    ]);
  }
});

test('keeps legacy profiles valid when unit details are omitted', () => {
  const result = validateAcademicProfileInput(validProfile);

  assert.equal(result.valid, true);
  if (result.valid) assert.equal(result.value.unitDetails, undefined);
});

test('rejects invalid course unit metadata', () => {
  const invalidDetails = [
    [{ category: 'unknown', unit: 'BCS 214', code: 'BCS 214' }],
    [{ category: 'mainUnits', unit: 'Missing Unit', code: 'ABC 101' }],
    [{ category: 'mainUnits', unit: 'BCS 214' }],
    [{ category: 'mainUnits', unit: 'BCS 214', code: ' ' }],
    [{ category: 'mainUnits', unit: 'BCS 214', fullName: ' ' }],
    [{ category: 'mainUnits', unit: 'BCS 214', code: 'x'.repeat(41) }],
    [{ category: 'mainUnits', unit: 'BCS 214', fullName: 'x'.repeat(121) }],
    [
      { category: 'mainUnits', unit: 'BCS 214', code: 'BCS 214' },
      { category: 'mainUnits', unit: 'BCS 214', fullName: 'Data Structures' },
    ],
  ];

  for (const unitDetails of invalidDetails) {
    assert.equal(
      validateAcademicProfileInput({ ...validProfile, unitDetails }).valid,
      false
    );
  }
});

test('rejects more than sixty course unit detail records', () => {
  const unitDetails = Array.from({ length: 61 }, (_, index) => ({
    category: 'mainUnits',
    unit: 'BCS 214',
    code: `CODE ${index}`,
  }));

  assert.equal(
    validateAcademicProfileInput({ ...validProfile, unitDetails }).valid,
    false
  );
});
