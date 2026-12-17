import { Document, model, Schema, Types } from 'mongoose';

export interface IEventAttendee extends Document {
  event: Types.ObjectId;
  user: Types.ObjectId;
  invitedBy: Types.ObjectId;
  hiddenAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const eventAttendeeSchema = new Schema<IEventAttendee>(
  {
    event: {
      type: Schema.Types.ObjectId,
      ref: 'Event',
      required: true,
      index: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    invitedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    hiddenAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

eventAttendeeSchema.index({ event: 1, user: 1 }, { unique: true });
eventAttendeeSchema.index({ user: 1, hiddenAt: 1, createdAt: -1 });

export const EventAttendee = model<IEventAttendee>(
  'EventAttendee',
  eventAttendeeSchema
);
