import { api } from './api';
import { AcademicProfile } from '../types/models';

export type AcademicProfileDraft = Omit<AcademicProfile, 'id' | 'activeUnit' | 'shareCode' | 'academicHistory'>;

export type AcademicProfileCompletionInput = AcademicProfileDraft & {
  institutionId?: string;
  programmeOfferingId?: string;
  countryCode?: string;
  catalogueInstitutionId?: string | null;
  catalogueProgrammeId?: string | null;
};

export interface AcademicInstitutionOption {
  id: string;
  name: string;
  countryCode: string;
  institutionType: string;
  institutionCategory?: string;
  exactMatch?: boolean;
  ambiguous?: boolean;
}

export interface AcademicProgrammeSearchOption {
  id: string;
  name: string;
  verified: boolean;
  source: string;
}

export interface AcademicProgrammeOfferingOption {
  id: string;
  localTitle: string;
  localProgrammeCode: string | null;
  qualification: {
    localLevel: string;
    frameworkName: string | null;
    frameworkLevel: string | null;
    countryCode: string;
  };
  canonicalProgrammeName: string;
  fieldOfStudy: {
    classification: string;
    classificationVersion: string;
    code: string;
    title: string;
    level: string;
  };
}

export interface AcademicCatalogueCourseUnit {
  id: string;
  localTitle: string;
  localCode: string | null;
  yearOfStudy: string | null;
  semester: string | null;
  academicYear: string | null;
}

export async function listAcademicInstitutions(
  countryCode: string,
  q: string
): Promise<AcademicInstitutionOption[]> {
  const { data } = await api.get<{ institutions: AcademicInstitutionOption[] }>(
    '/academic-catalogue/institutions',
    { params: { countryCode, q, limit: 50 } }
  );
  return data.institutions;
}

export async function listAcademicProgrammeOfferings(
  institutionId: string,
  q: string
): Promise<AcademicProgrammeOfferingOption[]> {
  const { data } = await api.get<{ offerings: AcademicProgrammeOfferingOption[] }>(
    `/academic-catalogue/institutions/${encodeURIComponent(institutionId)}/programme-offerings`,
    { params: { q, limit: 50 } }
  );
  return data.offerings;
}

export async function listAcademicCourseUnits(
  institutionId: string,
  programmeOfferingId: string
): Promise<AcademicCatalogueCourseUnit[]> {
  const { data } = await api.get<{ courseUnits: AcademicCatalogueCourseUnit[] }>(
    `/academic-catalogue/institutions/${encodeURIComponent(institutionId)}/programme-offerings/${encodeURIComponent(programmeOfferingId)}/course-units`
  );
  return data.courseUnits;
}

export async function fetchAcademicProfile(): Promise<AcademicProfile> {
  const { data } = await api.get<{ profile: AcademicProfile }>('/academic-profile/me');
  return data.profile;
}

export async function lookupCourseCode(code: string): Promise<AcademicProfileDraft> {
  const { data } = await api.post<{ details: AcademicProfileDraft }>(
    '/academic-profile/course-code/lookup',
    { code }
  );
  return data.details;
}

export async function completeAcademicProfile(
  profile: AcademicProfileCompletionInput
): Promise<AcademicProfile> {
  const { data } = await api.post<{ profile: AcademicProfile }>(
    '/academic-profile/complete',
    profile
  );
  return data.profile;
}

export async function updateAcademicProfile(
  profile: AcademicProfileCompletionInput
): Promise<AcademicProfile> {
  const { data } = await api.patch<{ profile: AcademicProfile }>(
    '/academic-profile/me',
    profile
  );
  return data.profile;
}

export async function updateActiveUnit(unit: string): Promise<AcademicProfile> {
  const { data } = await api.patch<{ profile: AcademicProfile }>(
    '/academic-profile/active-unit',
    { unit }
  );
  return data.profile;
}

export async function searchAcademicInstitutions(
  countryCode: string,
  category: string,
  q: string
): Promise<{ institutions: AcademicInstitutionOption[]; suggestionsAvailable: boolean }> {
  const { data } = await api.get<{
    institutions: AcademicInstitutionOption[];
    suggestionsAvailable: boolean;
  }>('/academic-catalogue/institution-suggestions', {
    params: { countryCode, category, q, limit: 10 },
  });
  return data;
}

export async function searchAcademicProgrammes(
  q: string
): Promise<AcademicProgrammeSearchOption[]> {
  const { data } = await api.get<{ programmes: AcademicProgrammeSearchOption[] }>(
    '/academic-catalogue/programme-search',
    { params: { q, limit: 15 } }
  );
  return data.programmes;
}
