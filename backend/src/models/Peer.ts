import { Schema, model } from 'mongoose';

const peerSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  peer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: {
    type: String,
    enum: ['pending', 'accepted'],
    default: 'pending',
  },
}, { timestamps: true });

peerSchema.index({ user: 1, peer: 1 }, { unique: true });

export const Peer = model('Peer', peerSchema);
