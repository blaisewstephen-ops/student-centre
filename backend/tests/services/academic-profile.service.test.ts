import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';

import {
  AcademicCatalogueSelectionError,
  decideCatalogueReferenceUpdate,
  validateAcademicCatalogueSelection,
  type AcademicCatalogueRepository,
} from '../../src/services/academic-profile.service';
import type { AcademicProfileInput } from '../../src/utils/academic-profile';

const institutionId = new Types.ObjectId('507f1f77bcf86cd799439011');
const offeringId = new Types.ObjectId('507f1f77bcf86cd799439012');
const programmeId = new Types.ObjectId('507f1f77bcf86cd799439013');
const fieldId = new Types.ObjectId('507f1f77bcf86cd799439014');

function createRepository(
  overrides: Partial<AcademicCatalogueRepository> = {}
): AcademicCatalogueRepository {
  return {
    findInstitutionById: async () => ({
      countryCode: 'KE',
      status: 'active',
    }),
    findOfferingById: async () => ({
      institutionId,
      programmeId,
      qualification: { countryCode: 'KE' },
      programmeMapping: { status: 'verified' },
      status: 'active',
    }),
    findProgrammeById: async () => ({
      status: 'active',
      fieldMappingStatus: 'verified',
      primaryFieldId: fieldId,
    }),
    findFieldById: async () => ({
      status: 'active',
    }),
    ...overrides,
  };
}

const validSelection = {
  institutionId: institutionId.toString(),
  programmeOfferingId: offeringId.toString(),
};

async function expectCatalogueError(
  operation: () => Promise<unknown>,
  expectedCode: string,
  expectedStatus: number
) {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof AcademicCatalogueSelectionError);
    assert.equal(error.code, expectedCode);
    assert.equal(error.status, expectedStatus);
    return true;
  });
}

test('returns undefined when no catalogue selection is supplied', async () => {
  assert.equal(
    await validateAcademicCatalogueSelection(undefined, createRepository()),
    undefined
  );
});

test('returns undefined for an empty catalogue selection', async () => {
  assert.equal(
    await validateAcademicCatalogueSelection({}, createRepository()),
    undefined
  );
});

test('accepts a fully verified catalogue selection', async () => {
  const result = await validateAcademicCatalogueSelection(
    validSelection,
    createRepository()
  );

  assert.ok(result);
  assert.equal(result.institutionId.toString(), institutionId.toString());
  assert.equal(result.programmeOfferingId.toString(), offeringId.toString());
});

test('rejects a selection containing only an institution', async () => {
  await expectCatalogueError(
    () => validateAcademicCatalogueSelection(
      { institutionId: institutionId.toString() },
      createRepository()
    ),
    'ACADEMIC_CATALOGUE_SELECTION_REQUIRED',
    400
  );
});

test('rejects a selection containing only a programme offering', async () => {
  await expectCatalogueError(
    () => validateAcademicCatalogueSelection(
      { programmeOfferingId: offeringId.toString() },
      createRepository()
    ),
    'ACADEMIC_CATALOGUE_SELECTION_REQUIRED',
    400
  );
});

test('rejects malformed catalogue IDs', async () => {
  await expectCatalogueError(
    () => validateAcademicCatalogueSelection(
      { institutionId: 'not-an-object-id', programmeOfferingId: offeringId.toString() },
      createRepository()
    ),
    'ACADEMIC_CATALOGUE_SELECTION_INVALID',
    400
  );
});

test('rejects missing or inactive institutions', async (t) => {
  await t.test('missing institution', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({ findInstitutionById: async () => null })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('inactive institution', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findInstitutionById: async () => ({
            countryCode: 'KE',
            status: 'inactive',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });
});

test('rejects missing or invalid programme offerings', async (t) => {
  await t.test('missing offering', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({ findOfferingById: async () => null })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('inactive offering', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findOfferingById: async () => ({
            institutionId,
            programmeId,
            qualification: { countryCode: 'KE' },
            programmeMapping: { status: 'verified' },
            status: 'inactive',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('offering belongs to another institution', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findOfferingById: async () => ({
            institutionId: new Types.ObjectId(),
            programmeId,
            qualification: { countryCode: 'KE' },
            programmeMapping: { status: 'verified' },
            status: 'active',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('qualification country differs from institution country', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findOfferingById: async () => ({
            institutionId,
            programmeId,
            qualification: { countryCode: 'UG' },
            programmeMapping: { status: 'verified' },
            status: 'active',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('programme mapping is not verified', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findOfferingById: async () => ({
            institutionId,
            programmeId,
            qualification: { countryCode: 'KE' },
            programmeMapping: { status: 'under_review' },
            status: 'active',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });
});

test('rejects missing or unverified canonical programmes', async (t) => {
  await t.test('missing programme', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({ findProgrammeById: async () => null })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('inactive programme', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findProgrammeById: async () => ({
            status: 'inactive',
            fieldMappingStatus: 'verified',
            primaryFieldId: fieldId,
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('field mapping is unverified', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findProgrammeById: async () => ({
            status: 'active',
            fieldMappingStatus: 'unverified',
            primaryFieldId: fieldId,
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('primary field is missing', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findProgrammeById: async () => ({
            status: 'active',
            fieldMappingStatus: 'verified',
          }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });
});

test('rejects missing or inactive primary fields', async (t) => {
  await t.test('missing field', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({ findFieldById: async () => null })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });

  await t.test('inactive field', async () => {
    await expectCatalogueError(
      () => validateAcademicCatalogueSelection(
        validSelection,
        createRepository({
          findFieldById: async () => ({ status: 'inactive' }),
        })
      ),
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      422
    );
  });
});


const existingAcademicIdentity = {
  country: 'Kenya',
  institution: 'Example University',
  program: 'Software Engineering',
};

const updatedAcademicInput: AcademicProfileInput = {
  country: 'Kenya',
  institution: 'Example University',
  levelOfStudy: 'Undergraduate',
  yearOfStudy: 'Year 2',
  program: 'Software Engineering',
  mainUnits: ['Database Systems'],
  commonUnits: [],
  otherUnits: [],
};

test('preserves catalogue references when academic identity is unchanged', () => {
  const result = decideCatalogueReferenceUpdate(
    existingAcademicIdentity,
    {
      ...updatedAcademicInput,
      country: ' KENYA ',
      institution: 'EXAMPLE UNIVERSITY',
      program: ' software engineering ',
    },
    false
  );

  assert.deepEqual(result, { action: 'preserve' });
});

test('clears old catalogue references when academic identity changes', async (t) => {
  await t.test('country changes', () => {
    const result = decideCatalogueReferenceUpdate(
      existingAcademicIdentity,
      { ...updatedAcademicInput, country: 'Uganda' },
      false
    );
    assert.deepEqual(result, { action: 'clear' });
  });

  await t.test('institution changes', () => {
    const result = decideCatalogueReferenceUpdate(
      existingAcademicIdentity,
      { ...updatedAcademicInput, institution: 'Another University' },
      false
    );
    assert.deepEqual(result, { action: 'clear' });
  });

  await t.test('programme changes', () => {
    const result = decideCatalogueReferenceUpdate(
      existingAcademicIdentity,
      { ...updatedAcademicInput, program: 'Computer Science' },
      false
    );
    assert.deepEqual(result, { action: 'clear' });
  });
});

test('clears catalogue references when explicitly requested', () => {
  const result = decideCatalogueReferenceUpdate(
    existingAcademicIdentity,
    updatedAcademicInput,
    true
  );

  assert.deepEqual(result, { action: 'clear' });
});

test('replaces catalogue references when a validated selection is supplied', () => {
  const validatedRefs = {
    institutionId: new Types.ObjectId('507f1f77bcf86cd799439021'),
    programmeOfferingId: new Types.ObjectId('507f1f77bcf86cd799439022'),
  };

  const result = decideCatalogueReferenceUpdate(
    existingAcademicIdentity,
    updatedAcademicInput,
    false,
    validatedRefs
  );

  assert.deepEqual(result, {
    action: 'set',
    refs: validatedRefs,
  });
});
