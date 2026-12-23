import React, { useCallback, useEffect, useState } from 'react';
import { colors as appColors } from '../../theme/colors';
import {
  ActivityIndicator,
  Alert,
  Animated,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  AudioSession,
  AndroidAudioTypePresets,
  LiveKitRoom,
  VideoTrack,
  useConnectionState,
  useLocalParticipant,
  useTracks,
} from '@livekit/react-native';
import { Track } from 'livekit-client';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCallSession } from '../../context/CallSessionContext';
import { getMediaUrl } from '../../services/api';

import { useAuth } from '../../context/AuthContext';
import {
  CallAccessTokenDto,
  CallInvitationDto,
  acceptCallInvitation,
  declineCallInvitation,
  endCallInvitation,
  fetchCallAccessToken,
  fetchCallInvitation,
} from '../../services/call.service';
import SpeakingWave from '../../components/call/SpeakingWave';
import CallTimer from '../../components/call/CallTimer';

interface Props {
  route: { params: { callId: string; autoAction?: 'accept' | 'decline' } };
  navigation: {
    goBack: () => void;
    canGoBack: () => boolean;
    navigate: (name: string, params?: object) => void;
  };
}

const COLORS = {
  primary: '#2E7D32',
  background: '#E8F5E9',
  white: '#FFFFFF',
  text: '#1F2937',
  muted: '#6B7280',
  border: '#D1D5DB',
  danger: '#C62828',
  dark: '#111827',
};

function getPersonName(
  person: string | { displayName?: string; username?: string }
): string {
  if (typeof person === 'string') return 'Student';
  return person.displayName || person.username || 'Student';
}

function getPersonId(
  person: string | { _id?: string; id?: string }
): string {
  if (typeof person === 'string') return person;
  return person._id || person.id || '';
}

const callHeaderButton = {
  position: 'absolute' as const,
  zIndex: 20,
  width: 42,
  height: 42,
  borderRadius: 21,
  backgroundColor: 'rgba(0,0,0,0.35)',
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
};

function RoomControls({
  callType,
  onEnd,
  ending,
  roomError,
  onMinimize,
}: {
  callType: 'audio' | 'video';
  onEnd: () => void;
  ending: boolean;
  roomError: string;
  onMinimize: () => void;
}) {
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
  } = useLocalParticipant();

  const connectionState = useConnectionState();
  const insets = useSafeAreaInsets();
  const [mediaBusy, setMediaBusy] = useState(false);
  const tracks = useTracks([Track.Source.Camera]);

  const remoteTrack = tracks.find(
    track => track.participant.identity !== localParticipant.identity
  );

  const localTrack = tracks.find(
    track => track.participant.identity === localParticipant.identity
  );

  const showControlError = (
    error: any,
    control: 'microphone' | 'camera'
  ) => {
    const message = [
      error?.message,
      error?.name,
      error?.code,
      error?.reasonName,
      error?.cause?.message,
      String(error || ''),
    ].filter(Boolean).join(' ').toLowerCase();

    const networkIssue =
      connectionState !== 'connected' ||
      /serverunreachable|connectionerror|network request failed|network error|failed to fetch|timeout|connection lost|not connected|websocket/.test(message);

    if (networkIssue) {
      return;
    } else if (control === 'microphone') {
      Alert.alert(
        'Microphone unavailable',
        'Could not change the microphone. Please check microphone permissions.',
        [{ text: 'OK' }]
      );
    } else {
      Alert.alert(
        'Camera unavailable',
        'Could not change the camera. Please check camera permissions.',
        [{ text: 'OK' }]
      );
    }
  };

  const toggleMicrophone = async () => {
    if (connectionState !== 'connected' || mediaBusy) {
      return;
    }

    setMediaBusy(true);
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch (error: any) {
      showControlError(error, 'microphone');
    } finally {
      setMediaBusy(false);
    }
  };

  const toggleCamera = async () => {
    if (connectionState !== 'connected' || mediaBusy) {
      return;
    }

    setMediaBusy(true);
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (error: any) {
      showControlError(error, 'camera');
    } finally {
      setMediaBusy(false);
    }
  };

  const connectionLabel =
    connectionState === 'connected'
      ? 'Connected'
      : connectionState === 'connecting'
        ? 'Connecting…'
        : 'Reconnecting…';

  return (
    <View style={[styles.roomSafe, { paddingTop: insets.top }]}>
      <View style={styles.roomContainer}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Minimise call"
          onPress={onMinimize}
          style={[callHeaderButton, { top: 10, left: 14 }]}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.white} />
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Minimise call to a bubble"
          onPress={onMinimize}
          style={[callHeaderButton, { top: 10, right: 14 }]}
        >
          <Ionicons name="contract-outline" size={22} color={COLORS.white} />
        </TouchableOpacity>
        {callType === 'video' ? (
          <View style={styles.videoArea}>
            {remoteTrack ? (
              <VideoTrack
                trackRef={remoteTrack}
                style={styles.remoteVideo}
                objectFit="cover"
              />
            ) : (
              <View style={styles.videoPlaceholder}>
                <Ionicons name="videocam-outline" size={48} color={COLORS.white} />
                <Text style={styles.videoPlaceholderText}>
                  Waiting for the other participant's camera
                </Text>
              </View>
            )}

            {localTrack && isCameraEnabled ? (
              <View style={styles.localVideoContainer}>
                <VideoTrack
                  trackRef={localTrack}
                  style={styles.localVideo}
                  objectFit="cover"
                  mirror
                />
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.audioArea}>
            <View style={styles.audioAvatar}>
              <Ionicons name="person" size={58} color={COLORS.primary} />
            </View>
            <Text style={styles.audioTitle}>Audio call</Text>
            <Text style={styles.connectionText}>{connectionLabel}</Text>
            <SpeakingWave />
            <CallTimer connected={connectionState === 'connected'} style={{ marginTop: 24 }} />
          </View>
        )}

        <View style={[styles.roomFooter, { paddingBottom: insets.bottom + 40 }]}>
          {callType === 'video' ? (
            <>
              <Text style={styles.connectionText}>{connectionLabel}</Text>
              <CallTimer connected={connectionState === 'connected'} style={{ marginTop: 6, fontSize: 18 }} />
            </>
          ) : null}

          {roomError && connectionState !== 'connected' ? (
            <Text style={styles.error}>{roomError}</Text>
          ) : null}

          <View style={styles.roomActions}>
            <TouchableOpacity
              style={[
                styles.controlButton,
                !isMicrophoneEnabled && styles.controlButtonOff,
              ]}
              onPress={toggleMicrophone}
              disabled={connectionState !== 'connected' || mediaBusy}
            >
              <Ionicons
                name={isMicrophoneEnabled ? 'mic' : 'mic-off'}
                size={23}
                color={COLORS.white}
              />
              <Text style={styles.controlLabel}>
                {isMicrophoneEnabled ? 'Mute' : 'Unmute'}
              </Text>
            </TouchableOpacity>

            {callType === 'video' ? (
              <TouchableOpacity
                style={[
                  styles.controlButton,
                  !isCameraEnabled && styles.controlButtonOff,
                ]}
                onPress={toggleCamera}
                disabled={connectionState !== 'connected' || mediaBusy}
              >
                <Ionicons
                  name={isCameraEnabled ? 'videocam' : 'videocam-off'}
                  size={23}
                  color={COLORS.white}
                />
                <Text style={styles.controlLabel}>
                  {isCameraEnabled ? 'Camera off' : 'Camera on'}
                </Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={[styles.controlButton, styles.endButton]}
              onPress={onEnd}
              disabled={ending}
            >
              {ending ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Ionicons name="call" size={23} color={COLORS.white} />
              )}
              <Text style={styles.controlLabel}>End</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </View>
  );
}

function LiveCallRoom({
  callType,
  onEnd,
  ending,
  onMinimize,
}: {
  callType: 'audio' | 'video';
  onEnd: () => void;
  ending: boolean;
  onMinimize: () => void;
}) {
  const { session, audioReady, audioError, roomError } = useCallSession();

  if (audioError) {
    return (
      <View style={styles.roomSafe}>
        <View style={styles.startupContainer}>
          <Ionicons name="alert-circle-outline" size={42} color={COLORS.white} />
          <Text style={styles.startupText}>{audioError}</Text>
        </View>
      </View>
    );
  }

  if (!session || !audioReady) {
    return (
      <View style={styles.roomSafe}>
        <View style={styles.startupContainer}>
          <ActivityIndicator size="large" color={COLORS.white} />
          <Text style={styles.startupText}>Preparing call audio…</Text>
        </View>
      </View>
    );
  }

  return (
    <RoomControls
      callType={callType}
      onEnd={onEnd}
      ending={ending}
      roomError={roomError}
      onMinimize={onMinimize}
    />
  );
}


function RingingWaves() {
  const firstWave = React.useRef(new Animated.Value(0)).current;
  const secondWave = React.useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const createWave = (value: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(value, {
            toValue: 1,
            duration: 1800,
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      );

    const first = createWave(firstWave, 0);
    const second = createWave(secondWave, 900);

    first.start();
    second.start();

    return () => {
      first.stop();
      second.stop();
      firstWave.setValue(0);
      secondWave.setValue(0);
    };
  }, [firstWave, secondWave]);

  const renderWave = (value: Animated.Value) => {
    const waveStyle = {
      opacity: value.interpolate({
        inputRange: [0, 0.2, 1],
        outputRange: [0, 0.5, 0],
      }),
      transform: [{
        scale: value.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 2.2],
        }),
      }],
    };

    return (
      <Animated.View
        pointerEvents="none"
        style={[styles.waveRing, waveStyle]}
      />
    );
  };

  return (
    <View pointerEvents="none" style={styles.waveContainer}>
      {renderWave(firstWave)}
      {renderWave(secondWave)}
    </View>
  );
}

export default function CallScreen({ route, navigation }: Props) {
  const { callId, autoAction } = route.params;
  const { user } = useAuth();
  const { session, startSession, setMinimized, endSession, watchOutgoing, finishOutgoing } = useCallSession();

  const [call, setCall] = useState<CallInvitationDto | null>(null);
  const [tokenData, setTokenData] = useState<CallAccessTokenDto | null>(
    session?.callId === callId ? session.access : null
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState('');
  const [tokenRetry, setTokenRetry] = useState(0);

  const loadCall = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);

    try {
      const result = await fetchCallInvitation(callId);
      setCall(result);
      setError('');
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
        'This call invitation could not be retrieved.'
      );
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [callId]);

  useEffect(() => {
    void loadCall(true);
  }, [loadCall]);

  // Refresh while ringing so the caller notices when the recipient accepts.
  // Also detect when the other participant ends an active call.
  useEffect(() => {
    if (!call || !['ringing', 'active'].includes(call.status)) return;

    const timer = setInterval(() => {
      void loadCall(false);
    }, 3000);

    return () => clearInterval(timer);
  }, [call?.status, loadCall]);

  // Tokens are requested only after the backend confirms the call is active.
  useEffect(() => {
    if (call?.status !== 'active' || tokenData) return;

    let cancelled = false;

    const obtainToken = async () => {
      try {
        setError('');
        const result = await fetchCallAccessToken(callId);
        if (!cancelled) setTokenData(result);
      } catch (err: any) {
        if (!cancelled) {
          setError(
            err?.response?.data?.message ||
            'Could not connect to the calling service. Please retry.'
          );
        }
      }
    };

    void obtainToken();

    return () => {
      cancelled = true;
    };
  }, [call?.status, callId, tokenData, tokenRetry]);

  // Reopening from the bubble shows the room again; leaving minimises it.
  useEffect(() => {
    setMinimized(callId, false);
    return () => setMinimized(callId, true);
  }, [callId, setMinimized]);

  // Hand the connection to the global call session once the call is active.
  useEffect(() => {
    if (call?.status !== 'active' || !tokenData || session?.callId === callId) {
      return;
    }
    const other =
      getPersonId(call.caller) === user?.id ? call.recipient : call.caller;
    const otherObj: any = typeof other === 'string' ? null : other;
    const avatar =
      otherObj?.profilePicture ||
      otherObj?.profileImageUrl ||
      otherObj?.avatarUrl ||
      otherObj?.avatar ||
      null;
    startSession({
      callId,
      callType: call.callType,
      peerName: getPersonName(other),
      peerAvatar: typeof avatar === 'string' ? getMediaUrl(avatar) : null,
      access: tokenData,
    });
  }, [call, tokenData, session?.callId, callId, user?.id, startSession]);

  const handleAccept = async () => {
    if (busy) return;
    setBusy(true);
    setError('');

    try {
      const updated = await acceptCallInvitation(callId);
      setCall(updated);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
        'The call could not be accepted. Please try again.'
      );
      await loadCall(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDecline = async () => {
    if (busy) return;
    setBusy(true);
    setError('');

    try {
      const updated = await declineCallInvitation(callId);
      setCall(updated);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
        'The call could not be declined. Please try again.'
      );
      await loadCall(false);
    } finally {
      setBusy(false);
    }
  };

  const handleEnd = async () => {
    if (ending) return;
    setEnding(true);
    setError('');

    try {
      const updated = await endCallInvitation(callId);
      finishOutgoing(callId);
      endSession();
      setCall(updated);
      setTokenData(null);
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
        'Could not end the call. Please try again.'
      );
    } finally {
      setEnding(false);
    }
  };

  const handleRetryToken = () => {
    setTokenData(null);
    setError('');
    setTokenRetry(value => value + 1);
  };

  const isRecipient = !!call && !!user?.id &&
    getPersonId(call.recipient) === user.id;
  const canAnswer = isRecipient && call?.status === 'ringing';

  const autoActionDone = React.useRef(false);
  useEffect(() => {
    if (!autoAction || autoActionDone.current || !canAnswer) return;
    autoActionDone.current = true;
    if (autoAction === 'accept') {
      void handleAccept();
    } else {
      void handleDecline().then(() => {
        if (navigation.canGoBack()) navigation.goBack();
        else navigation.navigate('MainTabs');
      });
    }
  }, [autoAction, canAnswer]);

  const minimize = () => {
    if (session?.callId !== callId) return;
    setMinimized(callId, true);
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('MainTabs');
  };

  const { startPendingBubble, clearPendingBubble } = useCallSession();

  useEffect(() => {
    clearPendingBubble(callId);
  }, [callId, clearPendingBubble]);

  const isOutgoing = !!call && !!user?.id && getPersonId(call.caller) === user.id;

  useEffect(() => {
    if (!call || !isOutgoing) return;
    if (call.status === 'ringing') watchOutgoing(callId);
    else finishOutgoing(callId, call.status);
  }, [call?.status, isOutgoing, callId]);

  // Leaving a ringing call any other way still leaves a bubble to cancel it.
  const leaveRef = React.useRef(() => {});
  leaveRef.current = () => {
    if (!call || !isOutgoing || call.status !== 'ringing') return;
    const other: any = typeof call.recipient === 'string' ? null : call.recipient;
    startPendingBubble({
      callId,
      callType: call.callType,
      peerName: getPersonName(call.recipient),
      peerAvatar: other?.avatarUrl ? getMediaUrl(other.avatarUrl) : null,
      role: 'caller',
    });
  };
  useEffect(() => () => leaveRef.current(), []);

  const minimizeRingingCall = () => {
    if (!call) return;
    const other =
      getPersonId(call.caller) === user?.id ? call.recipient : call.caller;
    const otherObj: any = typeof other === 'string' ? null : other;
    const avatar =
      otherObj?.profilePicture ||
      otherObj?.profileImageUrl ||
      otherObj?.avatarUrl ||
      otherObj?.avatar ||
      null;
    startPendingBubble({
      callId,
      callType: call.callType,
      peerName: getPersonName(other),
      peerAvatar: typeof avatar === 'string' ? getMediaUrl(avatar) : null,
      role: isRecipient ? 'recipient' : 'caller',
    });
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('MainTabs');
  };

  const sessionHere = session?.callId === callId;
  const callOver =
    !!call && ['declined', 'expired', 'ended'].includes(call.status);

  if (!callOver && (sessionHere || (call?.status === 'active' && tokenData))) {
    return (
      <LiveCallRoom
        callType={call?.callType ?? session?.callType ?? 'audio'}
        onEnd={handleEnd}
        ending={ending}
        onMinimize={minimize}
      />
    );
  }

  const callerName = call ? getPersonName(call.caller) : 'Student';
  const callLabel = call?.callType === 'video' ? 'Video call' : 'Audio call';

  let statusMessage = '';
  if (call?.status === 'ringing') {
    statusMessage = isRecipient
      ? 'You have an incoming call.'
      : 'Waiting for the other participant to respond.';
  } else if (call?.status === 'active') {
    statusMessage = tokenData
      ? 'Preparing your call…'
      : 'Connecting to the calling service…';
  } else if (call?.status === 'declined') {
    statusMessage = 'This call was declined.';
  } else if (call?.status === 'expired') {
    statusMessage = 'This call invitation has expired.';
  } else if (call?.status === 'ended') {
    statusMessage = 'This call has ended.';
  }

  return (
    <SafeAreaView style={styles.safe}>
      {call?.status === 'ringing' ? (
        <TouchableOpacity
          onPress={minimizeRingingCall}
          accessibilityRole="button"
          accessibilityLabel="Minimise call"
          style={{
            position: 'absolute',
            top: 10,
            right: 14,
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: 'rgba(0,0,0,0.08)',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 5,
          }}
        >
          <Ionicons name="contract-outline" size={22} color={COLORS.primary} />
        </TouchableOpacity>
      ) : null}
      <View style={styles.container}>
        <View style={styles.iconWrapper}>
          {call?.status === 'ringing' ? <RingingWaves /> : null}
          <View style={styles.iconCircle}>
            <Ionicons
              name={call?.callType === 'video' ? 'videocam' : 'call'}
              size={42}
              color={COLORS.primary}
            />
          </View>
        </View>

        <Text style={styles.heading}>
          {loading ? 'Checking invitation' : callLabel}
        </Text>

        {loading ? (
          <ActivityIndicator size="large" color={COLORS.primary} />
        ) : error && !call ? (
          <>
            <Text style={styles.message}>{error}</Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => void loadCall(true)}
            >
              <Text style={styles.primaryButtonText}>Try again</Text>
            </TouchableOpacity>
          </>
        ) : call ? (
          <>
            <Text style={styles.caller}>{callerName}</Text>
            <Text style={styles.message}>{statusMessage}</Text>
            <Text style={styles.status}>Status: {call.status}</Text>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            {call.status === 'active' && !tokenData ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleRetryToken}
              >
                <Text style={styles.primaryButtonText}>Retry connection</Text>
              </TouchableOpacity>
            ) : null}

            {canAnswer ? (
              <View style={styles.actions}>
                <TouchableOpacity
                  style={[styles.actionButton, styles.declineButton, { backgroundColor: '#DC2626' }]}
                  onPress={handleDecline}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <>
                      <Ionicons name="call" size={21} color={COLORS.white} />
                      <Text style={styles.actionText}>Decline</Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.actionButton, styles.acceptButton, { backgroundColor: appColors.primary }]}
                  onPress={handleAccept}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <>
                      <Ionicons name="call" size={21} color={COLORS.white} />
                      <Text style={styles.actionText}>Accept</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : null}

            {['declined', 'expired', 'ended'].includes(call.status) ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={() => navigation.goBack()}
              >
                <Text style={styles.primaryButtonText}>Close</Text>
              </TouchableOpacity>
            ) : null}
          </>
        ) : null}

        {call && (
          (call.status === 'ringing' && !canAnswer) ||
          (call.status === 'active' && !tokenData)
        ) ? (
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionButton, styles.declineButton]}
              onPress={handleEnd}
              disabled={ending || busy}
            >
              {ending ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <>
                  <Ionicons name="call" size={21} color={COLORS.white} />
                  <Text style={styles.actionText}>
                    {call.status === 'ringing' ? 'Cancel call' : 'End call'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 26,
  },
  iconWrapper: {
    width: 104,
    height: 104,
    marginBottom: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveContainer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveRing: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 2,
    borderColor: COLORS.white,
  },
  iconCircle: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  heading: {
    color: COLORS.text,
    fontSize: 23,
    fontWeight: '700',
    marginBottom: 18,
  },
  caller: {
    color: COLORS.text,
    fontSize: 21,
    fontWeight: '600',
    marginTop: 12,
  },
  message: {
    color: COLORS.muted,
    fontSize: 16,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 23,
  },
  status: {
    color: COLORS.primary,
    fontSize: 14,
    marginTop: 18,
    textTransform: 'capitalize',
  },
  error: {
    color: COLORS.danger,
    textAlign: 'center',
    marginTop: 16,
  },
  actions: {
    flexDirection: 'row',
    width: '100%',
    gap: 14,
    marginTop: 32,
  },
  actionButton: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 9,
  },
  acceptButton: {
    backgroundColor: COLORS.primary,
  },
  declineButton: {
    backgroundColor: COLORS.danger,
  },
  actionText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 15,
  },
  primaryButton: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 13,
    marginTop: 24,
  },
  primaryButtonText: {
    color: COLORS.white,
    fontWeight: '700',
  },
  backButton: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 30,
    paddingVertical: 12,
    marginTop: 34,
    backgroundColor: COLORS.white,
  },
  backButtonText: {
    color: COLORS.text,
    fontWeight: '600',
  },
  roomSafe: {
    flex: 1,
    backgroundColor: COLORS.dark,
  },
  startupContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  startupText: {
    color: COLORS.white,
    textAlign: 'center',
    marginTop: 18,
    fontSize: 15,
  },
  roomContainer: {
    flex: 1,
    backgroundColor: COLORS.dark,
  },
  videoArea: {
    flex: 1,
    position: 'relative',
    backgroundColor: COLORS.dark,
  },
  remoteVideo: {
    width: '100%',
    height: '100%',
  },
  videoPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
  },
  videoPlaceholderText: {
    color: COLORS.white,
    textAlign: 'center',
    marginTop: 16,
    fontSize: 15,
  },
  localVideoContainer: {
    position: 'absolute',
    right: 18,
    top: 24,
    width: 112,
    height: 156,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: COLORS.white,
  },
  localVideo: {
    width: '100%',
    height: '100%',
  },
  audioArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioAvatar: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioTitle: {
    color: COLORS.white,
    fontSize: 24,
    fontWeight: '700',
    marginTop: 24,
  },
  connectionText: {
    color: '#D1D5DB',
    marginTop: 12,
    fontSize: 14,
  },
  waveRow: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 28,
  },
  waveBar: {
    width: 5,
    borderRadius: 4,
    backgroundColor: '#86C98A',
  },
  roomFooter: {
    paddingHorizontal: 22,
    paddingTop: 18,
    paddingBottom: 30,
    backgroundColor: '#1F2937',
  },
  roomActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 18,
    marginTop: 16,
  },
  controlButton: {
    minWidth: 76,
    minHeight: 68,
    borderRadius: 16,
    backgroundColor: '#374151',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 9,
  },
  controlButtonOff: {
    backgroundColor: '#6B7280',
  },
  endButton: {
    backgroundColor: COLORS.danger,
  },
  controlLabel: {
    color: COLORS.white,
    fontSize: 11,
    marginTop: 5,
    fontWeight: '600',
  },
});
