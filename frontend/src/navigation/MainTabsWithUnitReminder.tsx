import React, { useCallback, useState } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';

import TabNavigator from './TabNavigator';
import { fetchAcademicProfile } from '../services/academic-profile.service';
import {
  fetchAcademicCalendar,
  hasCompleteAcademicCalendar,
} from '../services/academic-calendar.service';
import type { AcademicProfile } from '../types/models';
import { colors } from '../theme/colors';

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

export default function MainTabsWithUnitReminder() {
  const navigation = useNavigation<any>();
  const [reminderVisible, setReminderVisible] = useState(false);
  const [calendarReminderVisible, setCalendarReminderVisible] = useState(false);
  const [gateStatus, setGateStatus] = useState<'checking' | 'ready' | 'error'>('checking');
  const [retryCount, setRetryCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let active = true;

      async function checkRequiredAcademicDetails() {
        setGateStatus('checking');
        setReminderVisible(false);
        setCalendarReminderVisible(false);

        try {
          const profile = await fetchAcademicProfile();
          if (!active) return;

          const missingUnitDetails = hasMissingUnitDetails(profile);
          setReminderVisible(missingUnitDetails);

          if (missingUnitDetails) {
            setGateStatus('ready');
            return;
          }

          const response = await fetchAcademicCalendar();
          if (!active) return;

          setCalendarReminderVisible(!hasCompleteAcademicCalendar(response?.calendar));
          setGateStatus('ready');
        } catch {
          if (active) {
            setGateStatus('error');
          }
        }
      }

      void checkRequiredAcademicDetails();

      return () => {
        active = false;
      };
    }, [retryCount]),
  );

  const handleUpdateCourseUnits = () => {
    setReminderVisible(false);
    navigation.navigate('Settings');
  };

  const handleCompleteAcademicCalendar = () => {
    setCalendarReminderVisible(false);
    navigation.navigate('Settings', { openAcademicCalendar: true });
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
      </View>

      <Modal
        visible={reminderVisible}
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
        visible={calendarReminderVisible && !reminderVisible}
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
    </>
  );
}

const styles = StyleSheet.create({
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
