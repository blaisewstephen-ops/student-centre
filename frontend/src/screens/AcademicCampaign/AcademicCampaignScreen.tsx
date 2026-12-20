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
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useNotifications } from '../../context/NotificationContext';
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
    : `${value}th`;
};

const yearPhrase = (value: string): string => {
  const match = /^Year ([1-6])$/i.exec(String(value || '').trim());
  if (!match) return 'your academic year';
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
  return `your ${words[Number(match[1]) - 1]} year`;
};

function HolidayIllustration() {
  return (
    <Svg width="100%" height={180} viewBox="0 0 320 180">
      <Rect x="0" y="0" width="320" height="180" rx="24" fill="#FFF1CC" />
      <Circle cx="248" cy="58" r="30" fill="#F6B93B" />
      <Circle cx="248" cy="58" r="40" fill="#F6B93B" opacity={0.25} />
      <Path d="M0 150 Q80 104 160 140 T320 128 L320 180 L0 180 Z" fill={colors.primary} />
      <Path d="M0 166 Q90 132 180 160 T320 150 L320 180 L0 180 Z" fill={colors.primaryDark} />
      <Rect x="127" y="96" width="4" height="58" fill={colors.textSecondary} />
      <Path d="M82 100 Q129 40 176 100 Z" fill="#E5484D" />
      <Path d="M129 100 Q150 62 176 100 Z" fill="#FFFFFF" opacity={0.85} />
      <Circle cx="208" cy="152" r="10" fill="#FFFFFF" />
      <Circle cx="56" cy="50" r="4" fill="#FFFFFF" />
      <Circle cx="92" cy="30" r="3" fill="#FFFFFF" />
    </Svg>
  );
}

function NewSemesterIllustration() {
  return (
    <Svg width="100%" height={180} viewBox="0 0 320 180">
      <Rect x="0" y="0" width="320" height="180" rx="24" fill={colors.surface} />
      <Circle cx="160" cy="112" r="64" fill="#F6B93B" opacity={0.28} />
      <Circle cx="160" cy="112" r="44" fill="#F6B93B" />
      <Path d="M0 150 Q80 118 160 146 T320 138 L320 180 L0 180 Z" fill={colors.primary} />
      <Path d="M160 120 L92 108 L92 162 L160 176 Z" fill="#FFFFFF" stroke={colors.primaryDark} strokeWidth={3} strokeLinejoin="round" />
      <Path d="M160 120 L228 108 L228 162 L160 176 Z" fill="#FFFFFF" stroke={colors.primaryDark} strokeWidth={3} strokeLinejoin="round" />
      <Path d="M106 124 L148 132 M106 138 L148 146 M172 132 L214 124 M172 146 L214 138" stroke={colors.border} strokeWidth={3} strokeLinecap="round" />
      <Circle cx="58" cy="44" r="4" fill="#FFFFFF" />
      <Circle cx="262" cy="40" r="5" fill="#FFFFFF" />
      <Circle cx="228" cy="70" r="3" fill="#FFFFFF" />
    </Svg>
  );
}

function InfoCard({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardIcon}>{icon}</Text>
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle}>{title}</Text>
        <Text style={styles.cardText}>{text}</Text>
      </View>
    </View>
  );
}

export default function AcademicCampaignScreen({ route, navigation }: Props) {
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
            ? 'This message is unavailable for this account.'
            : 'We could not load this message. Please try again.'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [route.params.notificationId, refreshUnreadCount]);

  const close = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else (navigation as any).navigate('MainTabs');
  };

  const isCompletion = campaign?.type === 'semester_completion';

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Close"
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
      ) : error || !campaign ? (
        <View style={styles.center}>
          <Text style={styles.title}>Message unavailable</Text>
          <Text style={styles.body}>{error || 'This message could not be found.'}</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={close}>
            <Text style={styles.primaryButtonText}>Close</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {isCompletion ? <HolidayIllustration /> : <NewSemesterIllustration />}

            {isCompletion ? (
              <>
                <Text style={styles.title}>A Well-Earned Break!</Text>
                <Text style={styles.subtitle}>Congratulations on completing your semester!</Text>
                <Text style={styles.heading}>Enjoy your holiday!</Text>
                <Text style={styles.body}>
                  You've completed another important stage of your academic journey. Take this
                  opportunity to rest, recharge and prepare for your next semester or academic year.
                </Text>

                <Text style={styles.sectionTitle}>Stay connected with Student Centre</Text>
                <InfoCard
                  icon="🎯"
                  title="Chat Focus"
                  text="Continue interacting with classmates through Chat Focus. Remember, Chat Focus requires at least one shared course unit between students."
                />
                <InfoCard
                  icon="💬"
                  title="Normal Chat"
                  text="You can still communicate with other students through normal Chat during the holidays, just like on regular messaging platforms."
                />
                <Text style={styles.closing}>
                  Wishing you a refreshing holiday and success in your next academic chapter!
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.title}>Welcome Back!</Text>
                <Text style={styles.subtitle}>Your Next Academic Chapter Begins</Text>
                <Text style={styles.heading}>
                  A new semester, new opportunities and new achievements await!
                </Text>
                <Text style={styles.congrats}>
                  Congratulations on beginning the {ordinal(campaign.semesterNumber)} semester of{' '}
                  {yearPhrase(campaign.yearOfStudy)}!
                </Text>
                <Text style={styles.body}>
                  We hope you had a refreshing break. It's time to reconnect with your academic
                  community, get organised and make the most of the new semester.
                </Text>

                <Text style={styles.sectionTitle}>Make the most of Student Centre</Text>
                <InfoCard
                  icon="🎯"
                  title="Chat Focus"
                  text="Connect with students who share at least one course unit with you and collaborate academically."
                />
                <InfoCard
                  icon="💬"
                  title="Normal Chat"
                  text="Stay connected with friends and other students through normal messaging."
                />
                <Text style={styles.closing}>
                  We wish you a productive, successful and rewarding semester!
                </Text>
              </>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity style={styles.primaryButton} onPress={close} accessibilityRole="button">
              <Text style={styles.primaryButtonText}>{isCompletion ? 'Enjoy the break' : "Let's go"}</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  closeButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: 20, color: colors.textPrimary },
  brand: { fontSize: 13, fontWeight: '700', letterSpacing: 1.5, color: colors.primary },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  loadingText: { marginTop: 12, color: colors.textSecondary, fontSize: 14 },
  content: { padding: 20, paddingBottom: 24 },
  title: {
    fontSize: 30,
    fontWeight: '800',
    color: colors.primary,
    textAlign: 'center',
    marginTop: 20,
  },
  subtitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: 8,
  },
  heading: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: 20,
  },
  congrats: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.primaryDark,
    textAlign: 'center',
    marginTop: 14,
    lineHeight: 24,
  },
  body: {
    fontSize: 15,
    lineHeight: 23,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 28,
    marginBottom: 12,
  },
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  cardIcon: { fontSize: 26, marginRight: 12 },
  cardBody: { flex: 1 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 4 },
  cardText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  closing: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.primaryDark,
    textAlign: 'center',
    marginTop: 20,
    lineHeight: 24,
  },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  primaryButtonText: { color: colors.white, fontSize: 16, fontWeight: '700' },
});
