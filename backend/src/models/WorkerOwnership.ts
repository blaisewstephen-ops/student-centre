import { Document, model, Schema } from 'mongoose';

export type WorkerOwnerType = 'node' | 'cloudflare';

export interface IWorkerOwnership extends Document {
  workerName: string;
  ownerType: WorkerOwnerType;
  ownerId: string;
  leaseUntil: Date;
  generation: number;
  lastHeartbeatAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const workerOwnershipSchema = new Schema<IWorkerOwnership>(
  {
    workerName: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 120,
    },
    ownerType: {
      type: String,
      enum: ['node', 'cloudflare'],
      required: true,
    },
    ownerId: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 200,
    },
    leaseUntil: {
      type: Date,
      required: true,
    },
    generation: {
      type: Number,
      required: true,
      min: 1,
    },
    lastHeartbeatAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

// Exactly one ownership record exists for each logical worker group.
workerOwnershipSchema.index({ workerName: 1 }, { unique: true });

workerOwnershipSchema.index({ leaseUntil: 1 });

export const WorkerOwnership = model<IWorkerOwnership>(
  'WorkerOwnership',
  workerOwnershipSchema
);
