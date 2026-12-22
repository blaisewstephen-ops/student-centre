import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import notifee from 'react-native-notify-kit';
import { AppState, DeviceEventEmitter, Linking } from 'react-native';

import {
  cancelIncomingCall,
  cancelOngoingCall,
  handleCallNotificationEvent,
  queueCallAction,
  showCallEnded,
  showIncomingCall,
} from './callNotifications';

const CALL_PUSH_TASK = 'SC_CALL_PUSH_TASK';

// The payload arrives in slightly different shapes depending on the app state,
// so search the structure (and any JSON strings inside it) for the call data.
function findCallPayload(value: any, depth: number = 0): any {
  if (value === null || value === undefined || depth > 5) return null;
  if (typeof value === 'string') {
    try {
      return findCallPayload(JSON.parse(value), depth + 1);
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object') return null;
  if (
    (value.type === 'incoming_call' || value.type === 'call_ended') &&
    typeof value.callId === 'string'
  ) {
    return value;
  }
  for (const key of Object.keys(value)) {
    const found = findCallPayload(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

TaskManager.defineTask(CALL_PUSH_TASK, async ({ data, error }: any) => {
  if (error) {
    console.warn('[CallTask] Task error:', error);
    return;
  }

  const payload = findCallPayload(data);
  if (!payload) return;

  const appActive = AppState.currentState === 'active';

  if (payload.type === 'incoming_call') {
    if (appActive) {
      // The app is open: go straight to the ringing screen.
      DeviceEventEmitter.emit('sc-incoming-call', payload.callId);
      return;
    }
    await showIncomingCall({
      callId: payload.callId,
      callType: payload.callType === 'video' ? 'video' : 'audio',
      callerName: payload.callerName || 'Student Centre',
    });
    return;
  }

  if (payload.type === 'call_ended') {
    await cancelIncomingCall(payload.callId);
    if (appActive) return;
    await cancelOngoingCall();
    const label =
      payload.reason === 'declined'
        ? 'Call declined'
        : payload.reason === 'missed'
          ? 'Missed call'
          : 'Call ended';
    await showCallEnded(payload.callerName || '', undefined, label);
  }
});

Notifications.registerTaskAsync(CALL_PUSH_TASK).catch(error =>
  console.warn('[CallTask] Could not register the call task:', error)
);

notifee.onBackgroundEvent(async event => {
  await handleCallNotificationEvent(event);
});

function handleCallUrl(url: string | null) {
  if (!url || !url.includes('incoming-call?')) return;
  const idMatch = url.match(/[?&]callId=([a-f\d]{24})/i);
  if (!idMatch) return;
  const actionMatch = url.match(/[?&]action=(\w+)/);
  const action = actionMatch?.[1] === 'accept' ? 'accept' : null;
  void cancelIncomingCall(idMatch[1])
    .then(() => queueCallAction(idMatch[1], action))
    .catch(() => undefined);
}

Linking.addEventListener('url', event => handleCallUrl(event.url));
Linking.getInitialURL().then(handleCallUrl).catch(() => undefined);
