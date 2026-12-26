import mongoose from 'mongoose';

import { purgeUser } from '../services/account-purge.service';

async function main() {
  const userId = process.argv[2];
  const execute = process.argv.includes('--execute');

  if (!userId || !/^[a-f0-9]{24}$/i.test(userId)) {
    console.error('Usage: node dist/scripts/purge-account.js <userId> [--execute]');
    process.exit(1);
  }
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is not set.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  try {
    const report = await purgeUser(userId, { dryRun: !execute, requireDue: false });
    console.log(execute ? 'EXECUTED' : 'DRY RUN (nothing deleted)');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
