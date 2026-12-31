import React, { useCallback, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import axios from 'axios';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppState,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';

import TabNavigator from './TabNavigator';
import { fetchAcademicProfile } from '../services/academic-profile.service';
import {
  fetchAcademicCalendar,
  hasCompleteAcademicCalendar,
} from '../services/academic-calendar.service';
import type { AcademicProfile } from '../types/models';
import { colors } from '../theme/colors';
import NewSemesterUnitsModal from '../components/common/NewSemesterUnitsModal';

// The "no units for the new semester yet" notice shows once each time the app is opened.
// Continue hides it until the app is reopened (a background stay longer than this counts as reopening).
let nextUnitsNoticeDismissed = false;
let lastBackgroundedAt = 0;
const REOPEN_AFTER_MS = 10 * 60 * 1000;

function countUnits(entry: {
  mainUnits?: string[];
  commonUnits?: string[];
  otherUnits?: string[];
}): number {
  return (
    (entry.mainUnits?.length || 0) +
    (entry.commonUnits?.length || 0) +
    (entry.otherUnits?.length || 0)
  );
}

// A student with no current units but units in an earlier semester.
function hasEarlierUnitsOnly(profile: AcademicProfile): boolean {
  return (
    countUnits(profile) === 0 &&
    (profile.academicHistory || []).some((entry) => countUnits(entry) > 0)
  );
}

function hasMissingUnitDetails(profile: AcademicProfile): boolean {
  const units = [
    ...profile.mainUnits.map((unit) => ({ category: 'mainUnits', unit })),
    ...profile.commonUnits.map((unit) => ({ category: 'commonUnits', unit })),
    ...profile.otherUnits.map((unit) => ({ category: 'otherUnits', unit })),
  ];

  if (units.length === 0) return false;

  return units.some(({ category, unit }) => {
    const detail = profile.unitDetails?.find(
      (item) =>
        item.category === category &&
        item.unit.trim().toLocaleLowerCase() === unit.trim().toLocaleLowerCase(),
    );

    return !detail?.fullName?.trim() || !detail?.code?.trim();
  });
}

// No response or a server fault says nothing about the student's academic data.
function isTemporaryFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return !status || status >= 500 || status === 408 || status === 429;
}

export default function MainTabsWithUnitReminder() {
  const navigation = useNavigation<any>();
  const [reminderVisible, setReminderVisible] = useState(false);
  const [calendarReminderVisible, setCalendarReminderVisible] = useState(false);
  const [enrollReminderVisible, setEnrollReminderVisible] = useState(false);
  const [enrollFormVisible, setEnrollFormVisible] = useState(false);
  const [noticeEligible, setNoticeEligible] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(nextUnitsNoticeDismissed);
  const [semesterStarted, setSemesterStarted] = useState(false);
  const [gateStatus, setGateStatus] = useState<'checking' | 'ready' | 'deferred' | 'error'>('checking');
  const [retryCount, setRetryCount] = useState(0);
  const [focusTick, setFocusTick] = useState(0);
  const [online, setOnline] = useState<boolean | null>(null);
  const retryAttempt = useRef(0);
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const unsubscribe = NetInfo.addEventListener((state) => {
      const usable = state.isConnected !== false && state.isInternetReachable !== false;
      clearTimeout(timer);
      if (!usable || first) setOnline(usable);
      else timer = setTimeout(() => setOnline(true), 2000);
      first = false;
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        lastBackgroundedAt = Date.now();
      } else if (
        state === 'active' &&
        lastBackgroundedAt &&
        Date.now() - lastBackgroundedAt > REOPEN_AFTER_MS
      ) {
        lastBackgroundedAt = 0;
        nextUnitsNoticeDismissed = false;
        setNoticeDismissed(false);
      }
    });
    return () => subscription.remove();
  }, []);

  useFocusEffect(
    useCallback(() => {
      setFocusTick((tick) => tick + 1);
    }, []),
  );

  useEffect(() => {
    if (online === null || focusTick === 0) return;

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const hideReminders = () => {
      setReminderVisible(false);
      setCalendarReminderVisible(false);
      setEnrollReminderVisible(false);
      setNoticeEligible(false);
    };

    if (!online) {
      retryAttempt.current = 0;
      hideReminders();
      setGateStatus('deferred');
      return;
    }

    async function checkRequiredAcademicDetails() {
      setGateStatus((status) => (status === 'deferred' ? status : 'checking'));
      hideReminders();

      try {
        const profile = await fetchAcademicProfile();
        if (!active) return;

        const missingUnitDetails = hasMissingUnitDetails(profile);
        setReminderVisible(missingUnitDetails);

        if (missingUnitDetails) {
          retryAttempt.current = 0;
          setGateStatus('ready');
          return;
        }

        const response = await fetchAcademicCalendar();
        if (!active) return;

        const calendarComplete = hasCompleteAcademicCalendar(response?.calendar);
        setCalendarReminderVisible(!calendarComplete);

        const noUnits =
          (profile.mainUnits?.length || 0) +
            (profile.commonUnits?.length || 0) +
            (profile.otherUnits?.length || 0) ===
          0;
        const earlierUnitsOnly = hasEarlierUnitsOnly(profile);
        setSemesterStarted(response?.calendar?.semesterStatus === 'active');
        setNoticeEligible(earlierUnitsOnly);
        setEnrollReminderVisible(
          calendarComplete &&
            response?.calendar?.semesterStatus === 'active' &&
            noUnits &&
            !earlierUnitsOnly,
        );
        retryAttempt.current = 0;
        setGateStatus('ready');
      } catch (error) {
        if (!active) return;
        if (!isTemporaryFailure(error)) {
          setGateStatus('error');
          return;
        }
        setGateStatus('deferred');
        const delay = Math.min(5000 * 2 ** retryAttempt.current++, 60000);
        retryTimer = setTimeout(() => setRetryCount((count) => count + 1), delay);
      }
    }

    void checkRequiredAcademicDetails();

    return () => {
      active = false;
      clearTimeout(retryTimer);
    };
  }, [online, focusTick, retryCount]);

  const handleUpdateCourseUnits = () => {
    setReminderVisible(false);
    navigation.navigate('Settings');
  };

  const handleCompleteAcademicCalendar = () => {
    setCalendarReminderVisible(false);
    navigation.navigate('Settings', { openAcademicCalendar: true });
  };

  const handleDismissNotice = () => {
    nextUnitsNoticeDismissed = true;
    setNoticeDismissed(true);
  };

  const handleEnterNextUnits = () => {
    handleDismissNotice();
    navigation.navigate('Settings');
  };

  const handleEnrollUnits = () => {
    setEnrollFormVisible(true);
  };

  const handleUnitsSaved = () => {
    setEnrollFormVisible(false);
    setEnrollReminderVisible(false);
    setRetryCount((count) => count + 1);
  };

  if (gateStatus === 'error') {
    return (
      <View style={styles.container}>
        <View style={styles.content}>
          <Text style={styles.title}>Unable to check your academic details</Text>
          <Text style={styles.message}>
            We couldn’t verify your academic profile or calendar. Check your internet connection and try again.
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => setRetryCount((count) => count + 1)}
            style={styles.button}
          >
            <Text style={styles.buttonText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <>
      <View
        style={{ flex: 1 }}
        pointerEvents={gateStatus === 'checking' ? 'none' : 'auto'}
      >
        <TabNavigator />
          {gateStatus === 'deferred' && (
            <View pointerEvents="none" style={[styles.banner, { bottom: 72 + Math.max(insets.bottom, 8) }]}>
              <Text style={styles.bannerText}>
                {online ? 'Can’t reach Students’ Centre. We’ll keep trying.' : 'You’re offline. Showing saved content.'}
              </Text>
            </View>
          )}

      </View>

      <Modal
        visible={isFocused && reminderVisible}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setReminderVisible(true)}
      >
        <View style={styles.container}>
          <View style={styles.content}>
            <Text style={styles.message}>
              Some of your course unit(s) are missing either a course unit code
              or name, please update them
            </Text>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleUpdateCourseUnits}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Update course units</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={isFocused && calendarReminderVisible && !reminderVisible}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setCalendarReminderVisible(true)}
      >
        <View style={styles.container}>
          <View style={styles.content}>
            <Text style={styles.calendarEyebrow}>One more quick update</Text>
            <Text style={styles.title}>Complete your academic calendar</Text>
            <Text style={styles.message}>
              Your academic calendar isn’t set up yet. Add a few academic details
              so Students’ Centre can organise your semesters, reminders, and
              academic activities. If you’re unsure about some dates, you can
              leave them for the system to help you find.
            </Text>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleCompleteAcademicCalendar}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={
          isFocused && enrollReminderVisible &&
          !enrollFormVisible &&
          !reminderVisible &&
          !calendarReminderVisible
        }
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setEnrollReminderVisible(true)}
      >
        <View style={styles.container}>
          <View style={styles.content}>
            <Text style={styles.calendarEyebrow}>A new semester has begun</Text>
            <Text style={styles.title}>Enrol your new units</Text>
            <Text style={styles.message}>
              Welcome to your new semester! Add the course units you are taking
              this semester so Student Centre can keep everything in sync. Your
              previous units are safe in your academic history.
            </Text>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleEnrollUnits}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Enrol new units</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={
          isFocused &&
          noticeEligible &&
          !noticeDismissed &&
          !reminderVisible &&
          !calendarReminderVisible
        }
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={handleDismissNotice}
      >
        <View style={styles.container}>
          <View style={styles.content}>
            <Text style={styles.calendarEyebrow}>
              {semesterStarted ? 'A new semester has begun' : 'A new semester is coming'}
            </Text>
            <Text style={styles.title}>
              {semesterStarted
                ? 'You don’t have this semester’s units yet'
                : 'You don’t have next semester’s units yet'}
            </Text>
            <Text style={styles.message}>
              You can keep browsing your previous semester’s units until you are
              ready to enter {semesterStarted ? 'this' : 'the next'} semester’s
              units. Once you add them, they will be synced to the app
              automatically.
            </Text>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleDismissNotice}
              style={styles.button}
            >
              <Text style={styles.buttonText}>Continue</Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={handleEnterNextUnits}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>
                {semesterStarted ? 'Enter this semester’s units' : 'Enter next semester’s units'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <NewSemesterUnitsModal
        visible={enrollFormVisible}
        onBack={() => setEnrollFormVisible(false)}
        onSaved={handleUnitsSaved}
      />
    </>
  );
}

const styles = StyleSheet.create({
  secondaryButton: {
    marginTop: 14,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingHorizontal: 22,
    paddingVertical: 13,
  },
  secondaryButtonText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  banner: { position: 'absolute', alignSelf: 'center', backgroundColor: '#333333', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7 },
  bannerText: { color: '#FFFFFF', fontSize: 13 },
  container: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    padding: 24,
  },
  content: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    alignItems: 'center',
  },
  calendarEyebrow: {
    color: colors.primary,
    fontSize: 23,
    lineHeight: 30,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 12,
  },
  title: {
    color: colors.textPrimary,
    fontSize: 23,
    lineHeight: 30,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 16,
  },
  message: {
    color: colors.textPrimary,
    fontSize: 18,
    lineHeight: 27,
    textAlign: 'center',
    marginBottom: 28,
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 14,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
});
