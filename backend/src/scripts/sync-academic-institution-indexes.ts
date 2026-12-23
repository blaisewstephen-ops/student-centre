import path from 'path';
import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { AcademicInstitution } from '../models/AcademicInstitution';
import { AcademicInstitutionSubmission } from '../models/AcademicInstitutionSubmission';
import { AcademicProgramme } from '../models/AcademicProgramme';

async function main() {
  await mongoose.connect(process.env.MONGO_URI as string);
  try {
    await AcademicInstitution.collection.dropIndex('countryCode_1_normalizedName_1');
    console.log('dropped old unique index countryCode+normalizedName');
  } catch (error) {
    console.log('old index not dropped (fine if it never existed):', (error as Error).message);
  }
  await AcademicInstitution.createIndexes();
  await AcademicInstitutionSubmission.createIndexes();
  await AcademicProgramme.createIndexes();
  console.log('indexes ready');
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
