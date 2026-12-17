// src/screens/LiveEventsScreen.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  View,
  Text,
  Animated as RNAnimated,
  Dimensions,
  Easing,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  Image,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { createCallInvitation } from '../services/call.service';
import { useFocusEffect } from '@react-navigation/native';
import { fetchAcademicProfile } from '../services/academic-profile.service';
import {
  EventDto,
  EventInviteeDto,
  ScheduleScope,
  TimetableDto,
  fetchEvents,
  fetchEvent,
  fetchTimetables,
  createTimetable,
  updateEvent,
  deleteEvent,
  updateTimetable,
  deleteTimetable,
  createEvent,
  fetchScheduleConsultants,
  fetchEventInvitees,
  hideInvitedEvent,
  uploadEventThumbnail,
  ScheduleConsultantDto,
  fetchEventConferenceToken,
} from '../services/event.service';

export interface Consultant {
  id: string;
  name: string;
  username?: string;
  avatar?: string;
}

type TimetableGridRow = {
  time: string;
  cells: Record<number, string>;
  entryIds?: Record<number, string>;
};

const formatLocalDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const parseLocalDate = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
};

const addLocalDays = (value: string, days: number) => {
  const date = parseLocalDate(value);
  date.setDate(date.getDate() + days);
  return formatLocalDate(date);
};

const getDateKeyInTimezone = (timestamp: number, timezone: string) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));

  const values: Record<string, string> = {};
  parts.forEach((part) => {
    if (part.type !== 'literal') values[part.type] = part.value;
  });

  return `${values.year}-${values.month}-${values.day}`;
};

const subtractCalendarDateDays = (value: string, days: number) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - days));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
};

const getExamDateKey = (value: string, timezone: string) => {
  const dateOnly = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateOnly) return dateOnly[1];

  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return null;

  return getDateKeyInTimezone(timestamp, timezone);
};

const getClassTimetableExpiry = (
  timetable: TimetableDto,
  allTimetables: TimetableDto[],
) => {
  if (timetable.kind !== 'class') return null;

  const normalize = (value?: string) =>
    (value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

  const matchingExams = allTimetables
    .filter((exam) => {
      if (
        exam.kind !== 'exam' ||
        exam.isArchived ||
        exam.scope !== timetable.scope ||
        !exam.examStartDate
      ) return false;

      if (timetable.scope === 'personal') {
        return exam.createdBy === timetable.createdBy;
      }

      if (timetable.scope === 'unit') {
        return (
          !!normalize(timetable.courseUnitKey) &&
          !!normalize(timetable.institutionKey) &&
          normalize(exam.courseUnitKey) === normalize(timetable.courseUnitKey) &&
          normalize(exam.institutionKey) === normalize(timetable.institutionKey)
        );
      }

      return false;
    })
    .map((exam) => {
      const timezone = exam.timezone || 'Africa/Nairobi';
      const examDate = getExamDateKey(exam.examStartDate!, timezone);
      return examDate
        ? { examDate, timezone, cutoff: subtractCalendarDateDays(examDate, 7) }
        : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => a.examDate.localeCompare(b.examDate));

  return matchingExams[0] || null;
};

const getMondayOfLocalWeek = (value: string) => {
  const date = parseLocalDate(value);
  const daysSinceMonday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - daysSinceMonday);
  return formatLocalDate(date);
};

const TIMETABLE_DAYS = [
  { label: 'Monday', day: 1 },
  { label: 'Tuesday', day: 2 },
  { label: 'Wednesday', day: 3 },
  { label: 'Thursday', day: 4 },
  { label: 'Friday', day: 5 },
  { label: 'Saturday', day: 6 },
  { label: 'Sunday', day: 0 },
];

export interface EventItem {
  id: string;
  title: string;
  status: 'View' | 'Join' | 'Completed' | 'Ongoing' | 'Expired';
  day: string;
  time: string;
  type: 'general' | 'personal';
  host?: string;
  venue?: string;
  thumbnail?: string;
  consultants?: Consultant[];
  sortAt?: number;
  kind?: 'event' | 'lesson';
  timetableId?: string;
  timetableEntryId?: string;
  isOwner?: boolean;
  isInvited?: boolean;
  isVideoConference?: boolean;
  startAt?: string;
  endAt?: string;
  recurrenceDayOfWeek?: number;
  recurrenceStartTime?: string;
  recurrenceTimezone?: string;
  recurrenceDurationMinutes?: number;
  timetableKind?: 'class' | 'study';
  expiryDate?: string;
  expiryTimezone?: string;
}

export function mapEventDtoToItem(
  event: EventDto,
  type: 'general' | 'personal',
): EventItem {
  const start = new Date(event.startAt);
  const end = event.endAt ? new Date(event.endAt) : null;
  const now = new Date();

  let status: EventItem['status'];
  if (event.status === 'expired') {
    status = 'Completed';
  } else if (now < start) {
    status = 'View';
  } else if (end ? now >= end : now.toDateString() !== start.toDateString()) {
    status = 'Completed';
  } else {
    status = 'Ongoing';
  }

  return {
    id: event._id,
    title: event.title,
    status,
    day: Number.isNaN(start.getTime())
      ? ''
      : start.toLocaleDateString(undefined, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }),
    time: Number.isNaN(start.getTime())
      ? ''
      : start.toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
        }),
    type,
    host: event.host,
    venue: event.venue,
    thumbnail: event.thumbnailUrl,
    consultants: (event.consultants || []).flatMap((entry) => {
      if (typeof entry === 'string') return [];

      const consultantId = entry.id || entry._id;
      if (!consultantId) return [];

      const name = entry.displayName || entry.username || 'Student';
      return [{
        id: consultantId,
        name,
        username: entry.username,
        avatar: entry.avatarUrl,
      }];
    }),
    sortAt: start.getTime(),
    kind: event.timetableId && event.timetableEntryId ? 'lesson' : 'event',
    timetableId: event.timetableId,
    timetableEntryId: event.timetableEntryId,
    isOwner: event.isOwner,
    isInvited: event.isInvited,
    isVideoConference: event.isVideoConference,
    startAt: event.startAt,
    endAt: event.endAt,
  };
}

/**
 * Calculate the next occurrence using the timetable's own timezone.
 * JavaScript weekday numbering: Sunday=0, Monday=1, ..., Saturday=6.
 */
function getNextLessonOccurrence(
  dayOfWeek: number,
  startTime: string,
  timezone: string,
  durationMinutes: number = 180,
): { timestamp: number; day: string; time: string } {
  const now = new Date();

  const dateParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(now);

  const getPart = (type: string) =>
    dateParts.find((part) => part.type === type)?.value || '';

  const year = Number(getPart('year'));
  const month = Number(getPart('month'));
  const date = Number(getPart('day'));

  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const currentDay = weekdayNames.indexOf(getPart('weekday'));

  const [hour, minute] = startTime.split(':').map(Number);
  const currentClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);

  const [currentHour, currentMinute] = currentClock.split(':').map(Number);
  const currentMinutes = currentHour * 60 + currentMinute;
  const startMinutes = hour * 60 + minute;

  let daysAhead = (dayOfWeek - currentDay + 7) % 7;

  if (daysAhead === 0) {
    // Today is the scheduled day. Keep today's occurrence until it ends.
    if (currentMinutes >= startMinutes + durationMinutes) {
      daysAhead = 7;
    }
  } else {
    // Also retain yesterday's occurrence if a lesson crosses midnight.
    const daysSinceScheduledDay = (currentDay - dayOfWeek + 7) % 7;
    const elapsedMinutes =
      daysSinceScheduledDay * 1440 + currentMinutes - startMinutes;

    if (elapsedMinutes >= 0 && elapsedMinutes < durationMinutes) {
      daysAhead = -daysSinceScheduledDay;
    }
  }

  const target = new Date(Date.UTC(year, month - 1, date + daysAhead));
  const targetYear = target.getUTCFullYear();
  const targetMonth = target.getUTCMonth() + 1;
  const targetDate = target.getUTCDate();

  // Convert the timetable's local wall-clock time to a UTC timestamp.
  const desiredUtc = Date.UTC(
    targetYear,
    targetMonth - 1,
    targetDate,
    hour,
    minute,
  );

  let timestamp = desiredUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp));

    const values: Record<string, number> = {};
    parts.forEach((part) => {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
    });

    const representedUtc = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
    );

    timestamp += desiredUtc - representedUtc;
  }

  const displayDate = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(timestamp));

  const displayTime = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(timestamp));

  return { timestamp, day: displayDate, time: displayTime };
}

export function mapTimetableDtoToItems(
  timetable: TimetableDto,
  type: 'general' | 'personal',
  allTimetables: TimetableDto[] = [timetable],
): EventItem[] {
  if (timetable.kind === 'exam') return [];

  const expiry = getClassTimetableExpiry(timetable, allTimetables);

  return timetable.entries.map((entry) => {
    if (entry.dayOfWeek === undefined) {
      throw new Error('Weekly timetable entry is missing its day of week.');
    }

    const normalizeCourseUnit = (value: string) =>
      value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

    const matchingException = timetable.durationExceptions?.find(
      (exception) =>
        normalizeCourseUnit(exception.courseUnit) ===
        normalizeCourseUnit(entry.title)
    );

    const durationMinutes =
      entry.durationMinutes ??
      matchingException?.durationMinutes ??
      timetable.lessonDurationMinutes ??
      180;

    const timezone = timetable.timezone || 'Africa/Nairobi';
    const occurrence = getNextLessonOccurrence(
      entry.dayOfWeek,
      entry.startTime,
      timezone,
      durationMinutes,
    );

    const endTimestamp =
      occurrence.timestamp + durationMinutes * 60 * 1000;
    const occurrenceDate = expiry
      ? getDateKeyInTimezone(occurrence.timestamp, expiry.timezone)
      : null;
    const expiredByExam = !!(
      expiry && occurrenceDate && occurrenceDate >= expiry.cutoff
    );

    const now = Date.now();
    const status: EventItem['status'] = expiredByExam
      ? 'Completed'
      : now >= occurrence.timestamp && now < endTimestamp
        ? 'Ongoing'
        : 'View';

    return {
      id: `lesson:${timetable._id}:${entry._id || `${entry.dayOfWeek}-${entry.startTime}-${entry.title}`}`,
      title: entry.title,
      status,
      day: occurrence.day,
      time: occurrence.time,
      type,
      host: entry.host,
      venue: entry.venue,
      sortAt: occurrence.timestamp,
      kind: 'lesson',
      timetableId: timetable._id,
      timetableEntryId: entry._id,
      startAt: new Date(occurrence.timestamp).toISOString(),
      endAt: new Date(endTimestamp).toISOString(),
      recurrenceDayOfWeek: entry.dayOfWeek,
      recurrenceStartTime: entry.startTime,
      recurrenceTimezone: timezone,
      recurrenceDurationMinutes: durationMinutes,
      timetableKind: timetable.kind === 'class' ? 'class' : 'study',
      expiryDate: expiry?.cutoff,
      expiryTimezone: expiry?.timezone,
      consultants: [],
    };
  });
}

export function EventDetailModal({
  visible,
  onClose,
  selectedEvent,
  navigation,
}: {
  visible: boolean;
  onClose: () => void;
  selectedEvent: EventItem | null;
  navigation: any;
}) {
  const insets = useSafeAreaInsets();
  const [startingConsultantId, setStartingConsultantId] = useState<string | null>(null);
  const [consultantCallError, setConsultantCallError] = useState('');
  const [joiningConference, setJoiningConference] = useState(false);
  const [conferenceError, setConferenceError] = useState('');

  const modalTranslateY = useRef(
    new RNAnimated.Value(Dimensions.get('window').height)
  ).current;

  useEffect(() => {
    if (!visible) {
      modalTranslateY.setValue(Dimensions.get('window').height);
      return;
    }

    modalTranslateY.setValue(Dimensions.get('window').height);

    const entrance = RNAnimated.timing(modalTranslateY, {
      toValue: 0,
      duration: 1000,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });

    entrance.start();

    return () => entrance.stop();
  }, [visible, modalTranslateY]);

  const handleJoinConference = async () => {
    if (
      !selectedEvent?.isVideoConference ||
      selectedEvent.status !== 'Ongoing' ||
      joiningConference
    ) return;

    setJoiningConference(true);
    setConferenceError('');
    try {
      const credentials = await fetchEventConferenceToken(selectedEvent.id);
      onClose();
      const rootNavigation = navigation.getParent() || navigation;
      rootNavigation.navigate('EventConference', {
        eventId: selectedEvent.id,
        eventTitle: selectedEvent.title,
        serverUrl: credentials.serverUrl,
        token: credentials.token,
      });
    } catch (error: any) {
      setConferenceError(
        error?.response?.data?.message ||
        error?.message ||
        'Could not join this conference. Please try again.'
      );
    } finally {
      setJoiningConference(false);
    }
  };

  const handleCallConsultant = async (consultant: Consultant) => {
    if (startingConsultantId) return;

    if (!/^[a-f\d]{24}$/i.test(consultant.id)) {
      setConsultantCallError('This consultant does not have a valid account ID for calling.');
      return;
    }

    setStartingConsultantId(consultant.id);
    setConsultantCallError('');
    try {
      const invitation = await createCallInvitation(consultant.id, 'audio');
      onClose();
      const rootNavigation = navigation.getParent() || navigation;
      rootNavigation.navigate('Call', { callId: invitation._id });
    } catch (error: any) {
      setConsultantCallError(
        error?.response?.data?.message ||
        error?.message ||
        'Could not start the call. Please try again.'
      );
    } finally {
      setStartingConsultantId(null);
    }
  };

  const handleMessageConsultant = (consultant: Consultant) => {
    onClose();

    const rootNavigation = navigation.getParent() || navigation;

    rootNavigation.navigate('ChatModal', {
      participantId: consultant.id,
      conversationName: consultant.name,
    });
  };

  if (!selectedEvent) {
    return null;
  }

  const modalStatus =
    selectedEvent.status === 'Ongoing'
      ? 'Ongoing'
      : selectedEvent.status === 'Completed' ||
          selectedEvent.status === 'Expired'
        ? 'Completed'
        : 'Upcoming';

  return (
    <>
      <Modal
        visible={visible}
        animationType="none"
        onRequestClose={onClose}
      >
      <RNAnimated.View
        style={[
          styles.fullScreenModalContainer,
          { transform: [{ translateY: modalTranslateY }] },
        ]}
      >
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitleText}>
            {selectedEvent.title}
          </Text>

          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
          >
            <Ionicons
              name="close"
              size={26}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
        </View>

        <ScrollView
          contentContainerStyle={styles.modalBodyScroll}
          showsVerticalScrollIndicator={false}
        >
          {selectedEvent.thumbnail ? (
            <View style={styles.thumbnailContainer}>
              <Image
                source={{ uri: selectedEvent.thumbnail }}
                style={styles.thumbnailImage}
              />
            </View>
          ) : null}

          <View style={styles.eventDetailsBox}>
            <Text style={styles.detailText}>
              <Text style={styles.boldLabel}>Host :</Text>{' '}
              {selectedEvent.host || 'N/A'}
            </Text>

            <Text style={styles.detailText}>
              <Text style={styles.boldLabel}>Venue :</Text>{' '}
              {selectedEvent.venue || 'N/A'}
            </Text>

            <Text style={styles.detailText}>
              <Text style={styles.boldLabel}>Time :</Text>{' '}
              {selectedEvent.time}
            </Text>

            <Text style={styles.detailText}>
              <Text style={styles.boldLabel}>Status :</Text>{' '}
              {modalStatus}
            </Text>
          </View>

          <Text style={styles.consultantsHeader}>
            Consultants
          </Text>

          {selectedEvent.consultants &&
          selectedEvent.consultants.length > 0 ? (
            selectedEvent.consultants.map((consultant) => (
              <View
                key={consultant.id}
                style={styles.consultantRow}
              >
                <Text style={styles.consultantName}>
                  {consultant.name}
                </Text>

                <View style={styles.consultantActions}>
                  <TouchableOpacity
                    style={styles.consultantIconButton}
                    onPress={() => void handleCallConsultant(consultant)}
                    disabled={!!startingConsultantId}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${consultant.name}`}
                  >
                    {startingConsultantId === consultant.id ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Ionicons
                        name="call-outline"
                        size={22}
                        color={colors.textPrimary}
                      />
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.consultantIconButton}
                    onPress={() =>
                      handleMessageConsultant(consultant)
                    }
                  >
                    <Ionicons
                      name="chatbox-outline"
                      size={22}
                      color={colors.textPrimary}
                    />
                  </TouchableOpacity>
                </View>
              </View>
            ))
          ) : (
            <Text style={styles.noConsultantsText}>
              No consultants assigned.
            </Text>
          )}
        </ScrollView>

        {selectedEvent.isVideoConference && selectedEvent.status === 'Ongoing' ? (
          <TouchableOpacity
            onPress={() => void handleJoinConference()}
            disabled={joiningConference}
            accessibilityRole="button"
            style={{
              marginHorizontal: 18,
              marginTop: 10,
              marginBottom: Math.max(insets.bottom + 12, 24),
              minHeight: 52,
              borderRadius: 13,
              backgroundColor: '#F4C542',
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
            }}
          >
            {joiningConference ? (
              <ActivityIndicator color="#222222" />
            ) : (
              <>
                <Ionicons name="videocam" size={21} color="#222222" />
                <Text style={{ color: '#222222', fontWeight: '800', fontSize: 16, marginLeft: 9 }}>
                  Join conference
                </Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </RNAnimated.View>
    </Modal>

    <Modal
      visible={!!conferenceError}
      transparent
      animationType="fade"
      onRequestClose={() => setConferenceError('')}
    >
      <View style={{
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
      }}>
        <View style={{
          width: '100%',
          maxWidth: 360,
          backgroundColor: colors.surface,
          borderRadius: 16,
          padding: 20,
          borderWidth: 1,
          borderColor: colors.border,
        }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 10 }}>
            Could not join conference
          </Text>
          <Text style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 18 }}>
            {conferenceError}
          </Text>
          <TouchableOpacity
            onPress={() => setConferenceError('')}
            style={{ alignSelf: 'flex-end', padding: 8 }}
          >
            <Text style={{ color: colors.primary, fontWeight: '700' }}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>

    <Modal
      visible={!!consultantCallError}
      transparent
      animationType="fade"
      onRequestClose={() => setConsultantCallError('')}
    >
      <View style={{
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
      }}>
        <View style={{
          width: '100%',
          maxWidth: 360,
          backgroundColor: colors.surface,
          borderRadius: 16,
          padding: 20,
          borderWidth: 1,
          borderColor: colors.border,
        }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, marginBottom: 10 }}>
            Call could not start
          </Text>
          <Text style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 18 }}>
            {consultantCallError}
          </Text>
          <TouchableOpacity
            onPress={() => setConsultantCallError('')}
            style={{ alignSelf: 'flex-end', padding: 8 }}
          >
            <Text style={{ color: colors.primary, fontWeight: '700' }}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
    </>
  );
}

export default function EventsScreen({
  navigation,
  route,
}: {
  navigation: any;
  route?: { params?: { openCreateEvent?: boolean; openEventId?: string } };
}) {
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState<
    'general' | 'personal'
  >('general');

  const [events, setEvents] = useState<EventItem[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(true);
  const [eventsError, setEventsError] = useState('');
  const eventsRequestId = useRef(0);

  const [selectedEvent, setSelectedEvent] =
    useState<EventItem | null>(null);

  const [modalVisible, setModalVisible] = useState(false);

  const [timetableVisible, setTimetableVisible] = useState(false);
  const [timetableChoiceVisible, setTimetableChoiceVisible] = useState(false);
  const [timetableKind, setTimetableKind] = useState<'class' | 'study' | 'exam'>('class');
  const [timetableToast, setTimetableToast] = useState('');
  const [timetableTitle, setTimetableTitle] = useState('');
  const [lessonDurationMinutes, setLessonDurationMinutes] = useState('180');
  const [durationExceptions, setDurationExceptions] = useState<
    { courseUnit: string; durationMinutes: string }[]
  >([]);
  const [durationExceptionPickerIndex, setDurationExceptionPickerIndex] =
    useState<number | null>(null);
  const [timetableRows, setTimetableRows] = useState<TimetableGridRow[]>([
    { time: '09:00', cells: {} },
  ]);
  const [examStartDate, setExamStartDate] = useState(formatLocalDate(new Date()));
  const [examStartDatePickerVisible, setExamStartDatePickerVisible] = useState(false);
  const [examWeeks, setExamWeeks] = useState<TimetableGridRow[][]>([
    [{ time: '09:00', cells: {} }],
  ]);
  const [showWeekendDays, setShowWeekendDays] = useState(false);
  const [reminderOffsets, setReminderOffsets] = useState<number[]>([15]);
  const [timetableSaving, setTimetableSaving] = useState(false);
  const [timetableError, setTimetableError] = useState('');
  const [timetableSuccess, setTimetableSuccess] = useState('');

  const [actionMenuItem, setActionMenuItem] = useState<EventItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EventItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const [editingTimetable, setEditingTimetable] = useState<TimetableDto | null>(null);
  const [editingEvent, setEditingEvent] = useState<EventItem | null>(null);
  const [editEventTitle, setEditEventTitle] = useState('');
  const [editEventHost, setEditEventHost] = useState('');
  const [editEventVenue, setEditEventVenue] = useState('');

  // Event creation form
  const [eventFormVisible, setEventFormVisible] = useState(false);
  const [eventSaving, setEventSaving] = useState(false);
  const [eventFormError, setEventFormError] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  const [eventHost, setEventHost] = useState('');
  const [eventVenue, setEventVenue] = useState('');
  const [eventIsVideoConference, setEventIsVideoConference] = useState(false);
  const [eventStart, setEventStart] = useState(
    new Date(Date.now() + 60 * 60 * 1000)
  );
  const [eventEnd, setEventEnd] = useState(
    new Date(Date.now() + 2 * 60 * 60 * 1000)
  );
  const [eventPicker, setEventPicker] = useState<
    null | 'startDate' | 'startTime' | 'endDate' | 'endTime'
  >(null);
  const [eventThumbnailUri, setEventThumbnailUri] = useState('');
  const [eventUnits, setEventUnits] = useState<string[]>([]);
  const [eventCourseUnit, setEventCourseUnit] = useState('');
  const [consultantQuery, setConsultantQuery] = useState('');
  const [consultantResults, setConsultantResults] = useState<ScheduleConsultantDto[]>([]);
  const [selectedConsultants, setSelectedConsultants] = useState<string[]>([]);
  const [consultantsLoading, setConsultantsLoading] = useState(false);
  const [inviteeQuery, setInviteeQuery] = useState('');
  const [inviteeResults, setInviteeResults] = useState<EventInviteeDto[]>([]);
  const [selectedInvitees, setSelectedInvitees] = useState<string[]>([]);
  const [inviteesLoading, setInviteesLoading] = useState(false);
  const [eventReminderOffsets, setEventReminderOffsets] = useState<number[]>([15]);

  const [eventScope, setEventScope] = useState<ScheduleScope>('personal');

  const openEventEditor = async (scope: ScheduleScope) => {
    setEventScope(scope);
    setEventFormError('');
    setEventTitle('');
    setEventDescription('');
    setEventHost('');
    setEventVenue('');
    setEventIsVideoConference(false);
    setEventStart(new Date(Date.now() + 60 * 60 * 1000));
    setEventEnd(new Date(Date.now() + 2 * 60 * 60 * 1000));
    setEventPicker(null);
    setEventThumbnailUri('');
    setConsultantQuery('');
    setConsultantResults([]);
    setSelectedConsultants([]);
    setInviteeQuery('');
    setInviteeResults([]);
    setSelectedInvitees([]);
    setInviteesLoading(false);
    setEventReminderOffsets([15]);
    setEventCourseUnit('');
    setEventUnits([]);
    setEventFormVisible(true);

    try {
      if (scope === 'personal') {
        setConsultantsLoading(true);
        setInviteesLoading(true);
        const [consultants, invitees] = await Promise.all([
          fetchScheduleConsultants('personal'),
          fetchEventInvitees(),
        ]);
        setConsultantResults(consultants);
        setInviteeResults(invitees);
      } else {
        const profile = await fetchAcademicProfile();
        const profileData = profile as any;
        const units = [...new Set([
          ...(profileData.mainUnits || []),
          ...(profileData.commonUnits || []),
          ...(profileData.otherUnits || []),
        ].map((unit: unknown) => String(unit).trim()).filter(Boolean))];

        setEventUnits(units);
        const preferred = String(profileData.activeUnit || '').trim();
        const initialUnit = preferred && units.includes(preferred)
          ? preferred
          : units[0] || '';
        setEventCourseUnit(initialUnit);

        if (!initialUnit) {
          setEventFormError('No course units were found in your academic profile.');
        } else {
          setConsultantsLoading(true);
          const users = await fetchScheduleConsultants('unit', initialUnit);
          setConsultantResults(users);
        }
      }
    } catch (error: any) {
      setEventFormError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to load the event setup information.'
      );
    } finally {
      setConsultantsLoading(false);
      setInviteesLoading(false);
    }
  };

  const changeEventCourseUnit = async (unit: string) => {
    setEventCourseUnit(unit);
    setSelectedConsultants([]);
    setConsultantResults([]);
    setConsultantsLoading(true);
    setEventFormError('');

    try {
      const users = await fetchScheduleConsultants('unit', unit, consultantQuery);
      setConsultantResults(users);
    } catch (error: any) {
      setEventFormError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to load consultants for this course unit.'
      );
    } finally {
      setConsultantsLoading(false);
    }
  };

  const searchEventConsultants = async () => {
    setConsultantsLoading(true);
    setEventFormError('');

    try {
      const users = await fetchScheduleConsultants(
        eventScope,
        eventScope === 'unit' ? eventCourseUnit : undefined,
        consultantQuery,
      );
      setConsultantResults(users);
    } catch (error: any) {
      setEventFormError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to search consultants.'
      );
    } finally {
      setConsultantsLoading(false);
    }
  };

  const searchEventInvitees = async () => {
    setInviteesLoading(true);
    setEventFormError('');
    try {
      const users = await fetchEventInvitees(inviteeQuery);
      setInviteeResults(users);
    } catch (error: any) {
      setEventFormError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to search students to invite.'
      );
    } finally {
      setInviteesLoading(false);
    }
  };

  const toggleEventInvitee = (id: string) => {
    setSelectedInvitees((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 100) {
        setEventFormError('You can invite up to 100 students.');
        return current;
      }
      setEventFormError('');
      return [...current, id];
    });
  };

  const toggleEventConsultant = (id: string) => {
    setSelectedConsultants((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 20) {
        setEventFormError('You can select up to 20 consultants.');
        return current;
      }
      setEventFormError('');
      return [...current, id];
    });
  };

  const pickEventThumbnail = async () => {
    setEventFormError('');
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      setEventFormError('Allow photo-library access to select an event thumbnail.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.85,
    });

    if (!result.canceled && result.assets?.[0]?.uri) {
      setEventThumbnailUri(result.assets[0].uri);
    }
  };

  const toggleEventReminder = (offset: number) => {
    setEventReminderOffsets((current) =>
      current.includes(offset)
        ? current.filter((item) => item !== offset)
        : [...current, offset].sort((a, b) => b - a)
    );
  };

  const handleCreateEvent = async () => {
    setEventFormError('');

    const title = eventTitle.trim();
    const host = eventHost.trim();

    if (!title) {
      setEventFormError('Please enter an event title.');
      return;
    }
    if (!host) {
      setEventFormError('Please enter the event host.');
      return;
    }
    if (eventEnd <= eventStart) {
      setEventFormError('The event end time must be later than its start time.');
      return;
    }
    if (eventScope === 'unit' && !eventCourseUnit) {
      setEventFormError('Select the course unit for this shared event.');
      return;
    }

    setEventSaving(true);

    try {
      let thumbnail: { thumbnailUrl: string; thumbnailPublicId: string } | null = null;

      if (eventThumbnailUri) {
        thumbnail = await uploadEventThumbnail(eventThumbnailUri);
      }

      await createEvent({
        title,
        description: eventDescription.trim() || undefined,
        ...(thumbnail ? {
          thumbnailUrl: thumbnail.thumbnailUrl,
          thumbnailPublicId: thumbnail.thumbnailPublicId,
        } : {}),
        scope: eventScope,
        ...(eventScope === 'unit' ? { courseUnit: eventCourseUnit } : {}),
        host,
        venue: eventVenue.trim() || undefined,
        isVideoConference: eventIsVideoConference,
        startAt: eventStart.toISOString(),
        endAt: eventEnd.toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Nairobi',
        consultants: selectedConsultants,
        ...(eventScope === 'personal' ? { attendees: selectedInvitees } : {}),
        reminderOffsets: eventReminderOffsets,
      });

      setEventFormVisible(false);
      await loadEvents();
    } catch (error: any) {
      setEventFormError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to create this event.'
      );
    } finally {
      setEventSaving(false);
    }
  };

  const openTimetableEditor = (kind: 'class' | 'study' | 'exam' = 'class') => {
    setTimetableKind(kind);
    setTimetableTitle('');
    setLessonDurationMinutes('180');
    setDurationExceptions([]);
    setDurationExceptionPickerIndex(null);
    setTimetableRows([{ time: '09:00', cells: {} }]);
    setExamStartDate(formatLocalDate(new Date()));
    setExamStartDatePickerVisible(false);
    setExamWeeks([[{ time: '09:00', cells: {} }]]);
    setShowWeekendDays(kind === 'study');
    setReminderOffsets([15]);
    setTimetableError('');
    setTimetableSuccess('');
    setEditingTimetable(null);
    setTimetableVisible(true);
  };

  const openEditItem = async (item: EventItem) => {
    setActionMenuItem(null);
    setActionError('');

    if (item.kind === 'lesson' && item.timetableId) {
      setTimetableError('');
      setTimetableSuccess('');
      setActionBusy(true);

      try {
        let matches: TimetableDto[] = [];

        if (activeTab === 'personal') {
          matches = await fetchTimetables('personal');
        } else {
          const profile = await fetchAcademicProfile();
          const units = [...new Set([
            ...profile.mainUnits,
            ...profile.commonUnits,
            ...(profile.otherUnits || []),
          ].map((unit) => unit.trim()).filter(Boolean))];

          const results = await Promise.allSettled(
            units.map((unit) => fetchTimetables('unit', unit))
          );

          matches = results.flatMap((result) =>
            result.status === 'fulfilled' ? result.value : []
          );
        }

        const timetable = matches.find((entry) => entry._id === item.timetableId);
        if (!timetable) {
          throw new Error('This timetable could not be found. Refresh and try again.');
        }

        // Keep one row per saved weekly entry so duplicate day/time entries
        // remain visible and are not overwritten in the editing grid.
        const rows: TimetableGridRow[] = timetable.kind === 'exam' ? [] :
          timetable.entries.map((entry) => ({
            time: entry.startTime,
            cells: { [entry.dayOfWeek as number]: entry.title },
            entryIds: entry._id ? { [entry.dayOfWeek as number]: entry._id } : {},
          }));

        const isExamTimetable = timetable.kind === 'exam';
        const datedExamEntries = isExamTimetable
          ? timetable.entries.filter((entry) => entry.examDate)
          : [];
        const earliestExamDate = datedExamEntries
          .map((entry) => entry.examDate as string)
          .sort()[0];
        const savedExamStartDate = timetable.examStartDate || earliestExamDate || formatLocalDate(new Date());
        const examStart = parseLocalDate(getMondayOfLocalWeek(savedExamStartDate));
        const loadedExamWeeks: TimetableGridRow[][] = [[{ time: '09:00', cells: {} }]];

        if (isExamTimetable) {
          for (const entry of timetable.entries) {
            const entryDate = entry.examDate || savedExamStartDate;
            const date = parseLocalDate(entryDate);
            const offset = Math.round((date.getTime() - examStart.getTime()) / 86400000);
            const safeOffset = offset >= 0 ? offset : 0;
            const weekIndex = Math.floor(safeOffset / 7);
            const dayIndex = safeOffset % 7;

            while (loadedExamWeeks.length <= weekIndex) {
              loadedExamWeeks.push([{ time: '09:00', cells: {} }]);
            }

            loadedExamWeeks[weekIndex].push({
              time: entry.startTime,
              cells: { [dayIndex]: entry.title },
              entryIds: entry._id ? { [dayIndex]: entry._id } : {},
            });
          }

          for (let index = 0; index < loadedExamWeeks.length; index += 1) {
            loadedExamWeeks[index] = loadedExamWeeks[index].filter(
              (row, rowIndex) => rowIndex !== 0 || Object.keys(row.cells).length > 0
            );
            if (!loadedExamWeeks[index].length) {
              loadedExamWeeks[index] = [{ time: '09:00', cells: {} }];
            }
          }
        }

        setEditingTimetable(timetable);
        setTimetableKind(timetable.kind === 'exam' ? 'exam' : timetable.kind === 'study' ? 'study' : 'class');
        setExamStartDate(savedExamStartDate);
        setExamStartDatePickerVisible(false);
        setExamWeeks(isExamTimetable ? loadedExamWeeks : [[{ time: '09:00', cells: {} }]]);
        setTimetableTitle(timetable.title);
        setLessonDurationMinutes(String(timetable.lessonDurationMinutes || 180));
        setDurationExceptions(
          (timetable.durationExceptions || []).map((item) => ({
            courseUnit: item.courseUnit,
            durationMinutes: String(item.durationMinutes),
          }))
        );
        setDurationExceptionPickerIndex(null);
        setTimetableRows(
          rows.length ? rows : [{ time: '09:00', cells: {} }]
        );
        setShowWeekendDays(
          timetable.kind === 'study' ||
          timetable.entries.some((entry) => entry.dayOfWeek === 0 || entry.dayOfWeek === 6)
        );
        setReminderOffsets(timetable.reminderOffsets || []);
        setTimetableVisible(true);
      } catch (error: any) {
        setActionError(
          error?.response?.data?.message ||
          error?.message ||
          'Unable to open this timetable.'
        );
      } finally {
        setActionBusy(false);
      }

      return;
    }

    setEditingEvent(item);
    setEditEventTitle(item.title);
    setEditEventHost(item.host || '');
    setEditEventVenue(item.venue || '');
  };

  const saveEventEdits = async () => {
    if (!editingEvent) return;

    const title = editEventTitle.trim();
    if (!title) {
      setActionError('Please enter an event title.');
      return;
    }

    setActionBusy(true);
    setActionError('');

    try {
      await updateEvent(editingEvent.id, {
        title,
        host: editEventHost.trim(),
        venue: editEventVenue.trim(),
      });

      setEditingEvent(null);
      await loadEvents();
    } catch (error: any) {
      setActionError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to update this event.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const confirmDeleteItem = async () => {
    if (!deleteTarget) return;

    setActionBusy(true);
    setActionError('');

    try {
      if (deleteTarget.kind === 'lesson' && deleteTarget.timetableId) {
        await deleteTimetable(deleteTarget.timetableId);

        setEvents((currentEvents) =>
          currentEvents.filter(
            (item) => item.timetableId !== deleteTarget.timetableId
          )
        );
      } else if (deleteTarget.isInvited && !deleteTarget.isOwner) {
        await hideInvitedEvent(deleteTarget.id);

        setEvents((currentEvents) =>
          currentEvents.filter((item) => item.id !== deleteTarget.id)
        );
      } else if (deleteTarget.isOwner) {
        await deleteEvent(deleteTarget.id);

        setEvents((currentEvents) =>
          currentEvents.filter((item) => item.id !== deleteTarget.id)
        );
      } else {
        throw new Error('Only the event creator can delete this event.');
      }

      setDeleteTarget(null);
    } catch (error: any) {
      setActionError(
        error?.response?.data?.message ||
        error?.message ||
        'Unable to delete this item.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const updateTimetableCell = (
    rowIndex: number,
    day: number,
    value: string,
  ) => {
    setTimetableRows((current) =>
      current.map((row, index) =>
        index === rowIndex
          ? { ...row, cells: { ...row.cells, [day]: value } }
          : row
      )
    );
  };

  const updateTimetableTime = (rowIndex: number, value: string) => {
    setTimetableRows((current) =>
      current.map((row, index) =>
        index === rowIndex ? { ...row, time: value } : row
      )
    );
  };

  const updateExamCell = (
    weekIndex: number,
    rowIndex: number,
    dayIndex: number,
    value: string,
  ) => {
    setExamWeeks((current) => current.map((week, currentWeekIndex) =>
      currentWeekIndex !== weekIndex
        ? week
        : week.map((row, currentRowIndex) =>
            currentRowIndex !== rowIndex
              ? row
              : { ...row, cells: { ...row.cells, [dayIndex]: value } }
          )
    ));
  };

  const updateExamTime = (weekIndex: number, rowIndex: number, value: string) => {
    setExamWeeks((current) => current.map((week, currentWeekIndex) =>
      currentWeekIndex !== weekIndex
        ? week
        : week.map((row, currentRowIndex) =>
            currentRowIndex === rowIndex ? { ...row, time: value } : row
          )
    ));
  };

  const addExamRow = (weekIndex: number) => {
    setExamWeeks((current) => current.map((week, index) =>
      index === weekIndex ? [...week, { time: '09:00', cells: {} }] : week
    ));
  };

  const addExamWeek = () => {
    setExamWeeks((current) => [...current, [{ time: '09:00', cells: {} }]]);
  };

  const toggleReminderOffset = (offset: number) => {
    setReminderOffsets((current) =>
      current.includes(offset)
        ? current.filter((item) => item !== offset)
        : [...current, offset].sort((a, b) => b - a)
    );
  };

  const handleCreateTimetable = async () => {
    setTimetableError('');
    setTimetableSuccess('');

    const title = timetableTitle.trim();
    if (!title) {
      setTimetableError('Please enter a timetable title.');
      return;
    }

    const isExam = timetableKind === 'exam';
    const days = timetableKind === 'study' || showWeekendDays
      ? TIMETABLE_DAYS
      : TIMETABLE_DAYS.slice(0, 5);

    const entries: {
      title: string;
      dayOfWeek: number;
      startTime: string;
      durationMinutes?: number;
      entryId?: string;
    }[] = [];

    let sharedDuration = 180;
    let normalizedExceptions: { courseUnit: string; durationMinutes: number }[] = [];

    const examGridEntries: {
      title: string;
      examDate: string;
      startTime: string;
      durationMinutes: number;
      entryId?: string;
    }[] = [];

    if (isExam) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(examStartDate)) {
        setTimetableError('Enter a valid exam timetable starting date.');
        return;
      }

      const parsedStartDate = parseLocalDate(examStartDate);
      if (
        Number.isNaN(parsedStartDate.getTime()) ||
        formatLocalDate(parsedStartDate) !== examStartDate
      ) {
        setTimetableError('Enter a real calendar date for the exam timetable.');
        return;
      }

      sharedDuration = Number(lessonDurationMinutes);
      if (!Number.isInteger(sharedDuration) || sharedDuration < 1 || sharedDuration > 1440) {
        setTimetableError('The general exam duration must be a whole number from 1 to 1440 minutes.');
        return;
      }

      for (let weekIndex = 0; weekIndex < examWeeks.length; weekIndex += 1) {
        const week = examWeeks[weekIndex];

        for (const row of week) {
          const filledDays = Object.keys(row.cells)
            .map(Number)
            .filter((dayIndex) => (row.cells[dayIndex] || '').trim());

          if (!filledDays.length) continue;

          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) {
            setTimetableError('Every row containing an exam needs a valid start time in HH:MM format.');
            return;
          }

          for (const dayIndex of filledDays) {
            if (dayIndex < 0 || dayIndex > 6) continue;
            const examTitle = row.cells[dayIndex].trim();
            if (!examTitle || examTitle.length > 120) {
              setTimetableError('Every exam needs a name of no more than 120 characters.');
              return;
            }

            const examDate = addLocalDays(getMondayOfLocalWeek(examStartDate), weekIndex * 7 + dayIndex);
            const normalizedTitle = examTitle.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
            const exception = durationExceptions.find(
              (item) => item.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalizedTitle
            );
            const duration = exception ? Number(exception.durationMinutes) : sharedDuration;

            if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
              setTimetableError('Exam durations must be whole numbers from 1 to 1440 minutes.');
              return;
            }

            examGridEntries.push({
              title: examTitle,
              examDate,
              startTime: row.time,
              durationMinutes: duration,
              entryId: row.entryIds?.[dayIndex],
            });
          }
        }
      }

      if (!examGridEntries.length) {
        setTimetableError('Add at least one exam to your timetable.');
        return;
      }

      if (examGridEntries.length > 200) {
        setTimetableError('An exam timetable cannot contain more than 200 entries.');
        return;
      }

      const normalizeExamTitle = (value: string) =>
        value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
      const examTitles = new Set(examGridEntries.map((entry) => normalizeExamTitle(entry.title)));
      const exceptionTitles = new Set<string>();

      for (const exception of durationExceptions) {
        const examTitle = exception.courseUnit.trim().replace(/\s+/g, ' ');
        const normalizedTitle = normalizeExamTitle(examTitle);
        const duration = Number(exception.durationMinutes);

        if (!normalizedTitle || !examTitles.has(normalizedTitle)) {
          setTimetableError('Each duration exception must select an exam already entered in the timetable.');
          return;
        }
        if (exceptionTitles.has(normalizedTitle)) {
          setTimetableError('Only one duration exception is allowed for each exam name.');
          return;
        }
        if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
          setTimetableError('Each exception duration must be a whole number from 1 to 1440 minutes.');
          return;
        }

        exceptionTitles.add(normalizedTitle);
        normalizedExceptions.push({ courseUnit: examTitle, durationMinutes: duration });
      }

    } else {
      for (const row of timetableRows) {
        const filledCells = days.filter(
          (day) => (row.cells[day.day] || '').trim()
        );

        if (filledCells.length === 0) continue;

        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) {
          setTimetableError(
            'Every row containing a lesson needs a valid time in HH:MM format.'
          );
          return;
        }

        for (const day of filledCells) {
          entries.push({
            title: row.cells[day.day].trim(),
            dayOfWeek: day.day,
            startTime: row.time,
            entryId: row.entryIds?.[day.day],
          });
        }
      }

      sharedDuration = Number(lessonDurationMinutes);
      if (!Number.isInteger(sharedDuration) || sharedDuration < 1 || sharedDuration > 1440) {
        setTimetableError('The default lesson duration must be a whole number from 1 to 1440 minutes.');
        return;
      }

      if (entries.length === 0) {
        setTimetableError('Add at least one lesson to your timetable.');
        return;
      }

      const normalizeCourseUnit = (value: string) =>
        value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
      const timetableUnits = new Set(entries.map((entry) => normalizeCourseUnit(entry.title)));
      const exceptionUnits = new Set<string>();

      for (const exception of durationExceptions) {
        const courseUnit = exception.courseUnit.trim().replace(/\s+/g, ' ');
        const normalizedUnit = normalizeCourseUnit(courseUnit);
        const duration = Number(exception.durationMinutes);

        if (!normalizedUnit || !timetableUnits.has(normalizedUnit)) {
          setTimetableError('Each duration exception must select a course unit already entered in the timetable.');
          return;
        }
        if (exceptionUnits.has(normalizedUnit)) {
          setTimetableError('Only one duration exception is allowed for each course unit.');
          return;
        }
        if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
          setTimetableError('Each exception duration must be a whole number from 1 to 1440 minutes.');
          return;
        }

        exceptionUnits.add(normalizedUnit);
        normalizedExceptions.push({ courseUnit, durationMinutes: duration });
      }
    }

    setTimetableSaving(true);

    try {
      const scope: 'personal' | 'unit' =
        editingTimetable?.scope ??
        (timetableKind === 'study' || activeTab === 'personal' ? 'personal' : 'unit');
      let courseUnit: string | undefined;

      if (scope === 'unit') {
        const profile = await fetchAcademicProfile();
        const profileData = profile as any;

        courseUnit = String(
          profileData.activeUnit ||
          profileData.mainUnits?.[0] ||
          profileData.commonUnits?.[0] ||
          profileData.otherUnits?.[0] ||
          ''
        ).trim();

        if (!courseUnit) {
          throw new Error(
            'No active course unit was found in your academic profile.'
          );
        }
      }

      const finalEntries = isExam
        ? examGridEntries.map((exam) => {
            const existing = exam.entryId
              ? editingTimetable?.entries.find((oldEntry) => oldEntry._id === exam.entryId)
              : undefined;

            const examFields = {
              title: exam.title,
              examDate: exam.examDate,
              startTime: exam.startTime,
              durationMinutes: exam.durationMinutes,
            };

            return existing
              ? { _id: existing._id, ...examFields }
              : examFields;
          })
        : entries.map((entry) => {
            const existing = entry.entryId
              ? editingTimetable?.entries.find(
                  (oldEntry) => oldEntry._id === entry.entryId
                )
              : undefined;

            if (!existing) {
              return {
                title: entry.title,
                dayOfWeek: entry.dayOfWeek,
                startTime: entry.startTime,
                ...(entry.durationMinutes !== undefined
                  ? { durationMinutes: entry.durationMinutes }
                  : {}),
              };
            }

            const { _id: existingEntryId, ...metadata } = existing;
            return {
              _id: existingEntryId,
              ...metadata,
              title: entry.title,
              dayOfWeek: entry.dayOfWeek,
              startTime: entry.startTime,
              // Apply the current input, including clearing a previous override.
              durationMinutes: entry.durationMinutes,
            };
          });

      const draft = {
        title,
        scope,
        kind: timetableKind,
        ...(isExam ? { examStartDate } : {}),
        ...(courseUnit ? { courseUnit } : {}),
        timezone: editingTimetable
          ? editingTimetable.timezone
          : Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Nairobi',
        entries: finalEntries,
        lessonDurationMinutes: sharedDuration,
        durationExceptions: normalizedExceptions,
        reminderOffsets,
      };

      let savedTimetable: TimetableDto;

      if (editingTimetable) {
        savedTimetable = await updateTimetable(editingTimetable._id, draft);
      } else if (scope === 'unit') {
        try {
          savedTimetable = await createTimetable(draft);
        } catch (error: any) {
          if (error?.response?.status !== 403 || timetableKind === 'study') throw error;
          const { courseUnit: _sharedCourseUnit, ...personalDraft } = draft;
          savedTimetable = await createTimetable({
            ...personalDraft,
            scope: 'personal',
          });
        }
      } else {
        savedTimetable = await createTimetable(draft);
      }

      setActiveTab(savedTimetable.scope === 'personal' ? 'personal' : 'general');

      setTimetableSuccess(
        editingTimetable
          ? 'Timetable updated successfully.'
          : 'Timetable created successfully.'
      );
      setEditingTimetable(null);
      setTimetableTitle('');
      setLessonDurationMinutes('180');
      setTimetableRows([{ time: '09:00', cells: {} }]);
      setExamStartDate(formatLocalDate(new Date()));
      setExamStartDatePickerVisible(false);
      setExamWeeks([[{ time: '09:00', cells: {} }]]);
      setDurationExceptions([]);
      setDurationExceptionPickerIndex(null);
      await loadEvents();
    } catch (error: any) {
      setTimetableError(
        error?.response?.data?.message ||
        error?.message ||
        'Could not create the timetable. Please try again.'
      );
    } finally {
      setTimetableSaving(false);
    }
  };

  useEffect(() => {
    if (!timetableToast) return;
    const timeout = setTimeout(() => setTimetableToast(''), 3000);
    return () => clearTimeout(timeout);
  }, [timetableToast]);

  useEffect(() => {
    if (route?.params?.openCreateEvent) {
      void openEventEditor('personal');
      navigation.setParams({ openCreateEvent: undefined });
    }
  }, [route?.params?.openCreateEvent, navigation]);

  useEffect(() => {
    const eventId = route?.params?.openEventId;
    if (!eventId) return;

    let active = true;

    (async () => {
      try {
        const event = await fetchEvent(eventId);
        if (!active) return;

        const scope = event.scope === 'personal' ? 'personal' : 'general';
        setActiveTab(scope);
        setSelectedEvent(mapEventDtoToItem(event, scope));
        setModalVisible(true);
      } catch (error: any) {
        if (active) {
          setActionError(
            error?.response?.data?.message || 'Unable to open this event.',
          );
        }
      } finally {
        if (active) {
          navigation.setParams({ openEventId: undefined });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [route?.params?.openEventId, navigation]);

  const loadEvents = useCallback(async () => {
    const requestId = ++eventsRequestId.current;
    setIsLoadingEvents(true);
    setEventsError('');

    try {
      if (activeTab === 'personal') {
        const [personalEvents, personalTimetables] = await Promise.all([
          fetchEvents('personal'),
          fetchTimetables('personal'),
        ]);

        const examTimetableIds = new Set(
          personalTimetables
            .filter((timetable) => timetable.kind === 'exam')
            .map((timetable) => timetable._id)
        );

        const uniquePersonalEvents = [
          ...new Map(
            personalEvents
              .filter((event) =>
                event.isOwner && (
                  !(event.timetableId && event.timetableEntryId) ||
                  (!!event.timetableId && examTimetableIds.has(event.timetableId))
                )
              )
              .map((event) => [event._id, event])
          ).values(),
        ];

        const mappedEvents = uniquePersonalEvents.map((event) =>
          mapEventDtoToItem(event, 'personal')
        );

        const mappedLessons = personalTimetables.flatMap((timetable) =>
          mapTimetableDtoToItems(timetable, 'personal', personalTimetables)
        );

        if (requestId === eventsRequestId.current) setEvents(
          [...mappedEvents, ...mappedLessons].sort(
            (a, b) => (a.sortAt || 0) - (b.sortAt || 0)
          )
        );
        return;
      }

      const profile = await fetchAcademicProfile();
      const units = [...new Set([
        ...profile.mainUnits,
        ...profile.commonUnits,
        ...(profile.otherUnits || []),
      ].map((unit) => unit.trim()).filter(Boolean))];

      const [invitedPersonalEvents, results] = await Promise.all([
        fetchEvents('personal'),
        Promise.all(
          units.map(async (unit) => {
          const [unitEvents, unitTimetables] = await Promise.allSettled([
            fetchEvents('unit', unit),
            fetchTimetables('unit', unit),
          ]);

          return {
            events: unitEvents.status === 'fulfilled' ? unitEvents.value : [],
            timetables: unitTimetables.status === 'fulfilled'
              ? unitTimetables.value
              : [],
          };
          })
        ),
      ]);

      const uniqueEvents = new Map<string, EventDto>();
      const uniqueTimetables = new Map<string, TimetableDto>();

      invitedPersonalEvents
        .filter((event) => event.isInvited && !event.isOwner)
        .forEach((event) => uniqueEvents.set(event._id, event));

      results.forEach((result) => {
        result.events.forEach((event) => uniqueEvents.set(event._id, event));
        result.timetables.forEach((timetable) =>
          uniqueTimetables.set(timetable._id, timetable)
        );
      });

      const examTimetableIds = new Set(
        [...uniqueTimetables.values()]
          .filter((timetable) => timetable.kind === 'exam')
          .map((timetable) => timetable._id)
      );

      const mappedEvents = [...uniqueEvents.values()]
        .filter((event) =>
          !(event.timetableId && event.timetableEntryId) ||
          (!!event.timetableId && examTimetableIds.has(event.timetableId))
        )
        .map((event) => mapEventDtoToItem(event, 'general'));

      const allTimetables = [...uniqueTimetables.values()];
      const mappedLessons = allTimetables.flatMap((timetable) =>
        mapTimetableDtoToItems(timetable, 'general', allTimetables)
      );

      const statusOrder: Record<EventItem['status'], number> = {
        View: 0,
        Join: 0,
        Ongoing: 1,
        Completed: 2,
        Expired: 3,
      };

      const combined = [...mappedEvents, ...mappedLessons];

      combined.sort((a, b) => {
        const statusDifference = statusOrder[a.status] - statusOrder[b.status];
        if (statusDifference !== 0) return statusDifference;
        return (a.sortAt || 0) - (b.sortAt || 0);
      });

      if (requestId === eventsRequestId.current) setEvents(combined);
    } catch {
      if (requestId === eventsRequestId.current) {
        setEvents([]);
        setEventsError(
          'Could not load events and timetables. Check your connection and try again.'
        );
      }
    } finally {
      if (requestId === eventsRequestId.current) setIsLoadingEvents(false);
    }
  }, [activeTab]);

  useFocusEffect(
    useCallback(() => {
      void loadEvents();

      // Update recurring lesson statuses locally; no network refresh needed.
      const refreshInterval = setInterval(() => {
        setEvents((currentEvents) => {
          const refreshed = currentEvents.map((item) => {
            if (
              item.kind !== 'lesson' ||
              item.recurrenceDayOfWeek === undefined ||
              !item.recurrenceStartTime ||
              !item.recurrenceTimezone ||
              !item.recurrenceDurationMinutes
            ) {
              return item;
            }

            const occurrence = getNextLessonOccurrence(
              item.recurrenceDayOfWeek,
              item.recurrenceStartTime,
              item.recurrenceTimezone,
              item.recurrenceDurationMinutes,
            );
            const endTimestamp =
              occurrence.timestamp +
              item.recurrenceDurationMinutes * 60 * 1000;
            const now = Date.now();
            const occurrenceDate =
              item.timetableKind === 'class' && item.expiryDate
                ? getDateKeyInTimezone(
                    occurrence.timestamp,
                    item.expiryTimezone || item.recurrenceTimezone,
                  )
                : null;
            const expiredByExam = !!(
              item.timetableKind === 'class' &&
              item.expiryDate &&
              occurrenceDate &&
              occurrenceDate >= item.expiryDate
            );

            return {
              ...item,
              day: occurrence.day,
              time: occurrence.time,
              sortAt: occurrence.timestamp,
              startAt: new Date(occurrence.timestamp).toISOString(),
              endAt: new Date(endTimestamp).toISOString(),
              status: expiredByExam
                ? 'Completed' as const
                : now >= occurrence.timestamp && now < endTimestamp
                  ? 'Ongoing' as const
                  : 'View' as const,
            };
          });

          if (activeTab === 'general') {
            const statusOrder: Record<EventItem['status'], number> = {
              View: 0,
              Join: 0,
              Ongoing: 1,
              Completed: 2,
              Expired: 3,
            };
            refreshed.sort((a, b) => {
              const difference =
                statusOrder[a.status] - statusOrder[b.status];
              return difference || (a.sortAt || 0) - (b.sortAt || 0);
            });
          } else {
            refreshed.sort(
              (a, b) => (a.sortAt || 0) - (b.sortAt || 0)
            );
          }

          return refreshed;
        });
      }, 30000);

      return () => clearInterval(refreshInterval);
    }, [loadEvents, activeTab])
  );

  const filteredEvents = events;

  const handleOpenEvent = (item: EventItem) => {
    setSelectedEvent(item);
    setModalVisible(true);
  };

  return (
    <View style={styles.container}>
      {timetableToast ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 65,
            alignSelf: 'center',
            zIndex: 1000,
            backgroundColor: '#263238',
            paddingHorizontal: 22,
            paddingVertical: 12,
            borderRadius: 10,
          }}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
            {timetableToast}
          </Text>
        </View>
      ) : null}
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => {
              if (navigation.canGoBack()) {
                navigation.goBack();
              }
            }}
          >
            <Ionicons
              name="chevron-back"
              size={22}
              color={colors.textPrimary}
            />
          </TouchableOpacity>

          <Text style={styles.headerTitle}>
            Live Class and Events
          </Text>
        </View>

      </View>

      {/* Tabs */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          onPress={() => setActiveTab('general')}
          style={[styles.tabButton, activeTab === 'general' && styles.activeTabButton]}
        >
          <Text style={[styles.tabText, activeTab === 'general' && styles.activeTabText]}>
            General
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setActiveTab('personal')}
          style={[styles.tabButton, activeTab === 'personal' && styles.activeTabButton]}
        >
          <Text style={[styles.tabText, activeTab === 'personal' && styles.activeTabText]}>
            Personal Events
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.tabBorder} />

      {/* Event List */}
      <ScrollView
        contentContainerStyle={styles.listContainer}
        showsVerticalScrollIndicator={false}
      >
        {isLoadingEvents ? (
          <View style={{ alignItems: 'center', paddingVertical: 36 }}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
              Loading events…
            </Text>
          </View>
        ) : eventsError ? (
          <View style={{ alignItems: 'center', paddingVertical: 36 }}>
            <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>
              {eventsError}
            </Text>
            <TouchableOpacity onPress={() => void loadEvents()} style={{ padding: 12 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>
                Retry
              </Text>
            </TouchableOpacity>
          </View>
        ) : filteredEvents.length === 0 ? (
          <View style={{ alignItems: 'center', paddingVertical: 44, paddingHorizontal: 20 }}>
            <Ionicons name="calendar-outline" size={38} color={colors.textSecondary} />
            <Text style={{ color: colors.textPrimary, fontWeight: '700', marginTop: 12 }}>
              {activeTab === 'personal' ? 'No personal events yet' : 'No shared events yet'}
            </Text>
            <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 6 }}>
              {activeTab === 'personal'
                ? 'Your private events will appear here.'
                : 'Events published for your course units will appear here.'}
            </Text>
          </View>
        ) : filteredEvents.map((item) => {
          /*
           * Derive the badge styles directly from the event status.
           *
           * This prevents TypeScript from narrowing badgeTextStyle
           * to the first style assigned to it. In particular,
           * joinBadgeText intentionally uses fontWeight "700",
           * while the other badge text styles use "600".
           */
          const badgeStyle =
            item.status === 'Join' ||
            item.status === 'Ongoing'
              ? styles.joinBadge
              : item.status === 'Completed' || item.status === 'Expired'
                ? styles.completedBadge
                : styles.viewBadge;

          const badgeTextStyle =
            item.status === 'Join' ||
            item.status === 'Ongoing'
              ? styles.joinBadgeText
              : item.status === 'Completed' || item.status === 'Expired'
                ? styles.completedBadgeText
                : styles.viewBadgeText;

          return (
            <View
              key={item.id}
              style={styles.eventRow}
            >
              <Text
                style={styles.eventTitle}
                numberOfLines={1}
              >
                {item.title}
              </Text>

              <View style={styles.eventRightSection}>
                <TouchableOpacity
                  style={[
                    styles.badgeBase,
                    badgeStyle,
                    item.status === 'View'
                      ? { backgroundColor: colors.primary }
                      : null,
                  ]}
                  onPress={() => handleOpenEvent(item)}
                >
                  <Text style={badgeTextStyle}>
                    {item.status}
                  </Text>
                </TouchableOpacity>

                <View style={styles.timeContainer}>
                  <Text style={styles.eventDay}>
                    {item.day}
                  </Text>

                  <Text style={styles.eventTime}>
                    {item.time}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.dotsButton}
                  onPress={() => {
                    setActionError('');
                    setActionMenuItem(item);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Actions for ${item.title}`}
                >
                  <Ionicons
                    name="ellipsis-vertical"
                    size={16}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Floating Create Buttons */}
      <View style={styles.floatingContainer}>
        <TouchableOpacity
          style={styles.createButton}
          onPress={() => setTimetableChoiceVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="Create a timetable"
        >
          <Ionicons name="calendar-outline" size={30} color="#fff" />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.createButton}
          onPress={() => void openEventEditor('personal')}
          accessibilityRole="button"
          accessibilityLabel="Create an event"
        >
          <Ionicons name="add" size={30} color="#fff" />
        </TouchableOpacity>

      </View>

      <Modal
        visible={eventFormVisible}
        animationType="slide"
        onRequestClose={() => !eventSaving && setEventFormVisible(false)}
      >
        <View style={styles.timetableModalContainer}>
          <View style={styles.timetableHeader}>
            <TouchableOpacity
              onPress={() => setEventFormVisible(false)}
              disabled={eventSaving}
              style={styles.timetableHeaderIcon}
            >
              <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.timetableHeaderTitle}>Create an event</Text>
            <View style={{ width: 32 }} />
          </View>

          <ScrollView
            style={styles.timetableContent}
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.timetableLabel}>Event title *</Text>
            <TextInput
              value={eventTitle}
              onChangeText={setEventTitle}
              placeholder="Enter event title"
              placeholderTextColor={colors.textSecondary}
              maxLength={120}
              style={styles.timetableTitleInput}
            />

            <Text style={styles.timetableLabel}>Description (optional)</Text>
            <TextInput
              value={eventDescription}
              onChangeText={setEventDescription}
              placeholder="Tell attendees about the event"
              placeholderTextColor={colors.textSecondary}
              multiline
              maxLength={2000}
              style={[styles.timetableTitleInput, { minHeight: 90, textAlignVertical: 'top' }]}
            />

            <Text style={styles.timetableLabel}>Event thumbnail (optional)</Text>
            <TouchableOpacity
              onPress={() => void pickEventThumbnail()}
              style={{
                minHeight: 54, borderWidth: 1, borderColor: '#D8E2D9',
                borderRadius: 12, padding: 12, flexDirection: 'row',
                alignItems: 'center', gap: 10, backgroundColor: colors.white,
              }}
            >
              {eventThumbnailUri ? (
                <Image source={{ uri: eventThumbnailUri }} style={{ width: 58, height: 48, borderRadius: 8 }} />
              ) : (
                <Ionicons name="image-outline" size={25} color={colors.primary} />
              )}
              <Text style={{ color: colors.textPrimary, flex: 1 }}>
                {eventThumbnailUri ? 'Change selected image' : 'Choose an image'}
              </Text>
              {eventThumbnailUri ? (
                <TouchableOpacity onPress={() => setEventThumbnailUri('')}>
                  <Ionicons name="close-circle" size={22} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
            </TouchableOpacity>

            <Text style={styles.timetableLabel}>Host *</Text>
            <TextInput
              value={eventHost}
              onChangeText={setEventHost}
              placeholder="Host or organizing group"
              placeholderTextColor={colors.textSecondary}
              maxLength={120}
              style={styles.timetableTitleInput}
            />

            <Text style={styles.timetableLabel}>Venue (optional)</Text>
            <TextInput
              value={eventVenue}
              onChangeText={setEventVenue}
              placeholder="Enter venue"
              placeholderTextColor={colors.textSecondary}
              maxLength={200}
              style={styles.timetableTitleInput}
            />

            <TouchableOpacity
              onPress={() => setEventIsVideoConference(value => !value)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: eventIsVideoConference }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 13,
                marginTop: 10,
                marginBottom: 8,
              }}
            >
              <Ionicons
                name={eventIsVideoConference ? 'checkbox' : 'square-outline'}
                size={23}
                color={eventIsVideoConference ? colors.primary : colors.textSecondary}
              />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
                  This is a video conference
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 3 }}>
                  Invited attendees can join a private in-app conference during the event.
                </Text>
              </View>
            </TouchableOpacity>

            <Text style={styles.timetableSectionTitle}>Event date and time</Text>
            {([
              ['Start date', 'startDate', eventStart.toLocaleDateString()],
              ['Start time', 'startTime', eventStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })],
              ['End date', 'endDate', eventEnd.toLocaleDateString()],
              ['End time', 'endTime', eventEnd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })],
            ] as const).map(([label, key, value]) => (
              <TouchableOpacity
                key={key}
                onPress={() => setEventPicker(eventPicker === key ? null : key)}
                style={{
                  flexDirection: 'row', justifyContent: 'space-between',
                  alignItems: 'center', padding: 14, marginTop: 8,
                  backgroundColor: colors.white, borderRadius: 11,
                  borderWidth: 1, borderColor: '#D8E2D9',
                }}
              >
                <Text style={{ color: colors.textSecondary }}>{label}</Text>
                <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>{value}</Text>
              </TouchableOpacity>
            ))}

            {eventPicker ? (
              <DateTimePicker
                value={eventPicker.startsWith('start') ? eventStart : eventEnd}
                mode={eventPicker.endsWith('Date') ? 'date' : 'time'}
                display="default"
                onChange={(_event, selectedDate) => {
                  if (selectedDate) {
                    if (eventPicker.startsWith('start')) {
                      setEventStart((current) => {
                        const next = new Date(current);
                        if (eventPicker === 'startDate') {
                          next.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
                        } else {
                          next.setHours(selectedDate.getHours(), selectedDate.getMinutes(), 0, 0);
                        }
                        return next;
                      });
                    } else {
                      setEventEnd((current) => {
                        const next = new Date(current);
                        if (eventPicker === 'endDate') {
                          next.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
                        } else {
                          next.setHours(selectedDate.getHours(), selectedDate.getMinutes(), 0, 0);
                        }
                        return next;
                      });
                    }
                  }
                  setEventPicker(null);
                }}
              />
            ) : null}

            <Text style={styles.timetableSectionTitle}>Audience</Text>
            <Text style={styles.timetableScopeText}>
              {eventScope === 'personal'
                ? 'Personal event — visible to you and the students you invite from your institution.'
                : 'Shared event — visible to members of the selected course unit. Publishing requires class representative or verified lecturer permission.'}
            </Text>

            {eventScope === 'unit' ? (
              <>
                <Text style={styles.timetableLabel}>Course unit *</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {eventUnits.map((unit) => (
                    <TouchableOpacity
                      key={unit}
                      onPress={() => void changeEventCourseUnit(unit)}
                      style={{
                        paddingHorizontal: 12, paddingVertical: 9, borderRadius: 18,
                        backgroundColor: eventCourseUnit === unit ? colors.primary : colors.white,
                        borderWidth: 1, borderColor: colors.primary,
                      }}
                    >
                      <Text style={{
                        color: eventCourseUnit === unit ? colors.white : colors.primary,
                        fontWeight: '600',
                      }}>{unit}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : null}

            {eventScope === 'personal' ? (
              <>
                <Text style={styles.timetableSectionTitle}>Invite students (optional)</Text>
                <Text style={styles.timetableScopeText}>
                  Search for students at your institution. Invitees will see this event in their personal Events list.
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <TextInput
                    value={inviteeQuery}
                    onChangeText={setInviteeQuery}
                    placeholder="Search institution students"
                    placeholderTextColor={colors.textSecondary}
                    style={[styles.timetableTitleInput, { flex: 1, marginBottom: 0 }]}
                    onSubmitEditing={() => void searchEventInvitees()}
                    returnKeyType="search"
                  />
                  <TouchableOpacity
                    onPress={() => void searchEventInvitees()}
                    style={{ padding: 12, backgroundColor: colors.primary, borderRadius: 10 }}
                  >
                    <Ionicons name="search" size={20} color={colors.white} />
                  </TouchableOpacity>
                </View>

                {selectedInvitees.length ? (
                  <Text style={{ color: colors.primary, marginTop: 10, fontWeight: '600' }}>
                    {selectedInvitees.length} student(s) invited
                  </Text>
                ) : null}

                {inviteesLoading ? (
                  <ActivityIndicator color={colors.primary} style={{ margin: 14 }} />
                ) : inviteeResults.length ? (
                  inviteeResults.map((person) => {
                    const selected = selectedInvitees.includes(person.id);
                    const displayName = person.displayName || person.username || 'Student';
                    return (
                      <TouchableOpacity
                        key={person.id}
                        onPress={() => toggleEventInvitee(person.id)}
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 10,
                          paddingVertical: 10, borderBottomWidth: 1,
                          borderBottomColor: '#E6ECE7',
                        }}
                      >
                        {person.avatarUrl ? (
                          <Image source={{ uri: person.avatarUrl }} style={{ width: 38, height: 38, borderRadius: 19 }} />
                        ) : (
                          <View style={{
                            width: 38, height: 38, borderRadius: 19,
                            backgroundColor: '#E5EFE6', alignItems: 'center', justifyContent: 'center',
                          }}>
                            <Ionicons name="person" size={19} color={colors.primary} />
                          </View>
                        )}
                        <Text style={{ flex: 1, color: colors.textPrimary, fontWeight: '500' }}>
                          {displayName}
                        </Text>
                        <Ionicons
                          name={selected ? 'checkbox' : 'square-outline'}
                          size={22}
                          color={selected ? colors.primary : colors.textSecondary}
                        />
                      </TouchableOpacity>
                    );
                  })
                ) : (
                  <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
                    No students to display. Search by name or username.
                  </Text>
                )}
              </>
            ) : null}

            <Text style={styles.timetableLabel}>Consultants (optional)</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput
                value={consultantQuery}
                onChangeText={setConsultantQuery}
                placeholder="Search students"
                placeholderTextColor={colors.textSecondary}
                style={[styles.timetableTitleInput, { flex: 1, marginBottom: 0 }]}
                onSubmitEditing={() => void searchEventConsultants()}
                returnKeyType="search"
              />
              <TouchableOpacity
                onPress={() => void searchEventConsultants()}
                style={{ padding: 12, backgroundColor: colors.primary, borderRadius: 10 }}
              >
                <Ionicons name="search" size={20} color={colors.white} />
              </TouchableOpacity>
            </View>

            {selectedConsultants.length ? (
              <Text style={{ color: colors.primary, marginTop: 10, fontWeight: '600' }}>
                {selectedConsultants.length} consultant(s) selected
              </Text>
            ) : null}

            {consultantsLoading ? (
              <ActivityIndicator color={colors.primary} style={{ margin: 14 }} />
            ) : consultantResults.length ? (
              consultantResults.map((person) => {
                const personId = person.id || person._id;
                if (!personId) return null;

                const selected = selectedConsultants.includes(personId);
                const displayName = person.displayName || person.username || 'Student';
                return (
                  <TouchableOpacity
                    key={personId}
                    onPress={() => toggleEventConsultant(personId)}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 10,
                      paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E6ECE7',
                    }}
                  >
                    {person.avatarUrl ? (
                      <Image source={{ uri: person.avatarUrl }} style={{ width: 38, height: 38, borderRadius: 19 }} />
                    ) : (
                      <View style={{
                        width: 38, height: 38, borderRadius: 19,
                        backgroundColor: '#E5EFE6', alignItems: 'center', justifyContent: 'center',
                      }}>
                        <Ionicons name="person" size={19} color={colors.primary} />
                      </View>
                    )}
                    <Text style={{ flex: 1, color: colors.textPrimary, fontWeight: '500' }}>
                      {displayName}
                    </Text>
                    <Ionicons
                      name={selected ? 'checkbox' : 'square-outline'}
                      size={22}
                      color={selected ? colors.primary : colors.textSecondary}
                    />
                  </TouchableOpacity>
                );
              })
            ) : (
              <Text style={{ color: colors.textSecondary, marginTop: 10 }}>
                No consultants to display. Use search to find someone.
              </Text>
            )}

            <Text style={styles.timetableSectionTitle}>Reminders</Text>
            <Text style={styles.timetableScopeText}>Choose when attendees should be reminded.</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {[
                { value: 30, label: '30 min' },
                { value: 15, label: '15 min' },
                { value: 5, label: '5 min' },
                { value: 0, label: 'At start' },
              ].map((option) => {
                const selected = eventReminderOffsets.includes(option.value);
                return (
                  <TouchableOpacity
                    key={option.value}
                    onPress={() => toggleEventReminder(option.value)}
                    style={{
                      paddingHorizontal: 13, paddingVertical: 9, borderRadius: 18,
                      backgroundColor: selected ? colors.primary : colors.white,
                      borderWidth: 1, borderColor: colors.primary,
                    }}
                  >
                    <Text style={{ color: selected ? colors.white : colors.primary, fontWeight: '600' }}>
                      {option.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {eventFormError ? (
              <Text style={{ color: '#D64545', marginTop: 16, lineHeight: 21 }}>
                {eventFormError}
              </Text>
            ) : null}
          </ScrollView>

          <View
            style={[
              styles.timetableFooter,
              { paddingBottom: Math.max(insets.bottom + 12, 32) },
            ]}
          >
            <TouchableOpacity
              style={[styles.timetableFooterButton, styles.timetableDiscardButton]}
              onPress={() => setEventFormVisible(false)}
              disabled={eventSaving}
            >
              <Text style={styles.timetableFooterButtonText}>Discard</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.timetableFooterButton,
                styles.timetableCreateButton,
                eventSaving && { opacity: 0.65 },
              ]}
              onPress={() => void handleCreateEvent()}
              disabled={eventSaving}
            >
              {eventSaving ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.timetableFooterButtonText}>Create</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!actionMenuItem}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMenuItem(null)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setActionMenuItem(null)}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'center', padding: 28 }}
        >
          <TouchableOpacity
            activeOpacity={1}
            onPress={() => {}}
            style={{ backgroundColor: colors.white, borderRadius: 18, padding: 18 }}
          >
            <Text style={{ color: colors.textPrimary, fontSize: 17, fontWeight: '700', marginBottom: 12 }}>
              {actionMenuItem?.title || 'Item actions'}
            </Text>

            {(actionMenuItem?.kind === 'lesson' || actionMenuItem?.isOwner) ? (
              <TouchableOpacity
                onPress={() => actionMenuItem && void openEditItem(actionMenuItem)}
                style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14 }}
                disabled={actionBusy}
              >
                <Ionicons name="create-outline" size={21} color={colors.primary} />
                <Text style={{ color: colors.textPrimary, marginLeft: 12, fontSize: 15 }}>Update</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              onPress={() => {
                setDeleteTarget(actionMenuItem);
                setActionMenuItem(null);
                setActionError('');
              }}
              style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14 }}
              disabled={actionBusy}
            >
              <Ionicons name="trash-outline" size={21} color="#D64545" />
              <Text style={{ color: '#D64545', marginLeft: 12, fontSize: 15 }}>Delete</Text>
            </TouchableOpacity>

            {actionError ? (
              <Text style={{ color: '#D64545', marginTop: 8 }}>{actionError}</Text>
            ) : null}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={!!deleteTarget}
        transparent
        animationType="fade"
        onRequestClose={() => !actionBusy && setDeleteTarget(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: colors.white, borderRadius: 20, padding: 22 }}>
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <Ionicons name="alert-circle-outline" size={36} color="#D64545" />
            </View>
            <Text style={{ color: colors.textPrimary, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
              {deleteTarget?.isInvited && !deleteTarget?.isOwner
                ? 'Remove this event from your list?'
                : `Delete this ${deleteTarget?.kind === 'lesson' ? 'timetable' : 'event'}?`}
            </Text>
            <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 9, lineHeight: 21 }}>
              {deleteTarget?.kind === 'lesson'
                ? 'This removes the timetable and all its recurring lesson cards.'
                : deleteTarget?.isInvited && !deleteTarget?.isOwner
                  ? 'This only hides the event for you. The creator and other invitees will still see it.'
                  : 'This removes the event for everyone.'}
            </Text>

            {actionError ? (
              <Text style={{ color: '#D64545', textAlign: 'center', marginTop: 10 }}>{actionError}</Text>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 22 }}>
              <TouchableOpacity
                onPress={() => setDeleteTarget(null)}
                disabled={actionBusy}
                style={{ flex: 1, borderRadius: 12, padding: 13, alignItems: 'center', backgroundColor: '#EEF1F3' }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void confirmDeleteItem()}
                disabled={actionBusy}
                style={{ flex: 1, borderRadius: 12, padding: 13, alignItems: 'center', backgroundColor: '#D64545' }}
              >
                {actionBusy
                  ? <ActivityIndicator color="#FFFFFF" />
                  : <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>
                      {deleteTarget?.isInvited && !deleteTarget?.isOwner ? 'Remove' : 'Delete'}
                    </Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!editingEvent}
        transparent
        animationType="slide"
        onRequestClose={() => !actionBusy && setEditingEvent(null)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: colors.white, borderRadius: 20, padding: 20 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 19, fontWeight: '700', marginBottom: 16 }}>
              Update event
            </Text>

            <TextInput
              value={editEventTitle}
              onChangeText={setEditEventTitle}
              placeholder="Event title"
              placeholderTextColor={colors.textSecondary}
              style={{ borderWidth: 1, borderColor: '#D8DEE3', borderRadius: 11, padding: 12, color: colors.textPrimary, marginBottom: 11 }}
            />
            <TextInput
              value={editEventHost}
              onChangeText={setEditEventHost}
              placeholder="Host"
              placeholderTextColor={colors.textSecondary}
              style={{ borderWidth: 1, borderColor: '#D8DEE3', borderRadius: 11, padding: 12, color: colors.textPrimary, marginBottom: 11 }}
            />
            <TextInput
              value={editEventVenue}
              onChangeText={setEditEventVenue}
              placeholder="Venue (optional)"
              placeholderTextColor={colors.textSecondary}
              style={{ borderWidth: 1, borderColor: '#D8DEE3', borderRadius: 11, padding: 12, color: colors.textPrimary }}
            />

            {actionError ? (
              <Text style={{ color: '#D64545', marginTop: 10 }}>{actionError}</Text>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
              <TouchableOpacity
                onPress={() => setEditingEvent(null)}
                disabled={actionBusy}
                style={{ flex: 1, borderRadius: 12, padding: 13, alignItems: 'center', backgroundColor: '#EEF1F3' }}
              >
                <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => void saveEventEdits()}
                disabled={actionBusy}
                style={{ flex: 1, borderRadius: 12, padding: 13, alignItems: 'center', backgroundColor: colors.primary }}
              >
                {actionBusy
                  ? <ActivityIndicator color="#FFFFFF" />
                  : <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={timetableChoiceVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setTimetableChoiceVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: colors.white, borderRadius: 20, padding: 22 }}>
            <Text style={{ color: colors.textPrimary, fontSize: 19, fontWeight: '700', marginBottom: 6 }}>
              Create timetable
            </Text>
            <Text style={{ color: colors.textSecondary, marginBottom: 18 }}>
              Choose the type of timetable you want to create.
            </Text>

            <TouchableOpacity
              onPress={() => {
                setTimetableChoiceVisible(false);
                openTimetableEditor('class');
              }}
              style={{ padding: 15, borderRadius: 12, backgroundColor: '#EEF1F3', marginBottom: 10 }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700' }}>Class timetable</Text>
              <Text style={{ color: colors.textSecondary, marginTop: 4 }}>Your regular class schedule.</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setTimetableChoiceVisible(false);
                openTimetableEditor('exam');
              }}
              style={{ padding: 15, borderRadius: 12, backgroundColor: '#EEF1F3', marginBottom: 10 }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700' }}>Exam timetable</Text>
              <Text style={{ color: colors.textSecondary, marginTop: 4 }}>Exam scheduling.</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setTimetableChoiceVisible(false);
                openTimetableEditor('study');
              }}
              style={{ padding: 15, borderRadius: 12, backgroundColor: '#EEF1F3' }}
            >
              <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700' }}>Personal study timetable</Text>
              <Text style={{ color: colors.textSecondary, marginTop: 4 }}>Plan your own study sessions.</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setTimetableChoiceVisible(false)}
              style={{ alignItems: 'center', padding: 13, marginTop: 10 }}
            >
              <Text style={{ color: colors.textSecondary, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={timetableVisible}
        animationType="slide"
        onRequestClose={() => !timetableSaving && setTimetableVisible(false)}
      >
        <View style={styles.timetableModalContainer}>
          <View style={styles.timetableHeader}>
            <TouchableOpacity
              onPress={() => setTimetableVisible(false)}
              disabled={timetableSaving}
              style={styles.timetableHeaderIcon}
            >
              <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.timetableHeaderTitle}>
              {timetableKind === 'exam' ? (editingTimetable ? 'Update exam timetable' : 'Create exam timetable') : (editingTimetable ? 'Update timetable' : 'Create a timetable')}
            </Text>

            <View style={{ width: 32 }} />
          </View>

          <ScrollView
            style={styles.timetableContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.timetableLabel}>Timetable title</Text>
            <TextInput
              value={timetableTitle}
              onChangeText={setTimetableTitle}
              placeholder="e.g. Semester One Timetable"
              placeholderTextColor={colors.textSecondary}
              maxLength={120}
              style={styles.timetableTitleInput}
            />

            {timetableKind === 'exam' ? (
              <View>
                <Text style={styles.timetableLabel}>Starting date</Text>
                <TouchableOpacity
                  onPress={() => setExamStartDatePickerVisible(true)}
                  style={[styles.timetableTitleInput, {
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }]}
                >
                  <Text style={{ color: colors.textPrimary }}>{examStartDate}</Text>
                  <Ionicons name="calendar-outline" size={19} color={colors.primary} />
                </TouchableOpacity>

                {examStartDatePickerVisible ? (
                  <DateTimePicker
                    value={parseLocalDate(examStartDate)}
                    mode="date"
                    display="default"
                    onChange={(event, selectedDate) => {
                      setExamStartDatePickerVisible(false);
                      if (event.type === 'set' && selectedDate) {
                        setExamStartDate(formatLocalDate(selectedDate));
                      }
                    }}
                  />
                ) : null}

                <View style={[styles.timetableGridToolbar, { marginTop: 18 }]}>
                  <Text style={styles.timetableSectionTitle}>Weekly exam schedule</Text>
                </View>

                {examWeeks.map((week, weekIndex) => (
                  <View key={`exam-week-${weekIndex}`} style={{ marginBottom: 18 }}>
                    <Text style={styles.timetableSectionTitle}>Week {weekIndex + 1}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
                      <View>
                        <View style={styles.timetableGridRow}>
                          <Text style={[styles.timetableGridHeader, styles.serialColumn]}>No.</Text>
                          <Text style={[styles.timetableGridHeader, styles.timeColumn]}>Time</Text>
                          {Array.from({ length: 5 }, (_, dayIndex) => {
                            const date = parseLocalDate(
                              addLocalDays(getMondayOfLocalWeek(examStartDate), weekIndex * 7 + dayIndex)
                            );
                            return (
                              <Text key={dayIndex} style={styles.dayColumnHeader}>
                                {date.toLocaleDateString(undefined, {
                                  weekday: 'short', day: 'numeric', month: 'short',
                                })}
                              </Text>
                            );
                          })}
                        </View>

                        {week.map((row, rowIndex) => (
                          <View key={rowIndex} style={styles.timetableGridRow}>
                            <Text style={[styles.serialCell, styles.serialColumn]}>
                              {rowIndex + 1}
                            </Text>
                            <TextInput
                              value={row.time}
                              onChangeText={(value) => updateExamTime(weekIndex, rowIndex, value)}
                              placeholder="09:00"
                              placeholderTextColor={colors.textSecondary}
                              keyboardType="numbers-and-punctuation"
                              maxLength={5}
                              style={[styles.timetableCellInput, styles.timeColumn]}
                            />
                            {Array.from({ length: 5 }, (_, dayIndex) => (
                              <View key={dayIndex} style={{ width: 112 }}>
                                <TextInput
                                  value={row.cells[dayIndex] || ''}
                                  onChangeText={(value) =>
                                    updateExamCell(weekIndex, rowIndex, dayIndex, value)
                                  }
                                  placeholder="Exam"
                                  placeholderTextColor={colors.textSecondary}
                                  maxLength={120}
                                  style={styles.timetableCellInput}
                                />
                              </View>
                            ))}
                          </View>
                        ))}
                      </View>
                    </ScrollView>

                    <TouchableOpacity
                      style={styles.addTimetableRowButton}
                      onPress={() => addExamRow(weekIndex)}
                    >
                      <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
                      <Text style={styles.addTimetableRowText}>Add row</Text>
                    </TouchableOpacity>
                  </View>
                ))}

                <TouchableOpacity
                  onPress={addExamWeek}
                  style={{
                    width: '100%',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: 'transparent',
                    borderWidth: 1,
                    borderColor: colors.primary,
                    borderRadius: 10,
                    paddingVertical: 13,
                    marginTop: 2,
                  }}
                >
                  <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
                  <Text style={[styles.addTimetableRowText, { marginLeft: 8 }]}>Add week</Text>
                </TouchableOpacity>

                <Text style={[styles.timetableLabel, { marginTop: 18 }]}>General exam duration (minutes)</Text>
                <TextInput
                  value={lessonDurationMinutes}
                  onChangeText={(value) =>
                    setLessonDurationMinutes(value.replace(/[^0-9]/g, ''))
                  }
                  placeholder="180"
                  placeholderTextColor={colors.textSecondary}
                  keyboardType="number-pad"
                  maxLength={4}
                  style={styles.timetableTitleInput}
                />

                <Text style={styles.timetableSectionTitle}>Duration exceptions</Text>
                {durationExceptions.map((exception, index) => {
                  const availableExamTitles = Array.from(new Set(
                    examWeeks.flatMap((week) =>
                      week.flatMap((row) =>
                        Object.values(row.cells)
                          .map((value) => value.trim().replace(/\s+/g, ' '))
                          .filter(Boolean)
                      )
                    )
                  ));

                  return (
                    <View key={`exam-duration-${index}`} style={{ marginBottom: 12 }}>
                      <Text style={styles.timetableLabel}>Exam</Text>
                      <TouchableOpacity
                        style={[styles.timetableTitleInput, {
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }]}
                        onPress={() => setDurationExceptionPickerIndex(
                          durationExceptionPickerIndex === index ? null : index
                        )}
                      >
                        <Text style={{
                          color: exception.courseUnit ? colors.textPrimary : colors.textSecondary,
                        }}>
                          {exception.courseUnit || 'Select an exam'}
                        </Text>
                        <Ionicons name="chevron-down" size={18} color={colors.textSecondary} />
                      </TouchableOpacity>

                      {(durationExceptionPickerIndex === index || !exception.courseUnit) &&
                      availableExamTitles.length > 0 ? (
                        <View style={{
                          borderWidth: 1, borderColor: colors.border,
                          borderRadius: 10, marginTop: 5, overflow: 'hidden',
                        }}>
                          {availableExamTitles
                            .filter((examTitle) => !durationExceptions.some(
                              (other, otherIndex) => otherIndex !== index &&
                                other.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase() ===
                                examTitle.toLocaleLowerCase()
                            ))
                            .map((examTitle) => (
                              <TouchableOpacity
                                key={examTitle}
                                onPress={() => {
                                  setDurationExceptions((current) => current.map((item, itemIndex) =>
                                    itemIndex === index
                                      ? { ...item, courseUnit: examTitle }
                                      : item
                                  ));
                                  setDurationExceptionPickerIndex(null);
                                }}
                                style={{
                                  padding: 12, backgroundColor: colors.surfaceLight,
                                  borderBottomWidth: 1, borderBottomColor: colors.border,
                                }}
                              >
                                <Text style={{ color: colors.textPrimary }}>{examTitle}</Text>
                              </TouchableOpacity>
                            ))}
                        </View>
                      ) : null}

                      <Text style={[styles.timetableLabel, { marginTop: 10 }]}>
                        Duration (minutes)
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <TextInput
                          value={exception.durationMinutes}
                          onChangeText={(value) => setDurationExceptions((current) =>
                            current.map((item, itemIndex) => itemIndex === index
                              ? { ...item, durationMinutes: value.replace(/[^0-9]/g, '') }
                              : item
                            )
                          )}
                          placeholder="e.g. 120"
                          placeholderTextColor={colors.textSecondary}
                          keyboardType="number-pad"
                          maxLength={4}
                          style={[styles.timetableTitleInput, { flex: 1 }]}
                        />
                        <TouchableOpacity
                          onPress={() => {
                            setDurationExceptions((current) =>
                              current.filter((_, itemIndex) => itemIndex !== index)
                            );
                            setDurationExceptionPickerIndex(null);
                          }}
                          style={{ padding: 10 }}
                        >
                          <Ionicons name="trash-outline" size={20} color={colors.danger} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}

                <TouchableOpacity
                  style={[styles.addTimetableRowButton, { marginTop: 2 }]}
                  disabled={(() => {
                    const titles = Array.from(new Set(
                      examWeeks.flatMap((week) =>
                        week.flatMap((row) =>
                          Object.values(row.cells)
                            .map((value) => value.trim().replace(/\s+/g, ' '))
                            .filter(Boolean)
                        )
                      )
                    ));
                    return titles.length > 0 && titles.every((examTitle) =>
                      durationExceptions.some((exception) =>
                        exception.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase() ===
                        examTitle.toLocaleLowerCase()
                      )
                    );
                  })()}
                  onPress={() => {
                    const nextIndex = durationExceptions.length;
                    setDurationExceptions((current) => [
                      ...current,
                      {
                        courseUnit: '',
                        durationMinutes: lessonDurationMinutes || '180',
                      },
                    ]);
                    setDurationExceptionPickerIndex(nextIndex);
                  }}
                >
                  <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
                  <Text style={styles.addTimetableRowText}>Add duration exception</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
            <View style={[styles.timetableGridToolbar, { marginTop: 16 }]}>
              <Text style={styles.timetableSectionTitle}>Weekly schedule</Text>
              {timetableKind !== 'study' && !showWeekendDays ? (
                <TouchableOpacity
                  style={styles.addWeekendButton}
                  onPress={() => setShowWeekendDays(true)}
                >
                  <Ionicons name="add-circle-outline" size={19} color={colors.primary} />
                  <Text style={styles.addWeekendText}>Add weekend</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator>
              <View>
                <View style={styles.timetableGridRow}>
                  <Text style={[styles.timetableGridHeader, styles.serialColumn]}>No.</Text>
                  <Text style={[styles.timetableGridHeader, styles.timeColumn]}>Time</Text>
                  {TIMETABLE_DAYS.slice(0, timetableKind === 'study' || showWeekendDays ? 7 : 5).map((day) => (
                    <Text key={day.day} style={styles.dayColumnHeader}>
                      {day.label}
                    </Text>
                  ))}
                </View>

                {timetableRows.map((row, rowIndex) => (
                  <View key={rowIndex} style={styles.timetableGridRow}>
                    <Text style={[styles.serialCell, styles.serialColumn]}>
                      {rowIndex + 1}
                    </Text>

                    <TextInput
                      value={row.time}
                      onChangeText={(value) => updateTimetableTime(rowIndex, value)}
                      placeholder="09:00"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="numbers-and-punctuation"
                      maxLength={5}
                      style={[styles.timetableCellInput, styles.timeColumn]}
                    />

                    {TIMETABLE_DAYS.slice(0, timetableKind === 'study' || showWeekendDays ? 7 : 5).map((day) => (
                      <View key={day.day} style={{ width: 112 }}>
                        <TextInput
                          value={row.cells[day.day] || ''}
                          onChangeText={(value) =>
                            updateTimetableCell(rowIndex, day.day, value)
                          }
                          placeholder="Lesson"
                          placeholderTextColor={colors.textSecondary}
                          maxLength={120}
                          style={styles.timetableCellInput}
                        />
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.addTimetableRowButton}
              onPress={() =>
                setTimetableRows((current) => [
                  ...current,
                  { time: '', cells: {} },
                ])
              }
            >
              <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
              <Text style={styles.addTimetableRowText}>Add row</Text>
            </TouchableOpacity>

            <Text style={styles.timetableLabel}>General lesson duration (minutes)</Text>
            <TextInput
              value={lessonDurationMinutes}
              onChangeText={(value) => setLessonDurationMinutes(value.replace(/[^0-9]/g, ''))}
              placeholder="180"
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              maxLength={4}
              style={styles.timetableTitleInput}
            />
            <Text style={styles.timetableSectionTitle}>Duration exceptions</Text>
            {durationExceptions.map((exception, index) => {
              const availableUnits = Array.from(new Set(
                timetableRows.flatMap((row) =>
                  Object.values(row.cells)
                    .map((value) => value.trim().replace(/\s+/g, ' '))
                    .filter(Boolean)
                )
              ));
              return (
                <View key={`duration-exception-${index}`} style={{ marginBottom: 12 }}>
                  <Text style={styles.timetableLabel}>Course unit</Text>
                  <TouchableOpacity
                    style={[styles.timetableTitleInput, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
                    onPress={() => setDurationExceptionPickerIndex(
                      durationExceptionPickerIndex === index ? null : index
                    )}
                  >
                    <Text style={{ color: exception.courseUnit ? colors.textPrimary : colors.textSecondary }}>
                      {exception.courseUnit || 'Select a course unit'}
                    </Text>
                    <Ionicons name="chevron-down" size={18} color={colors.textSecondary} />
                  </TouchableOpacity>

                  {(durationExceptionPickerIndex === index || !exception.courseUnit) &&
                  availableUnits.length > 0 ? (
                    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, marginTop: 5, overflow: 'hidden' }}>
                      {availableUnits
                        .filter((unit) => !durationExceptions.some(
                          (other, otherIndex) => otherIndex !== index &&
                            other.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase() ===
                            unit.toLocaleLowerCase()
                        ))
                        .map((unit) => (
                          <TouchableOpacity
                            key={unit}
                            onPress={() => {
                              setDurationExceptions((current) => current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, courseUnit: unit } : item
                              ));
                              setDurationExceptionPickerIndex(null);
                            }}
                            style={{ padding: 12, backgroundColor: colors.surfaceLight, borderBottomWidth: 1, borderBottomColor: colors.border }}
                          >
                            <Text style={{ color: colors.textPrimary }}>{unit}</Text>
                          </TouchableOpacity>
                        ))}
                    </View>
                  ) : null}

                  <Text style={[styles.timetableLabel, { marginTop: 10 }]}>Duration (minutes)</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TextInput
                      value={exception.durationMinutes}
                      onChangeText={(value) => setDurationExceptions((current) =>
                        current.map((item, itemIndex) => itemIndex === index
                          ? { ...item, durationMinutes: value.replace(/[^0-9]/g, '') }
                          : item
                        )
                      )}
                      placeholder="e.g. 120"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="number-pad"
                      maxLength={4}
                      style={[styles.timetableTitleInput, { flex: 1 }]}
                    />
                    <TouchableOpacity
                      onPress={() => {
                        setDurationExceptions((current) => current.filter((_, itemIndex) => itemIndex !== index));
                        setDurationExceptionPickerIndex(null);
                      }}
                      style={{ padding: 10 }}
                    >
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}

            <TouchableOpacity
              style={[styles.addTimetableRowButton, { marginTop: 2 }]}
              disabled={(() => {
                const units = Array.from(new Set(timetableRows.flatMap((row) =>
                  Object.values(row.cells)
                    .map((value) => value.trim().replace(/\s+/g, ' '))
                    .filter(Boolean)
                )));
                return units.length > 0 && units.every((unit) =>
                  durationExceptions.some((exception) =>
                    exception.courseUnit.trim().replace(/\s+/g, ' ').toLocaleLowerCase() ===
                    unit.toLocaleLowerCase()
                  )
                );
              })()}
              onPress={() => {
                const nextIndex = durationExceptions.length;
                setDurationExceptions((current) => [
                  ...current,
                  { courseUnit: '', durationMinutes: '180' },
                ]);
                setDurationExceptionPickerIndex(nextIndex);
              }}
            >
              <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
              <Text style={styles.addTimetableRowText}>Add duration exception</Text>
            </TouchableOpacity>

              </>
            )}

            <Text style={styles.timetableSectionTitle}>{timetableKind === 'exam' ? 'Exam reminders' : 'Lesson reminders'}</Text>
            <Text style={styles.timetableHelperText}>
              {timetableKind === 'exam' ? 'Select when you want to be reminded before each exam.' : 'Select when you want to be reminded before each lesson.'}
            </Text>

            <View style={styles.reminderOptionsRow}>
              {[30, 15, 5, 0].map((offset) => {
                const selected = reminderOffsets.includes(offset);
                return (
                  <TouchableOpacity
                    key={offset}
                    onPress={() => toggleReminderOffset(offset)}
                    style={[
                      styles.reminderOption,
                      selected && styles.reminderOptionSelected,
                    ]}
                  >
                    <Ionicons
                      name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                      size={16}
                      color={selected ? colors.white : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.reminderOptionText,
                        selected && styles.reminderOptionTextSelected,
                      ]}
                    >
                      {offset === 0 ? 'At time' : `${offset} min`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {timetableError ? (
              <Text style={styles.timetableErrorText}>{timetableError}</Text>
            ) : null}

            {timetableSuccess ? (
              <Text style={styles.timetableSuccessText}>{timetableSuccess}</Text>
            ) : null}

            <View style={{ height: 24 }} />
          </ScrollView>

          <View
            style={[
              styles.timetableFooter,
              { paddingBottom: Math.max(insets.bottom + 12, 32) },
            ]}
          >
            <TouchableOpacity
              style={[styles.timetableFooterButton, styles.timetableDiscardButton]}
              onPress={() => setTimetableVisible(false)}
              disabled={timetableSaving}
            >
              <Text style={styles.timetableFooterButtonText}>Discard</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.timetableFooterButton,
                styles.timetableCreateButton,
                timetableSaving && { opacity: 0.65 },
              ]}
              onPress={() => void handleCreateTimetable()}
              disabled={timetableSaving}
            >
              {timetableSaving ? (
                <ActivityIndicator color={colors.white} />
              ) : (
                <Text style={styles.timetableFooterButtonText}>
                  {editingTimetable ? 'Save changes' : 'Create'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <EventDetailModal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        selectedEvent={selectedEvent}
        navigation={navigation}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingTop: 16,
  },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 12,
  },

  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  backButton: {
    marginRight: 10,
  },

  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },

  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  iconButton: {
    padding: 4,
  },

  tabContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginVertical: 8,
    gap: 12,
  },

  tabButton: {
    flex: 1,
    backgroundColor: '#EAEAEA',
    paddingVertical: 10,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },

  activeTabButton: {
    backgroundColor: '#E2EFE7',
  },

  tabText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
  },

  activeTabText: {
    color: colors.primary,
    fontWeight: '700',
  },

  tabBorder: {
    height: 1,
    backgroundColor: '#D1E0D3',
    width: '100%',
    marginTop: 4,
    marginBottom: 8,
  },

  listContainer: {
    paddingHorizontal: 16,
    paddingBottom: 80,
  },

  eventRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 18,
    borderBottomWidth: 0.5,
    borderBottomColor: '#E2ECE3',
  },

  eventTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    flex: 1,
    marginRight: 8,
  },

  eventRightSection: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  badgeBase: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
    minWidth: 85,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },

  viewBadge: {
    backgroundColor: '#439A62',
  },

  viewBadgeText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },

  joinBadge: {
    backgroundColor: '#FFE600',
  },

  joinBadgeText: {
    color: '#000',
    fontSize: 14,
    fontWeight: '700',
  },

  completedBadge: {
    backgroundColor: '#7DB28C',
  },

  completedBadgeText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },

  timeContainer: {
    alignItems: 'flex-end',
    minWidth: 70,
    marginRight: 8,
  },

  eventDay: {
    fontSize: 13,
    color: colors.textPrimary,
    fontWeight: '600',
  },

  eventTime: {
    fontSize: 12,
    color: '#666',
  },

  dotsButton: {
    padding: 6,
  },

  floatingContainer: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  createButton: {
    width: 57,
    height: 57,
    borderRadius: 28.5,
    backgroundColor: '#1E8E3E',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    elevation: 4,
  },


  createOptionsBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  createOptionsPanel: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 34,
  },
  createOptionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  createOptionsTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  createOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  createOptionIcon: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: '#E5F3E8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  createOptionText: {
    flex: 1,
    marginLeft: 13,
  },
  createOptionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  createOptionSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
  },

  timetableModalContainer: {
    flex: 1,
    backgroundColor: colors.background,
    paddingTop: 42,
  },
  timetableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  timetableHeaderIcon: {
    width: 32,
    paddingVertical: 4,
  },
  timetableHeaderTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  timetableContent: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  timetableLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 7,
  },
  timetableTitleInput: {
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: colors.textPrimary,
  },
  timetableScopeText: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    marginBottom: 20,
  },
  timetableGridToolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  timetableSectionTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 10,
  },
  addWeekendButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
  },
  addWeekendText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  weekendAddedText: {
    color: colors.textSecondary,
    fontSize: 11,
  },
  timetableGridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  timetableGridHeader: {
    backgroundColor: colors.primary,
    color: colors.white,
    textAlign: 'center',
    textAlignVertical: 'center',
    paddingVertical: 12,
    fontSize: 12,
    fontWeight: '700',
  },
  serialColumn: {
    width: 42,
  },
  timeColumn: {
    width: 88,
  },
  dayColumnHeader: {
    width: 112,
    backgroundColor: colors.primary,
    color: colors.white,
    textAlign: 'center',
    textAlignVertical: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
    fontSize: 12,
    fontWeight: '700',
  },
  serialCell: {
    width: 42,
    textAlign: 'center',
    textAlignVertical: 'center',
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    fontWeight: '600',
  },
  timetableCellInput: {
    width: 112,
    minHeight: 48,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 7,
    paddingVertical: 7,
    color: colors.textPrimary,
    fontSize: 12,
    textAlign: 'center',
  },
  addTimetableRowButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 12,
    marginBottom: 18,
    gap: 6,
  },
  addTimetableRowText: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  timetableHelperText: {
    color: colors.textSecondary,
    fontSize: 12,
    marginBottom: 10,
  },
  reminderOptionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  reminderOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
  },
  reminderOptionSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  reminderOptionText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  reminderOptionTextSelected: {
    color: colors.white,
  },
  timetableErrorText: {
    color: colors.danger,
    fontSize: 13,
    marginTop: 8,
  },
  timetableSuccessText: {
    color: colors.primaryDark,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 8,
  },
  timetableFooter: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 22,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  timetableFooterButton: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  timetableDiscardButton: {
    backgroundColor: colors.primaryDark,
  },
  timetableCreateButton: {
    backgroundColor: colors.primary,
  },
  timetableFooterButtonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },

  fullScreenModalContainer: {
    flex: 1,
    backgroundColor: '#DCE8D8',
    paddingTop: 48,
    paddingHorizontal: 20,
  },

  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },

  modalTitleText: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
  },

  closeButton: {
    padding: 4,
  },

  modalBodyScroll: {
    paddingBottom: 40,
  },

  thumbnailContainer: {
    width: '100%',
    height: 200,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 20,
  },

  thumbnailImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },

  eventDetailsBox: {
    marginBottom: 24,
  },

  detailText: {
    fontSize: 15,
    color: colors.textPrimary,
    marginBottom: 8,
  },

  boldLabel: {
    fontWeight: '700',
  },

  consultantsHeader: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },

  consultantRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingVertical: 4,
  },

  consultantName: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
  },

  consultantActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  consultantIconButton: {
    marginLeft: 20,
    padding: 6,
  },

  noConsultantsText: {
    fontSize: 14,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
});