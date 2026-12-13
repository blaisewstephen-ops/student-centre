export type InstitutionCategory =
  | 'university'
  | 'college'
  | 'polytechnic'
  | 'national_polytechnic'
  | 'tvet'
  | 'vocational'
  | 'specialized'
  | 'other';

const INSTITUTION_CATEGORIES: InstitutionCategory[] = [
  'university',
  'college',
  'polytechnic',
  'national_polytechnic',
  'tvet',
  'vocational',
  'specialized',
  'other',
];

export type UnitCategory = 'mainUnits' | 'commonUnits' | 'otherUnits';

export interface AcademicUnitDetail {
  category: UnitCategory;
  unit: string;
  fullName?: string;
  code?: string;
}

export interface AcademicProfileInput {
  country: string;
  institution: string;
  institutionCategory?: InstitutionCategory;
  levelOfStudy: string;
  yearOfStudy: string;
  program: string;
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
  unitDetails?: AcademicUnitDetail[];
  subjectCombinations?: string[];
}

export type AcademicProfileValidation =
  | { valid: true; value: AcademicProfileInput; activeUnit: string }
  | { valid: false; error: string };

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength) return null;
  return cleaned;
}

function cleanUnits(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;

  const units: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const unit = cleanText(item, 60);
    if (!unit) return null;
    const key = unit.toLocaleLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    units.push(unit);
  }
  return units;
}

function cleanUnitDetails(
  value: unknown,
  unitsByCategory: Record<UnitCategory, string[]>
): AcademicUnitDetail[] | null {
  if (!Array.isArray(value) || value.length > 60) return null;

  const details: AcademicUnitDetail[] = [];
  const seen = new Set<string>();
  const categories: UnitCategory[] = ['mainUnits', 'commonUnits', 'otherUnits'];

  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const detail = item as Record<string, unknown>;

    if (
      typeof detail.category !== 'string' ||
      !categories.includes(detail.category as UnitCategory)
    ) return null;

    const category = detail.category as UnitCategory;
    const unit = cleanText(detail.unit, 60);
    if (!unit || !unitsByCategory[category].includes(unit)) return null;

    const key = `${category}:${unit.toLocaleLowerCase()}`;
    if (seen.has(key)) return null;
    seen.add(key);

    const hasFullName = Object.prototype.hasOwnProperty.call(detail, 'fullName');
    const hasCode = Object.prototype.hasOwnProperty.call(detail, 'code');
    const fullName = hasFullName ? cleanText(detail.fullName, 120) : undefined;
    const code = hasCode ? cleanText(detail.code, 40) : undefined;

    if ((hasFullName && !fullName) || (hasCode && !code)) return null;
    if (!fullName && !code) return null;

    details.push({
      category,
      unit,
      ...(fullName ? { fullName } : {}),
      ...(code ? { code } : {}),
    });
  }

  return details;
}

export function validateAcademicProfileInput(input: unknown): AcademicProfileValidation {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { valid: false, error: 'Academic details are required.' };
  }

  const record = input as Record<string, unknown>;
  const country = cleanText(record.country, 80);
  const institution = cleanText(record.institution, 120);
  const institutionCategory =
    record.institutionCategory === undefined
      ? undefined
      : INSTITUTION_CATEGORIES.includes(record.institutionCategory as InstitutionCategory)
        ? (record.institutionCategory as InstitutionCategory)
        : null;
  const levelOfStudy = cleanText(record.levelOfStudy, 40);
  const yearOfStudy = cleanText(record.yearOfStudy, 30);
  const program = cleanText(record.program, 120);
  const mainUnits = cleanUnits(record.mainUnits);
  const commonUnits = cleanUnits(record.commonUnits);
  const otherUnits = record.otherUnits === undefined ? [] : cleanUnits(record.otherUnits);
  const hasUnitDetails = Object.prototype.hasOwnProperty.call(record, 'unitDetails');
  const unitDetails = hasUnitDetails
    ? cleanUnitDetails(record.unitDetails, {
        mainUnits: mainUnits || [],
        commonUnits: commonUnits || [],
        otherUnits: otherUnits || [],
      })
    : undefined;
  const hasSubjectCombinations = Object.prototype.hasOwnProperty.call(record, 'subjectCombinations');
  const subjectCombinations = hasSubjectCombinations
    ? cleanUnits(record.subjectCombinations)
    : undefined;

  if (institutionCategory === null) {
    return { valid: false, error: 'Select a valid institution category.' };
  }

  if (hasSubjectCombinations && !/\beducation(al)?\b/i.test(program || '')) {
    return { valid: false, error: 'Subject combinations are only available for Education programmes.' };
  }

  if (hasSubjectCombinations && !subjectCombinations) {
    return { valid: false, error: 'Subject combinations must contain at most 20 valid entries.' };
  }

  if (!country || !institution || !levelOfStudy || !yearOfStudy || !program) {
    return { valid: false, error: 'Complete all academic details before continuing.' };
  }

  if (!mainUnits || !commonUnits || !otherUnits) {
    return { valid: false, error: 'Each unit list must contain at most 20 valid units.' };
  }

  if (hasUnitDetails && !unitDetails) {
    return {
      valid: false,
      error: 'Course unit details must refer to an existing unit and contain a valid name or code.',
    };
  }

  if (mainUnits.length + commonUnits.length + otherUnits.length === 0) {
    return { valid: false, error: 'Add at least one course unit.' };
  }

  const allUnits = [...mainUnits, ...commonUnits, ...otherUnits];
  const uniqueUnits = new Set(allUnits.map((unit) => unit.toLocaleLowerCase()));
  if (uniqueUnits.size !== allUnits.length) {
    return { valid: false, error: 'A course unit cannot appear in both lists.' };
  }

  return {
    valid: true,
    value: {
      country,
      institution,
      ...(institutionCategory ? { institutionCategory } : {}),
      levelOfStudy,
      yearOfStudy,
      program,
      mainUnits,
      commonUnits,
      otherUnits,
      ...(unitDetails ? { unitDetails } : {}),
      ...(subjectCombinations ? { subjectCombinations } : {}),
    },
    activeUnit: mainUnits[0] || commonUnits[0] || otherUnits[0],
  };
}
