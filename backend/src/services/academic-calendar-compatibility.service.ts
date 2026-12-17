export interface AcademicCompatibilityProfile {
  institutionId?: unknown;
  country?: unknown;
  institution?: unknown;
  semestersPerYear?: unknown;
  courseDurationYears?: unknown;
  courseDurationMonths?: unknown;
}

function normalizeIdentity(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
}

function hasCanonicalId(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function sameDuration(a: AcademicCompatibilityProfile, b: AcademicCompatibilityProfile): boolean {
  const valid = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;

  if (
    !valid(a.courseDurationYears) ||
    !valid(a.courseDurationMonths) ||
    !valid(b.courseDurationYears) ||
    !valid(b.courseDurationMonths) ||
    a.courseDurationMonths >= 12 ||
    b.courseDurationMonths >= 12
  ) {
    return false;
  }

  return (
    a.courseDurationYears * 12 + a.courseDurationMonths ===
    b.courseDurationYears * 12 + b.courseDurationMonths
  );
}

export function areAcademicallyCompatible(
  a: AcademicCompatibilityProfile,
  b: AcademicCompatibilityProfile,
): boolean {
  const aHasId = hasCanonicalId(a.institutionId);
  const bHasId = hasCanonicalId(b.institutionId);

  let sameInstitution = false;

  if (aHasId && bHasId) {
    sameInstitution = String(a.institutionId) === String(b.institutionId);
  } else if (!aHasId && !bHasId) {
    const aCountry = normalizeIdentity(a.country);
    const bCountry = normalizeIdentity(b.country);
    const aInstitution = normalizeIdentity(a.institution);
    const bInstitution = normalizeIdentity(b.institution);

    sameInstitution =
      !!aCountry &&
      !!bCountry &&
      !!aInstitution &&
      !!bInstitution &&
      aCountry === bCountry &&
      aInstitution === bInstitution;
  }

  return (
    sameInstitution &&
    Number.isInteger(a.semestersPerYear) &&
    a.semestersPerYear === b.semestersPerYear &&
    sameDuration(a, b)
  );
}

function parseAcademicYear(value: string): [number, number] | null {
  const match = /^(\d{4})\/(\d{4})$/.exec(value);
  if (!match) return null;

  const first = Number(match[1]);
  const second = Number(match[2]);

  return second === first + 1 ? [first, second] : null;
}

function isRealDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Maps a donor's date into the recipient's corresponding academic-year
 * calendar year. Returns null for invalid dates or dates outside the
 * donor's two calendar-year academic cycle.
 */
export function mapAcademicDateToRecipientYear(
  donorDate: string,
  donorAcademicYear: string,
  recipientAcademicYear: string,
): string | null {
  if (!isRealDateKey(donorDate)) return null;

  const donorYears = parseAcademicYear(donorAcademicYear);
  const recipientYears = parseAcademicYear(recipientAcademicYear);

  if (!donorYears || !recipientYears) return null;

  const donorDateYear = Number(donorDate.slice(0, 4));
  let recipientDateYear: number;

  if (donorDateYear === donorYears[0]) {
    recipientDateYear = recipientYears[0];
  } else if (donorDateYear === donorYears[1]) {
    recipientDateYear = recipientYears[1];
  } else {
    return null;
  }

  const mappedDate =
    `${recipientDateYear}${donorDate.slice(4)}`;

  return isRealDateKey(mappedDate) ? mappedDate : null;
}
