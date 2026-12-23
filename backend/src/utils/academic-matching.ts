/**
 * Pure name-matching helpers for the academic catalogue.
 * No database or framework imports, so they are trivially unit-testable.
 */

const STOPWORDS = new Set(['the', 'of', 'and', 'for', 'in', 'at', 'a', 'an']);

const SYNONYMS: Record<string, string> = {
  univ: 'university',
  uni: 'university',
  inst: 'institute',
  coll: 'college',
  polytechnique: 'polytechnic',
};

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export function foldText(value: string): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokens(value: string, dropStopwords = true): string[] {
  const out: string[] = [];
  for (const raw of foldText(value).split(' ')) {
    if (!raw) continue;
    const word = SYNONYMS[raw] || raw;
    if (dropStopwords && STOPWORDS.has(word)) continue;
    out.push(word);
  }
  return out;
}

function bigrams(value: string): Map<string, number> {
  const text = ` ${value} `;
  const map = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i += 1) {
    const g = text.slice(i, i + 2);
    map.set(g, (map.get(g) || 0) + 1);
  }
  return map;
}

/** Sørensen–Dice similarity on character bigrams, 0..1. */
export function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let total = 0;
  ga.forEach((count, g) => {
    total += count;
    overlap += Math.min(count, gb.get(g) || 0);
  });
  gb.forEach((count) => {
    total += count;
  });
  return total === 0 ? 0 : (2 * overlap) / total;
}

/** Share of query tokens that are a prefix of some candidate token. */
function prefixCoverage(query: string[], candidate: string[]): number {
  if (!query.length || !candidate.length) return 0;
  const used = new Set<number>();
  let hits = 0;
  for (const q of query) {
    const idx = candidate.findIndex((c, i) => !used.has(i) && c.startsWith(q));
    if (idx >= 0) {
      used.add(idx);
      hits += 1;
    }
  }
  return hits / query.length;
}

/* ------------------------------------------------------------------ */
/* Institutions                                                        */
/* ------------------------------------------------------------------ */

/** Display-independent normal form stored on the institution record. */
export function normalizeInstitutionName(name: string): string {
  return foldText(name);
}

/**
 * Identity key: order- and stopword-insensitive, so
 * "The University of Nairobi", "Nairobi University" and "university nairobi"
 * share one key. Similar-but-different names never share a key.
 */
export function institutionIdentityKey(name: string): string {
  return Array.from(new Set(tokens(name))).sort().join(' ');
}

export interface InstitutionMatch {
  score: number;
  exact: boolean;
}

export function scoreInstitutionMatch(
  query: string,
  names: string[]
): InstitutionMatch {
  const qTokens = Array.from(new Set(tokens(query)));
  const qKey = [...qTokens].sort().join(' ');
  if (!qKey) return { score: 0, exact: false };

  let best = 0;
  let exact = false;

  for (const name of names) {
    const cTokens = Array.from(new Set(tokens(name)));
    const cKey = [...cTokens].sort().join(' ');
    if (!cKey) continue;

    if (cKey === qKey) {
      return { score: 1, exact: true };
    }

    let score = 0;
    const coverage = prefixCoverage(qTokens, cTokens);
    if (coverage === 1) {
      // Every query word starts a candidate word: a genuine partial match.
      score = 0.7 + 0.25 * (qTokens.length / Math.max(cTokens.length, 1));
    } else {
      const dice = diceSimilarity(qKey, cKey);
      if (dice >= 0.6) score = dice * 0.7;
    }
    if (score > best) best = score;
  }

  return { score: Math.min(best, 0.99), exact };
}

/* ------------------------------------------------------------------ */
/* Programmes                                                          */
/* ------------------------------------------------------------------ */

const QUALIFICATION_PATTERNS: RegExp[] = [
  // "bachelor of science in computer science" -> "computer science"
  /^(?:bachelors?|masters?|doctor|doctorate|postgraduate|undergraduate)(?: degree)? (?:of|in) [a-z]+ in /,
  // "bachelor of education" -> "education"
  /^(?:bachelors?|masters?|doctor|doctorate)(?: degree)? (?:of|in) /,
  /^(?:post ?graduate )?(?:diploma|certificate|higher national diploma|hnd) (?:of|in) /,
  /^(?:bsc|ba|bcom|beng|bed|btech|llb|mbchb|msc|ma|meng|mphil|phd|dip|cert) (?:in |of )?/,
];

/** Strip a leading qualification phrase; the programme's subject remains. */
export function stripQualification(name: string): string {
  let text = foldText(name);
  for (const pattern of QUALIFICATION_PATTERNS) {
    const next = text.replace(pattern, '');
    if (next !== text && next.length > 0) {
      text = next;
      break;
    }
  }
  return text;
}

export function normalizeProgrammeName(name: string): string {
  return foldText(name);
}

/** De-duplication key: subject words only, order-insensitive. */
export function programmeIdentityKey(name: string): string {
  return Array.from(new Set(tokens(stripQualification(name)))).sort().join(' ');
}

export function scoreProgrammeMatch(query: string, title: string): number {
  const qFull = foldText(query);
  const tFull = foldText(title);
  if (!qFull || !tFull) return 0;
  if (qFull === tFull) return 1;

  const qSubject = tokens(stripQualification(query));
  const tSubject = tokens(stripQualification(title));
  const qKey = Array.from(new Set(qSubject)).sort().join(' ');
  const tKey = Array.from(new Set(tSubject)).sort().join(' ');
  if (!qKey || !tKey) return 0;

  if (qKey === tKey) return 0.95;

  let score = 0;
  const coverage = prefixCoverage(Array.from(new Set(qSubject)), Array.from(new Set(tSubject)));
  if (coverage === 1) {
    score = 0.7 + 0.2 * (qSubject.length / Math.max(tSubject.length, 1));
  } else {
    const dice = diceSimilarity(qKey, tKey);
    if (dice >= 0.55) score = dice * 0.65;
  }
  if (tFull.includes(qFull)) score = Math.max(score, 0.85);
  return Math.min(score, 0.94);
}

export interface Ranked<T> {
  item: T;
  score: number;
}

/**
 * Rank, drop non-matches, collapse duplicates sharing an identity key
 * (best score wins, then shorter name, then id), and apply the limit.
 */
export function rankAndDedupe<T>(
  entries: Array<{ item: T; score: number; key: string; label: string; id: string }>,
  limit: number,
  minScore = 0.45
): Ranked<T>[] {
  const sorted = entries
    .filter((entry) => entry.score >= minScore)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.label.length - b.label.length ||
        a.label.localeCompare(b.label) ||
        a.id.localeCompare(b.id)
    );
  const seen = new Set<string>();
  const out: Ranked<T>[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    out.push({ item: entry.item, score: entry.score });
    if (out.length >= limit) break;
  }
  return out;
}

/** Suggestions are shown only once this many distinct students submitted. */
export const INSTITUTION_SUGGESTION_THRESHOLD = 10;

export function institutionSuggestionsUnlocked(submissionCount: number): boolean {
  return submissionCount >= INSTITUTION_SUGGESTION_THRESHOLD;
}
