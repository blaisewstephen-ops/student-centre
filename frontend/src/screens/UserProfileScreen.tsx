import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RootStackParamList } from '../navigation/types';
import { colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import AuthenticatedImage from '../components/common/AuthenticatedImage';
import {
  fetchVisitorProfile,
  fetchMyPeers,
  fetchMyPeerRequests,
  requestPeer,
  cancelPeerRequest,
  VisitorProfile,
} from '../services/user.service';
import { createConversation } from '../services/conversation.service';

type Props = NativeStackScreenProps<RootStackParamList, 'UserProfile'>;

export default function UserProfileScreen({ route, navigation }: Props) {
  const { user } = useAuth();
  const { userId } = route.params;
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<'avatar' | 'cover' | null>(null);
  const [viewer, setViewer] = useState<'avatar' | 'cover' | null>(null);

  const [profile, setProfile] = useState<VisitorProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isPeer, setIsPeer] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [peerActionLoading, setPeerActionLoading] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);

  const isOwnProfile = Boolean(user?.id && user.id === userId);

  const loadProfile = useCallback(async () => {
    try {
      const result = await fetchVisitorProfile(userId);
      setProfile(result);

      if (!isOwnProfile) {
        try {
          const [peers, requests] = await Promise.all([
            fetchMyPeers(),
            fetchMyPeerRequests(),
          ]);
          setIsPeer(peers.some((item) => item.id === userId));
          setIsPending(requests.includes(userId));
        } catch (peerError) {
          console.warn('[VisitorProfile] Peer status unavailable:', peerError);
          setIsPeer(false);
          setIsPending(false);
        }
      }
    } catch (error) {
      console.warn('[VisitorProfile] Loading failed:', error);
      throw error;
    }
  }, [userId, isOwnProfile]);

  useEffect(() => {
    let active = true;

    const run = async () => {
      setIsLoading(true);
      try {
        await loadProfile();
      } catch {
        if (active) {
          Alert.alert(
            'Profile unavailable',
            'This student profile could not be loaded. Check your connection and try again.'
          );
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, [loadProfile]);

  const retry = async () => {
    setIsRetrying(true);
    try {
      await loadProfile();
    } catch {
      Alert.alert('Unable to load profile', 'Please try again.');
    } finally {
      setIsRetrying(false);
    }
  };

  const handlePeerAction = async () => {
    if (peerActionLoading || isPeer) return;

    setPeerActionLoading(true);
    try {
      if (isPending) {
        await cancelPeerRequest(userId);
        setIsPending(false);
      } else {
        await requestPeer(userId);
        setIsPending(true);
      }
    } catch (error) {
      console.warn('[VisitorProfile] Peer action failed:', error);
      Alert.alert('Request not completed', 'Please check your connection and try again.');
    } finally {
      setPeerActionLoading(false);
    }
  };

  const handleMessage = async () => {
    if (!profile || messageLoading || isOwnProfile) return;

    setMessageLoading(true);
    try {
      const conversation = await createConversation(profile.id);
      navigation.navigate('ChatModal', {
        conversationId: conversation.id,
        conversationName: profile.displayName,
      });
    } catch (error) {
      console.warn('[VisitorProfile] Could not open conversation:', error);
      Alert.alert('Unable to open chat', 'Please try again.');
    } finally {
      setMessageLoading(false);
    }
  };

  const firstName = profile?.displayName.trim().split(/\s+/)[0] || 'Student';
  const academic = profile?.academicProfile;
  const preferences = profile?.preferences;

  const renderValues = (values?: string[]) => {
    if (!values?.length) {
      return <Text style={styles.emptyValue}>Not shared</Text>;
    }

    return (
      <View style={styles.chipContainer}>
        {values.map((value, index) => (
          <View key={`${value}-${index}`} style={styles.chip}>
            <Text style={styles.chipText}>{value}</Text>
          </View>
        ))}
      </View>
    );
  };

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading student profile...</Text>
      </View>
    );
  }

  if (!profile) {
    return (
      <View style={styles.centered}>
        <Ionicons name="person-circle-outline" size={54} color={colors.textSecondary} />
        <Text style={styles.errorTitle}>Profile unavailable</Text>
        <Text style={styles.loadingText}>The profile could not be retrieved.</Text>
        <TouchableOpacity style={styles.retryButton} onPress={retry} disabled={isRetrying}>
          {isRetrying
            ? <ActivityIndicator color={colors.white} />
            : <Text style={styles.primaryButtonText}>Try again</Text>}
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <TouchableOpacity
          activeOpacity={0.9}
          disabled={!profile.coverImageUrl}
          onPress={() => setSheet('cover')}
          accessibilityRole="button"
          accessibilityLabel="Profile banner options"
        >
        {profile.coverImageUrl ? (
          <AuthenticatedImage
            uri={profile.coverImageUrl}
            style={styles.cover}
            resizeMode="cover"
            accessibilityLabel={`${profile.displayName}'s cover image`}
          />
        ) : (
          <View style={[styles.cover, styles.coverPlaceholder]}>
            <Ionicons name="school-outline" size={34} color={colors.primaryDark} />
          </View>
        )}

        </TouchableOpacity>

        <View style={styles.identity} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.avatarFrame}
            activeOpacity={0.85}
            disabled={!profile.avatarUrl}
            onPress={() => setSheet('avatar')}
            accessibilityRole="button"
            accessibilityLabel="Profile picture options"
          >
            {profile.avatarUrl ? (
              <AuthenticatedImage
                uri={profile.avatarUrl}
                style={styles.avatar}
                resizeMode="cover"
                accessibilityLabel={`${profile.displayName}'s profile photo`}
              />
            ) : (
              <View style={[styles.avatar, styles.avatarPlaceholder]}>
                <Text style={styles.initial}>{profile.displayName.charAt(0).toUpperCase()}</Text>
              </View>
            )}
          </TouchableOpacity>
          <Text style={styles.name}>{profile.displayName}</Text>
          <Text style={styles.institution}>
            {academic?.institution || 'Institution not shared'}
          </Text>
        </View>
      </View>

      {!isOwnProfile && (
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.actionButton, isPeer && styles.secondaryButton]}
            onPress={handlePeerAction}
            disabled={peerActionLoading || isPeer}
          >
            {peerActionLoading
              ? <ActivityIndicator color={isPeer ? colors.primary : colors.white} />
              : <Text style={[styles.primaryButtonText, isPeer && styles.secondaryButtonText]}>
                  {isPeer ? 'Already a peer' : isPending ? 'Cancel request' : 'Request peer'}
                </Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, styles.messageButton]}
            onPress={handleMessage}
            disabled={messageLoading}
          >
            {messageLoading
              ? <ActivityIndicator color={colors.white} />
              : <Text style={styles.primaryButtonText}>Message</Text>}
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>About {firstName}</Text>
        {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
        {profile.quote ? <Text style={styles.quote}>“{profile.quote}”</Text> : null}

        <InfoRow label="Country" value={academic?.country} />
        <InfoRow label="Programme" value={academic?.program} />
        <InfoRow label="Institution" value={academic?.institution} />
        <InfoRow label="Level of study" value={academic?.levelOfStudy} />
        <InfoRow label="Year of study" value={academic?.yearOfStudy} />

        {academic?.program && /\beducation(al)?\b/i.test(academic.program) && (
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Subject combination</Text>
            {renderValues(academic.subjectCombinations)}
          </View>
        )}

        {!academic && (
          <Text style={styles.emptyValue}>Academic details have not been shared.</Text>
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Preferences</Text>

        <Text style={styles.preferenceTitle}>Favourite books</Text>
        {renderValues(preferences?.favoriteBooks)}

        <Text style={styles.preferenceTitle}>Academic associations</Text>
        {renderValues(preferences?.academicAssociations)}

        <Text style={styles.preferenceTitle}>Technology interests</Text>
        {renderValues(preferences?.technologyInterests)}
      </View>
      <Modal visible={sheet !== null} transparent animationType="slide" onRequestClose={() => setSheet(null)}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setSheet(null)}>
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                const kind = sheet;
                setSheet(null);
                setTimeout(() => setViewer(kind), 250);
              }}
            >
              <Ionicons name="eye-outline" size={22} color={colors.primary} />
              <Text style={styles.sheetText}>{sheet === 'cover' ? 'See profile banner' : 'See profile picture'}</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      <Modal visible={viewer !== null} animationType="fade" statusBarTranslucent onRequestClose={() => setViewer(null)}>
        <View style={styles.viewer}>
          {viewer ? (
            <AuthenticatedImage
              uri={viewer === 'cover' ? profile.coverImageUrl : profile.avatarUrl}
              style={styles.viewerImage}
              resizeMode="contain"
            />
          ) : null}
          <TouchableOpacity
            style={[styles.viewerClose, { top: insets.top + 12 }]}
            onPress={() => setViewer(null)}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Ionicons name="close" size={26} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </Modal>
    </ScrollView>
  );
}

function InfoRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value?.trim() || 'Not shared'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: colors.surfaceLight, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 10, paddingHorizontal: 20 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 },
  sheetText: { color: colors.textPrimary, fontSize: 16 },
  viewer: { flex: 1, justifyContent: 'center', backgroundColor: '#000000' },
  viewerImage: { width: '100%', height: '80%' },
  viewerClose: { position: 'absolute', right: 16, padding: 8 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 32 },
  centered: {
    flex: 1,
    minHeight: 300,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.background,
  },
  loadingText: { color: colors.textSecondary, marginTop: 10, textAlign: 'center' },
  errorTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '700', marginTop: 12 },
  retryButton: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 22,
    paddingVertical: 12,
    marginTop: 18,
  },
  hero: { backgroundColor: colors.surface, paddingBottom: 18 },
  cover: { width: '100%', height: 202 },
  coverPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  identity: { alignItems: 'center', paddingHorizontal: 18, marginTop: -79 },
  avatarFrame: {
    width: 158,
    height: 158,
    borderRadius: 79,
    padding: 4,
    backgroundColor: colors.surfaceLight,
    
  },
  avatar: { width: 150, height: 150, borderRadius: 75 },
  avatarPlaceholder: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { color: colors.white, fontSize: 57, fontWeight: '700' },
  name: {
    color: colors.textPrimary,
    fontSize: 22,
    fontWeight: '700',
    marginTop: 10,
    textAlign: 'center',
  },
  institution: { color: colors.textSecondary, fontSize: 14, marginTop: 4, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 16 },
  actionButton: {
    flex: 1,
    minHeight: 43,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  messageButton: { backgroundColor: colors.primaryDark },
  secondaryButton: {
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  primaryButtonText: { color: colors.white, fontWeight: '700', fontSize: 14 },
  secondaryButtonText: { color: colors.primary, fontWeight: '700' },
  section: {
    marginHorizontal: 16,
    marginTop: 18,
    padding: 16,
    borderRadius: 14,
    backgroundColor: colors.surfaceLight,
  },
  sectionTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '700', marginBottom: 12 },
  bio: { color: colors.textSecondary, fontSize: 14, lineHeight: 21, marginBottom: 10 },
  quote: {
    color: colors.primaryDark,
    fontSize: 14,
    fontStyle: 'italic',
    marginBottom: 12,
  },
  infoRow: { paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border },
  infoLabel: { color: colors.textSecondary, fontSize: 12, marginBottom: 4 },
  infoValue: { color: colors.textPrimary, fontSize: 14, fontWeight: '600' },
  emptyValue: { color: colors.textSecondary, fontSize: 13, fontStyle: 'italic', paddingVertical: 5 },
  preferenceTitle: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 6,
  },
  chipContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 8 },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  chipText: { color: colors.textPrimary, fontSize: 12 },
});
