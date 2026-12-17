import { Document, model, Schema, Types } from 'mongoose';

export interface IElectionVoter extends Document {
  election: Types.ObjectId;
  user: Types.ObjectId;
  votedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const electionVoterSchema = new Schema<IElectionVoter>(
  {
    election: {
      type: Schema.Types.ObjectId,
      ref: 'Election',
      required: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    votedAt: { type: Date },
  },
  { timestamps: true }
);

// One eligibility record per student per election.
electionVoterSchema.index(
  { election: 1, user: 1 },
  { unique: true }
);

export const ElectionVoter = model<IElectionVoter>(
  'ElectionVoter',
  electionVoterSchema
);
