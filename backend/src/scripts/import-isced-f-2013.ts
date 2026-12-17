import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import dotenv from 'dotenv';

import { AcademicField } from '../models/AcademicField';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DATA_DIR = path.resolve(
  __dirname,
  '../../data/academic-catalogue'
);

const DATASET_PATH = path.join(DATA_DIR, 'isced-f-2013.json');

const PDF_PATH = path.join(
  DATA_DIR,
  'sources',
  'unesco-isced-f-2013-detailed-descriptions-2015.pdf'
);

const CLASSIFICATION = 'ISCED-F';
const VERSION = '2013';
const EXPECTED_SHA256 =
  '3f463bb91d7ae89f17f12fcbd53d7746db46c81c140e49183518b8d7804e8564';

interface FieldRecord {
  code: string;
  title: string;
  level: 'broad' | 'narrow' | 'detailed';
  parentCode: string | null;
}

interface Dataset {
  dataset: string;
  classificationVersion: string;
  source: {
    sourceSha256: string;
  };
  fields: FieldRecord[];
}

function validateDataset(): Dataset {
  if (!fs.existsSync(DATASET_PATH)) {
    throw new Error(`Dataset not found: ${DATASET_PATH}`);
  }

  if (!fs.existsSync(PDF_PATH)) {
    throw new Error(`Official source PDF not found: ${PDF_PATH}`);
  }

  const raw = JSON.parse(
    fs.readFileSync(DATASET_PATH, 'utf8')
  ) as Dataset;

  if (
    raw.dataset !== CLASSIFICATION ||
    raw.classificationVersion !== VERSION
  ) {
    throw new Error('Unexpected dataset classification or version.');
  }

  const actualHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(PDF_PATH))
    .digest('hex');

  if (
    actualHash !== EXPECTED_SHA256 ||
    raw.source?.sourceSha256 !== EXPECTED_SHA256
  ) {
    throw new Error('Official source PDF checksum validation failed.');
  }

  if (!Array.isArray(raw.fields) || raw.fields.length !== 219) {
    throw new Error('Expected exactly 219 field records.');
  }

  const byCode = new Map<string, FieldRecord>();

  for (const field of raw.fields) {
    if (
      !field ||
      typeof field.code !== 'string' ||
      typeof field.title !== 'string' ||
      !field.title.trim()
    ) {
      throw new Error('A field has a missing or invalid code/title.');
    }

    if (!/^(?:\d{2}|\d{3}|\d{4})$/.test(field.code)) {
      throw new Error(`Invalid ISCED-F code: ${field.code}`);
    }

    const expectedLevel =
      field.code.length === 2
        ? 'broad'
        : field.code.length === 3
          ? 'narrow'
          : 'detailed';

    if (field.level !== expectedLevel) {
      throw new Error(`Incorrect hierarchy level for ${field.code}.`);
    }

    if (byCode.has(field.code)) {
      throw new Error(`Duplicate dataset code: ${field.code}`);
    }

    byCode.set(field.code, field);
  }

  const counts = {
    broad: 0,
    narrow: 0,
    detailed: 0,
  };

  for (const field of raw.fields) {
    counts[field.level]++;

    if (field.code.length === 2) {
      if (field.parentCode !== null) {
        throw new Error(`Broad field ${field.code} cannot have a parent.`);
      }
      continue;
    }

    const expectedParent = field.code.slice(0, -1);

    if (field.parentCode !== expectedParent) {
      throw new Error(`Incorrect parent code for ${field.code}.`);
    }

    if (!byCode.has(expectedParent)) {
      throw new Error(`Missing parent ${expectedParent} for ${field.code}.`);
    }
  }

  if (
    counts.broad !== 12 ||
    counts.narrow !== 58 ||
    counts.detailed !== 149
  ) {
    throw new Error(
      `Unexpected hierarchy counts: ${JSON.stringify(counts)}`
    );
  }

  console.log('[ISCE​D-F] Dataset validation passed.');
  console.log(`[ISCE​D-F] Records: ${raw.fields.length}`);
  console.log(`[ISCE​D-F] Levels: ${JSON.stringify(counts)}`);
  console.log('[ISCE​D-F] Official PDF checksum verified.');

  return raw;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');

  if (process.argv.slice(2).some((arg) => arg !== '--apply' && arg !== '--dry-run')) {
    throw new Error('Supported arguments: --dry-run or --apply');
  }

  const dataset = validateDataset();

  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri) {
    throw new Error('MONGO_URI is missing from backend/.env');
  }

  try {
    await mongoose.connect(mongoUri);
    console.log('[ISCE​D-F] MongoDB connected.');

    const existing = await AcademicField.find({
      classification: CLASSIFICATION,
      classificationVersion: VERSION,
    }).exec();

    const existingByCode = new Map<string, (typeof existing)[number]>();

    for (const record of existing) {
      const code = record.code;

      if (existingByCode.has(code)) {
        throw new Error(
          `Duplicate database records found for code ${code}. No writes performed.`
        );
      }

      existingByCode.set(code, record);
    }

    const datasetByCode = new Map(
      dataset.fields.map((field) => [field.code, field])
    );

    let inserts = 0;
    let updates = 0;
    let unchanged = 0;

    for (const field of dataset.fields) {
      const current = existingByCode.get(field.code);

      if (!current) {
        inserts++;
        continue;
      }

      const expectedParent = field.parentCode
        ? existingByCode.get(field.parentCode)
        : undefined;

      const currentParentId = current.parentFieldId?.toString();
      const expectedParentId = expectedParent?._id.toString();

      const parentMatches = field.parentCode
        ? Boolean(expectedParentId && currentParentId === expectedParentId)
        : !currentParentId;

      const changed =
        current.title !== field.title ||
        current.level !== field.level ||
        !parentMatches;

      if (changed) {
        updates++;
      } else {
        unchanged++;
      }
    }

    console.log('');
    console.log('[ISCE​D-F] Existing catalogue comparison');
    console.log(`Existing records: ${existing.length}`);
    console.log(`New records: ${inserts}`);
    console.log(`Records requiring updates: ${updates}`);
    console.log(`Unchanged records: ${unchanged}`);

    if (!apply) {
      console.log('');
      console.log('[ISCE​D-F] DRY RUN ONLY. No database writes performed.');
      console.log('[ISCE​D-F] Review the report before using --apply.');
      return;
    }

    let inserted = 0;
    let updated = 0;

    const orderedFields = [...dataset.fields].sort(
      (a, b) => a.code.length - b.code.length ||
        a.code.localeCompare(b.code)
    );

    const resolved = new Map<string, (typeof existing)[number]>();

    for (const field of orderedFields) {
      const parent = field.parentCode
        ? resolved.get(field.parentCode)
        : undefined;

      if (field.parentCode && !parent) {
        throw new Error(
          `Parent ${field.parentCode} was not resolved for ${field.code}.`
        );
      }

      const identity = {
        classification: CLASSIFICATION,
        classificationVersion: VERSION,
        code: field.code,
      };

      const update: Record<string, unknown> = {
        $set: {
          title: field.title,
          level: field.level,
        },
        $setOnInsert: {
          ...identity,
          status: 'active',
        },
      };

      if (parent) {
        (update.$set as Record<string, unknown>).parentFieldId = parent._id;
      } else {
        update.$unset = { parentFieldId: 1 };
      }

      const wasExisting = existingByCode.has(field.code);

      const record = await AcademicField.findOneAndUpdate(
        identity,
        update as never,
        {
          upsert: true,
          new: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        }
      ).exec();

      if (!record) {
        throw new Error(`Failed to resolve imported field ${field.code}.`);
      }

      resolved.set(field.code, record);

      if (wasExisting) {
        updated++;
      } else {
        inserted++;
      }
    }

    console.log('');
    console.log('[ISCE​D-F] IMPORT COMPLETE');
    console.log(`Inserted: ${inserted}`);
    console.log(`Updated: ${updated}`);
    console.log(`Previously unchanged: ${unchanged}`);
    console.log('Existing record IDs and statuses were preserved.');
    console.log('No records were deleted.');
  } finally {
    await mongoose.disconnect();
    console.log('[ISCE​D-F] MongoDB disconnected.');
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(
      '[ISCE​D-F] Import failed:',
      error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
  });
}
