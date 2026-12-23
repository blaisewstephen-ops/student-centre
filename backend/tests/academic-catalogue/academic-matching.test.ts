import test from 'node:test';
import assert from 'node:assert/strict';
import {
  institutionIdentityKey,
  scoreInstitutionMatch,
  institutionSuggestionsUnlocked,
  INSTITUTION_SUGGESTION_THRESHOLD,
  stripQualification,
  programmeIdentityKey,
  scoreProgrammeMatch,
  rankAndDedupe,
} from '../../src/utils/academic-matching';

test('institution identity ignores case, punctuation, "the" and word order', () => {
  const key = institutionIdentityKey('University of Nairobi');
  assert.equal(institutionIdentityKey('  THE UNIVERSITY OF   NAIROBI '), key);
  assert.equal(institutionIdentityKey('Nairobi University'), key);
  assert.equal(institutionIdentityKey('Univ. of Nairobi'), key);
  assert.equal(institutionIdentityKey('Nairobi, University.'), key);
});

test('similar but different institutions never share an identity key', () => {
  assert.notEqual(
    institutionIdentityKey('Kenyatta University'),
    institutionIdentityKey('Kenya Methodist University')
  );
  assert.notEqual(
    institutionIdentityKey('University of Nairobi'),
    institutionIdentityKey('University of Narok')
  );
});

test('institution matching: exact, partial, typo and non-match', () => {
  assert.equal(scoreInstitutionMatch('nairobi university', ['University of Nairobi']).exact, true);
  const partial = scoreInstitutionMatch('kaimo', ['Kaimosi Friends University']);
  assert.ok(partial.score >= 0.7 && !partial.exact);
  const typo = scoreInstitutionMatch('Kaimosi Frends Univesity', ['Kaimosi Friends University']);
  assert.ok(typo.score >= 0.45, `typo score ${typo.score}`);
  assert.ok(scoreInstitutionMatch('Moi University', ['Kaimosi Friends University']).score < 0.45);
});

test('aliases are matched too', () => {
  const m = scoreInstitutionMatch('UoN', ['University of Nairobi', 'UoN']);
  assert.equal(m.exact, true);
});

test('suggestion threshold unlocks at 10 distinct students', () => {
  assert.equal(INSTITUTION_SUGGESTION_THRESHOLD, 10);
  assert.equal(institutionSuggestionsUnlocked(0), false);
  assert.equal(institutionSuggestionsUnlocked(9), false);
  assert.equal(institutionSuggestionsUnlocked(10), true);
  assert.equal(institutionSuggestionsUnlocked(250), true);
});

test('qualification prefixes are stripped from programme names', () => {
  assert.equal(stripQualification('Bachelor of Science in Computer Science'), 'computer science');
  assert.equal(stripQualification('Bachelor of Education'), 'education');
  assert.equal(stripQualification('BSc. Computer Science'), 'computer science');
  assert.equal(stripQualification('Diploma in Information Technology'), 'information technology');
  assert.equal(stripQualification('Computer Science'), 'computer science');
});

test('programme matching: full, partial, casing, order, prefix', () => {
  assert.ok(scoreProgrammeMatch('computer science', 'Computer Science') >= 0.95);
  assert.ok(scoreProgrammeMatch('COMPUTER   SCIENCE', 'Computer Science') >= 0.95);
  assert.ok(scoreProgrammeMatch('science computer', 'Computer Science') >= 0.9);
  assert.ok(scoreProgrammeMatch('comp sci', 'Computer Science') >= 0.7);
  assert.ok(
    scoreProgrammeMatch('Bachelor of Science in Computer Science', 'Computer Science') >= 0.9
  );
  assert.ok(scoreProgrammeMatch('nursing', 'Computer Science') < 0.45);
});

test('ranking is by relevance and duplicates collapse', () => {
  const titles = [
    { id: '1', t: 'Computer Science and Engineering' },
    { id: '2', t: 'Computer Science' },
    { id: '3', t: 'BSc Computer Science' },
    { id: '4', t: 'Nursing' },
  ];
  const ranked = rankAndDedupe(
    titles.map((x) => ({
      item: x,
      score: scoreProgrammeMatch('computer science', x.t),
      key: programmeIdentityKey(x.t),
      label: x.t,
      id: x.id,
    })),
    10
  );
  assert.deepEqual(ranked.map((r) => r.item.id), ['2', '1']);
});

test('limit is applied after ranking', () => {
  const entries = ['a b', 'a c', 'a d'].map((t, i) => ({
    item: i,
    score: 0.9 - i * 0.1,
    key: t,
    label: t,
    id: String(i),
  }));
  assert.equal(rankAndDedupe(entries, 2).length, 2);
});
