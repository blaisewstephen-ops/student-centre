import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import notifee, {
  AndroidCategory,
  AndroidImportance,
  AndroidVisibility,
  EventType,
} from 'react-native-notify-kit';

import { auth } from './firebase';
import { declineCallInvitation, endCallInvitation, fetchCallInvitation } from './call.service';
import { API_BASE_URL, getMediaUrl } from './api';
import { incomingCallNativeAvailable, nativeCancel, nativeShow } from './incomingCallNative';
import { DECLINE_METHOD, DECLINE_PATH } from './callRoutes.generated';

const PENDING_CALL_KEY = 'pendingIncomingCallId';
const PENDING_CALL_ACTION_KEY = 'pendingCallNotificationAction';

const INCOMING_CHANNEL = 'sc_incoming_call_v1';
const ONGOING_CHANNEL = 'sc_ongoing_call_v1';
const ONGOING_ID = 'call-ongoing';
const ENDED_ID = 'call-ended';
const PRIMARY = '#129A51';
const DANGER = '#DC2626';

const incomingId = (callId: string) => `call-incoming-${callId}`;

let channelsReady: Promise<void> | null = null;

function ensureChannels(): Promise<void> {
  if (!channelsReady) {
    channelsReady = (async () => {
      await notifee.createChannel({
        id: INCOMING_CHANNEL,
        name: 'Incoming calls',
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
        sound: 'default',
        vibration: true,
        vibrationPattern: [300, 500, 300, 500],
        lights: true,
        lightColor: PRIMARY,
      });
      await notifee.createChannel({
        id: ONGOING_CHANNEL,
        name: 'Ongoing calls',
        importance: AndroidImportance.LOW,
        visibility: AndroidVisibility.PUBLIC,
      });
    })().catch(error => {
      channelsReady = null;
      throw error;
    });
  }
  return channelsReady;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export async function queueCallAction(
  callId: string,
  action: 'accept' | 'decline' | null,
  emit: boolean = true
) {
  await AsyncStorage.setItem(PENDING_CALL_KEY, callId);
  if (action) {
    await AsyncStorage.setItem(PENDING_CALL_ACTION_KEY, `${callId}:${action}`);
  } else {
    await AsyncStorage.removeItem(PENDING_CALL_ACTION_KEY);
  }
  if (emit) DeviceEventEmitter.emit('sc-incoming-call', callId);
}

async function showIncomingCallFallback(params: {
  callId: string;
  callType: 'audio' | 'video';
  callerName: string;
}) {
  await ensureChannels();
  await notifee.displayNotification({
    id: incomingId(params.callId),
    title: params.callerName,
    body: params.callType === 'video' ? 'Incoming video call' : 'Incoming audio call',
    data: { type: 'incoming_call', callId: params.callId },
    android: {
      channelId: INCOMING_CHANNEL,
      category: AndroidCategory.CALL,
      importance: AndroidImportance.HIGH,
      visibility: AndroidVisibility.PUBLIC,
      color: PRIMARY,
      ongoing: true,
      autoCancel: true,
      loopSound: true,
      timeoutAfter: 45000,
      fullScreenAction: { id: 'default' },
      pressAction: { id: 'default', launchActivity: 'default' },
      actions: [
        {
          title: `<p style="color:${DANGER};"><b>Decline</b></p>`,
          pressAction: { id: 'decline_call' },
        },
        {
          title: `<p style="color:${PRIMARY};"><b>Accept</b></p>`,
          pressAction: { id: 'accept_call', launchActivity: 'default' },
        },
      ],
    },
  });
}

export async function cancelIncomingCall(callId: string) {
  nativeCancel(callId);
  await notifee.cancelNotification(incomingId(callId));
}

export async function showOngoingCall(params: {
  callId: string;
  peerName: string;
  callType: 'audio' | 'video';
  startedAt: number;
}) {
  await ensureChannels();
  await cancelIncomingCall(params.callId);
  await notifee.displayNotification({
    id: ONGOING_ID,
    title: params.peerName,
    body: params.callType === 'video' ? 'Ongoing video call' : 'Ongoing audio call',
    data: {
      type: 'ongoing_call',
      callId: params.callId,
      peerName: params.peerName,
      startedAt: String(params.startedAt),
    },
    android: {
      channelId: ONGOING_CHANNEL,
      category: AndroidCategory.CALL,
      importance: AndroidImportance.LOW,
      visibility: AndroidVisibility.PUBLIC,
      color: PRIMARY,
      ongoing: true,
      autoCancel: false,
      showChronometer: true,
      timestamp: params.startedAt,
      pressAction: { id: 'open_call', launchActivity: 'default' },
      actions: [
        {
          title: `<p style="color:${DANGER};"><b>End call</b></p>`,
          pressAction: { id: 'end_call' },
        },
      ],
    },
  });
}

export async function cancelOngoingCall() {
  await notifee.cancelNotification(ONGOING_ID);
}

export async function showCallEnded(
  name: string,
  durationSeconds?: number,
  label: string = 'Call ended'
) {
  await ensureChannels();
  await cancelOngoingCall();
  const suffix =
    typeof durationSeconds === 'number' && durationSeconds > 0
      ? ` · ${formatDuration(durationSeconds)}`
      : '';
  await notifee.displayNotification({
    id: ENDED_ID,
    title: name || 'Student Centre',
    body: `${label}${suffix}`,
    android: {
      channelId: ONGOING_CHANNEL,
      importance: AndroidImportance.LOW,
      visibility: AndroidVisibility.PUBLIC,
      color: PRIMARY,
      autoCancel: true,
      timeoutAfter: 8000,
      pressAction: { id: 'default', launchActivity: 'default' },
    },
  });
}

export async function consumeInitialCallNotification() {
  try {
    const initial: any = await notifee.getInitialNotification();
    const data: any = initial?.notification?.data;
    if (!data || typeof data.callId !== 'string') return;
    if (data.type !== 'incoming_call' && data.type !== 'ongoing_call') return;
    const actionId = initial?.pressAction?.id;
    const action =
      actionId === 'accept_call' ? 'accept' : actionId === 'decline_call' ? 'decline' : null;
    await queueCallAction(data.callId, action, false);
  } catch {
    // Not launched from a call notification.
  }
}

export async function handleCallNotificationEvent(
  event: any,
  hooks?: { endCall?: () => Promise<void> }
) {
  const type = event?.type;
  const detail = event?.detail;
  const data: any = detail?.notification?.data || {};
  const callId = typeof data.callId === 'string' ? data.callId : '';
  if (!callId) return;
  const actionId: string | undefined = detail?.pressAction?.id;

  if (type === EventType.ACTION_PRESS) {
    if (actionId === 'accept_call') {
      await cancelIncomingCall(callId);
      await queueCallAction(callId, 'accept');
      return;
    }

    if (actionId === 'decline_call') {
      await cancelIncomingCall(callId);
      try {
        await (auth as any).authStateReady?.();
        await declineCallInvitation(callId);
      } catch {
        // Could not decline from the background: do it when the app opens.
        await queueCallAction(callId, 'decline', false);
      }
      return;
    }

    if (actionId === 'end_call') {
      if (hooks?.endCall) {
        await hooks.endCall();
        return;
      }
      try {
        await (auth as any).authStateReady?.();
        await endCallInvitation(callId);
      } catch {
        // The other side or the server poll will end the session.
      }
      const startedAt = Number(data.startedAt);
      await showCallEnded(
        typeof data.peerName === 'string' ? data.peerName : '',
        Number.isFinite(startedAt) ? Math.round((Date.now() - startedAt) / 1000) : undefined
      );
    }
    return;
  }

  if (type === EventType.PRESS) {
    if (data.type === 'incoming_call') {
      await cancelIncomingCall(callId);
      await queueCallAction(callId, null);
    } else if (data.type === 'ongoing_call') {
      await queueCallAction(callId, null);
    }
  }
}

export async function showIncomingCall(params: {
  callId: string;
  callType: 'audio' | 'video';
  callerName: string;
}) {
  if (!incomingCallNativeAvailable) {
    await showIncomingCallFallback(params);
    return;
  }

  let token = '';
  try {
    await (auth as any).authStateReady?.();
    token = (await (auth as any)?.currentUser?.getIdToken()) || '';
  } catch {
    // Ring anyway: Accept still works, only the native Decline needs the token.
  }

  const declineUrl = `${API_BASE_URL}${DECLINE_PATH.replace(
    /:[A-Za-z]+/,
    encodeURIComponent(params.callId)
  )}`;
  const base = {
    callId: params.callId,
    callerName: params.callerName,
    callType: params.callType,
    token,
    declineUrl,
    declineMethod: DECLINE_METHOD,
  };

  // Ring straight away with a letter avatar, then swap in the photo when it is known.
  nativeShow(base);

  try {
    const res: any = await fetchCallInvitation(params.callId);
    const caller = (res?.call ?? res)?.caller;
    const raw = caller?.avatarUrl || caller?.profilePicture || caller?.profileImageUrl;
    const url = raw ? (getMediaUrl as any)(raw) : '';
    if (url) nativeShow({ ...base, avatarUrl: String(url), updateOnly: true });
  } catch {
    // Keep the letter avatar.
  }
}
