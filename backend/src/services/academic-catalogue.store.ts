import { Types } from 'mongoose';
import { AcademicInstitution } from '../models/AcademicInstitution';
import { AcademicInstitutionSubmission } from '../models/AcademicInstitutionSubmission';
import { AcademicProgramme } from '../models/AcademicProgramme';
import { AcademicProgrammeOffering } from '../models/AcademicProgrammeOffering';
import { AcademicProfile } from '../models/AcademicProfile';
import { recordSubmissions } from './academic-catalogue-submissions.service';
import type {
  CatalogueStore,
  InstitutionRow,
  ProgrammeRow,
} from './academic-catalogue-submissions.service';

const isDuplicateKey = (error: unknown) => (error as { code?: number })?.code === 11000;
const isObjectId = (value: string) => /^[a-fA-F0-9]{24}$/.test(value);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function toInstitutionRow(doc: any): InstitutionRow {
  return {
    id: String(doc._id),
    name: doc.name,
    aliases: doc.aliases || [],
    countryCode: doc.countryCode,
    institutionCategory: doc.institutionCategory || '',
    institutionType: doc.institutionType,
    identityKey: doc.identityKey,
    status: doc.status,
    submissionCount: doc.submissionCount || 0,
    source: doc.source === 'student_submission' ? 'student_submission' : 'catalogue',
  };
}

function toProgrammeRow(doc: any): ProgrammeRow {
  return {
    id: String(doc._id),
    name: doc.canonicalName,
    otherNames: [],
    identityKey: doc.identityKey,
    source: doc.source === 'student_submission' ? 'student_submission' : 'catalogue',
    verified: doc.fieldMappingStatus === 'verified',
  };
}

export const mongoCatalogueStore: CatalogueStore = {
  async upsertInstitution(key, data) {
    const filter = {
      countryCode: key.countryCode,
      institutionCategory: key.category,
      identityKey: key.identityKey,
    };
    let doc: any;
    try {
      doc = await AcademicInstitution.findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            name: data.name,
            normalizedName: data.normalizedName,
            institutionType: data.institutionType,
            aliases: [],
            status: 'active',
            source: 'student_submission',
            submissionCount: 0,
          },
        },
        { upsert: true, new: true }
      ).lean();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Lost a race with a concurrent insert: the winner's record is the one.
      doc = await AcademicInstitution.findOne(filter).lean();
    }
    return toInstitutionRow(doc);
  },

  async addInstitutionAlias(id, alias) {
    await AcademicInstitution.updateOne(
      { _id: id, 'aliases.19': { $exists: false } },
      { $addToSet: { aliases: alias } }
    );
  },

  async countStudentOnce(institutionId, userId) {
    try {
      const result = await AcademicInstitutionSubmission.updateOne(
        { institutionId, user: userId },
        { $setOnInsert: { createdAt: new Date() } },
        { upsert: true }
      );
      if (result.upsertedCount === 1) {
        await AcademicInstitution.updateOne({ _id: institutionId }, { $inc: { submissionCount: 1 } });
        return true;
      }
      return false;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  },

  async getInstitution(id) {
    if (!isObjectId(id)) return null;
    const doc = await AcademicInstitution.findById(id).lean();
    return doc ? toInstitutionRow(doc) : null;
  },

  async listSuggestableInstitutions(countryCode, category, threshold, limit) {
    const docs = await AcademicInstitution.find({
      countryCode,
      institutionCategory: category,
      status: 'active',
      $or: [
        { source: 'catalogue' },
        { source: { $exists: false } },
        { submissionCount: { $gte: threshold } },
      ],
    })
      .select('name aliases countryCode institutionCategory institutionType identityKey status submissionCount source')
      .limit(limit)
      .lean();
    return docs.map(toInstitutionRow);
  },

  async upsertProgramme(identityKey, data) {
    const existing = await AcademicProgramme.findOne({ identityKey, status: 'active' }).lean();
    if (existing) return toProgrammeRow(existing);

    const filter = { identityKey, source: 'student_submission' as const };
    let doc: any;
    try {
      doc = await AcademicProgramme.findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            canonicalName: data.name,
            normalizedName: data.normalizedName,
            status: 'active',
            fieldMappingStatus: 'unverified',
            secondaryFieldIds: [],
            fieldMappingEvidence: [],
          },
        },
        { upsert: true, new: true }
      ).lean();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      doc = await AcademicProgramme.findOne(filter).lean();
    }
    return toProgrammeRow(doc);
  },

  async getProgramme(id) {
    if (!isObjectId(id)) return null;
    const doc = await AcademicProgramme.findOne({ _id: id, status: 'active' }).lean();
    return doc ? toProgrammeRow(doc) : null;
  },

  async searchProgrammeCandidates(prefixes, identityKey, limit) {
    const patterns = prefixes
      .filter(Boolean)
      .slice(0, 6)
      .map((p) => new RegExp(`(^|\\s)${escapeRegex(p)}`));
    if (!patterns.length) return [];

    const select = 'canonicalName identityKey source fieldMappingStatus';
    const programmes: any[] = await AcademicProgramme.find({
      status: 'active',
      $or: [{ identityKey }, ...patterns.map((p) => ({ normalizedName: p }))],
    })
      .select(select)
      .limit(limit)
      .lean();

    const offerings: any[] = await AcademicProgrammeOffering.find({
      status: 'active',
      $or: patterns.map((p) => ({ normalizedLocalTitle: p })),
    })
      .select('programmeId localTitle')
      .limit(limit)
      .lean();

    const rows = new Map<string, ProgrammeRow>();
    for (const doc of programmes) rows.set(String(doc._id), toProgrammeRow(doc));

    const missing = new Set<string>();
    for (const offering of offerings) {
      const pid = String(offering.programmeId);
      if (!rows.has(pid)) missing.add(pid);
    }
    if (missing.size) {
      const extra: any[] = await AcademicProgramme.find({
        _id: { $in: Array.from(missing) },
        status: 'active',
      })
        .select(select)
        .lean();
      for (const doc of extra) rows.set(String(doc._id), toProgrammeRow(doc));
    }
    for (const offering of offerings) {
      const row = rows.get(String(offering.programmeId));
      if (row && !row.otherNames.includes(offering.localTitle)) row.otherNames.push(offering.localTitle);
    }
    return Array.from(rows.values());
  },
};

/**
 * Called after a profile is saved. Never throws: a catalogue problem must not
 * fail a student's onboarding. Links are only touched when the client sent
 * the catalogue*Id keys (null = explicitly not selected).
 */
export async function recordAcademicSubmissionsSafe(
  userId: string,
  body: any,
  value: { institution: string; program: string; institutionCategory?: string }
): Promise<void> {
  try {
    const has = (key: string) => !!body && Object.prototype.hasOwnProperty.call(body, key);
    const idOrUndefined = (v: unknown) => (typeof v === 'string' && isObjectId(v) ? v : undefined);

    const result = await recordSubmissions(mongoCatalogueStore, {
      userId,
      countryCode: typeof body?.countryCode === 'string' ? body.countryCode : undefined,
      category: value.institutionCategory,
      institution: value.institution,
      program: value.program,
      selectedInstitutionId: idOrUndefined(body?.catalogueInstitutionId),
      selectedProgrammeId: idOrUndefined(body?.catalogueProgrammeId),
    });

    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (has('catalogueInstitutionId')) {
      if (result.linkedInstitutionId) set.catalogueInstitutionId = new Types.ObjectId(result.linkedInstitutionId);
      else unset.catalogueInstitutionId = '';
    }
    if (has('catalogueProgrammeId')) {
      if (result.linkedProgrammeId) set.catalogueProgrammeId = new Types.ObjectId(result.linkedProgrammeId);
      else unset.catalogueProgrammeId = '';
    }
    const update: Record<string, unknown> = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    if (Object.keys(update).length) await AcademicProfile.updateOne({ user: userId }, update);
  } catch (error) {
    console.error('[AcademicCatalogue] Submission recording failed:', error);
  }
}
