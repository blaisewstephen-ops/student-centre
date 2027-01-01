// Units a student can use: the ones for the current semester plus the ones kept in academic history.
// Archiving a semester moves its units into history, but the student keeps full access to them.

export interface UnitListLike {
  mainUnits?: readonly string[] | null;
  commonUnits?: readonly string[] | null;
  otherUnits?: readonly string[] | null;
}

export interface UnitProfile extends UnitListLike {
  academicHistory?: readonly UnitListLike[] | null;
}

function listOf(entry: UnitListLike | null | undefined): string[] {
  if (!entry) return [];
  return [
    ...(entry.mainUnits || []),
    ...(entry.commonUnits || []),
    ...(entry.otherUnits || []),
  ];
}

// Current units first, then history (so the current spelling wins), without case-insensitive duplicates.
export function accessibleUnits(profile: UnitProfile): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const all = [
    ...listOf(profile),
    ...(profile.academicHistory || []).flatMap((entry) => listOf(entry)),
  ];

  for (const unit of all) {
    if (typeof unit !== 'string') continue;
    const key = unit.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(unit);
  }

  return result;
}
