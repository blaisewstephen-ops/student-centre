import React, { useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { consumeInitialCallNotification } from '../services/callNotifications';
import { Linking } from 'react-native';
import * as ExpoLinking from 'expo-linking';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { NavigationContainerRef } from '@react-navigation/native';

import { useAuth } from '../context/AuthContext';
import { fetchCallInvitation } from '../services/call.service';
import type { RootStackParamList } from './types';

const PENDING_CALL_KEY = 'pendingIncomingCallId';
const PENDING_EVENT_KEY = 'pendingEventNotificationId';
const PENDING_DOWNLOAD_KEY = 'pendingDownloadedResource';
const PENDING_DISCUSSION_KEY = 'pendingDiscussionNotification';
const PENDING_ELECTION_KEY = 'pendingElectionNotification';
const PENDING_ACADEMIC_CALENDAR_KEY = 'pendingAcademicCalendarNotification';
const PENDING_ACADEMIC_CAMPAIGN_KEY = 'pendingAcademicCampaignNotificationId';
const PENDING_CALL_ACTION_KEY = 'pendingCallNotificationAction';

type ElectionNotificationType = NonNullable<
  RootStackParamList['Election']
>['notificationType'];

interface PendingElection {
  electionId: string;
  notificationType: ElectionNotificationType;
}

const ELECTION_NOTIFICATION_TYPES: ElectionNotificationType[] = [
  'election_registration',
  'election_campaign',
  'election_voting',
  'election_result',
  'election_lecturer',
  'election_lecturer_reminder',
  'election_admin_review',
  'election_winner_congratulations',
  'election_leader_announcement',
];

interface PendingDiscussion {
  postId: string;
  discussionId: string;
  discussionKind: 'comment' | 'challenge';
  parentDiscussionId?: string;
}

interface Props {
  navigationRef: NavigationContainerRef<RootStackParamList>;
  navigationReady: boolean;
}

export default function CallNotificationRouter({ navigationRef, navigationReady }: Props) {
  const { user, isLoading, authProvider } = useAuth();
  const [pendingCallId, setPendingCallId] = useState<string | null>(null);
  const [pendingEventId, setPendingEventId] = useState<string | null>(null);
  const [pendingDiscussion, setPendingDiscussion] = useState<PendingDiscussion | null>(null);
  const [pendingElection, setPendingElection] = useState<PendingElection | null>(null);
  const [pendingAcademicCalendar, setPendingAcademicCalendar] = useState(false);
  const [pendingAccountDeletion, setPendingAccountDeletion] = useState(false);
  const processedAccountDeletionKey = useRef<string | null>(null);
  const [pendingAcademicCampaignId, setPendingAcademicCampaignId] = useState<string | null>(null);
  const processedAcademicCampaignKey = useRef<string | null>(null);
  const processedAcademicCalendarKey = useRef<string | null>(null);
  const [pendingDownload, setPendingDownload] = useState<{
    resourceId: string;
    accountId: string;
  } | null>(null);
  const processedDownloadKey = useRef<string | null>(null);
  const processedEventKey = useRef<string | null>(null);
  const processedDiscussionKey = useRef<string | null>(null);
  const processedElectionKey = useRef<string | null>(null);
  const processedKey = useRef<string | null>(null);

  // Preserve notification taps from both foreground/background and cold starts.
  useEffect(() => {
    let mounted = true;

    const queueResponse = async (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data as
        Record<string, unknown> | undefined;

      if (
        typeof data?.type === 'string' &&
        ELECTION_NOTIFICATION_TYPES.includes(
          data.type as ElectionNotificationType
        )
      ) {
        const electionId =
          typeof data.electionId === 'string' ? data.electionId : '';
        const notificationType =
          data.type as ElectionNotificationType;

        if (!/^[a-f0-9]{24}$/i.test(electionId)) {
          console.warn('[Election routing] Ignored invalid election notification.');
          return;
        }

        const pending: PendingElection = {
          electionId,
          notificationType,
        };

        try {
          await AsyncStorage.setItem(
            PENDING_ELECTION_KEY,
            JSON.stringify(pending)
          );
          if (mounted) setPendingElection(pending);
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.warn('[Election routing] Could not save tapped election:', error);
        }
        return;
      }

      if (data?.type === 'discussion') {
        const postId = typeof data.postId === 'string' ? data.postId : '';
        const discussionId = typeof data.discussionId === 'string' ? data.discussionId : '';
        const discussionKind = data.discussionKind;
        const parentValue = data.parentDiscussionId;
        const parentDiscussionId =
          typeof parentValue === 'string' ? parentValue : undefined;

        if (
          !/^[a-f0-9]{24}$/i.test(postId) ||
          !/^[a-f0-9]{24}$/i.test(discussionId) ||
          (discussionKind !== 'comment' && discussionKind !== 'challenge') ||
          (parentDiscussionId && !/^[a-f0-9]{24}$/i.test(parentDiscussionId))
        ) {
          console.warn('[Discussion routing] Ignored invalid discussion notification.');
          return;
        }

        const pending: PendingDiscussion = {
          postId,
          discussionId,
          discussionKind,
          ...(parentDiscussionId ? { parentDiscussionId } : {}),
        };

        try {
          await AsyncStorage.setItem(
            PENDING_DISCUSSION_KEY,
            JSON.stringify(pending)
          );
          if (mounted) setPendingDiscussion(pending);
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.warn('[Discussion routing] Could not save tapped discussion:', error);
        }
        return;
      }

      if (data?.type === 'event') {
        const eventId = typeof data.eventId === 'string' ? data.eventId : '';
        if (!/^[a-f0-9]{24}$/i.test(eventId)) {
          console.warn('[Event routing] Ignored invalid event ID in notification.');
          return;
        }

        try {
          await AsyncStorage.setItem(PENDING_EVENT_KEY, eventId);
          if (mounted) setPendingEventId(eventId);
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.warn('[Event routing] Could not save tapped event:', error);
        }
        return;
      }

      if (data?.type === 'account_deletion') {
        if (mounted) setPendingAccountDeletion(true);
        Notifications.clearLastNotificationResponse();
        return;
      }

      if (data?.type === 'academic_calendar' &&
          (data.academicCampaign === true || data.academicCampaign === 'true')) {
        const notificationId =
          typeof data.notificationId === 'string' ? data.notificationId : '';

        if (!/^[a-f0-9]{24}$/i.test(notificationId) ||
            (data.campaignType !== 'semester_completion' &&
             data.campaignType !== 'semester_commencement')) {
          console.warn('[Academic campaign routing] Ignored invalid campaign hint.');
          Notifications.clearLastNotificationResponse();
          return;
        }

        try {
          await AsyncStorage.setItem(
            PENDING_ACADEMIC_CAMPAIGN_KEY,
            notificationId
          );
          if (mounted) setPendingAcademicCampaignId(notificationId);
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.warn('[Academic campaign routing] Could not save notification:', error);
        }
        return;
      }

      if (data?.type === 'academic_calendar') {
        try {
          await AsyncStorage.setItem(PENDING_ACADEMIC_CALENDAR_KEY, 'true');
          if (mounted) setPendingAcademicCalendar(true);
          Notifications.clearLastNotificationResponse();
        } catch (error) {
          console.warn('[Academic calendar routing] Could not save notification:', error);
        }
        return;
      }

      if (data?.type !== 'incoming_call') return;

      const callId = typeof data.callId === 'string' ? data.callId : '';
      if (!/^[a-f\d]{24}$/i.test(callId)) {
        console.warn('[Call routing] Ignored invalid call ID in notification.');
        return;
      }

      try {
        const callActionId = response.actionIdentifier;
        const callAction =
          callActionId === 'accept_call' ? 'accept' :
          callActionId === 'decline_call' ? 'decline' : '';
        if (callAction) {
          await AsyncStorage.setItem(PENDING_CALL_ACTION_KEY, `${callId}:${callAction}`);
        } else {
          await AsyncStorage.removeItem(PENDING_CALL_ACTION_KEY);
        }
        await AsyncStorage.setItem(PENDING_CALL_KEY, callId);
        if (mounted) setPendingCallId(callId);
        Notifications.clearLastNotificationResponse();
      } catch (error) {
        console.warn('[Call routing] Could not save tapped call:', error);
      }
    };

    const queueDownloadUrl = async (url: string) => {
      try {
        const parsed = ExpoLinking.parse(url);
        const pathId = (parsed.path || '')
          .split('/')
          .filter(Boolean)
          .pop() || '';

        const resourceId = pathId;
        const accountValue = parsed.queryParams?.accountId;
        const accountId = Array.isArray(accountValue)
          ? accountValue[0]
          : accountValue;

        if (
          !/^[a-f0-9]{24}$/i.test(resourceId) ||
          typeof accountId !== 'string' ||
          !accountId.trim()
        ) {
          return;
        }

        const pending = { resourceId, accountId };
        await AsyncStorage.setItem(
          PENDING_DOWNLOAD_KEY,
          JSON.stringify(pending)
        );

        if (mounted) setPendingDownload(pending);
      } catch (error) {
        console.warn('[Download routing] Could not queue download link:', error);
      }
    };

    const urlSubscription = Linking.addEventListener('url', event => {
      if (event.url.startsWith('studentscentre://download/')) {
        void queueDownloadUrl(event.url);
      }
    });

    const subscription =
      Notifications.addNotificationResponseReceivedListener(response => {
        void queueResponse(response);
      });

    const callEventSubscription = DeviceEventEmitter.addListener(
      'sc-incoming-call',
      (incomingId: string) => {
        const id = String(incomingId || '');
        if (!/^[a-f\d]{24}$/i.test(id)) return;
        processedKey.current = null;
        void AsyncStorage.setItem(PENDING_CALL_KEY, id).then(() => {
          if (mounted) setPendingCallId(id);
        });
      }
    );

    // A call that arrives while the app is open goes straight to the ringing screen.
    const receivedSubscription =
      Notifications.addNotificationReceivedListener(notification => {
        const data: any = notification.request.content.data;
        if (data?.type !== 'incoming_call') return;
        const incomingId = typeof data.callId === 'string' ? data.callId : '';
        if (!/^[a-f\d]{24}$/i.test(incomingId)) return;
        void AsyncStorage.setItem(PENDING_CALL_KEY, incomingId).then(() => {
          if (mounted) setPendingCallId(incomingId);
        });
      });

    void (async () => {
      try {
        await consumeInitialCallNotification();
        const response = await Notifications.getLastNotificationResponseAsync();
        if (response) await queueResponse(response);

        const savedCallId = await AsyncStorage.getItem(PENDING_CALL_KEY);
        if (mounted && savedCallId && /^[a-f\d]{24}$/i.test(savedCallId)) {
          setPendingCallId(savedCallId);
        }

        const savedEventId = await AsyncStorage.getItem(PENDING_EVENT_KEY);
        if (mounted && savedEventId && /^[a-f0-9]{24}$/i.test(savedEventId)) {
          setPendingEventId(savedEventId);
        }

        const savedAcademicCampaignId = await AsyncStorage.getItem(
          PENDING_ACADEMIC_CAMPAIGN_KEY
        );
        if (mounted && savedAcademicCampaignId &&
            /^[a-f0-9]{24}$/i.test(savedAcademicCampaignId)) {
          setPendingAcademicCampaignId(savedAcademicCampaignId);
        } else if (savedAcademicCampaignId) {
          await AsyncStorage.removeItem(PENDING_ACADEMIC_CAMPAIGN_KEY);
        }

        const savedAcademicCalendar = await AsyncStorage.getItem(
          PENDING_ACADEMIC_CALENDAR_KEY
        );
        if (mounted && savedAcademicCalendar === 'true') {
          setPendingAcademicCalendar(true);
        }

        const savedDiscussion = await AsyncStorage.getItem(PENDING_DISCUSSION_KEY);
        if (savedDiscussion) {
          try {
            const parsed = JSON.parse(savedDiscussion);
            if (
              /^[a-f0-9]{24}$/i.test(parsed?.postId || '') &&
              /^[a-f0-9]{24}$/i.test(parsed?.discussionId || '') &&
              (parsed?.discussionKind === 'comment' ||
                parsed?.discussionKind === 'challenge') &&
              (!parsed?.parentDiscussionId ||
                /^[a-f0-9]{24}$/i.test(parsed.parentDiscussionId))
            ) {
              const pending: PendingDiscussion = {
                postId: parsed.postId,
                discussionId: parsed.discussionId,
                discussionKind: parsed.discussionKind,
                ...(parsed.parentDiscussionId
                  ? { parentDiscussionId: parsed.parentDiscussionId }
                  : {}),
              };
              if (mounted) setPendingDiscussion(pending);
            } else {
              await AsyncStorage.removeItem(PENDING_DISCUSSION_KEY);
            }
          } catch {
            await AsyncStorage.removeItem(PENDING_DISCUSSION_KEY);
          }
        }

        const savedElection = await AsyncStorage.getItem(PENDING_ELECTION_KEY);
        if (savedElection) {
          try {
            const parsed = JSON.parse(savedElection);
            if (
              /^[a-f0-9]{24}$/i.test(parsed?.electionId || '') &&
              ELECTION_NOTIFICATION_TYPES.includes(parsed?.notificationType)
            ) {
              const pending: PendingElection = {
                electionId: parsed.electionId,
                notificationType: parsed.notificationType,
              };
              if (mounted) setPendingElection(pending);
            } else {
              await AsyncStorage.removeItem(PENDING_ELECTION_KEY);
            }
          } catch {
            await AsyncStorage.removeItem(PENDING_ELECTION_KEY);
          }
        }

        const savedDownload = await AsyncStorage.getItem(PENDING_DOWNLOAD_KEY);
        if (savedDownload) {
          try {
            const parsed = JSON.parse(savedDownload);
            if (
              /^[a-f0-9]{24}$/i.test(parsed?.resourceId || '') &&
              typeof parsed?.accountId === 'string' &&
              parsed.accountId.trim()
            ) {
              if (mounted) setPendingDownload(parsed);
            }
          } catch {
            await AsyncStorage.removeItem(PENDING_DOWNLOAD_KEY);
          }
        }

        const initialUrl = await Linking.getInitialURL();
        if (
          initialUrl &&
          initialUrl.startsWith('studentscentre://download/')
        ) {
          await queueDownloadUrl(initialUrl);
        }
      } catch (error) {
        console.warn('[Call routing] Could not restore notification tap:', error);
      }
    })();

    return () => {
      mounted = false;
      subscription.remove();
      callEventSubscription.remove();
      receivedSubscription.remove();
      urlSubscription.remove();
    };
  }, []);

  // Wait for authentication, email verification (Firebase), and onboarding.
  useEffect(() => {
    if (
      !pendingCallId ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const currentUserId = user.id;
    const processingKey = `${pendingCallId}:${currentUserId}`;
    if (processedKey.current === processingKey) return;

    processedKey.current = processingKey;
    let cancelled = false;

    void (async () => {
      try {
        // The server checks that this authenticated user belongs to the call.
        const call = await fetchCallInvitation(pendingCallId);
        if (cancelled) return;

        if (call.status !== 'ringing' && call.status !== 'active') {
          await AsyncStorage.removeItem(PENDING_CALL_KEY);
          setPendingCallId(null);
          return;
        }

        if (!navigationRef.isReady()) {
          processedKey.current = null;
          return;
        }

        await AsyncStorage.removeItem(PENDING_CALL_KEY);
        setPendingCallId(null);
        const savedCallAction = await AsyncStorage.getItem(PENDING_CALL_ACTION_KEY);
        await AsyncStorage.removeItem(PENDING_CALL_ACTION_KEY);
        const autoAction =
          savedCallAction === `${pendingCallId}:accept` ? 'accept' :
          savedCallAction === `${pendingCallId}:decline` ? 'decline' : undefined;
        navigationRef.navigate(
          'Call',
          autoAction ? { callId: pendingCallId, autoAction } : { callId: pendingCallId }
        );
      } catch (error: any) {
        const status = error?.response?.status;

        // A 404 means this account is not a participant or the invitation
        // no longer exists. Do not repeatedly retry that same invalid tap.
        if (status === 404 || status === 400) {
          await AsyncStorage.removeItem(PENDING_CALL_KEY);
          setPendingCallId(null);
        }

        console.warn(
          '[Call routing] Invitation validation failed:',
          error?.response?.data?.message || error?.message || error
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    pendingCallId,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
  ]);

  useEffect(() => {
    if (
      !pendingEventId ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey = `${pendingEventId}:${user.id}`;
    if (processedEventKey.current === processingKey) return;

    processedEventKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedEventKey.current = null;
      return;
    }

    navigationRef.navigate('MainTabs', {
      screen: 'AppTabs',
      params: {
        screen: 'LiveEventsTab',
        params: { openEventId: pendingEventId },
      },
    });

    void AsyncStorage.removeItem(PENDING_EVENT_KEY);
    setPendingEventId(null);
  }, [
    pendingEventId,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
  ]);

  useEffect(() => {
    if (
      !pendingDownload ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey =
      `${pendingDownload.resourceId}:${pendingDownload.accountId}`;

    if (processedDownloadKey.current === processingKey) return;
    processedDownloadKey.current = processingKey;

    if (pendingDownload.accountId !== user.id) {
      void AsyncStorage.removeItem(PENDING_DOWNLOAD_KEY);
      setPendingDownload(null);
      return;
    }

    if (!navigationRef.isReady()) {
      processedDownloadKey.current = null;
      return;
    }

    navigationRef.navigate('MainTabs', {
      screen: 'AppTabs',
      params: {
        screen: 'LibraryTab',
        params: {
          openDownloadedResourceId: pendingDownload.resourceId,
        },
      },
    });

    void AsyncStorage.removeItem(PENDING_DOWNLOAD_KEY);
    setPendingDownload(null);
  }, [
    pendingDownload,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
  ]);

  useEffect(() => {
    if (
      !pendingDiscussion ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey =
      `${pendingDiscussion.postId}:${pendingDiscussion.discussionId}:${user.id}`;

    if (processedDiscussionKey.current === processingKey) return;
    processedDiscussionKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedDiscussionKey.current = null;
      return;
    }

    navigationRef.navigate('MainTabs', {
      screen: 'AppTabs',
      params: {
        screen: 'HomeTab',
        params: {
          openDiscussion: pendingDiscussion,
        },
      },
    });

    void AsyncStorage.removeItem(PENDING_DISCUSSION_KEY);
    setPendingDiscussion(null);
  }, [
    pendingDiscussion,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
  ]);

  useEffect(() => {
    if (
      !pendingAcademicCampaignId ||
      !navigationReady ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey = `${pendingAcademicCampaignId}:${user.id}`;
    if (processedAcademicCampaignKey.current === processingKey) return;
    processedAcademicCampaignKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedAcademicCampaignKey.current = null;
      return;
    }

    navigationRef.navigate('AcademicCampaign', {
      notificationId: pendingAcademicCampaignId,
    });
    void AsyncStorage.removeItem(PENDING_ACADEMIC_CAMPAIGN_KEY);
    setPendingAcademicCampaignId(null);
  }, [
    pendingAcademicCampaignId,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
    navigationReady,
  ]);

  useEffect(() => {
    if (
      !pendingAccountDeletion ||
      !navigationReady ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey = user.id;
    if (processedAccountDeletionKey.current === processingKey) return;
    processedAccountDeletionKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedAccountDeletionKey.current = null;
      return;
    }

    (navigationRef as any).navigate('MainTabs', { screen: 'SecurityPrivacy' });
    processedAccountDeletionKey.current = null;
    setPendingAccountDeletion(false);
  }, [
    pendingAccountDeletion,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
    navigationReady,
  ]);

  useEffect(() => {
    if (
      !pendingAcademicCalendar ||
      !navigationReady ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey = user.id;
    if (processedAcademicCalendarKey.current === processingKey) return;
    processedAcademicCalendarKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedAcademicCalendarKey.current = null;
      return;
    }

    navigationRef.navigate('MainTabs', {
      screen: 'Settings',
      params: { openAcademicCalendar: true },
    });

    void AsyncStorage.removeItem(PENDING_ACADEMIC_CALENDAR_KEY);
    setPendingAcademicCalendar(false);
  }, [
    pendingAcademicCalendar,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
    navigationReady,
  ]);

  useEffect(() => {
    if (
      !pendingElection ||
      !navigationReady ||
      isLoading ||
      !user ||
      !user.onboardingComplete ||
      (authProvider === 'firebase' && !user.isVerified)
    ) {
      return;
    }

    const processingKey =
      `${pendingElection.electionId}:${pendingElection.notificationType}:${user.id}`;

    if (processedElectionKey.current === processingKey) return;
    processedElectionKey.current = processingKey;

    if (!navigationRef.isReady()) {
      processedElectionKey.current = null;
      return;
    }

    navigationRef.navigate('Election', {
      electionId: pendingElection.electionId,
      notificationType: pendingElection.notificationType,
    });

    void AsyncStorage.removeItem(PENDING_ELECTION_KEY);
    setPendingElection(null);
  }, [
    pendingElection,
    user?.id,
    user?.onboardingComplete,
    user?.isVerified,
    isLoading,
    authProvider,
    navigationRef,
    navigationReady,
  ]);

  return null;
}
