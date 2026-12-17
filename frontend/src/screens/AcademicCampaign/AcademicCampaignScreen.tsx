import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useNotifications } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { colors } from '../../theme/colors';
import {
  AcademicCampaign,
  fetchAcademicCampaign,
  markNotificationRead,
} from '../../services/notification.service';
import type { RootStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'AcademicCampaign'>;

const ordinal = (value: number): string => {
  const words = ['first', 'second', 'third', 'fourth'];
  return Number.isInteger(value) && value >= 1 && value <= 4
    ? words[value - 1]
    : `${value}`;
};

const yearLabel = (value: string): string => {
  const match = /^Year ([1-6])$/.exec(value.trim());
  if (!match) return 'your academic year';
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
  return `${words[Number(match[1]) - 1]} year`;
};

export default function AcademicCampaignScreen({ route, navigation }: Props) {
  const { user } = useAuth();
  const { refreshUnreadCount } = useNotifications();
  const [campaign, setCampaign] = useState<AcademicCampaign | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const result = await fetchAcademicCampaign(route.params.notificationId);
        if (!active) return;

        setCampaign(result);

        if (!result.isRead) {
          await markNotificationRead(route.params.notificationId);
          if (active) await refreshUnreadCount();
        }
      } catch (err: any) {
        if (!active) return;
        setError(
          err?.response?.status === 404
            ? 'This campaign is unavailable for this account.'
            : 'We could not load this campaign. Please try again.'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [route.params.notificationId, refreshUnreadCount]);

  const isCompletion = campaign?.type === 'semester_completion';
  const studentYear = campaign ? yearLabel(campaign.yearOfStudy) : '';

  let nextPeriodText = '';
  if (campaign && isCompletion) {
    if (campaign.isFinalSemester === true) {
      nextPeriodText = 'As you prepare for your next academic year, use this break to rest, reflect and get ready for the learning ahead.';
    } else if (campaign.isFinalSemester === false) {
      nextPeriodText = 'Your next semester in this academic year is ahead. Use this break to rest, reflect and prepare for the next stage.';
    } else {
      nextPeriodText = 'Use this break to rest, reflect and prepare for the next stage of your studies.';
    }
  }

  const title = isCompletion
    ? 'A Well-Earned Break!'
    : 'Welcome Back! Your Next Academic Chapter Begins';

  const heading = isCompletion
    ? 'Congratulations on completing this semester.'
    : 'A New Semester Begins!';

  const description = isCompletion
    ? `You have completed the ${ordinal(campaign!.semesterNumber)} semester of ${studentYear}.`
    : `The ${ordinal(campaign!.semesterNumber)} semester of the ${campaign!.academicYear} academic year begins today.`;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Close campaign"
          style={styles.closeButton}
        >
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
        <Text style={styles.brand}>STUDENT CENTRE</Text>
        <View style={styles.closeButton} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.loadingText}>Loading your academic update…</Text>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.title}>Campaign unavailable</Text>
          <Text style={styles.body}>{error}</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={() => navigation.goBack()}>
            <Text style={styles.primaryButtonText}>Close</Text>
          </TouchableOpacity>
        </View>
      ) : campaign ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.hero}>
            <Text style={styles.eyebrow}>YOUR ACADEMIC JOURNEY</Text>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.heading}>{heading}</Text>
            <Text style={styles.body}>{description}</Text>
          </View>

          {isCompletion && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Make the most of your break</Text>
              <Text style={styles.body}>
                Student Centre remains here for you during the holidays. Stay
                connected with classmates, exchange ideas and keep learning at
                your own pace.
              </Text>
              <Text style={styles.body}>{nextPeriodText}</Text>
            </View>
          )}

          {!isCompletion && (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>A fresh semester, new opportunities</Text>
              <Text style={styles.body}>
                Reconnect with classmates, discuss your course units and use
                Student Centre to support your learning throughout the semester.
              </Text>
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Chat Focus</Text>
            <Text style={styles.body}>
              Keep discussions focused on a particular course unit. Chat Focus
              is available when you and the other student share at least one
              course unit.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Normal Chat</Text>
            <Text style={styles.body}>
              For everyday conversations and staying in touch with friends,
              including during academic holidays.
            </Text>
          </View>

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => navigation.navigate('MainTabs', { screen: 'AppTabs', params: { screen: 'HomeTab' } })}
            accessibilityRole="button"
          >
            <Text style={styles.primaryButtonText}>Continue to Student Centre</Text>
          </TouchableOpacity>
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  topBar: {
    minHeight: 54, paddingHorizontal: 16, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'space-between',
  },
  closeButton: { width: 36, height: 36, justifyContent: 'center' },
  closeText: { color: colors.textPrimary, fontSize: 22 },
  brand: { color: colors.primaryDark, fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },
  content: { padding: 20, paddingBottom: 36, gap: 16 },
  hero: {
    backgroundColor: colors.surfaceLight, borderRadius: 20,
    padding: 22, borderWidth: 1, borderColor: colors.border,
  },
  eyebrow: { color: colors.primaryDark, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: colors.textPrimary, fontSize: 27, fontWeight: '800', marginTop: 12 },
  heading: { color: colors.primaryDark, fontSize: 18, fontWeight: '700', marginTop: 14 },
  body: { color: colors.textSecondary, fontSize: 15, lineHeight: 23, marginTop: 10 },
  card: {
    backgroundColor: colors.surfaceLight, borderRadius: 16,
    padding: 18, borderWidth: 1, borderColor: colors.border,
  },
  sectionTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '800' },
  primaryButton: {
    backgroundColor: colors.primary, paddingVertical: 16, paddingHorizontal: 20,
    borderRadius: 14, alignItems: 'center', marginTop: 4,
  },
  primaryButtonText: { color: colors.white, fontSize: 15, fontWeight: '800' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  loadingText: { color: colors.textSecondary, marginTop: 14 },
});
