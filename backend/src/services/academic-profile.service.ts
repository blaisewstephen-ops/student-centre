import { randomBytes } from 'crypto';
import { Types } from 'mongoose';
import { AcademicProfile, IAcademicProfile, IAcademicPeriodArchive } from '../models/AcademicProfile';
import { AcademicInstitution } from '../models/AcademicInstitution';
import { AcademicProgrammeOffering } from '../models/AcademicProgrammeOffering';
import { AcademicProgramme } from '../models/AcademicProgramme';
import { AcademicField } from '../models/AcademicField';
import { User } from '../models/User';
import { AcademicProfileInput } from '../utils/academic-profile';

export interface AcademicProfileDto extends AcademicProfileInput {
  id: string;
  activeUnit: string;
  shareCode: string;
  academicHistory?: IAcademicPeriodArchive[];
}

export interface AcademicCatalogueSelection {
  institutionId?: unknown;
  programmeOfferingId?: unknown;
}

export class AcademicCatalogueSelectionError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'AcademicCatalogueSelectionError';
  }
}

interface InstitutionRecord {
  countryCode: string;
  status: string;
}

interface OfferingRecord {
  institutionId: Types.ObjectId;
  programmeId: Types.ObjectId;
  qualification: { countryCode: string };
  programmeMapping: { status: string };
  status: string;
}

interface ProgrammeRecord {
  status: string;
  fieldMappingStatus: string;
  primaryFieldId?: Types.ObjectId;
}

interface FieldRecord {
  status: string;
}

export interface AcademicCatalogueRepository {
  findInstitutionById(id: Types.ObjectId): Promise<InstitutionRecord | null>;
  findOfferingById(id: Types.ObjectId): Promise<OfferingRecord | null>;
  findProgrammeById(id: Types.ObjectId): Promise<ProgrammeRecord | null>;
  findFieldById(id: Types.ObjectId): Promise<FieldRecord | null>;
}

const catalogueRepository: AcademicCatalogueRepository = {
  async findInstitutionById(id) {
    return await AcademicInstitution.findById(id);
  },
  async findOfferingById(id) {
    return await AcademicProgrammeOffering.findById(id);
  },
  async findProgrammeById(id) {
    return await AcademicProgramme.findById(id);
  },
  async findFieldById(id) {
    return await AcademicField.findById(id);
  },
};

function invalidSelection(): AcademicCatalogueSelectionError {
  return new AcademicCatalogueSelectionError(
    'ACADEMIC_CATALOGUE_SELECTION_INVALID',
    422,
    'The selected academic catalogue entry is unavailable or has not been verified.'
  );
}

function parseCatalogueId(value: unknown): Types.ObjectId {
  if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) {
    throw new AcademicCatalogueSelectionError(
      'ACADEMIC_CATALOGUE_SELECTION_INVALID',
      400,
      'Select a valid institution and programme.'
    );
  }

  return new Types.ObjectId(value);
}

export async function validateAcademicCatalogueSelection(
  selection: AcademicCatalogueSelection | undefined,
  repository: AcademicCatalogueRepository = catalogueRepository
): Promise<{
  institutionId: Types.ObjectId;
  programmeOfferingId: Types.ObjectId;
} | undefined> {
  if (!selection) return undefined;

  const hasInstitution = selection.institutionId !== undefined;
  const hasOffering = selection.programmeOfferingId !== undefined;

  if (!hasInstitution && !hasOffering) return undefined;

  if (!hasInstitution || !hasOffering) {
    throw new AcademicCatalogueSelectionError(
      'ACADEMIC_CATALOGUE_SELECTION_REQUIRED',
      400,
      'Both institution and programme selection are required.'
    );
  }

  const institutionId = parseCatalogueId(selection.institutionId);
  const programmeOfferingId = parseCatalogueId(selection.programmeOfferingId);

  const institution = await repository.findInstitutionById(institutionId);
  if (!institution || institution.status !== 'active') {
    throw invalidSelection();
  }

  const offering = await repository.findOfferingById(programmeOfferingId);
  if (
    !offering ||
    offering.status !== 'active' ||
    offering.institutionId.toString() !== institutionId.toString() ||
    offering.qualification.countryCode !== institution.countryCode ||
    offering.programmeMapping.status !== 'verified'
  ) {
    throw invalidSelection();
  }

  const programme = await repository.findProgrammeById(offering.programmeId);
  if (
    !programme ||
    programme.status !== 'active' ||
    programme.fieldMappingStatus !== 'verified' ||
    !programme.primaryFieldId
  ) {
    throw invalidSelection();
  }

  const field = await repository.findFieldById(programme.primaryFieldId);
  if (!field || field.status !== 'active') {
    throw invalidSelection();
  }

  return { institutionId, programmeOfferingId };
}

function createShareCode(): string {
  return randomBytes(8).toString('hex').toUpperCase();
}

export function toAcademicProfileDto(profile: IAcademicProfile): AcademicProfileDto {
  return {
    id: profile._id.toString(),
    country: profile.country,
    institution: profile.institution,
    ...(profile.institutionCategory ? { institutionCategory: profile.institutionCategory } : {}),
    levelOfStudy: profile.levelOfStudy,
    yearOfStudy: profile.yearOfStudy,
    program: profile.program,
    mainUnits: [...profile.mainUnits],
    commonUnits: [...profile.commonUnits],
    otherUnits: [...(profile.otherUnits || [])],
    ...(profile.unitDetails
      ? {
          unitDetails: profile.unitDetails.map((detail) => ({
            category: detail.category,
            unit: detail.unit,
            ...(detail.fullName ? { fullName: detail.fullName } : {}),
            ...(detail.code ? { code: detail.code } : {}),
          })),
        }
      : {}),
    ...(profile.subjectCombinations ? { subjectCombinations: [...profile.subjectCombinations] } : {}),
    activeUnit: profile.activeUnit,
    shareCode: profile.shareCode,
    academicHistory: (profile.academicHistory || []).map((entry) => ({
      periodKey: entry.periodKey,
      academicYear: entry.academicYear,
      yearOfStudy: entry.yearOfStudy,
      semester: entry.semester,
      archivedAt: entry.archivedAt,
      mainUnits: [...(entry.mainUnits || [])],
      commonUnits: [...(entry.commonUnits || [])],
      otherUnits: [...(entry.otherUnits || [])],
      unitDetails: (entry.unitDetails || []).map((detail) => ({
        category: detail.category,
        unit: detail.unit,
        ...(detail.fullName ? { fullName: detail.fullName } : {}),
        ...(detail.code ? { code: detail.code } : {}),
      })),
    })),
  };
}

export function toSharedAcademicDetails(profile: IAcademicProfile): AcademicProfileInput {
  return {
    country: profile.country,
    institution: profile.institution,
    ...(profile.institutionCategory ? { institutionCategory: profile.institutionCategory } : {}),
    levelOfStudy: profile.levelOfStudy,
    yearOfStudy: profile.yearOfStudy,
    program: profile.program,
    mainUnits: [...profile.mainUnits],
    commonUnits: [...profile.commonUnits],
    otherUnits: [...(profile.otherUnits || [])],
    ...(profile.unitDetails
      ? {
          unitDetails: profile.unitDetails.map((detail) => ({
            category: detail.category,
            unit: detail.unit,
            ...(detail.fullName ? { fullName: detail.fullName } : {}),
            ...(detail.code ? { code: detail.code } : {}),
          })),
        }
      : {}),
    ...(profile.subjectCombinations ? { subjectCombinations: [...profile.subjectCombinations] } : {}),
  };
}

function resolveSubjectCombinations(
  program: string,
  submitted?: string[],
  existing?: string[]
): string[] | undefined {
  if (!/\beducation(al)?\b/i.test(program)) return undefined;
  return submitted ?? existing;
}

export async function saveAcademicProfile(
  userId: string,
  input: AcademicProfileInput,
  activeUnit: string,
  catalogueSelection?: AcademicCatalogueSelection
): Promise<IAcademicProfile> {
  // Complete all catalogue checks before creating or modifying a profile.
  const catalogueRefs = await validateAcademicCatalogueSelection(catalogueSelection);

  const userObjectId = new Types.ObjectId(userId);
  let profile = await AcademicProfile.findOne({ user: userObjectId });

  if (!profile) {
    for (let attempt = 0; attempt < 3 && !profile; attempt += 1) {
      try {
        profile = await AcademicProfile.create({
          user: userObjectId,
          ...input,
          activeUnit,
          shareCode: createShareCode(),
          ...(catalogueRefs || {}),
        });
      } catch (error) {
        const isDuplicate =
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 11000;

        if (!isDuplicate) throw error;
        profile = await AcademicProfile.findOne({ user: userObjectId });
      }
    }
  }

  if (!profile) {
    throw new Error('ACADEMIC_PROFILE_CREATE_FAILED');
  }

  // When no catalogue selection is submitted, existing references are preserved.
  profile.set({
    ...input,
    subjectCombinations: resolveSubjectCombinations(
      input.program, input.subjectCombinations, profile.subjectCombinations
    ),
    activeUnit,
    ...(catalogueRefs || {}),
  });
  await profile.save();

  const userUpdate = await User.updateOne(
    { _id: userObjectId, isVerified: true },
    { $set: { onboardingComplete: true } }
  );
  if (userUpdate.matchedCount !== 1) {
    throw new Error('ACADEMIC_PROFILE_ACCOUNT_UPDATE_FAILED');
  }

  return profile;
}


export class AcademicProfileNotFoundError extends Error {
  constructor() {
    super('ACADEMIC_PROFILE_NOT_FOUND');
    this.name = 'AcademicProfileNotFoundError';
  }
}

type CatalogueReferenceDecision =
  | { action: 'preserve' }
  | { action: 'clear' }
  | {
      action: 'set';
      refs: {
        institutionId: Types.ObjectId;
        programmeOfferingId: Types.ObjectId;
      };
    };

function normalizeIdentityValue(value: string): string {
  return value.trim().toLowerCase();
}

export function decideCatalogueReferenceUpdate(
  existing: Pick<IAcademicProfile, 'country' | 'institution' | 'program'>,
  input: AcademicProfileInput,
  explicitlyClear: boolean,
  validatedRefs?: {
    institutionId: Types.ObjectId;
    programmeOfferingId: Types.ObjectId;
  }
): CatalogueReferenceDecision {
  if (validatedRefs) {
    return { action: 'set', refs: validatedRefs };
  }

  if (explicitlyClear) {
    return { action: 'clear' };
  }

  const identityUnchanged =
    normalizeIdentityValue(existing.country) === normalizeIdentityValue(input.country) &&
    normalizeIdentityValue(existing.institution) === normalizeIdentityValue(input.institution) &&
    normalizeIdentityValue(existing.program) === normalizeIdentityValue(input.program);

  return identityUnchanged
    ? { action: 'preserve' }
    : { action: 'clear' };
}

export async function updateAcademicProfile(
  userId: string,
  input: AcademicProfileInput,
  requestedActiveUnit: string,
  catalogueSelection?: AcademicCatalogueSelection,
  explicitlyClearCatalogueRefs = false
): Promise<IAcademicProfile> {
  const validatedRefs = await validateAcademicCatalogueSelection(catalogueSelection);

  const userObjectId = new Types.ObjectId(userId);
  const profile = await AcademicProfile.findOne({ user: userObjectId });

  if (!profile) {
    throw new AcademicProfileNotFoundError();
  }

  const decision = decideCatalogueReferenceUpdate(
    profile,
    input,
    explicitlyClearCatalogueRefs,
    validatedRefs
  );

  const allUnits = [
    ...input.mainUnits,
    ...input.commonUnits,
    ...input.otherUnits,
  ];

  const activeUnit = allUnits.includes(profile.activeUnit)
    ? profile.activeUnit
    : requestedActiveUnit;

  profile.set({
    ...input,
    subjectCombinations: resolveSubjectCombinations(
      input.program, input.subjectCombinations, profile.subjectCombinations
    ),
    activeUnit,
  });

  if (decision.action === 'set') {
    profile.set(decision.refs);
  } else if (decision.action === 'clear') {
    profile.set({
      institutionId: undefined,
      programmeOfferingId: undefined,
    });
  }

  await profile.save();
  return profile;
}
