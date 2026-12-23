import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  RoomContext,
} from '@livekit/react-native';
import { Room } from 'livekit-client';

import {
  CallAccessTokenDto,
  endCallInvitation,
  fetchCallInvitation,
  fetchCallAccessToken,
  declineCallInvitation,
} from '../services/call.service';
import CallBubble from '../components/call/CallBubble';
import { useOutgoingRing } from '../components/call/useOutgoingRing';
import {
  Alert as OverlayAlert,
  AppState as OverlayAppState,
  DeviceEventEmitter as OverlayEmitter,
} from 'react-native';
import { auth as overlayAuth } from '../services/firebase';
import {
  overlayAvailable,
  overlayHasPermission,
  overlayHide,
  overlayLevel,
  overlayRequestPermission,
  overlayShow,
  overlayStartKeepAlive,
  overlayStopKeepAlive,
} from '../services/callOverlayNative';
import notifee from 'react-native-notify-kit';
import {
  cancelOngoingCall,
  handleCallNotificationEvent,
  showCallEnded,
  showOngoingCall,
} from '../services/callNotifications';

export interface CallSession {
  callId: string;
  callType: 'audio' | 'video';
  peerName: string;
  peerAvatar: string | null;
  access: CallAccessTokenDto;
  minimized: boolean;
}

export interface PendingCall {
  callId: string;
  callType: 'audio' | 'video';
  peerName: string;
  peerAvatar: string | null;
  role: 'caller' | 'recipient';
}

interface CallSessionValue {
  session: CallSession | null;
  audioReady: boolean;
  audioError: string;
  roomError: string;
  startSession: (params: Omit<CallSession, 'minimized'>, minimized?: boolean) => void;
  pendingCall: PendingCall | null;
  startPendingBubble: (call: PendingCall) => void;
  clearPendingBubble: (callId?: string) => void;
  setMinimized: (callId: string, minimized: boolean) => void;
  endSession: () => void;
  endCall: () => Promise<void>;
  watchOutgoing: (callId: string) => void;
  finishOutgoing: (callId: string, status?: string) => void;
}

const CallSessionContext = createContext<CallSessionValue | null>(null);

export function useCallSession(): CallSessionValue {
  const value = useContext(CallSessionContext);
  if (!value) {
    throw new Error('useCallSession must be used inside CallSessionProvider');
  }
  return value;
}

export function CallSessionProvider({
  children,
  onOpenCall,
}: {
  children: React.ReactNode;
  onOpenCall: (callId: string) => void;
}) {
  const [room, setRoom] = useState<Room>(() => new Room());
  const [session, setSession] = useState<CallSession | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [roomError, setRoomError] = useState('');
  const [pendingCall, setPendingCall] = useState<PendingCall | null>(null);
  const sessionRef = useRef<CallSession | null>(null);
  sessionRef.current = session;
  const { watchOutgoing, finishOutgoing, ringToast } = useOutgoingRing();

  const callId = session?.callId ?? null;
  const callType = session?.callType ?? 'audio';

  const startSession = useCallback(
    (params: Omit<CallSession, 'minimized'>, minimized: boolean = false) => {
      finishOutgoing(params.callId);
      setRoom(new Room());
      setPendingCall(null);
      setSession({ ...params, minimized });
    },
    []
  );

  const setMinimized = useCallback((id: string, minimized: boolean) => {
    setSession(current =>
      current && current.callId === id ? { ...current, minimized } : current
    );
  }, []);

  const endSession = useCallback(() => {
    setSession(null);
  }, []);

  const endCall = useCallback(async () => {
    const id = sessionRef.current?.callId;
    setSession(null);
    if (!id) return;
    try {
      await endCallInvitation(id);
    } catch {
      // The other side learns the call ended from the server poll as well.
    }
  }, []);

  // Audio session: same configuration the call screen used before.
  useEffect(() => {
    if (!callId) return;

    let cancelled = false;
    let started = false;
    setAudioReady(false);
    setAudioError('');
    setRoomError('');

    void (async () => {
      try {
        await AudioSession.configureAudio({
          android: {
            preferredOutputList:
              callType === 'video'
                ? ['bluetooth', 'headset', 'speaker', 'earpiece']
                : ['bluetooth', 'headset', 'earpiece', 'speaker'],
            audioTypeOptions: AndroidAudioTypePresets.communication,
          },
          ios: {
            defaultOutput: callType === 'video' ? 'speaker' : 'earpiece',
          },
        });

        await AudioSession.startAudioSession();
        started = true;

        if (cancelled) {
          await AudioSession.stopAudioSession();
          return;
        }
        setAudioReady(true);
      } catch (error: any) {
        if (!cancelled) {
          setAudioError(
            error?.message || 'Could not initialize the call audio session.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      setAudioReady(false);
      if (started) void AudioSession.stopAudioSession();
    };
  }, [callId, callType]);

  // End the session when the other person ends, declines or loses the call.
  useEffect(() => {
    if (!callId) return;
    let stopped = false;

    const timer = setInterval(async () => {
      try {
        const call = await fetchCallInvitation(callId);
        if (!stopped && call.status !== 'active') {
          setSession(current => (current?.callId === callId ? null : current));
        }
      } catch {
        // Ignore transient network errors; try again on the next tick.
      }
    }, 4000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [callId]);

  const startPendingBubble = useCallback((call: PendingCall) => {
    setPendingCall(call);
  }, []);

  const clearPendingBubble = useCallback((id?: string) => {
    setPendingCall(current => (!id || current?.callId === id ? null : current));
  }, []);

  const closePendingCall = useCallback(async (call: PendingCall) => {
    finishOutgoing(call.callId);
    setPendingCall(null);
    try {
      if (call.role === 'recipient') await declineCallInvitation(call.callId);
      else await endCallInvitation(call.callId);
    } catch {
      // The call may already be over; nothing else to do.
    }
  }, []);

  // While a minimised call is still ringing, watch it. When it becomes active the
  // bubble turns into the live-call bubble; when it ends the bubble disappears.
  useEffect(() => {
    if (!pendingCall) return;
    let stopped = false;
    let starting = false;

    const timer = setInterval(async () => {
      if (starting) return;
      try {
        const call = await fetchCallInvitation(pendingCall.callId);
        if (stopped) return;

        if (call.status === 'active') {
          starting = true;
          try {
            const access = await fetchCallAccessToken(pendingCall.callId);
            if (stopped) return;
            startSession(
              {
                callId: pendingCall.callId,
                callType: pendingCall.callType,
                peerName: pendingCall.peerName,
                peerAvatar: pendingCall.peerAvatar,
                access,
              },
              true
            );
          } catch {
            starting = false;
          }
        } else if (call.status !== 'ringing') {
          finishOutgoing(pendingCall.callId, call.status);
          setPendingCall(current =>
            current?.callId === pendingCall.callId ? null : current
          );
        }
      } catch {
        // Ignore transient network errors; try again on the next tick.
      }
    }, 2500);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [pendingCall, startSession]);

  // The call in progress shows a notification with the name, a running timer and End call.
  const ongoingRef = useRef<{ callId: string; peerName: string; startedAt: number } | null>(null);

  useEffect(() => {
    if (session) {
      if (!ongoingRef.current || ongoingRef.current.callId !== session.callId) {
        ongoingRef.current = {
          callId: session.callId,
          peerName: session.peerName,
          startedAt: Date.now(),
        };
      }
      void showOngoingCall({
        callId: session.callId,
        peerName: session.peerName,
        callType: session.callType,
        startedAt: ongoingRef.current.startedAt,
      }).catch(() => undefined);
      return;
    }

    const finished = ongoingRef.current;
    if (finished) {
      ongoingRef.current = null;
      void showCallEnded(
        finished.peerName,
        Math.round((Date.now() - finished.startedAt) / 1000)
      ).catch(() => undefined);
    }
  }, [session?.callId, session?.peerName, session?.callType]);

  useEffect(() => {
    // Clear a leftover notification from a call that was cut off by a crash.
    void cancelOngoingCall().catch(() => undefined);
    return notifee.onForegroundEvent(event => {
      void handleCallNotificationEvent(event, { endCall });
    });
  }, [endCall]);

  // ---- Native bubble over other apps (only while the app is in the background) ----
  const overlayHandlers = useRef<any>({});
  overlayHandlers.current = {
    endCall,
    closePendingCall,
    hasSession: Boolean(session),
    hasPending: Boolean(pendingCall),
  };
  const overlayAsked = useRef(false);

  useEffect(() => {
    if (!overlayAvailable) return;
    overlayHide();
    const sub = OverlayEmitter.addListener('scOverlayClose', () => {
      const h = overlayHandlers.current;
      if (h.hasSession) void h.endCall();
      else if (h.hasPending) void h.closePendingCall();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!overlayAvailable || overlayAsked.current) return;
    if (!pendingCall && !(session && session.minimized)) return;
    void overlayHasPermission().then(granted => {
      if (granted || overlayAsked.current) return;
      overlayAsked.current = true;
      OverlayAlert.alert(
        'Keep the call bubble visible',
        'Allow Student Centre to display over other apps so your call bubble stays on screen when you leave the app.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Allow', onPress: () => overlayRequestPermission() },
        ]
      );
    });
  }, [Boolean(pendingCall), Boolean(session?.minimized)]);

  useEffect(() => {
    if (!overlayAvailable) return;

    const sync = async () => {
      const background = OverlayAppState.currentState !== 'active';
      const call = session
        ? { id: session.callId, name: session.peerName, avatar: session.peerAvatar, mode: 'active' as const }
        : pendingCall
          ? { id: pendingCall.callId, name: pendingCall.peerName, avatar: pendingCall.peerAvatar, mode: 'ringing' as const }
          : null;

      if (!call || !background) {
        overlayHide();
        return;
      }
      if (!(await overlayHasPermission())) return;

      let token = '';
      try {
        token = (await (overlayAuth as any)?.currentUser?.getIdToken()) || '';
      } catch {
        // The bubble falls back to the initial letter.
      }
      overlayShow({
        callId: call.id,
        name: call.name,
        mode: call.mode,
        avatarUrl: call.avatar || '',
        token,
      });
    };

    void sync();
    const sub = OverlayAppState.addEventListener('change', () => void sync());
    return () => sub.remove();
  }, [session?.callId, Boolean(session), session?.peerName, session?.peerAvatar, pendingCall?.callId]);

  useEffect(() => {
    if (!overlayAvailable || !session) return;
    const name = session.peerName;
    void overlayStartKeepAlive(name);
    // Microphone permission can arrive a moment after the call starts: try once more.
    const retry = setTimeout(() => void overlayStartKeepAlive(name), 4000);
    return () => {
      clearTimeout(retry);
      overlayStopKeepAlive();
    };
  }, [session?.callId]);

  // Voice levels for the native bubble, read from the session room itself.
  useEffect(() => {
    if (!overlayAvailable || !session) return;
    const timer = setInterval(() => {
      const r: any = room;
      let level = Number(r?.localParticipant?.audioLevel) || 0;
      r?.remoteParticipants?.forEach?.((participant: any) => {
        const value = Number(participant?.audioLevel) || 0;
        if (value > level) level = value;
      });
      overlayLevel(Math.min(1, level * 3));
    }, 100);
    return () => clearInterval(timer);
  }, [room, session?.callId]);

  const value = useMemo<CallSessionValue>(
    () => ({
      watchOutgoing,
      finishOutgoing,
      session,
      audioReady,
      audioError,
      roomError,
      startSession,
      pendingCall,
      startPendingBubble,
      clearPendingBubble,
      setMinimized,
      endSession,
      endCall,
    }),
    [
      session,
      audioReady,
      audioError,
      roomError,
      startSession,
      pendingCall,
      startPendingBubble,
      clearPendingBubble,
      setMinimized,
      endSession,
      endCall,
    ]
  );

  return (
    <CallSessionContext.Provider value={value}>
      <RoomContext.Provider value={room}>
        <View style={styles.root}>
          {children}
          {ringToast}

          {session && audioReady ? (
            <LiveKitRoom
              key={session.callId}
              room={room}
              serverUrl={session.access.serverUrl}
              token={session.access.token}
              connect
              audio
              video={false}
              onConnected={() => setRoomError('')}
              onError={() =>
                setRoomError(
                  'Connection interrupted. Checking your network and attempting to reconnect…'
                )
              }
            />
          ) : null}

          {session?.minimized ? (
            <CallBubble
              key="call-bubble"
              call={session}
              mode="active"
              onOpen={() => onOpenCall(session.callId)}
              onClose={() => {
                void endCall();
              }}
            />
          ) : pendingCall ? (
            <CallBubble
              key="call-bubble"
              call={pendingCall}
              mode="ringing"
              onOpen={() => onOpenCall(pendingCall.callId)}
              onClose={() => {
                void closePendingCall(pendingCall);
              }}
            />
          ) : null}
        </View>
      </RoomContext.Provider>
    </CallSessionContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
