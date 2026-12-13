import { Document, Schema, Types, model, models } from 'mongoose';

export interface IEventConferenceRoom extends Document {
  event: Types.ObjectId;
  roomName: string;
  createdAt: Date;
  updatedAt: Date;
}

const eventConferenceRoomSchema = new Schema<IEventConferenceRoom>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      unique: true,
      index: true,
    },
    roomName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
  },
  { timestamps: true }
);

export const EventConferenceRoom =
  models.EventConferenceRoom ||
  model<IEventConferenceRoom>(
    'EventConferenceRoom',
    eventConferenceRoomSchema
  );
