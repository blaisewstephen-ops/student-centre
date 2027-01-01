// Groups a student's units by period (year of study + semester) so Home can browse earlier semesters.

export interface PeriodUnitLists {
  mainUnits?: string[] | null;
  commonUnits?: string[] | null;
  otherUnits?: string[] | null;
}

export interface PeriodArchiveLike extends PeriodUnitLists {
  periodKey?: string;
  academicYear?: string;
  yearOfStudy?: string;
  semester?: number;
}

export interface PeriodProfileLike extends PeriodUnitLists {
  yearOfStudy?: string;
  academicHistory?: PeriodArchiveLike[] | null;
}

export interface UnitPeriod {
  key: string;
  yearLabel: string;
  semester: number | null;
  units: string[];
  isCurrent: boolean;
}

export interface YearGroup {
  yearLabel: string;
  periods: UnitPeriod[];
}

const CURRENT_KEY = 'current';

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function flattenUnits(lists: PeriodUnitLists | null | undefined): string[] {
  if (!lists) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const unit of [
    ...(lists.mainUnits || []),
    ...(lists.commonUnits || []),
    ...(lists.otherUnits || []),
  ]) {
    const name = clean(unit);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

// Newest first: the current semester (when it has units), then history from newest to oldest.
export function buildUnitPeriods(
  profile: PeriodProfileLike,
  currentSemester: number | null,
): UnitPeriod[] {
  const periods: UnitPeriod[] = [];

  const currentUnits = flattenUnits(profile);
  if (currentUnits.length > 0) {
    periods.push({
      key: CURRENT_KEY,
      yearLabel: clean(profile.yearOfStudy) || 'Current year',
      semester: currentSemester,
      units: currentUnits,
      isCurrent: true,
    });
  }

  const history = [...(profile.academicHistory || [])].reverse();
  history.forEach((entry, index) => {
    const units = flattenUnits(entry);
    if (units.length === 0) return;
    const year = clean(entry.yearOfStudy);
    const academicYear = clean(entry.academicYear);
    periods.push({
      key: clean(entry.periodKey) || `history-${index}`,
      yearLabel: year || (academicYear ? `Academic year ${academicYear}` : 'Earlier year'),
      semester: typeof entry.semester === 'number' ? entry.semester : null,
      units,
      isCurrent: false,
    });
  });

  return periods;
}

// Years in the order they first appear (newest first); semesters inside a year in ascending order.
export function groupPeriodsByYear(periods: UnitPeriod[]): YearGroup[] {
  const groups: YearGroup[] = [];
  for (const period of periods) {
    const label = period.yearLabel.toLocaleLowerCase();
    let group = groups.find((item) => item.yearLabel.toLocaleLowerCase() === label);
    if (!group) {
      group = { yearLabel: period.yearLabel, periods: [] };
      groups.push(group);
    }
    group.periods.push(period);
  }
  for (const group of groups) {
    group.periods.sort((a, b) => {
      if (a.semester === null && b.semester === null) return 0;
      if (a.semester === null) return 1;
      if (b.semester === null) return -1;
      return a.semester - b.semester;
    });
  }
  return groups;
}

export function semesterLabel(period: UnitPeriod): string {
  const base = period.semester === null
    ? (period.isCurrent ? 'Current semester' : 'Earlier semester')
    : `Semester ${period.semester}`;
  return period.isCurrent && period.semester !== null ? `${base} (current)` : base;
}

// Picks the period to show and the unit to open. The saved unit wins when the student still has it.
export function resolveActiveUnit(
  periods: UnitPeriod[],
  activeUnit: string,
): { period: UnitPeriod | null; unit: string } {
  const wanted = clean(activeUnit).toLocaleLowerCase();
  if (wanted) {
    for (const period of periods) {
      const match = period.units.find((unit) => unit.toLocaleLowerCase() === wanted);
      if (match) return { period, unit: match };
    }
  }
  const first = periods[0] || null;
  return { period: first, unit: first ? first.units[0] || '' : '' };
}

// No units for the current semester, but units from an earlier one.
export function needsNewUnits(profile: PeriodProfileLike): boolean {
  return (
    flattenUnits(profile).length === 0 &&
    (profile.academicHistory || []).some((entry) => flattenUnits(entry).length > 0)
  );
}
