import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  CatalogueStore,
  InstitutionRow,
  ProgrammeRow,
} from '../../src/services/academic-catalogue-submissions.service';
import {
  recordSubmissions,
  suggestInstitutions,
  searchProgrammes,
} from '../../src/services/academic-catalogue-submissions.service';

/** In-memory store with the same atomic semantics the Mongo store provides. */
function createFakeStore() {
  const institutions = new Map<string, InstitutionRow>();
  const counted = new Set<string>();
  const programmes = new Map<string, ProgrammeRow>();
  let seq = 0;

  const store: CatalogueStore = {
    async upsertInstitution(key, data) {
      const k = `${key.countryCode}|${key.category}|${key.identityKey}`;
      await Promise.resolve();
      let row = institutions.get(k);
      if (!row) {
        row = {
          id: `inst${++seq}`,
          name: data.name,
          aliases: [],
          countryCode: key.countryCode,
          institutionCategory: key.category,
          institutionType: data.institutionType,
          identityKey: key.identityKey,
          status: 'active',
          submissionCount: 0,
          source: 'student_submission',
        };
        institutions.set(k, row);
      }
      return row;
    },
    async addInstitutionAlias(id, alias) {
      const row = Array.from(institutions.values()).find((r) => r.id === id)!;
      if (!row.aliases.includes(alias)) row.aliases.push(alias);
    },
    async countStudentOnce(institutionId, userId) {
      const k = `${institutionId}|${userId}`;
      if (counted.has(k)) return false;
      counted.add(k);
      const row = Array.from(institutions.values()).find((r) => r.id === institutionId)!;
      row.submissionCount += 1;
      return true;
    },
    async getInstitution(id) {
      return Array.from(institutions.values()).find((r) => r.id === id) || null;
    },
    async listSuggestableInstitutions(countryCode, category, threshold) {
      return Array.from(institutions.values()).filter(
        (r) =>
          r.countryCode === countryCode &&
          r.institutionCategory === category &&
          (r.source === 'catalogue' || r.submissionCount >= threshold)
      );
    },
    async upsertProgramme(identityKey, data) {
      await Promise.resolve();
      let row = programmes.get(identityKey);
      if (!row) {
        row = {
          id: `prog${++seq}`,
          name: data.name,
          otherNames: [],
          identityKey,
          source: 'student_submission',
          verified: false,
        };
        programmes.set(identityKey, row);
      }
      return row;
    },
    async getProgramme(id) {
      return Array.from(programmes.values()).find((r) => r.id === id) || null;
    },
    async searchProgrammeCandidates(prefixes) {
      return Array.from(programmes.values()).filter((r) =>
        prefixes.some((p) => r.name.toLowerCase().split(/\W+/).some((w) => w.startsWith(p)))
      );
    },
  };
  return { store, institutions, programmes };
}

async function submit(
  store: CatalogueStore,
  n: number,
  institution: string,
  extra: Partial<Parameters<typeof recordSubmissions>[1]> = {}
) {
  return recordSubmissions(store, {
    userId: `u${n}`,
    countryCode: 'KE',
    category: 'university',
    institution,
    program: 'Computer Science',
    ...extra,
  });
}

const search = (store: CatalogueStore, q: string, category: any = 'university', countryCode = 'KE') =>
  suggestInstitutions(store, { countryCode, category, q, limit: 10 });

test('first submission creates an unverified record and shows no suggestions', async () => {
  const { store, institutions } = createFakeStore();
  await submit(store, 1, 'Kaimosi Friends University');
  const row = Array.from(institutions.values())[0];
  assert.equal(row.submissionCount, 1);
  assert.equal(row.source, 'student_submission');
  const res = await search(store, 'Kaimosi');
  assert.equal(res.institutions.length, 0);
  assert.equal(res.suggestionsAvailable, false);
});

test('submissions 2 to 10 stay manual; the 11th student sees suggestions', async () => {
  const { store } = createFakeStore();
  for (let n = 1; n <= 9; n += 1) {
    await submit(store, n, 'Kaimosi Friends University');
    assert.equal((await search(store, 'Kaimosi')).institutions.length, 0, `after ${n}`);
  }
  await submit(store, 10, 'Kaimosi Friends University');
  const res = await search(store, 'Kaimosi');
  assert.equal(res.institutions.length, 1);
  assert.equal(res.suggestionsAvailable, true);
  await submit(store, 11, 'Kaimosi Friends University');
  assert.equal((await search(store, 'kaimosi')).institutions.length, 1);
});

async function unlock(store: CatalogueStore, name: string, from = 1) {
  for (let n = from; n < from + 10; n += 1) await submit(store, n, name);
}

test('different country or category never share a record', async () => {
  const { store, institutions } = createFakeStore();
  await submit(store, 1, 'Nairobi University');
  await submit(store, 2, 'Nairobi University', { countryCode: 'UG' });
  await submit(store, 3, 'Nairobi University', { category: 'college' });
  assert.equal(institutions.size, 3);
  await unlock(store, 'Nairobi University', 10);
  assert.equal((await search(store, 'nairobi', 'university', 'KE')).institutions.length, 1);
  assert.equal((await search(store, 'nairobi', 'college', 'KE')).institutions.length, 0);
  assert.equal((await search(store, 'nairobi', 'university', 'UG')).institutions.length, 0);
});

test('case, spacing, punctuation and word-order variations reuse one record', async () => {
  const { store, institutions } = createFakeStore();
  await submit(store, 1, 'University of Nairobi');
  await submit(store, 2, 'THE  UNIVERSITY OF   NAIROBI');
  await submit(store, 3, 'Nairobi University');
  await submit(store, 4, 'Univ. of Nairobi');
  assert.equal(institutions.size, 1);
  const row = Array.from(institutions.values())[0];
  assert.equal(row.submissionCount, 4);
  assert.ok(row.aliases.includes('Nairobi University'));
  assert.equal(row.name, 'University of Nairobi');
});

test('similar but different institutions stay separate', async () => {
  const { store, institutions } = createFakeStore();
  await submit(store, 1, 'Kenyatta University');
  await submit(store, 2, 'Kenya Methodist University');
  await submit(store, 3, 'University of Narok');
  await submit(store, 4, 'University of Nairobi');
  assert.equal(institutions.size, 4);
});

test('the same student counts once, even concurrently', async () => {
  const { store, institutions } = createFakeStore();
  await Promise.all(Array.from({ length: 8 }, () => submit(store, 1, 'Moi University')));
  assert.equal(Array.from(institutions.values())[0].submissionCount, 1);
});

test('concurrent submissions from distinct students are all counted once', async () => {
  const { store, institutions } = createFakeStore();
  await Promise.all(Array.from({ length: 25 }, (_, i) => submit(store, i + 1, 'Moi University')));
  assert.equal(institutions.size, 1);
  assert.equal(Array.from(institutions.values())[0].submissionCount, 25);
});

test('suggestions rank by relevance and never auto-select', async () => {
  const { store } = createFakeStore();
  await unlock(store, 'Kenyatta University', 1);
  await unlock(store, 'Kenya Methodist University', 20);
  const res = await search(store, 'kenya');
  assert.equal(res.institutions.length, 2);
  assert.ok(res.institutions.every((i) => i.exactMatch === false));
  const exact = await search(store, 'University of Kenyatta');
  assert.equal(exact.institutions[0].name, 'Kenyatta University');
  assert.equal(exact.institutions[0].exactMatch, true);
});

test('selecting a valid suggestion links the real id; changed name does not', async () => {
  const { store } = createFakeStore();
  await unlock(store, 'Kenyatta University', 1);
  const suggestion = (await search(store, 'Kenyatta')).institutions[0];

  const linked = await submit(store, 50, 'Kenyatta University', { selectedInstitutionId: suggestion.id });
  assert.equal(linked.linkedInstitutionId, suggestion.id);

  const edited = await submit(store, 51, 'Kenya Methodist University', { selectedInstitutionId: suggestion.id });
  assert.equal(edited.linkedInstitutionId, undefined);
  assert.notEqual(edited.institutionId, suggestion.id);

  const wrongCategory = await submit(store, 52, 'Kenyatta University', {
    selectedInstitutionId: suggestion.id,
    category: 'college',
  });
  assert.equal(wrongCategory.linkedInstitutionId, undefined);
});

test('manual entries are never linked and never verified', async () => {
  const { store, institutions } = createFakeStore();
  const res = await submit(store, 1, 'Some Brand New College');
  assert.equal(res.linkedInstitutionId, undefined);
  assert.equal(Array.from(institutions.values())[0].source, 'student_submission');
});

test('invalid country or category skips institution recording safely', async () => {
  const { store, institutions } = createFakeStore();
  await submit(store, 1, 'Moi University', { countryCode: undefined });
  await submit(store, 2, 'Moi University', { category: 'nonsense' });
  assert.equal(institutions.size, 0);
});

/* -------- programmes -------- */

async function seedProgrammes(store: CatalogueStore) {
  for (const [i, name] of [
    'Computer Science',
    'Computer Science and Engineering',
    'Education Science',
    'Nursing',
  ].entries()) {
    await recordSubmissions(store, { userId: `p${i}`, institution: 'x', program: name });
  }
}

test('programme search covers the whole catalogue, no institution filter', async () => {
  const { store } = createFakeStore();
  await recordSubmissions(store, { userId: 'a', countryCode: 'KE', category: 'university', institution: 'Moi University', program: 'Computer Science' });
  await recordSubmissions(store, { userId: 'b', countryCode: 'UG', category: 'college', institution: 'Other College', program: 'Computer Science and Engineering' });
  const res = await searchProgrammes(store, { q: 'computer', limit: 10 });
  assert.equal(res.length, 2);
});

test('programme search: full, partial, casing, variations, qualification prefix', async () => {
  const { store } = createFakeStore();
  await seedProgrammes(store);
  for (const q of [
    'Computer Science',
    'comp sci',
    'COMPUTER   SCIENCE',
    'science computer',
    'Bachelor of Science in Computer Science',
    'BSc Computer Science',
  ]) {
    const res = await searchProgrammes(store, { q, limit: 10 });
    assert.equal(res[0]?.name, 'Computer Science', q);
  }
});

test('programme ranking, no results, limit and dedupe', async () => {
  const { store } = createFakeStore();
  await seedProgrammes(store);
  await recordSubmissions(store, { userId: 'z', institution: 'x', program: 'BSc Computer Science' });
  const res = await searchProgrammes(store, { q: 'computer science', limit: 10 });
  assert.deepEqual(res.map((r) => r.name), ['Computer Science', 'Computer Science and Engineering']);
  assert.equal((await searchProgrammes(store, { q: 'astrophysics', limit: 10 })).length, 0);
  assert.equal((await searchProgrammes(store, { q: 'science', limit: 1 })).length, 1);
  assert.equal((await searchProgrammes(store, { q: '   ', limit: 10 })).length, 0);
});

test('selected programme keeps its real id; editing the name drops the link', async () => {
  const { store } = createFakeStore();
  await seedProgrammes(store);
  const pick = (await searchProgrammes(store, { q: 'nursing', limit: 5 }))[0];

  const same = await recordSubmissions(store, { userId: 'q1', institution: 'x', program: 'Nursing', selectedProgrammeId: pick.id });
  assert.equal(same.linkedProgrammeId, pick.id);
  assert.equal(same.programmeId, pick.id);

  const edited = await recordSubmissions(store, { userId: 'q2', institution: 'x', program: 'Nursing and Midwifery', selectedProgrammeId: pick.id });
  assert.equal(edited.linkedProgrammeId, undefined);
  assert.notEqual(edited.programmeId, pick.id);
});

test('manual programmes become unverified catalogue entries', async () => {
  const { store, programmes } = createFakeStore();
  const res = await recordSubmissions(store, { userId: 'm', institution: 'x', program: 'Beekeeping' });
  assert.equal(res.linkedProgrammeId, undefined);
  const row = Array.from(programmes.values())[0];
  assert.equal(row.verified, false);
  assert.equal(row.source, 'student_submission');
});
