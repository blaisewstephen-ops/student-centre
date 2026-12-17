import { Document, model, Schema, Types } from 'mongoose';

export interface IElectionVote extends Document {
  election: Types.ObjectId;
  voter: Types.ObjectId;
  candidate: Types.ObjectId;
  createdAt: Date;
}

const electionVoteSchema = new Schema<IElectionVote>(
  {
    election: {
      type: Schema.Types.ObjectId,
      ref: 'Election',
      required: true,
    },
    voter: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    candidate: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

// Database-level protection against duplicate ballots.
electionVoteSchema.index(
  { election: 1, voter: 1 },
  { unique: true }
);

electionVoteSchema.index({ election: 1, candidate: 1 });

export const ElectionVote = model<IElectionVote>(
  'ElectionVote',
  electionVoteSchema
);
