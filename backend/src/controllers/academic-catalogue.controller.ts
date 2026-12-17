import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { AcademicInstitution } from '../models/AcademicInstitution';
import { AcademicProgrammeOffering } from '../models/AcademicProgrammeOffering';
import { AcademicCourseUnit } from '../models/AcademicCourseUnit';

interface InstitutionRecord {
  _id: { toString(): string };
  name: string;
  countryCode: string;
  institutionType: string;
}

interface FieldRecord {
  _id: { toString(): string };
  classification: string;
  classificationVersion: string;
  code: string;
  title: string;
  level: string;
}

interface ProgrammeRecord {
  _id: { toString(): string };
  canonicalName: string;
  primaryFieldId: FieldRecord | null;
}

interface CourseUnitRecord {
  _id: { toString(): string };
  localTitle: string;
  localCode?: string;
  yearOfStudy?: string;
  semester?: string;
  academicYear?: string;
}

interface OfferingRecord {
  _id: { toString(): string };
  localTitle: string;
  localProgrammeCode?: string;
  qualification: {
    localLevel: string;
    frameworkName?: string;
    frameworkLevel?: string;
    countryCode: string;
  };
  programmeId: ProgrammeRecord | null;
}

export interface AcademicCatalogueRepository {
  findInstitutions(
    countryCode: string,
    search: RegExp | null,
    limit: number
  ): Promise<InstitutionRecord[]>;

  findActiveInstitutionById(
    id: Types.ObjectId
  ): Promise<InstitutionRecord | null>;

  findEligibleOfferings(
    institutionId: Types.ObjectId,
    countryCode: string,
    search: RegExp | null,
    limit: number
  ): Promise<OfferingRecord[]>;

  findActiveOfferingForInstitution(
    institutionId: Types.ObjectId,
    offeringId: Types.ObjectId
  ): Promise<boolean>;

  findActiveCourseUnits(
    institutionId: Types.ObjectId,
    offeringId: Types.ObjectId
  ): Promise<CourseUnitRecord[]>;
}

const repository: AcademicCatalogueRepository = {
  findInstitutions: async (countryCode, search, limit) => {
    const filter: Record<string, unknown> = {
      countryCode,
      status: 'active',
    };

    if (search) {
      filter.$or = [
        { name: search },
        { normalizedName: search },
        { aliases: search },
      ];
    }

    return await AcademicInstitution.find(filter)
      .select('_id name countryCode institutionType')
      .sort({ normalizedName: 1, _id: 1 })
      .limit(limit)
      .lean() as unknown as InstitutionRecord[];
  },

  findActiveInstitutionById: async (id) => {
    return await AcademicInstitution.findOne({
      _id: id,
      status: 'active',
    })
      .select('_id name countryCode institutionType')
      .lean() as unknown as InstitutionRecord | null;
  },

  findEligibleOfferings: async (
    institutionId,
    countryCode,
    search,
    limit
  ) => {
    const filter: Record<string, unknown> = {
      institutionId,
      status: 'active',
      'qualification.countryCode': countryCode,
      'programmeMapping.status': 'verified',
    };

    if (search) {
      filter.$or = [
        { localTitle: search },
        { normalizedLocalTitle: search },
        { localProgrammeCode: search },
      ];
    }

    return await AcademicProgrammeOffering.find(filter)
      .select(
        '_id localTitle localProgrammeCode qualification programmeId'
      )
      .populate({
        path: 'programmeId',
        match: {
          status: 'active',
          fieldMappingStatus: 'verified',
        },
        select: 'canonicalName primaryFieldId',
        populate: {
          path: 'primaryFieldId',
          match: { status: 'active' },
          select:
            'classification classificationVersion code title level',
        },
      })
      .sort({ normalizedLocalTitle: 1, _id: 1 })
      .limit(limit)
      .lean() as unknown as OfferingRecord[];
  },

  findActiveOfferingForInstitution: async (institutionId, offeringId) => {
    const offering = await AcademicProgrammeOffering.findOne({
      _id: offeringId,
      institutionId,
      status: 'active',
    })
      .select('_id')
      .lean();

    return Boolean(offering);
  },

  findActiveCourseUnits: async (institutionId, offeringId) => {
    return await AcademicCourseUnit.find({
      institutionId,
      programmeOfferingId: offeringId,
      status: 'active',
    })
      .select('_id localTitle localCode yearOfStudy semester academicYear')
      .sort({ yearOfStudy: 1, semester: 1, normalizedLocalTitle: 1, _id: 1 })
      .lean() as unknown as CourseUnitRecord[];
  },
};

function parseSearch(value: unknown):
  | { valid: true; regex: RegExp | null }
  | { valid: false } {
  if (value === undefined) {
    return { valid: true, regex: null };
  }

  if (typeof value !== 'string') {
    return { valid: false };
  }

  const query = value.trim();

  if (!query) {
    return { valid: true, regex: null };
  }

  if (query.length > 80) {
    return { valid: false };
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  return {
    valid: true,
    regex: new RegExp(escaped, 'i'),
  };
}

function parseLimit(value: unknown):
  | { valid: true; limit: number }
  | { valid: false } {
  if (value === undefined) {
    return { valid: true, limit: 30 };
  }

  if (
    typeof value !== 'string' ||
    !/^\d+$/.test(value)
  ) {
    return { valid: false };
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { valid: false };
  }

  return {
    valid: true,
    limit: Math.min(parsed, 50),
  };
}

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || '';
}

export function createAcademicCatalogueController(
  deps: { repository?: AcademicCatalogueRepository } = {}
) {
  const repo = deps.repository || repository;

  async function listInstitutions(req: Request, res: Response) {
    try {
      const countryCode =
        typeof req.query.countryCode === 'string'
          ? req.query.countryCode.trim().toUpperCase()
          : '';

      if (!/^[A-Z]{2}$/.test(countryCode)) {
        return res.status(400).json({
          message: 'A valid two-letter countryCode is required',
          code: 'INVALID_COUNTRY_CODE',
        });
      }

      const search = parseSearch(req.query.q);
      const limit = parseLimit(req.query.limit);

      if (!search.valid || !limit.valid) {
        return res.status(400).json({
          message: 'Invalid search query or result limit',
          code: 'INVALID_QUERY',
        });
      }

      const institutions = await repo.findInstitutions(
        countryCode,
        search.regex,
        limit.limit
      );

      return res.status(200).json({
        institutions: institutions.map((item) => ({
          id: item._id.toString(),
          name: item.name,
          countryCode: item.countryCode,
          institutionType: item.institutionType,
        })),
      });
    } catch (error) {
      console.error('[AcademicCatalogue] Institution lookup error:', error);
      return res.status(500).json({
        message: 'Failed to fetch institutions',
      });
    }
  }

  async function listProgrammeOfferings(req: Request, res: Response) {
    try {
      const institutionId = routeParam(req.params.institutionId);

      if (!/^[a-fA-F0-9]{24}$/.test(institutionId)) {
        return res.status(400).json({
          message: 'Invalid institution ID',
          code: 'INVALID_INSTITUTION_ID',
        });
      }

      const search = parseSearch(req.query.q);
      const limit = parseLimit(req.query.limit);

      if (!search.valid || !limit.valid) {
        return res.status(400).json({
          message: 'Invalid search query or result limit',
          code: 'INVALID_QUERY',
        });
      }

      const institution = await repo.findActiveInstitutionById(
        new Types.ObjectId(institutionId)
      );

      if (!institution) {
        return res.status(404).json({
          message: 'Active institution not found',
          code: 'INSTITUTION_NOT_FOUND',
        });
      }

      const offerings = await repo.findEligibleOfferings(
        new Types.ObjectId(institutionId),
        institution.countryCode,
        search.regex,
        limit.limit
      );

      const eligibleOfferings = offerings.filter(
        (offering) =>
          offering.programmeId &&
          offering.programmeId.primaryFieldId
      );

      return res.status(200).json({
        offerings: eligibleOfferings.map((offering) => {
          const programme = offering.programmeId!;
          const field = programme.primaryFieldId!;

          return {
            id: offering._id.toString(),
            localTitle: offering.localTitle,
            localProgrammeCode: offering.localProgrammeCode || null,
            qualification: {
              localLevel: offering.qualification.localLevel,
              frameworkName:
                offering.qualification.frameworkName || null,
              frameworkLevel:
                offering.qualification.frameworkLevel || null,
              countryCode: offering.qualification.countryCode,
            },
            canonicalProgrammeName: programme.canonicalName,
            fieldOfStudy: {
              classification: field.classification,
              classificationVersion: field.classificationVersion,
              code: field.code,
              title: field.title,
              level: field.level,
            },
          };
        }),
      });
    } catch (error) {
      console.error('[AcademicCatalogue] Programme lookup error:', error);
      return res.status(500).json({
        message: 'Failed to fetch programme offerings',
      });
    }
  }

  async function listCourseUnits(req: Request, res: Response) {
    try {
      const institutionId = routeParam(req.params.institutionId);
      const offeringId = routeParam(req.params.programmeOfferingId);

      if (!/^[a-fA-F0-9]{24}$/.test(institutionId)) {
        return res.status(400).json({
          message: 'Invalid institution ID',
          code: 'INVALID_INSTITUTION_ID',
        });
      }

      if (!/^[a-fA-F0-9]{24}$/.test(offeringId)) {
        return res.status(400).json({
          message: 'Invalid programme offering ID',
          code: 'INVALID_PROGRAMME_OFFERING_ID',
        });
      }

      const institutionObjectId = new Types.ObjectId(institutionId);
      const offeringObjectId = new Types.ObjectId(offeringId);

      const institution = await repo.findActiveInstitutionById(
        institutionObjectId
      );

      if (!institution) {
        return res.status(404).json({
          message: 'Active institution not found',
          code: 'INSTITUTION_NOT_FOUND',
        });
      }

      const offeringExists = await repo.findActiveOfferingForInstitution(
        institutionObjectId,
        offeringObjectId
      );

      if (!offeringExists) {
        return res.status(404).json({
          message: 'Active programme offering not found for this institution',
          code: 'PROGRAMME_OFFERING_NOT_FOUND',
        });
      }

      const units = await repo.findActiveCourseUnits(
        institutionObjectId,
        offeringObjectId
      );

      return res.status(200).json({
        courseUnits: units.map((unit) => ({
          id: unit._id.toString(),
          localTitle: unit.localTitle,
          localCode: unit.localCode || null,
          yearOfStudy: unit.yearOfStudy || null,
          semester: unit.semester || null,
          academicYear: unit.academicYear || null,
        })),
      });
    } catch (error) {
      console.error('[AcademicCatalogue] Course unit lookup error:', error);
      return res.status(500).json({
        message: 'Failed to fetch course units',
      });
    }
  }

  return {
    listInstitutions,
    listProgrammeOfferings,
    listCourseUnits,
  };
}

const controller = createAcademicCatalogueController();

export const listInstitutions = controller.listInstitutions;
export const listProgrammeOfferings = controller.listProgrammeOfferings;
export const listCourseUnits = controller.listCourseUnits;
