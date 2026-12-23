import {
  institutionIdentityKey,
  normalizeInstitutionName,
  scoreInstitutionMatch,
  rankAndDedupe,
  INSTITUTION_SUGGESTION_THRESHOLD,
  programmeIdentityKey,
  normalizeProgrammeName,
  scoreProgrammeMatch,
} from '../utils/academic-matching';

export const INSTITUTION_CATEGORY_VALUES = [
  'university',
  'college',
  'polytechnic',
  'national_polytechnic',
  'tvet',
  'vocational',
  'specialized',
  'other',
] as const;

export type InstitutionCategoryValue = (typeof INSTITUTION_CATEGORY_VALUES)[number];
export type InstitutionTypeValue = 'university' | 'college' | 'technical' | 'school' | 'other';

export const CATEGORY_TO_TYPE: Record<InstitutionCategoryValue, InstitutionTypeValue> = {
  university: 'university',
  college: 'college',
  polytechnic: 'technical',
  national_polytechnic: 'technical',
  tvet: 'technical',
  vocational: 'technical',
  specialized: 'other',
  other: 'other',
};

export function isInstitutionCategory(value: unknown): value is InstitutionCategoryValue {
  return (
    typeof value === 'string' &&
    (INSTITUTION_CATEGORY_VALUES as readonly string[]).includes(value)
  );
}

export const MAX_ALIASES = 20;

export interface InstitutionRow {
  id: string;
  name: string;
  aliases: string[];
  countryCode: string;
  institutionCategory: string;
  institutionType: string;
  identityKey?: string;
  status: string;
  submissionCount: number;
  source: 'catalogue' | 'student_submission';
}

export interface ProgrammeRow {
  id: string;
  name: string;
  otherNames: string[];
  identityKey?: string;
  source: 'catalogue' | 'student_submission';
  verified: boolean;
}

export interface InstitutionKey {
  countryCode: string;
  category: InstitutionCategoryValue;
  identityKey: string;
}

/**
 * Storage port. Implementations must make `upsertInstitution`,
 * `upsertProgramme` and `countStudentOnce` atomic and race-safe
 * (the Mongo store relies on unique indexes).
 */
export interface CatalogueStore {
  upsertInstitution(
    key: InstitutionKey,
    data: { name: string; normalizedName: string; institutionType: InstitutionTypeValue }
  ): Promise<InstitutionRow>;
  addInstitutionAlias(id: string, alias: string): Promise<void>;
  /** Returns true only for the call that newly counted this student. */
  countStudentOnce(institutionId: string, userId: string): Promise<boolean>;
  getInstitution(id: string): Promise<InstitutionRow | null>;
  listSuggestableInstitutions(
    countryCode: string,
    category: InstitutionCategoryValue,
    threshold: number,
    limit: number
  ): Promise<InstitutionRow[]>;
  upsertProgramme(
    identityKey: string,
    data: { name: string; normalizedName: string }
  ): Promise<ProgrammeRow>;
  getProgramme(id: string): Promise<ProgrammeRow | null>;
  searchProgrammeCandidates(
    prefixes: string[],
    identityKey: string,
    limit: number
  ): Promise<ProgrammeRow[]>;
}

function institutionMatchesName(row: InstitutionRow, name: string): boolean {
  const key = institutionIdentityKey(name);
  if (!key) return false;
  const own = row.identityKey ?? institutionIdentityKey(row.name);
  return own === key || row.aliases.some((alias) => institutionIdentityKey(alias) === key);
}

function programmeMatchesName(row: ProgrammeRow, name: string): boolean {
  const key = programmeIdentityKey(name);
  if (!key) return false;
  const own = row.identityKey ?? programmeIdentityKey(row.name);
  return own === key || row.otherNames.some((n) => programmeIdentityKey(n) === key);
}

export interface SubmissionInput {
  userId: string;
  countryCode?: string;
  category?: string;
  institution: string;
  program: string;
  selectedInstitutionId?: string | null;
  selectedProgrammeId?: string | null;
}

export interface SubmissionResult {
  institutionId?: string;
  programmeId?: string;
  /** Set only when the student picked a valid suggestion. */
  linkedInstitutionId?: string;
  linkedProgrammeId?: string;
}

/**
 * Records a student's institution and programme submission.
 * Identity = country + category + normalised name. Similar names are never
 * merged: only an identical identity key reuses a record.
 */
export async function recordSubmissions(
  store: CatalogueStore,
  input: SubmissionInput
): Promise<SubmissionResult> {
  const result: SubmissionResult = {};

  const countryCode = (input.countryCode || '').trim().toUpperCase();
  const category = input.category;
  const institutionName = input.institution.trim();
  const institutionKey = institutionIdentityKey(institutionName);

  if (/^[A-Z]{2}$/.test(countryCode) && isInstitutionCategory(category) && institutionKey) {
    let institution: InstitutionRow | null = null;

    if (input.selectedInstitutionId) {
      const selected = await store.getInstitution(input.selectedInstitutionId);
      if (
        selected &&
        selected.status === 'active' &&
        selected.countryCode === countryCode &&
        selected.institutionCategory === category &&
        institutionMatchesName(selected, institutionName)
      ) {
        institution = selected;
        result.linkedInstitutionId = selected.id;
      }
    }

    if (!institution) {
      institution = await store.upsertInstitution(
        { countryCode, category, identityKey: institutionKey },
        {
          name: institutionName,
          normalizedName: normalizeInstitutionName(institutionName),
          institutionType: CATEGORY_TO_TYPE[category],
        }
      );
    }

    if (institution.status === 'active') {
      await store.countStudentOnce(institution.id, input.userId);

      const known = [institution.name, ...institution.aliases].some(
        (n) => normalizeInstitutionName(n) === normalizeInstitutionName(institutionName)
      );
      if (!known && institution.aliases.length < MAX_ALIASES && institutionMatchesName(institution, institutionName)) {
        await store.addInstitutionAlias(institution.id, institutionName);
      }
    }
    result.institutionId = institution.id;
  }

  const programmeName = input.program.trim();
  const programmeKey = programmeIdentityKey(programmeName);
  if (programmeKey) {
    let programme: ProgrammeRow | null = null;
    if (input.selectedProgrammeId) {
      const selected = await store.getProgramme(input.selectedProgrammeId);
      if (selected && programmeMatchesName(selected, programmeName)) {
        programme = selected;
        result.linkedProgrammeId = selected.id;
      }
    }
    if (!programme) {
      programme = await store.upsertProgramme(programmeKey, {
        name: programmeName,
        normalizedName: normalizeProgrammeName(programmeName),
      });
    }
    result.programmeId = programme.id;
  }

  return result;
}

export interface InstitutionSuggestion {
  id: string;
  name: string;
  countryCode: string;
  institutionType: string;
  institutionCategory: string;
  exactMatch: boolean;
  ambiguous: boolean;
}

/**
 * Suggestions exist only once an institution identity has reached the
 * distinct-student threshold (enforced by the store query and re-checked here).
 * Nothing is ever auto-selected.
 */
export async function suggestInstitutions(
  store: CatalogueStore,
  params: { countryCode: string; category: InstitutionCategoryValue; q: string; limit: number }
): Promise<{ suggestionsAvailable: boolean; institutions: InstitutionSuggestion[] }> {
  const rows = (
    await store.listSuggestableInstitutions(
      params.countryCode,
      params.category,
      INSTITUTION_SUGGESTION_THRESHOLD,
      500
    )
  ).filter(
    (row) =>
      row.status === 'active' &&
      (row.source === 'catalogue' || row.submissionCount >= INSTITUTION_SUGGESTION_THRESHOLD)
  );

  const scored = rows.map((row) => {
    const match = scoreInstitutionMatch(params.q, [row.name, ...row.aliases]);
    return {
      item: { row, exact: match.exact },
      score: match.score,
      key: row.identityKey ?? institutionIdentityKey(row.name),
      label: row.name,
      id: row.id,
    };
  });

  const ranked = rankAndDedupe(scored, params.limit);
  const topExact = ranked.length > 0 && ranked[0].item.exact;

  return {
    suggestionsAvailable: rows.length > 0,
    institutions: ranked.map((entry, index) => ({
      id: entry.item.row.id,
      name: entry.item.row.name,
      countryCode: entry.item.row.countryCode,
      institutionType: entry.item.row.institutionType,
      institutionCategory: entry.item.row.institutionCategory,
      exactMatch: entry.item.exact,
      ambiguous:
        !topExact && ranked.length > 1 && Math.abs(ranked[0].score - ranked[Math.min(index, 1)].score) < 0.1,
    })),
  };
}

export interface ProgrammeSearchResult {
  id: string;
  name: string;
  verified: boolean;
  source: string;
}

/** Whole-catalogue programme search: no institution filter. */
export async function searchProgrammes(
  store: CatalogueStore,
  params: { q: string; limit: number }
): Promise<ProgrammeSearchResult[]> {
  const key = programmeIdentityKey(params.q);
  if (!key) return [];
  const prefixes = Array.from(new Set(key.split(' ').map((t) => t.slice(0, 3))));

  const candidates = await store.searchProgrammeCandidates(prefixes, key, 300);

  const scored = candidates.map((row) => {
    const score = Math.max(
      ...[row.name, ...row.otherNames].map((n) => scoreProgrammeMatch(params.q, n))
    );
    return {
      item: row,
      score,
      key: row.identityKey ?? programmeIdentityKey(row.name),
      label: row.name,
      id: row.id,
    };
  });

  return rankAndDedupe(scored, params.limit).map((entry) => ({
    id: entry.item.id,
    name: entry.item.name,
    verified: entry.item.verified,
    source: entry.item.source,
  }));
}
