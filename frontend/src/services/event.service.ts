import { api } from './api';

export type ScheduleScope = 'personal' | 'unit';

export interface ScheduleConsultantDto {
  id?: string;
  _id?: string;
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  status?: string;
}

export type EventConsultantDto = string | ScheduleConsultantDto;

export interface EventThumbnailUpload {
  thumbnailUrl: string;
  thumbnailPublicId: string;
}

export interface EventDto {
  _id: string;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  thumbnailPublicId?: string;
  scope: ScheduleScope;
  institution?: string;
  courseUnit?: string;
  createdBy: string;
  timetableId?: string;
  timetableEntryId?: string;
  host: string;
  venue?: string;
  isVideoConference?: boolean;
  startAt: string;
  endAt?: string;
  timezone: string;
  consultants: EventConsultantDto[];
  reminderOffsets: number[];
  status: 'active' | 'cancelled' | 'expired';
  createdAt?: string;
  updatedAt?: string;
  isOwner?: boolean;
  isInvited?: boolean;
}

export interface EventInviteeDto {
  id: string;
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  status?: string;
}

export interface TimetableEntryDto {
  _id?: string;
  title: string;
  dayOfWeek?: number;
  examDate?: string;
  startTime: string;
  endTime?: string;
  durationMinutes?: number;
  venue?: string;
  host?: string;
}

export interface TimetableDto {
  _id: string;
  title: string;
  scope: ScheduleScope;
  kind?: 'class' | 'study' | 'exam';
  examStartDate?: string;
  institution?: string;
  institutionKey?: string;
  courseUnit?: string;
  courseUnitKey?: string;
  createdBy: string;
  updatedBy: string;
  timezone: string;
  lessonDurationMinutes: number;
  durationExceptions?: { courseUnit: string; durationMinutes: number }[];
  entries: TimetableEntryDto[];
  reminderOffsets: number[];
  isArchived: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface EventDraft {
  title: string;
  description?: string;
  thumbnailUrl?: string;
  thumbnailPublicId?: string;
  scope: ScheduleScope;
  courseUnit?: string;
  host: string;
  venue?: string;
  isVideoConference?: boolean;
  startAt: string;
  endAt?: string;
  timezone?: string;
  consultants?: string[];
  attendees?: string[];
  reminderOffsets?: number[];
}

export interface TimetableDraft {
  title: string;
  scope: ScheduleScope;
  kind?: 'class' | 'study' | 'exam';
  examStartDate?: string;
  courseUnit?: string;
  timezone?: string;
  lessonDurationMinutes?: number;
  durationExceptions?: { courseUnit: string; durationMinutes: number }[];
  entries: TimetableEntryDto[];
  reminderOffsets?: number[];
}

export async function fetchEvents(
  scope: ScheduleScope,
  courseUnit?: string,
): Promise<EventDto[]> {
  const { data } = await api.get<{ events: EventDto[] }>(
    '/schedule/events',
    {
      params: {
        scope,
        ...(scope === 'unit' && courseUnit ? { courseUnit } : {}),
      },
    },
  );

  return data.events;
}

export async function fetchEvent(eventId: string): Promise<EventDto> {
  const { data } = await api.get<{ event: EventDto }>(
    `/schedule/events/${eventId}`,
  );
  return data.event;
}

export async function createEvent(
  draft: EventDraft,
): Promise<EventDto> {
  const { data } = await api.post<{ event: EventDto }>(
    '/schedule/events',
    draft,
  );

  return data.event;
}

export async function updateEvent(
  eventId: string,
  updates: Partial<EventDraft>,
): Promise<EventDto> {
  const { data } = await api.patch<{ event: EventDto }>(
    `/schedule/events/${eventId}`,
    updates,
  );

  return data.event;
}

export async function deleteEvent(eventId: string): Promise<void> {
  await api.delete(`/schedule/events/${eventId}`);
}

export interface EventConferenceTokenDto {
  serverUrl: string;
  token: string;
  expiresIn: string;
}

export async function fetchEventConferenceToken(
  eventId: string,
): Promise<EventConferenceTokenDto> {
  const { data } = await api.post<EventConferenceTokenDto>(
    `/schedule/events/${eventId}/conference-token`,
  );
  return data;
}

export async function fetchTimetables(
  scope: ScheduleScope,
  courseUnit?: string,
): Promise<TimetableDto[]> {
  const { data } = await api.get<{ timetables: TimetableDto[] }>(
    '/schedule/timetables',
    {
      params: {
        scope,
        ...(scope === 'unit' && courseUnit ? { courseUnit } : {}),
      },
    },
  );

  return data.timetables;
}

export async function createTimetable(
  draft: TimetableDraft,
): Promise<TimetableDto> {
  const { data } = await api.post<{ timetable: TimetableDto }>(
    '/schedule/timetables',
    draft,
  );

  return data.timetable;
}

export async function updateTimetable(
  timetableId: string,
  updates: Partial<TimetableDraft>,
): Promise<TimetableDto> {
  const { data } = await api.patch<{ timetable: TimetableDto }>(
    `/schedule/timetables/${timetableId}`,
    updates,
  );

  return data.timetable;
}

export async function deleteTimetable(
  timetableId: string,
): Promise<void> {
  await api.delete(`/schedule/timetables/${timetableId}`);
}


export async function fetchScheduleConsultants(
  scope: ScheduleScope,
  courseUnit?: string,
  query?: string,
): Promise<ScheduleConsultantDto[]> {
  const { data } = await api.get<{ users: ScheduleConsultantDto[] }>(
    '/schedule/consultants',
    {
      params: {
        scope,
        ...(scope === 'unit' && courseUnit ? { courseUnit } : {}),
        ...(query?.trim() ? { q: query.trim() } : {}),
      },
    },
  );

  return data.users || [];
}

export async function fetchEventInvitees(
  query?: string,
): Promise<EventInviteeDto[]> {
  const { data } = await api.get<{ users: EventInviteeDto[] }>(
    '/schedule/invitees',
    {
      params: query?.trim() ? { q: query.trim() } : {},
    },
  );

  return data.users || [];
}

export async function hideInvitedEvent(eventId: string): Promise<void> {
  await api.post(`/schedule/events/${eventId}/hide`);
}

export async function uploadEventThumbnail(
  uri: string,
): Promise<EventThumbnailUpload> {
  if (!uri.startsWith('file://') && !uri.startsWith('content://')) {
    throw new Error('Please select the image again before uploading.');
  }

  const path = uri.split('?')[0];
  const extension = path.split('.').pop()?.toLowerCase() || 'jpg';
  const mimeTypes: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };

  if (!mimeTypes[extension]) {
    throw new Error('Choose a JPG, PNG, or WebP image.');
  }

  const form = new FormData();
  form.append('thumbnail', {
    uri,
    name: `event-thumbnail-${Date.now()}.${extension}`,
    type: mimeTypes[extension],
  } as any);

  const { data } = await api.post<EventThumbnailUpload>(
    '/schedule/events/thumbnail',
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );

  return data;
}
