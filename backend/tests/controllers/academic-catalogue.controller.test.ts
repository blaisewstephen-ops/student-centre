import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import {
  createAcademicCatalogueController,
  type AcademicCatalogueRepository,
} from '../../src/controllers/academic-catalogue.controller';

const INSTITUTION_ID = '507f1f77bcf86cd799439011';
const OFFERING_ID = '507f1f77bcf86cd799439012';
const PROGRAMME_ID = '507f1f77bcf86cd799439013';
const FIELD_ID = '507f1f77bcf86cd799439014';

function createHarness() {
  const state = {
    statusCode: 200,
    body: undefined as unknown,
  };

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
  };

  return {
    res: res as unknown as Response,
    get statusCode() {
      return state.statusCode;
    },
    get body() {
      return state.body;
    },
  };
}

function createRequest(
  overrides: {
    query?: Record<string, unknown>;
    params?: Record<string, string | string[]>;
  } = {}
): Request {
  return {
    query: {},
    params: {},
    ...overrides,
  } as unknown as Request;
}

function createRepository(
  overrides: Partial<AcademicCatalogueRepository> = {}
): AcademicCatalogueRepository {
  return {
    findInstitutions: async () => [],
    findActiveInstitutionById: async () => null,
    findEligibleOfferings: async () => [],
    findActiveOfferingForInstitution: async () => false,
    findActiveCourseUnits: async () => [],
    ...overrides,
  };
}

function createInstitution() {
  return {
    _id: { toString: () => INSTITUTION_ID },
    name: 'Example University',
    countryCode: 'KE',
    institutionType: 'university',
  };
}

function createOffering() {
  return {
    _id: { toString: () => OFFERING_ID },
    localTitle: 'Bachelor of Computer Science',
    localProgrammeCode: 'BCS',
    qualification: {
      localLevel: 'Bachelor',
      frameworkName: 'Example Framework',
      frameworkLevel: 'Level 7',
      countryCode: 'KE',
    },
    programmeId: {
      _id: { toString: () => PROGRAMME_ID },
      canonicalName: 'Computer Science',
      primaryFieldId: {
        _id: { toString: () => FIELD_ID },
        classification: 'ISCED-F',
        classificationVersion: '2013',
        code: '0613',
        title: 'Software and Applications Development',
        level: 'detailed',
      },
    },
  };
}

test('lists institutions using the requested country and safe result fields', async () => {
  let receivedCountry = '';
  let receivedLimit = 0;

  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findInstitutions: async (countryCode, _search, limit) => {
        receivedCountry = countryCode;
        receivedLimit = limit;
        return [createInstitution()];
      },
    }),
  });

  const harness = createHarness();

  await controller.listInstitutions(
    createRequest({
      query: { countryCode: 'ke', limit: '10' },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 200);
  assert.equal(receivedCountry, 'KE');
  assert.equal(receivedLimit, 10);
  assert.deepEqual(harness.body, {
    institutions: [{
      id: INSTITUTION_ID,
      name: 'Example University',
      countryCode: 'KE',
      institutionType: 'university',
    }],
  });
});

test('escapes institution search input and caps the requested limit', async () => {
  const captured = { search: null as RegExp | null };
  let receivedLimit = 0;

  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findInstitutions: async (_country, search, limit) => {
        captured.search = search;
        receivedLimit = limit;
        return [];
      },
    }),
  });

  const harness = createHarness();

  await controller.listInstitutions(
    createRequest({
      query: { countryCode: 'KE', q: 'A.*(B)', limit: '500' },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 200);
  assert.equal(receivedLimit, 50);
  assert.ok(captured.search instanceof RegExp);
  assert.equal(captured.search.test('A.*(B)'), true);
  assert.equal(captured.search.test('AxB'), false);
});

test('rejects invalid institution country codes', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository(),
  });

  for (const countryCode of ['K', 'KEN', '1E', '', ['KE']]) {
    const harness = createHarness();

    await controller.listInstitutions(
      createRequest({ query: { countryCode } }),
      harness.res
    );

    assert.equal(harness.statusCode, 400);
    assert.equal(
      (harness.body as { code: string }).code,
      'INVALID_COUNTRY_CODE'
    );
  }
});

test('rejects invalid search and limit values', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository(),
  });

  for (const query of [
    { countryCode: 'KE', q: 'x'.repeat(81) },
    { countryCode: 'KE', q: ['multiple', 'values'] },
    { countryCode: 'KE', limit: '0' },
    { countryCode: 'KE', limit: '-1' },
    { countryCode: 'KE', limit: '1.5' },
    { countryCode: 'KE', limit: 'abc' },
  ]) {
    const harness = createHarness();

    await controller.listInstitutions(
      createRequest({ query }),
      harness.res
    );

    assert.equal(harness.statusCode, 400);
    assert.equal(
      (harness.body as { code: string }).code,
      'INVALID_QUERY'
    );
  }
});

test('returns only eligible programme offerings and derived field details', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findEligibleOfferings: async () => [
        createOffering() as Awaited<
          ReturnType<AcademicCatalogueRepository['findEligibleOfferings']>
        >[number],
        {
          ...createOffering(),
          _id: { toString: () => '507f1f77bcf86cd799439099' },
          programmeId: null,
        },
      ],
    }),
  });

  const harness = createHarness();

  await controller.listProgrammeOfferings(
    createRequest({
      params: { institutionId: INSTITUTION_ID },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 200);

  const body = harness.body as {
    offerings: Array<Record<string, any>>;
  };

  assert.equal(body.offerings.length, 1);
  assert.equal(body.offerings[0].id, OFFERING_ID);
  assert.equal(
    body.offerings[0].localTitle,
    'Bachelor of Computer Science'
  );
  assert.equal(body.offerings[0].localProgrammeCode, 'BCS');
  assert.equal(
    body.offerings[0].canonicalProgrammeName,
    'Computer Science'
  );
  assert.equal(body.offerings[0].fieldOfStudy.code, '0613');
  assert.equal(
    body.offerings[0].fieldOfStudy.classificationVersion,
    '2013'
  );

  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes('verifiedBy'), false);
  assert.equal(serialized.includes('fieldMappingEvidence'), false);
  assert.equal(serialized.includes('programmeMapping'), false);
});

test('rejects malformed institution IDs before repository access', async () => {
  let repositoryCalled = false;

  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => {
        repositoryCalled = true;
        return createInstitution();
      },
    }),
  });

  const harness = createHarness();

  await controller.listProgrammeOfferings(
    createRequest({
      params: { institutionId: 'not-an-object-id' },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 400);
  assert.equal(
    (harness.body as { code: string }).code,
    'INVALID_INSTITUTION_ID'
  );
  assert.equal(repositoryCalled, false);
});

test('returns 404 when the institution is missing or inactive', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => null,
    }),
  });

  const harness = createHarness();

  await controller.listProgrammeOfferings(
    createRequest({
      params: { institutionId: INSTITUTION_ID },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 404);
  assert.equal(
    (harness.body as { code: string }).code,
    'INSTITUTION_NOT_FOUND'
  );
});

test('does not return offerings without a verified programme field', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findEligibleOfferings: async () => [
        {
          ...createOffering(),
          programmeId: {
            ...createOffering().programmeId,
            primaryFieldId: null,
          },
        },
      ],
    }),
  });

  const harness = createHarness();

  await controller.listProgrammeOfferings(
    createRequest({
      params: { institutionId: INSTITUTION_ID },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, { offerings: [] });
});


test('rejects malformed institution or offering IDs before repository access', async () => {
  let repositoryCalled = false;

  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => {
        repositoryCalled = true;
        return createInstitution();
      },
    }),
  });

  for (const params of [
    { institutionId: 'bad-id', programmeOfferingId: OFFERING_ID },
    { institutionId: INSTITUTION_ID, programmeOfferingId: 'bad-id' },
  ]) {
    const harness = createHarness();

    await controller.listCourseUnits(createRequest({ params }), harness.res);

    assert.equal(harness.statusCode, 400);
  }

  assert.equal(repositoryCalled, false);
});

test('returns 404 when the institution is missing or inactive for course-unit lookup', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => null,
    }),
  });

  const harness = createHarness();

  await controller.listCourseUnits(
    createRequest({
      params: {
        institutionId: INSTITUTION_ID,
        programmeOfferingId: OFFERING_ID,
      },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 404);
  assert.equal(
    (harness.body as { code: string }).code,
    'INSTITUTION_NOT_FOUND'
  );
});

test('does not return course units for an offering outside the selected institution', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findActiveOfferingForInstitution: async () => false,
    }),
  });

  const harness = createHarness();

  await controller.listCourseUnits(
    createRequest({
      params: {
        institutionId: INSTITUTION_ID,
        programmeOfferingId: OFFERING_ID,
      },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 404);
  assert.equal(
    (harness.body as { code: string }).code,
    'PROGRAMME_OFFERING_NOT_FOUND'
  );
});

test('returns active local course units without exposing equivalence evidence', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findActiveOfferingForInstitution: async () => true,
      findActiveCourseUnits: async () => [
        {
          _id: { toString: () => '507f1f77bcf86cd799439015' },
          localTitle: 'Introduction to Programming',
          localCode: 'CSC 101',
          yearOfStudy: 'Year 1',
          semester: 'Semester 1',
          academicYear: '2026/2027',
        },
        {
          _id: { toString: () => '507f1f77bcf86cd799439016' },
          localTitle: 'Communication Skills',
        },
      ],
    }),
  });

  const harness = createHarness();

  await controller.listCourseUnits(
    createRequest({
      params: {
        institutionId: INSTITUTION_ID,
        programmeOfferingId: OFFERING_ID,
      },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 200);
  assert.deepEqual(harness.body, {
    courseUnits: [
      {
        id: '507f1f77bcf86cd799439015',
        localTitle: 'Introduction to Programming',
        localCode: 'CSC 101',
        yearOfStudy: 'Year 1',
        semester: 'Semester 1',
        academicYear: '2026/2027',
      },
      {
        id: '507f1f77bcf86cd799439016',
        localTitle: 'Communication Skills',
        localCode: null,
        yearOfStudy: null,
        semester: null,
        academicYear: null,
      },
    ],
  });

  const serialized = JSON.stringify(harness.body);
  assert.equal(serialized.includes('verifiedBy'), false);
  assert.equal(serialized.includes('evidence'), false);
  assert.equal(serialized.includes('globalSubjectId'), false);
});

test('returns a generic server error when course-unit lookup fails', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findActiveOfferingForInstitution: async () => true,
      findActiveCourseUnits: async () => {
        throw new Error('internal database details');
      },
    }),
  });

  const harness = createHarness();

  await controller.listCourseUnits(
    createRequest({
      params: {
        institutionId: INSTITUTION_ID,
        programmeOfferingId: OFFERING_ID,
      },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 500);
  assert.deepEqual(harness.body, {
    message: 'Failed to fetch course units',
  });
});

test('returns a generic server error when institution lookup fails', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findInstitutions: async () => {
        throw new Error('internal database details');
      },
    }),
  });

  const harness = createHarness();

  await controller.listInstitutions(
    createRequest({ query: { countryCode: 'KE' } }),
    harness.res
  );

  assert.equal(harness.statusCode, 500);
  assert.deepEqual(harness.body, {
    message: 'Failed to fetch institutions',
  });
});

test('returns a generic server error when offering lookup fails', async () => {
  const controller = createAcademicCatalogueController({
    repository: createRepository({
      findActiveInstitutionById: async () => createInstitution(),
      findEligibleOfferings: async () => {
        throw new Error('internal database details');
      },
    }),
  });

  const harness = createHarness();

  await controller.listProgrammeOfferings(
    createRequest({
      params: { institutionId: INSTITUTION_ID },
    }),
    harness.res
  );

  assert.equal(harness.statusCode, 500);
  assert.deepEqual(harness.body, {
    message: 'Failed to fetch programme offerings',
  });
});
