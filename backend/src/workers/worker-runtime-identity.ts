import { randomUUID } from 'node:crypto';

// Stable for this Node process; unique across independently started instances.
export const NODE_WORKER_OWNER_ID = randomUUID();
