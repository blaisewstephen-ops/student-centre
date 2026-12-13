import test from 'node:test';
import assert from 'node:assert/strict';
import { Types } from 'mongoose';

import { AcademicProgramme } from '../../src/models/AcademicProgramme';
import { AcademicProgrammeOffering } from '../../src/models/AcademicProgrammeOffering';
import { AcademicCourseUnit } from '../../src/models/AcademicCourseUnit';

const id = () => new Types.ObjectId();

const evidence = {
  evidenceType: 'official_curriculum',
  sourceName: 'Official academic curriculum',
};

async function invalidPaths(document: any): Promise<string[]> {
  const error: unknown = await document.validate().then(
    () => null,
    (validationError: unknown) => validationError
  );

  assert.ok(
    error && typeof error === 'object' && 'errors' in error,
    'Expected validation to fail'
  );

  return Object.keys(
    (error as { errors: Record<string, unknown> }).errors
  ).sort();
}

test('AcademicProgramme: unverified mapping is valid without verification evidence', async () => {
  const programme = new AcademicProgramme({
    canonicalName: 'Computer Science',
    normalizedName: 'computer science',
  });

  await assert.doesNotReject(programme.validate());
});

test('AcademicProgramme: verified mapping requires all verification fields', async () => {
  const programme = new AcademicProgramme({
    canonicalName: 'Computer Science',
    normalizedName: 'computer science',
    fieldMappingStatus: 'verified',
  });

  const paths = await invalidPaths(programme);

  for (const path of [
    'primaryFieldId',
    'verifiedAt',
    'verifiedBy',
    'fieldMappingEvidence',
  ]) {
    assert.ok(paths.includes(path), `Missing validation for ${path}`);
  }
});

test('AcademicProgramme: complete verified mapping is valid', async () => {
  const programme = new AcademicProgramme({
    canonicalName: 'Computer Science',
    normalizedName: 'computer science',
    primaryFieldId: id(),
    fieldMappingStatus: 'verified',
    fieldMappingEvidence: [evidence],
    verifiedAt: new Date(),
    verifiedBy: id(),
  });

  await assert.doesNotReject(programme.validate());
});

test('AcademicProgrammeOffering: mapping defaults to unverified', async () => {
  const offering = new AcademicProgrammeOffering({
    institutionId: id(),
    programmeId: id(),
    localTitle: 'Bachelor of Computer Science',
    normalizedLocalTitle: 'bachelor of computer science',
    qualification: {
      localLevel: 'Bachelor',
      countryCode: 'KE',
    },
  });

  await assert.doesNotReject(offering.validate());
  assert.equal(offering.programmeMapping.status, 'unverified');
});

test('AcademicProgrammeOffering: verified mapping requires evidence, date and verifier', async () => {
  const offering = new AcademicProgrammeOffering({
    institutionId: id(),
    programmeId: id(),
    localTitle: 'Bachelor of Computer Science',
    normalizedLocalTitle: 'bachelor of computer science',
    qualification: {
      localLevel: 'Bachelor',
      countryCode: 'KE',
    },
    programmeMapping: {
      status: 'verified',
      evidence: [],
    },
  });

  const paths = await invalidPaths(offering);

  for (const path of [
    'programmeMapping.verifiedAt',
    'programmeMapping.verifiedBy',
    'programmeMapping.evidence',
  ]) {
    assert.ok(paths.includes(path), `Missing validation for ${path}`);
  }
});

test('AcademicProgrammeOffering: complete verified mapping is valid', async () => {
  const offering = new AcademicProgrammeOffering({
    institutionId: id(),
    programmeId: id(),
    localTitle: 'Bachelor of Computer Science',
    normalizedLocalTitle: 'bachelor of computer science',
    qualification: {
      localLevel: 'Bachelor',
      countryCode: 'KE',
    },
    programmeMapping: {
      status: 'verified',
      evidence: [evidence],
      verifiedAt: new Date(),
      verifiedBy: id(),
    },
  });

  await assert.doesNotReject(offering.validate());
});

test('AcademicCourseUnit: unmapped unit is valid without equivalence evidence', async () => {
  const unit = new AcademicCourseUnit({
    institutionId: id(),
    programmeOfferingId: id(),
    localTitle: 'Introduction to Programming',
    normalizedLocalTitle: 'introduction to programming',
  });

  await assert.doesNotReject(unit.validate());
  assert.equal(unit.equivalence.status, 'unmapped');
});

test('AcademicCourseUnit: verified equivalence requires all verification fields', async () => {
  const unit = new AcademicCourseUnit({
    institutionId: id(),
    programmeOfferingId: id(),
    localTitle: 'Introduction to Programming',
    normalizedLocalTitle: 'introduction to programming',
    equivalence: {
      status: 'verified',
      evidence: [],
    },
  });

  const paths = await invalidPaths(unit);

  for (const path of [
    'globalSubjectId',
    'equivalence.verifiedAt',
    'equivalence.verifiedBy',
    'equivalence.evidence',
  ]) {
    assert.ok(paths.includes(path), `Missing validation for ${path}`);
  }
});

test('AcademicCourseUnit: complete verified equivalence is valid', async () => {
  const unit = new AcademicCourseUnit({
    institutionId: id(),
    programmeOfferingId: id(),
    localTitle: 'Introduction to Programming',
    normalizedLocalTitle: 'introduction to programming',
    globalSubjectId: id(),
    equivalence: {
      status: 'verified',
      evidence: [evidence],
      verifiedAt: new Date(),
      verifiedBy: id(),
    },
  });

  await assert.doesNotReject(unit.validate());
});
