import { AcademicProfile } from '../models/AcademicProfile';
import { Event, IEvent } from '../models/Event';
import { EventAttendee } from '../models/EventAttendee';
import { ReminderDelivery } from '../models/ReminderDelivery';

const ALLOWED_OFFSETS = [0, 5, 15, 30];

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function scheduleEventReminders(
  event: IEvent,
  options: { throwOnError?: boolean } = {},
): Promise<void> {
  try {
    const sourceId = event._id;
    const occurrenceKey = event.startAt.toISOString();

    if (event.status !== 'active') {
      await ReminderDelivery.deleteMany({
        sourceType: 'event',
        sourceId,
        status: { $in: ['pending', 'failed'] },
      });
      return;
    }

    const offsets = [...new Set(
      (event.reminderOffsets || []).filter((offset) =>
        ALLOWED_OFFSETS.includes(offset)
      )
    )];

    // Remove obsolete pending reminders after a time/offset change.
    const obsoleteFilter: Record<string, unknown> = {
      sourceType: 'event',
      sourceId,
      status: { $in: ['pending', 'failed'] },
    };

    if (offsets.length) {
      obsoleteFilter.$or = [
        { occurrenceKey: { $ne: occurrenceKey } },
        { offsetMinutes: { $nin: offsets } },
      ];
    }

    await ReminderDelivery.deleteMany(obsoleteFilter);

    if (!offsets.length) return;

    const recipients = new Set<string>();
    recipients.add(event.createdBy.toString());

    if (event.scope === 'personal') {
      const attendees = await EventAttendee.find({
        event: sourceId,
        hiddenAt: null,
      }).select('user').lean();

      attendees.forEach((attendee) => {
        recipients.add(String(attendee.user));
      });
    } else if (event.scope === 'unit' && event.institution && event.courseUnit) {
      const profiles = await AcademicProfile.find({
        institution: {
          $regex: `^${escapeRegex(event.institution.trim())}$`,
          $options: 'i',
        },
      }).select('user mainUnits commonUnits otherUnits').lean();

      const targetUnit = normalize(event.courseUnit);

      profiles.forEach((profile) => {
        const units = [
          ...(profile.mainUnits || []),
          ...(profile.commonUnits || []),
          ...(profile.otherUnits || []),
        ];

        if (units.some((unit) => normalize(unit) === targetUnit)) {
          recipients.add(String(profile.user));
        }
      });
    }

    const now = new Date();

    for (const recipientId of recipients) {
      for (const offsetMinutes of offsets) {
        const scheduledFor = new Date(
          event.startAt.getTime() - offsetMinutes * 60_000
        );

        // Do not create stale reminders for offsets that already passed.
        if (scheduledFor <= now) continue;

        await ReminderDelivery.updateOne(
          {
            recipient: recipientId,
            sourceType: 'event',
            sourceId,
            occurrenceKey,
            offsetMinutes,
          },
          {
            $setOnInsert: {
              recipient: recipientId,
              sourceType: 'event',
              sourceId,
              occurrenceKey,
              offsetMinutes,
              scheduledFor,
              status: 'pending',
              attempts: 0,
            },
          },
          { upsert: true }
        );
      }
    }
  } catch (error) {
    console.error('[EventReminders] Could not schedule reminders:', error);

    // Timetable synchronization uses strict mode so its pending-sync
    // recovery can retry failed reminder scheduling.
    if (options.throwOnError) throw error;
  }
}
