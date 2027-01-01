import { Request, Response } from 'express';
import { Types } from 'mongoose';

import { AcademicProfile } from '../models/AcademicProfile';
import { Election } from '../models/Election';
import { LecturerAssignment } from '../models/LecturerAssignment';
import { Event } from '../models/Event';
import { EventConferenceRoom } from '../models/EventConferenceRoom';
import { AccessToken } from 'livekit-server-sdk';
import { TrackSource } from '@livekit/protocol';
import { randomUUID } from 'crypto';
import { EventAttendee } from '../models/EventAttendee';
import { Timetable, ITimetableEntry } from '../models/Timetable';
import { synchronizeTimetableEvents, synchronizeClassTimetablesForExam } from '../services/timetable-event-sync';
import { User } from '../models/User';
import { cloudinary } from '../config/cloudinary';
import { createNotification } from '../utils/notify';
import { scheduleEventReminders } from '../services/event-reminder-scheduler';

const REMINDER_OFFSETS = [0, 5, 15, 30];

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function getParam(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] || '' : value || '';
}

function getUserId(req: Request): string | null {
  const id = req.user?.userId;
  return id && Types.ObjectId.isValid(id) ? id : null;
}

function validTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function validReminders(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length <= 4 &&
    value.every(
      (item) =>
        Number.isInteger(item) && REMINDER_OFFSETS.includes(item)
    ) &&
    new Set(value).size === value.length
  );
}

function validDate(value: unknown): Date | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function getMemberUnit(
  userId: string,
  requestedUnit: unknown
) {
  if (typeof requestedUnit !== 'string' || !requestedUnit.trim()) {
    return null;
  }

  const profile = await AcademicProfile.findOne({ user: userId });
  if (!profile) return null;

  const institution = profile.institution.trim();
  const institutionKey = normalize(institution);
  const requestedKey = normalize(requestedUnit);

  const units = [
    ...profile.mainUnits,
    ...profile.commonUnits,
    ...(profile.otherUnits || []),
  ];

  const courseUnit = units.find(
    (unit) => normalize(unit) === requestedKey
  );

  if (!courseUnit || !institutionKey) return null;

  return {
    institution,
    institutionKey,
    courseUnit,
    courseUnitKey: normalize(courseUnit),
  };
}

async function getMemberTimetableUnit(
  userId: string,
  requestedUnit: unknown
) {
  if (typeof requestedUnit !== 'string' || !requestedUnit.trim()) {
    return null;
  }

  const profile = await AcademicProfile.findOne({ user: userId });
  if (!profile) return null;

  const institution = profile.institution.trim();
  const institutionKey = normalize(institution);
  const requestedKey = normalize(requestedUnit);

  const units = [
    ...profile.mainUnits,
    ...profile.commonUnits,
    ...(profile.otherUnits || []),
  ];

  const matches = new Set<string>();

  for (const unit of units) {
    const detail = (profile.unitDetails || []).find(
      (item) => normalize(item.unit) === normalize(unit)
    );

    const aliases = [
      unit,
      detail?.fullName,
      detail?.code,
    ].filter((value): value is string =>
      typeof value === 'string' && Boolean(value.trim())
    );

    if (aliases.some((alias) => normalize(alias) === requestedKey)) {
      matches.add(unit);
    }
  }

  // Do not guess if the supplied name/code identifies multiple local units.
  if (matches.size !== 1 || !institutionKey) return null;

  const courseUnit = [...matches][0];

  return {
    institution,
    institutionKey,
    courseUnit,
    courseUnitKey: normalize(courseUnit),
  };
}

async function canManageSharedUnit(
  userId: string,
  institutionKey: string,
  courseUnitKey: string
): Promise<boolean> {
  const [electedRepresentative, verifiedLecturer] = await Promise.all([
    Election.exists({
      institutionKey,
      unitKey: courseUnitKey,
      position: 'class_representative',
      status: 'completed',
      winningCandidate: userId,
    }),
    LecturerAssignment.exists({
      lecturer: userId,
      institutionKey,
      unitKey: courseUnitKey,
      status: 'verified',
    }),
  ]);

  return Boolean(electedRepresentative || verifiedLecturer);
}

async function canManageRecord(
  userId: string,
  record: {
    scope: 'personal' | 'unit';
    kind?: 'class' | 'study' | 'exam';
    createdBy: Types.ObjectId;
    institutionKey?: string;
    courseUnitKey?: string;
  }
): Promise<boolean> {
  if (record.kind === 'study') {
    return (
      record.scope === 'personal' &&
      record.createdBy.toString() === userId
    );
  }

  if (record.scope === 'personal') {
    return record.createdBy.toString() === userId;
  }

  if (!record.institutionKey || !record.courseUnitKey) return false;

  return canManageSharedUnit(
    userId,
    record.institutionKey,
    record.courseUnitKey
  );
}

function validateEventBody(body: any, partial = false) {
  const updates: Record<string, unknown> = {};

  if (!partial || body.title !== undefined) {
    if (
      typeof body.title !== 'string' ||
      !body.title.trim() ||
      body.title.trim().length > 120
    ) return { error: 'Enter an event title of up to 120 characters.' };
    updates.title = body.title.trim();
  }

  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 2000) {
      return { error: 'Description must be 2,000 characters or fewer.' };
    }
    updates.description = body.description.trim();
  }

  if (body.thumbnailUrl !== undefined) {
    if (typeof body.thumbnailUrl !== 'string' || body.thumbnailUrl.length > 1000) {
      return { error: 'Invalid event thumbnail.' };
    }
    updates.thumbnailUrl = body.thumbnailUrl.trim();
  }

  if (body.thumbnailPublicId !== undefined) {
    if (
      typeof body.thumbnailPublicId !== 'string' ||
      body.thumbnailPublicId.length > 300
    ) {
      return { error: 'Invalid event thumbnail reference.' };
    }
    updates.thumbnailPublicId = body.thumbnailPublicId.trim();
  }

  if (!partial || body.host !== undefined) {
    if (typeof body.host !== 'string' || !body.host.trim() || body.host.trim().length > 120) {
      return { error: 'Enter a valid event host.' };
    }
    updates.host = body.host.trim();
  }

  if (body.venue !== undefined) {
    if (typeof body.venue !== 'string' || body.venue.length > 200) {
      return { error: 'Venue must be 200 characters or fewer.' };
    }
    updates.venue = body.venue.trim();
  }

  if (body.isVideoConference !== undefined) {
    if (typeof body.isVideoConference !== 'boolean') {
      return { error: 'Video conference setting must be true or false.' };
    }
    updates.isVideoConference = body.isVideoConference;
  }

  if (!partial || body.startAt !== undefined) {
    const startAt = validDate(body.startAt);
    if (!startAt) return { error: 'Enter a valid event start date and time.' };
    updates.startAt = startAt;
  }

  if (body.endAt !== undefined) {
    if (body.endAt === null || body.endAt === '') {
      updates.endAt = undefined;
    } else {
      const endAt = validDate(body.endAt);
      if (!endAt) return { error: 'Enter a valid event end date and time.' };
      const startAt = (updates.startAt as Date | undefined) ||
        (partial ? undefined : null);
      if (startAt && endAt <= startAt) {
        return { error: 'Event end time must be after its start time.' };
      }
      updates.endAt = endAt;
    }
  }

  if (body.timezone !== undefined) {
    if (!validTimezone(body.timezone)) {
      return { error: 'Enter a valid time zone.' };
    }
    updates.timezone = body.timezone;
  }

  if (body.reminderOffsets !== undefined) {
    if (!validReminders(body.reminderOffsets)) {
      return { error: 'Reminder choices must be 0, 5, 15 or 30 minutes.' };
    }
    updates.reminderOffsets = body.reminderOffsets;
  }

  if (body.consultants !== undefined) {
    if (
      !Array.isArray(body.consultants) ||
      body.consultants.length > 20 ||
      !body.consultants.every(
        (id: unknown) => typeof id === 'string' && Types.ObjectId.isValid(id)
      )
    ) return { error: 'Invalid consultant selection.' };

    updates.consultants = [...new Set(body.consultants)];
  }

  if (body.attendees !== undefined) {
    if (
      !Array.isArray(body.attendees) ||
      body.attendees.length > 100 ||
      !body.attendees.every(
        (id: unknown) => typeof id === 'string' && Types.ObjectId.isValid(id)
      )
    ) return { error: 'Invalid event attendee selection.' };

    updates.attendees = [...new Set(body.attendees)];
  }

  return { updates };
}

function validIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function validLessonDurationMinutes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 1440
  );
}

function normalizeTimetableCourseUnit(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function validateDurationExceptions(
  value: unknown,
  entries: ITimetableEntry[]
): { courseUnit: string; durationMinutes: number }[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;

  const availableUnits = new Set(
    entries.map((entry) => normalizeTimetableCourseUnit(entry.title))
  );
  const usedUnits = new Set<string>();
  const exceptions: { courseUnit: string; durationMinutes: number }[] = [];

  for (const item of value) {
    if (
      !item ||
      typeof item.courseUnit !== 'string' ||
      !item.courseUnit.trim() ||
      item.courseUnit.trim().length > 120 ||
      !validLessonDurationMinutes(item.durationMinutes)
    ) return null;

    const normalized = normalizeTimetableCourseUnit(item.courseUnit);
    if (!availableUnits.has(normalized) || usedUnits.has(normalized)) return null;

    usedUnits.add(normalized);
    exceptions.push({
      courseUnit: item.courseUnit.trim().replace(/\s+/g, ' '),
      durationMinutes: item.durationMinutes,
    });
  }

  return exceptions;
}


function validateEntries(
  value: unknown,
  kind: 'class' | 'study' | 'exam',
  existingEntries: ITimetableEntry[] = []
): ITimetableEntry[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;

  const entries: ITimetableEntry[] = [];
  const usedIds = new Set<string>();

  for (const item of value) {
    if (!item || typeof item !== 'object') return null;

    let existingEntry: ITimetableEntry | undefined;

    if (item._id !== undefined) {
      if (
        typeof item._id !== 'string' ||
        !Types.ObjectId.isValid(item._id)
      ) return null;

      existingEntry = existingEntries.find(
        (entry) => String(entry._id) === item._id
      );

      if (!existingEntry || usedIds.has(item._id)) return null;
      usedIds.add(item._id);
    }

    if (
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.trim().length > 120 ||
      typeof item.startTime !== 'string' ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.startTime)
    ) return null;

    if (
      item.venue !== undefined &&
      (typeof item.venue !== 'string' || item.venue.length > 200)
    ) return null;

    if (
      item.host !== undefined &&
      (typeof item.host !== 'string' || item.host.length > 120)
    ) return null;

    if (kind === 'exam') {
      if (
        typeof item.examDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(item.examDate)
      ) return null;

      const [year, month, day] = item.examDate.split('-').map(Number);
      const parsedDate = new Date(Date.UTC(year, month - 1, day));

      if (
        year < 1000 ||
        parsedDate.getUTCFullYear() !== year ||
        parsedDate.getUTCMonth() !== month - 1 ||
        parsedDate.getUTCDate() !== day ||
        item.endTime !== undefined ||
        item.dayOfWeek !== undefined ||
        !validLessonDurationMinutes(item.durationMinutes)
      ) return null;

      entries.push({
        ...(existingEntry?._id ? { _id: existingEntry._id } : {}),
        title: item.title.trim(),
        examDate: item.examDate,
        startTime: item.startTime,
        durationMinutes: item.durationMinutes,
        ...(item.venue?.trim() ? { venue: item.venue.trim() } : {}),
        ...(item.host?.trim() ? { host: item.host.trim() } : {}),
      });

      continue;
    }

    if (
      !Number.isInteger(item.dayOfWeek) ||
      item.dayOfWeek < 0 ||
      item.dayOfWeek > 6
    ) return null;

    if (
      item.endTime !== undefined &&
      item.endTime !== '' &&
      (typeof item.endTime !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.endTime))
    ) return null;

    // An earlier end time represents an overnight lesson.
    // Equal start and end times are invalid.
    if (item.endTime && item.endTime === item.startTime) return null;

    if (
      item.durationMinutes !== undefined &&
      !validLessonDurationMinutes(item.durationMinutes)
    ) return null;

    entries.push({
      ...(existingEntry?._id ? { _id: existingEntry._id } : {}),
      title: item.title.trim(),
      dayOfWeek: item.dayOfWeek,
      startTime: item.startTime,
      ...(item.endTime ? { endTime: item.endTime } : {}),
      ...(item.durationMinutes !== undefined
        ? { durationMinutes: item.durationMinutes }
        : existingEntry?.durationMinutes !== undefined
          ? { durationMinutes: existingEntry.durationMinutes }
          : {}),
      ...(item.venue?.trim() ? { venue: item.venue.trim() } : {}),
      ...(item.host?.trim() ? { host: item.host.trim() } : {}),
    });
  }

  return entries;
}

async function resolveScope(
  userId: string,
  body: any
): Promise<
  | { scope: 'personal'; createdBy: string }
  | {
      scope: 'unit';
      createdBy: string;
      institution: string;
      institutionKey: string;
      courseUnit: string;
      courseUnitKey: string;
    }
  | null
> {
  if (body.scope === 'personal') {
    return { scope: 'personal', createdBy: userId };
  }

  if (body.scope !== 'unit') return null;

  const unit = await getMemberTimetableUnit(userId, body.courseUnit);
  if (!unit) return null;

  const allowed = await canManageSharedUnit(
    userId,
    unit.institutionKey,
    unit.courseUnitKey
  );

  if (!allowed) return null;

  return {
    scope: 'unit',
    createdBy: userId,
    ...unit,
  };
}


function escapedRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unitMembershipRegex(value: string): RegExp {
  return new RegExp(`^\\s*${escapedRegex(value.trim())}\\s*$`, 'i');
}

async function validateEventAttendeeSelection(
  attendeeIds: string[],
  creatorId: string
): Promise<boolean> {
  if (!attendeeIds.length) return true;
  if (attendeeIds.includes(creatorId)) return false;

  const uniqueIds = [...new Set(attendeeIds)];
  if (uniqueIds.length !== attendeeIds.length) return false;

  const users = await User.find({
    _id: { $in: uniqueIds, $ne: creatorId },
  }).select('_id').lean();

  if (users.length !== uniqueIds.length) return false;

  const creatorProfile = await AcademicProfile.findOne({
    user: creatorId,
  }).select('institution').lean();

  if (!creatorProfile?.institution?.trim()) return false;

  const institutionRegex = new RegExp(
    `^\\s*${escapedRegex(creatorProfile.institution)}\\s*$`,
    'i'
  );

  const profiles = await AcademicProfile.find({
    user: { $in: uniqueIds },
    institution: institutionRegex,
  }).select('user').lean();

  return new Set(profiles.map((profile) => profile.user.toString())).size
    === uniqueIds.length;
}

async function validateConsultantSelection(
  consultantIds: string[],
  creatorId: string,
  scope: {
    scope: 'personal' | 'unit';
    institutionKey?: string;
    courseUnit?: string;
  }
): Promise<boolean> {
  if (!consultantIds.length) return true;
  if (consultantIds.includes(creatorId)) return false;

  const users = await User.find({
    _id: { $in: consultantIds, $ne: creatorId },
  }).select('_id').lean();

  if (users.length !== consultantIds.length) return false;

  if (scope.scope === 'personal') return true;

  if (!scope.institutionKey || !scope.courseUnit) return false;

  const institutionRegex = new RegExp(
    `^\\s*${escapedRegex(scope.institutionKey)}\\s*$`,
    'i'
  );
  const unitRegex = unitMembershipRegex(scope.courseUnit);

  const profiles = await AcademicProfile.find({
    user: { $in: consultantIds },
    institution: institutionRegex,
    $or: [
      { mainUnits: { $in: [unitRegex] } },
      { commonUnits: { $in: [unitRegex] } },
      { otherUnits: { $in: [unitRegex] } },
    ],
  }).select('user').lean();

  return new Set(profiles.map((profile) => profile.user.toString())).size
    === consultantIds.length;
}

export async function listScheduleConsultants(
  req: Request,
  res: Response
) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const scope = req.query.scope;
    const search = typeof req.query.q === 'string'
      ? req.query.q.trim().slice(0, 60)
      : '';

    let eligibleUserIds: string[] | undefined;

    if (scope === 'personal') {
      // Personal events can include any registered user.
      eligibleUserIds = undefined;
    } else if (scope === 'unit') {
      const unit = await getMemberUnit(userId, req.query.courseUnit);
      if (!unit) {
        return res.status(403).json({
          message: 'You do not belong to this institution and course unit.',
        });
      }

      const institutionRegex = new RegExp(
        `^\\s*${escapedRegex(unit.institution)}\\s*$`,
        'i'
      );
      const unitRegex = unitMembershipRegex(unit.courseUnit);

      const profiles = await AcademicProfile.find({
        institution: institutionRegex,
        $or: [
          { mainUnits: { $in: [unitRegex] } },
          { commonUnits: { $in: [unitRegex] } },
          { otherUnits: { $in: [unitRegex] } },
        ],
      }).select('user').limit(5000).lean();

      eligibleUserIds = profiles.map((profile) => profile.user.toString());
    } else {
      return res.status(400).json({
        message: 'Choose personal or unit consultant scope.',
      });
    }

    const userFilter: Record<string, any> = {
      _id: { $ne: userId },
    };

    if (eligibleUserIds) {
      userFilter._id.$in = eligibleUserIds;
    }

    if (search) {
      const searchRegex = new RegExp(escapedRegex(search), 'i');
      userFilter.$or = [
        { username: searchRegex },
        { displayName: searchRegex },
      ];
    }

    const users = await User.find(userFilter)
      .select('username displayName avatarUrl status')
      .sort({ displayName: 1 })
      .limit(60)
      .lean();

    return res.status(200).json({
      users: users.map((user) => ({
        id: user._id.toString(),
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl || '',
        status: user.status,
      })),
    });
  } catch (error) {
    console.error('[Schedule] Consultant lookup failed:', error);
    return res.status(500).json({
      message: 'Unable to load consultants.',
    });
  }
}

export async function listEventInvitees(
  req: Request,
  res: Response
) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const search = typeof req.query.q === 'string'
      ? req.query.q.trim().slice(0, 60)
      : '';

    const creatorProfile = await AcademicProfile.findOne({
      user: userId,
    }).select('institution').lean();

    if (!creatorProfile?.institution?.trim()) {
      return res.status(403).json({
        message: 'Complete your academic profile before inviting students.',
      });
    }

    const institutionRegex = new RegExp(
      `^\\s*${escapedRegex(creatorProfile.institution)}\\s*$`,
      'i'
    );

    const profiles = await AcademicProfile.find({
      institution: institutionRegex,
      user: { $ne: userId },
    }).select('user').limit(5000).lean();

    const eligibleUserIds = profiles.map(
      (profile) => profile.user.toString()
    );

    if (!eligibleUserIds.length) {
      return res.status(200).json({ users: [] });
    }

    const userFilter: Record<string, any> = {
      _id: { $in: eligibleUserIds, $ne: userId },
    };

    if (search) {
      const searchRegex = new RegExp(escapedRegex(search), 'i');
      userFilter.$or = [
        { username: searchRegex },
        { displayName: searchRegex },
      ];
    }

    const users = await User.find(userFilter)
      .select('username displayName avatarUrl status')
      .sort({ displayName: 1 })
      .limit(60)
      .lean();

    return res.status(200).json({
      users: users.map((user) => ({
        id: user._id.toString(),
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl || '',
        status: user.status,
      })),
    });
  } catch (error) {
    console.error('[Events] Invitee lookup failed:', error);
    return res.status(500).json({
      message: 'Unable to load event invitees.',
    });
  }
}

/* ------------------------------- EVENTS ------------------------------- */


function validateThumbnailOwnership(
  updates: Record<string, unknown>,
  userId: string
): string | null {
  const hasUrl = Object.prototype.hasOwnProperty.call(updates, 'thumbnailUrl');
  const hasPublicId = Object.prototype.hasOwnProperty.call(updates, 'thumbnailPublicId');

  if (!hasUrl && !hasPublicId) return null;

  const url = typeof updates.thumbnailUrl === 'string'
    ? updates.thumbnailUrl.trim()
    : '';
  const publicId = typeof updates.thumbnailPublicId === 'string'
    ? updates.thumbnailPublicId.trim()
    : '';

  // Both empty strings explicitly clear an existing thumbnail.
  if (!url && !publicId) {
    updates.thumbnailUrl = undefined;
    updates.thumbnailPublicId = undefined;
    return null;
  }

  if (!url || !publicId) {
    return 'Upload the thumbnail before attaching it to an event.';
  }

  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'res.cloudinary.com'
    ) {
      return 'The event thumbnail must be hosted by Cloudinary.';
    }
  } catch {
    return 'Invalid event thumbnail URL.';
  }

  const requiredPrefix = `student-centre/events/${userId}/`;
  if (!publicId.startsWith(requiredPrefix)) {
    return 'You can only attach an event thumbnail uploaded by your account.';
  }

  return null;
}

async function removeEventThumbnail(publicId?: string) {
  if (!publicId) return;

  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
      invalidate: true,
    });
  } catch (error) {
    console.error('[Events] Thumbnail cleanup failed:', error);
  }
}

export async function listEvents(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const scope = req.query.scope;
    if (scope === 'personal') {
      const attendeeRecords = await EventAttendee.find({
        user: userId,
        hiddenAt: null,
      }).select('event').lean();

      const invitedEventIds = attendeeRecords.map((record) => record.event);

      const events = await Event.find({
        scope: 'personal',
        $or: [
          { createdBy: userId },
          { _id: { $in: invitedEventIds } },
        ],
      }).populate('consultants', 'username displayName avatarUrl status')
        .sort({ startAt: 1 }).limit(200).lean();

      const ownedEvents = events.map((event) => ({
        ...event,
        isOwner: String(event.createdBy) === String(userId),
        isInvited: invitedEventIds.some((id) => String(id) === String(event._id)),
      }));

      return res.status(200).json({ events: ownedEvents });
    }

    if (scope === 'unit') {
      const unit = await getMemberUnit(userId, req.query.courseUnit);
      if (!unit) return res.status(403).json({ message: 'You do not belong to this course unit.' });

      const examTimetables = await Timetable.find({
        scope: 'unit',
        institutionKey: unit.institutionKey,
        courseUnitKey: unit.courseUnitKey,
        kind: 'exam',
      }).select('_id').lean();

      const examTimetableIds = examTimetables.map((timetable) => timetable._id);

      const events = await Event.find({
        scope: 'unit',
        institutionKey: unit.institutionKey,
        courseUnitKey: unit.courseUnitKey,
        $or: [
          { status: 'active' },
          {
            status: 'expired',
            timetableId: { $in: examTimetableIds },
          },
        ],
      }).populate('consultants', 'username displayName avatarUrl status').sort({ startAt: 1 }).limit(200).lean();

      const ownedEvents = events.map((event) => ({
        ...event,
        isOwner: String(event.createdBy) === String(userId),
        isInvited: false,
      }));

      return res.status(200).json({ events: ownedEvents });
    }

    return res.status(400).json({ message: 'Choose personal or unit event scope.' });
  } catch (error) {
    console.error('[Events] List failed:', error);
    return res.status(500).json({ message: 'Unable to load events.' });
  }
}

export async function getEventById(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const eventId = getParam(req, 'eventId');
    if (!Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const event = await Event.findById(eventId)
      .populate('consultants', 'username displayName avatarUrl status')
      .lean();

    if (!event) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    const isOwner = String(event.createdBy) === String(userId);
    let isInvited = false;

    if (event.scope === 'personal') {
      isInvited = Boolean(await EventAttendee.exists({
        event: event._id,
        user: userId,
      }));

      if (!isOwner && !isInvited) {
        return res.status(403).json({
          message: 'You are not authorized to view this event.',
        });
      }
    } else if (event.scope === 'unit') {
      const unit = await getMemberUnit(userId, event.courseUnit);
      if (
        !unit ||
        unit.institutionKey !== event.institutionKey ||
        unit.courseUnitKey !== event.courseUnitKey
      ) {
        return res.status(403).json({
          message: 'You do not have access to this course-unit event.',
        });
      }
    } else {
      return res.status(403).json({ message: 'Event access is unavailable.' });
    }

    return res.status(200).json({
      event: { ...event, isOwner, isInvited },
    });
  } catch (error) {
    console.error('[Events] Detail fetch failed:', error);
    return res.status(500).json({ message: 'Unable to load this event.' });
  }
}

export async function createEvent(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const scope = await resolveScope(userId, req.body || {});
    if (!scope) {
      return res.status(403).json({
        message: 'You are not authorized to create a shared event for this course unit.',
      });
    }

    const result = validateEventBody(req.body || {});
    if (result.error) return res.status(400).json({ message: result.error });

    const updates = result.updates!;
    const thumbnailError = validateThumbnailOwnership(updates, userId);
    if (thumbnailError) {
      return res.status(400).json({ message: thumbnailError });
    }

    if (
      updates.endAt instanceof Date &&
      updates.startAt instanceof Date &&
      updates.endAt <= updates.startAt
    ) return res.status(400).json({ message: 'Event end time must be after its start time.' });

    if (
      Array.isArray(updates.consultants) &&
      !(await validateConsultantSelection(
        updates.consultants as string[],
        userId,
        {
          scope: scope.scope,
          institutionKey: scope.scope === 'unit' ? scope.institutionKey : undefined,
          courseUnit: scope.scope === 'unit' ? scope.courseUnit : undefined,
        }
      ))
    ) {
      return res.status(400).json({
        message: scope.scope === 'unit'
          ? 'Every consultant must belong to this institution and course unit. You cannot select yourself.'
          : 'One or more consultants are invalid. You cannot select yourself.',
      });
    }

    const attendeeIds = Array.isArray(updates.attendees)
      ? updates.attendees as string[]
      : [];

    if (scope.scope !== 'personal' && attendeeIds.length) {
      return res.status(400).json({
        message: 'Only personal events can have individually invited attendees.',
      });
    }

    if (
      attendeeIds.length &&
      !(await validateEventAttendeeSelection(attendeeIds, userId))
    ) {
      return res.status(400).json({
        message: 'Every attendee must be a registered student at your institution. You cannot invite yourself.',
      });
    }

    const event = await Event.create({
      ...updates,
      ...scope,
      timezone:
        typeof updates.timezone === 'string'
          ? updates.timezone
          : 'Africa/Nairobi',
      reminderOffsets:
        Array.isArray(updates.reminderOffsets)
          ? updates.reminderOffsets as number[]
          : [15],
      consultants:
        Array.isArray(updates.consultants)
          ? (updates.consultants as string[]).map((id) => new Types.ObjectId(id))
          : [],
    });

    if (attendeeIds.length) {
      try {
        await EventAttendee.insertMany(
          attendeeIds.map((attendeeId) => ({
            event: event._id,
            user: new Types.ObjectId(attendeeId),
            invitedBy: new Types.ObjectId(userId),
          }))
        );
      } catch (attendeeError) {
        await Event.deleteOne({ _id: event._id });
        throw attendeeError;
      }
    }

    await scheduleEventReminders(event);

    if (attendeeIds.length) {
      await Promise.all(attendeeIds.map((recipientId) =>
        createNotification({
          recipientId,
          senderId: userId,
          type: 'event',
          content: `You were invited to "${event.title}".`,
          eventId: event._id.toString(),
          eventTitle: event.title,
          eventThumbnailUrl: event.thumbnailUrl,
          eventAction: 'invitation',
          eventStartAt: event.startAt,
          eventEndAt: event.endAt,
        })
      ));
    }

    return res.status(201).json({ event });
  } catch (error) {
    console.error('[Events] Create failed:', error);
    return res.status(500).json({ message: 'Unable to create this event.' });
  }
}

export async function updateEvent(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const eventId = getParam(req, 'eventId');
    if (!Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const event = await Event.findById(eventId);
    if (!event) return res.status(404).json({ message: 'Event not found.' });

    if (
      event.timetableId ||
      event.timetableEntryId ||
      event.timetableOccurrenceKey
    ) {
      return res.status(403).json({
        message: 'This event is generated from a timetable. Edit or archive the timetable to change it.',
      });
    }

    if (event.createdBy.toString() !== userId) {
      return res.status(403).json({ message: 'Only the event creator can update this event.' });
    }

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'attendees')) {
      return res.status(400).json({
        message: 'Event invitees cannot be changed through the update endpoint.',
      });
    }

    const result = validateEventBody(req.body || {}, true);
    if (result.error) return res.status(400).json({ message: result.error });

    const updates = result.updates!;
    const thumbnailError = validateThumbnailOwnership(updates, userId);
    if (thumbnailError) {
      return res.status(400).json({ message: thumbnailError });
    }

    const previousThumbnailPublicId = event.thumbnailPublicId;
    const nextStart = (updates.startAt as Date | undefined) || event.startAt;
    const nextEnd = updates.endAt === undefined ? event.endAt : updates.endAt as Date | undefined;

    if (nextEnd && nextEnd <= nextStart) {
      return res.status(400).json({ message: 'Event end time must be after its start time.' });
    }

    if (
      Array.isArray(updates.consultants) &&
      !(await validateConsultantSelection(
        updates.consultants as string[],
        userId,
        {
          scope: event.scope,
          institutionKey: event.institutionKey,
          courseUnit: event.courseUnit,
        }
      ))
    ) {
      return res.status(400).json({
        message: event.scope === 'unit'
          ? 'Every consultant must belong to this institution and course unit. You cannot select yourself.'
          : 'One or more consultants are invalid. You cannot select yourself.',
      });
    }

    Object.assign(event, updates);
    await event.save();

    await scheduleEventReminders(event);

    // Only individually invited students receive personal-event update notices.
    // Unit-wide event notifications are intentionally not broadcast here.
    if (event.scope === 'personal') {
      const attendees = await EventAttendee.find({ event: event._id }).select('user');
      await Promise.all(attendees.map((attendee) =>
        createNotification({
          recipientId: attendee.user.toString(),
          senderId: userId,
          type: 'event',
          content: `The event "${event.title}" has been updated.`,
          eventId: event._id.toString(),
          eventTitle: event.title,
          eventThumbnailUrl: event.thumbnailUrl,
          eventAction: 'updated',
          eventStartAt: event.startAt,
          eventEndAt: event.endAt,
        })
      ));
    }

    if (
      previousThumbnailPublicId &&
      previousThumbnailPublicId !== event.thumbnailPublicId
    ) {
      await removeEventThumbnail(previousThumbnailPublicId);
    }

    return res.status(200).json({ event });
  } catch (error) {
    console.error('[Events] Update failed:', error);
    return res.status(500).json({ message: 'Unable to update this event.' });
  }
}

export async function hideInvitedEvent(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const eventId = getParam(req, 'eventId');
    if (!Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const attendee = await EventAttendee.findOne({
      event: eventId,
      user: userId,
    });

    if (!attendee) {
      return res.status(404).json({ message: 'Event invitation not found.' });
    }

    attendee.hiddenAt = new Date();
    await attendee.save();

    return res.status(200).json({ message: 'Event hidden from your list.' });
  } catch (error) {
    console.error('[Events] Hide invitation failed:', error);
    return res.status(500).json({ message: 'Unable to hide this event.' });
  }
}

export async function deleteEvent(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const eventId = getParam(req, 'eventId');
    if (!Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const event = await Event.findById(eventId);
    if (!event) return res.status(404).json({ message: 'Event not found.' });

    if (
      event.timetableId ||
      event.timetableEntryId ||
      event.timetableOccurrenceKey
    ) {
      return res.status(403).json({
        message: 'This event is generated from a timetable. Edit or archive the timetable to change it.',
      });
    }

    if (event.createdBy.toString() !== userId) {
      return res.status(403).json({ message: 'Only the event creator can delete this event.' });
    }

    await Event.deleteOne({ _id: event._id });
    await EventAttendee.deleteMany({ event: event._id });
    await removeEventThumbnail(event.thumbnailPublicId);

    return res.status(200).json({ message: 'Event deleted.' });
  } catch (error) {
    console.error('[Events] Delete failed:', error);
    return res.status(500).json({ message: 'Unable to delete this event.' });
  }
}

/* ----------------------------- TIMETABLES ------------------------------ */

export async function listTimetables(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const scope = req.query.scope;
    if (scope === 'personal') {
      const timetables = await Timetable.find({
        scope: 'personal',
        createdBy: userId,
        isArchived: false,
      }).sort({ updatedAt: -1 }).limit(50).lean();

      return res.status(200).json({ timetables });
    }

    if (scope === 'unit') {
      const unit = await getMemberTimetableUnit(userId, req.query.courseUnit);
      if (!unit) return res.status(403).json({ message: 'You do not belong to this course unit.' });

      const timetables = await Timetable.find({
        scope: 'unit',
        institutionKey: unit.institutionKey,
        courseUnitKey: unit.courseUnitKey,
        isArchived: false,
      }).sort({ updatedAt: -1 }).limit(50).lean();

      return res.status(200).json({ timetables });
    }

    return res.status(400).json({ message: 'Choose personal or unit timetable scope.' });
  } catch (error) {
    console.error('[Timetable] List failed:', error);
    return res.status(500).json({ message: 'Unable to load timetables.' });
  }
}

export async function createTimetable(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const body = req.body || {};
    const kind = body.kind === undefined ? 'class' : body.kind;

    if (kind !== 'class' && kind !== 'study' && kind !== 'exam') {
      return res.status(400).json({ message: 'Invalid timetable type.' });
    }

    if (kind === 'study' && body.scope !== 'personal') {
      return res.status(400).json({
        message: 'Personal study timetables must use personal scope.',
      });
    }

    const scope = await resolveScope(userId, body);
    if (!scope) {
      return res.status(403).json({
        message: 'You are not authorized to create a shared timetable for this course unit.',
      });
    }

    if (
      typeof body.title !== 'string' ||
      !body.title.trim() ||
      body.title.trim().length > 120
    ) return res.status(400).json({ message: 'Enter a timetable title of up to 120 characters.' });

    const entries = validateEntries(body.entries, kind);
    if (!entries) return res.status(400).json({ message: 'One or more timetable entries are invalid.' });

    if (kind === 'exam' && !validIsoCalendarDate(body.examStartDate)) {
      return res.status(400).json({ message: 'Enter a valid exam timetable starting date.' });
    }
    if (kind !== 'exam' && body.examStartDate !== undefined) {
      return res.status(400).json({ message: 'Only exam timetables can have an exam starting date.' });
    }

    if (body.timezone !== undefined && !validTimezone(body.timezone)) {
      return res.status(400).json({ message: 'Enter a valid time zone.' });
    }

    if (
      body.lessonDurationMinutes !== undefined &&
      !validLessonDurationMinutes(body.lessonDurationMinutes)
    ) {
      return res.status(400).json({
        message: 'General lesson duration must be a whole number from 1 to 1440 minutes.',
      });
    }

    if (body.reminderOffsets !== undefined && !validReminders(body.reminderOffsets)) {
      return res.status(400).json({ message: 'Reminder choices must be 0, 5, 15 or 30 minutes.' });
    }

    const durationExceptions = body.durationExceptions === undefined
      ? []
      : validateDurationExceptions(body.durationExceptions, entries);

    if (!durationExceptions) {
      return res.status(400).json({
        message: 'Each duration exception must match a timetable course unit and use a whole number from 1 to 1440 minutes.',
      });
    }

    const timetable = await Timetable.create({
      title: body.title.trim(),
      ...scope,
      kind,
      ...(kind === 'exam' ? { examStartDate: body.examStartDate } : {}),
      updatedBy: userId,
      timezone: body.timezone || 'Africa/Nairobi',
      lessonDurationMinutes: body.lessonDurationMinutes ?? 180,
      durationExceptions,
      entries,
      reminderOffsets: body.reminderOffsets || [15],
      eventSyncPending: true,
    });

    await synchronizeTimetableEvents(timetable);
    if (timetable.kind === 'exam') {
      await synchronizeClassTimetablesForExam(timetable);
    }

    return res.status(201).json({ timetable });
  } catch (error) {
    console.error('[Timetable] Create failed:', error);
    return res.status(500).json({ message: 'Unable to create this timetable.' });
  }
}

export async function updateTimetable(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const timetableId = getParam(req, 'timetableId');
    if (!Types.ObjectId.isValid(timetableId)) {
      return res.status(400).json({ message: 'Invalid timetable ID.' });
    }

    const timetable = await Timetable.findById(timetableId);
    if (!timetable || timetable.isArchived) {
      return res.status(404).json({ message: 'Timetable not found.' });
    }

    if (!(await canManageRecord(userId, timetable))) {
      return res.status(403).json({ message: 'You are not authorized to update this timetable.' });
    }

    const body = req.body || {};
    const existingKind = timetable.kind;

    if (body.kind !== undefined && body.kind !== existingKind) {
      return res.status(400).json({
        message: 'Timetable type cannot be changed.',
      });
    }

    const updates: Record<string, unknown> = {};

    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 120) {
        return res.status(400).json({ message: 'Enter a valid timetable title.' });
      }
      updates.title = body.title.trim();
    }

    if (body.entries !== undefined) {
      const entries = validateEntries(
        body.entries,
        timetable.kind,
        timetable.entries as unknown as ITimetableEntry[]
      );
      if (!entries) {
        return res.status(400).json({
          message: 'One or more timetable entries are invalid or contain an unrecognized entry ID.',
        });
      }
      updates.entries = entries;
    }

    if (body.examStartDate !== undefined) {
      if (timetable.kind !== 'exam' || !validIsoCalendarDate(body.examStartDate)) {
        return res.status(400).json({ message: 'Enter a valid exam timetable starting date.' });
      }
      updates.examStartDate = body.examStartDate;
    }

    if (body.timezone !== undefined) {
      if (!validTimezone(body.timezone)) return res.status(400).json({ message: 'Enter a valid time zone.' });
      updates.timezone = body.timezone;
    }

    if (body.lessonDurationMinutes !== undefined) {
      if (!validLessonDurationMinutes(body.lessonDurationMinutes)) {
        return res.status(400).json({
          message: 'General lesson duration must be a whole number from 1 to 1440 minutes.',
        });
      }
      updates.lessonDurationMinutes = body.lessonDurationMinutes;
    }

    if (body.reminderOffsets !== undefined) {
      if (!validReminders(body.reminderOffsets)) {
        return res.status(400).json({ message: 'Reminder choices must be 0, 5, 15 or 30 minutes.' });
      }
      updates.reminderOffsets = body.reminderOffsets;
    }

    if (body.durationExceptions !== undefined) {
      const resultingEntries = (updates.entries as ITimetableEntry[] | undefined)
        || (timetable.entries as unknown as ITimetableEntry[]);
      const durationExceptions = validateDurationExceptions(
        body.durationExceptions,
        resultingEntries
      );
      if (!durationExceptions) {
        return res.status(400).json({
          message: 'Duration exceptions must refer to distinct timetable entries and use 1 to 1440 minutes.',
        });
      }
      updates.durationExceptions = durationExceptions;
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({ message: 'No valid timetable changes supplied.' });
    }

    Object.assign(timetable, updates, {
      updatedBy: userId,
      eventSyncPending: true,
    });
    await timetable.save();

    await synchronizeTimetableEvents(timetable);
    if (timetable.kind === 'exam') {
      await synchronizeClassTimetablesForExam(timetable);
    }

    return res.status(200).json({ timetable });
  } catch (error) {
    console.error('[Timetable] Update failed:', error);
    return res.status(500).json({ message: 'Unable to update this timetable.' });
  }
}

export async function deleteTimetable(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ message: 'Authentication required.' });

    const timetableId = getParam(req, 'timetableId');
    if (!Types.ObjectId.isValid(timetableId)) {
      return res.status(400).json({ message: 'Invalid timetable ID.' });
    }

    const timetable = await Timetable.findById(timetableId);
    if (!timetable || timetable.isArchived) {
      return res.status(404).json({ message: 'Timetable not found.' });
    }

    if (!(await canManageRecord(userId, timetable))) {
      return res.status(403).json({ message: 'You are not authorized to delete this timetable.' });
    }

    timetable.isArchived = true;
    timetable.eventSyncPending = true;
    timetable.updatedBy = new Types.ObjectId(userId);
    await timetable.save();

    await synchronizeTimetableEvents(timetable);
    if (timetable.kind === 'exam') {
      await synchronizeClassTimetablesForExam(timetable);
    }

    return res.status(200).json({ message: 'Timetable archived.' });
  } catch (error) {
    console.error('[Timetable] Delete failed:', error);
    return res.status(500).json({ message: 'Unable to delete this timetable.' });
  }
}


export async function createEventConferenceToken(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const eventId = getParam(req, 'eventId');
    if (!Types.ObjectId.isValid(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    if (event.status !== 'active' || !event.isVideoConference) {
      return res.status(403).json({
        message: 'This event does not have an active video conference.',
      });
    }

    const now = new Date();
    if (!event.endAt || now < event.startAt || now >= event.endAt) {
      return res.status(403).json({
        message: 'The video conference is available only while the event is ongoing.',
      });
    }

    const isOwner = String(event.createdBy) === userId;
    let isAuthorized = isOwner;

    if (!isAuthorized && event.scope === 'personal') {
      isAuthorized = Boolean(await EventAttendee.exists({
        event: event._id,
        user: userId,
        hiddenAt: null,
      }));
    } else if (!isAuthorized && event.scope === 'unit') {
      const unit = await getMemberUnit(userId, event.courseUnit);
      isAuthorized = Boolean(
        unit &&
        unit.institutionKey === event.institutionKey &&
        unit.courseUnitKey === event.courseUnitKey
      );
    }

    if (!isAuthorized) {
      return res.status(403).json({
        message: 'You are not an authorized attendee of this event.',
      });
    }

    const livekitUrl = process.env.LIVEKIT_URL;
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.status(503).json({
        message: 'The video-conferencing service is not configured.',
        code: 'CONFERENCE_NOT_CONFIGURED',
      });
    }

    const user = await User.findById(userId).select('displayName');
    if (!user) {
      return res.status(401).json({ message: 'Account not found.' });
    }

    let roomRecord = await EventConferenceRoom.findOne({ event: event._id });

    if (!roomRecord) {
      try {
        roomRecord = await EventConferenceRoom.create({
          event: event._id,
          roomName: `sc-event-${event._id}-${randomUUID()}`,
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        roomRecord = await EventConferenceRoom.findOne({ event: event._id });
        if (!roomRecord) throw error;
      }
    }

    const remainingSeconds = Math.max(
      1,
      Math.floor((event.endAt.getTime() - now.getTime()) / 1000),
    );

    const token = new AccessToken(apiKey, apiSecret, {
      identity: userId,
      name: user.displayName || 'Student',
      ttl: `${remainingSeconds}s`,
    });

    token.addGrant({
      roomJoin: true,
      room: roomRecord.roomName,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: [
        TrackSource.MICROPHONE,
        TrackSource.CAMERA,
      ],
      canPublishData: true,
    });

    return res.status(200).json({
      serverUrl: livekitUrl,
      token: await token.toJwt(),
      expiresIn: '10m',
    });
  } catch (error) {
    console.error('[Events] Conference token failed:', error);
    return res.status(500).json({
      message: 'Could not create event conference access.',
    });
  }
}
