import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AudioSession,
  AndroidAudioTypePresets,
  LiveKitRoom,
  VideoTrack,
  useLocalParticipant,
  useTracks,
  useConnectionState,
  isTrackReference,
} from '@livekit/react-native';
import { ConnectionState, Track } from 'livekit-client';

type Props = {
  route: {
    params: {
      eventId: string;
      eventTitle: string;
      serverUrl: string;
      token: string;
    };
  };
  navigation: { goBack: () => void };
};

function ConferenceRoom({
  eventTitle,
  onLeave,
}: {
  eventTitle: string;
  onLeave: () => void;
}) {
  const tracks = useTracks([
    { source: Track.Source.Camera, withPlaceholder: true },
  ]);
  const connectionState = useConnectionState();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } =
    useLocalParticipant();
  const [controlError, setControlError] = useState('');

  const connectionLabel =
    connectionState === ConnectionState.Connected ? 'Connected' :
    connectionState === ConnectionState.Connecting ? 'Connecting' :
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting ? 'Reconnecting...' :
    'Disconnected';

  const toggleMicrophone = async () => {
    setControlError('');
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      setControlError('Could not change microphone setting. Check app permissions.');
    }
  };

  const toggleCamera = async () => {
    setControlError('');
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch {
      setControlError('Could not change camera setting. Check app permissions.');
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.heading} numberOfLines={2}>{eventTitle}</Text>
          <Text style={styles.connection}>{connectionLabel}</Text>
        </View>
        <TouchableOpacity onPress={onLeave} style={styles.leaveButton}>
          <Ionicons name="exit-outline" size={19} color="#FFFFFF" />
          <Text style={styles.leaveText}>Leave</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.videoGrid}>
        {tracks.length ? tracks.map((trackRef, index) => {
          const identity = trackRef.participant.identity;
          const isLocal = identity === localParticipant.identity;
          return (
            <View
              key={`${identity}-${trackRef.source}-${index}`}
              style={styles.videoTile}
            >
              {isTrackReference(trackRef) ? (
                <VideoTrack
                  trackRef={trackRef}
                  style={styles.video}
                  objectFit="cover"
                  mirror={isLocal}
                />
              ) : (
                <View style={styles.cameraOff}>
                  <Ionicons name="videocam-off" size={34} color="#AAB7C4" />
                  <Text style={styles.cameraOffText}>Camera off</Text>
                </View>
              )}
              <View style={styles.nameTag}>
                <Text style={styles.nameText}>
                  {isLocal ? 'You' : trackRef.participant.name || 'Participant'}
                </Text>
              </View>
            </View>
          );
        }) : (
          <View style={styles.waiting}>
            <Ionicons name="people-outline" size={48} color="#FFFFFF" />
            <Text style={styles.waitingTitle}>Waiting for participants</Text>
            <Text style={styles.waitingBody}>
              Participant video will appear here when cameras are enabled.
            </Text>
          </View>
        )}
      </ScrollView>

      {controlError ? <Text style={styles.error}>{controlError}</Text> : null}

      <View style={styles.controls}>
        <TouchableOpacity onPress={() => void toggleMicrophone()} style={styles.controlButton}>
          <Ionicons
            name={isMicrophoneEnabled ? 'mic' : 'mic-off'}
            size={23}
            color="#FFFFFF"
          />
          <Text style={styles.controlLabel}>{isMicrophoneEnabled ? 'Mute' : 'Unmute'}</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => void toggleCamera()} style={styles.controlButton}>
          <Ionicons
            name={isCameraEnabled ? 'videocam' : 'videocam-off'}
            size={23}
            color="#FFFFFF"
          />
          <Text style={styles.controlLabel}>{isCameraEnabled ? 'Camera off' : 'Camera on'}</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={onLeave} style={styles.leaveRound}>
          <Ionicons name="call" size={23} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

export default function EventConferenceScreen({ route, navigation }: Props) {
  const { eventTitle, serverUrl, token } = route.params;
  const [audioReady, setAudioReady] = useState(false);
  const [audioError, setAudioError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let started = false;

    const startAudio = async () => {
      try {
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: ['bluetooth', 'headset', 'speaker', 'earpiece'],
            audioTypeOptions: AndroidAudioTypePresets.communication,
          },
          ios: { defaultOutput: 'speaker' },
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
          setAudioError(error?.message || 'Could not initialize conference audio.');
        }
      }
    };

    void startAudio();
    return () => {
      cancelled = true;
      if (started) void AudioSession.stopAudioSession();
    };
  }, []);

  if (audioError) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <Text style={styles.error}>{audioError}</Text>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
            <Text style={styles.backText}>Go back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!audioReady) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text style={styles.loadingText}>Preparing conference…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={token}
      connect
      audio={false}
      video={false}
      onError={() => setAudioError('The conference connection encountered an error.')}
    >
      <ConferenceRoom
        eventTitle={eventTitle}
        onLeave={() => navigation.goBack()}
      />
    </LiveKitRoom>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#101820' },
  header: {
    minHeight: 76,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#34404A',
  },
  heading: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  connection: { color: '#AAB7C4', fontSize: 12, marginTop: 4 },
  leaveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#C62828',
    borderRadius: 20,
    paddingHorizontal: 13,
    paddingVertical: 9,
    marginLeft: 10,
  },
  leaveText: { color: '#FFFFFF', fontWeight: '700', marginLeft: 5 },
  videoGrid: {
    flexGrow: 1,
    padding: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoTile: {
    width: '48%',
    aspectRatio: 0.78,
    margin: '1%',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#26333E',
  },
  video: { width: '100%', height: '100%' },
  cameraOff: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#26333E',
  },
  cameraOffText: {
    color: '#AAB7C4',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 9,
  },
  nameTag: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  nameText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  waiting: {
    minHeight: 260,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  waitingTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginTop: 14 },
  waitingBody: { color: '#AAB7C4', textAlign: 'center', marginTop: 8 },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingTop: 18,
    paddingBottom: 20,
    borderTopWidth: 1,
    borderTopColor: '#34404A',
  },
  controlButton: { alignItems: 'center', minWidth: 76 },
  controlLabel: { color: '#FFFFFF', fontSize: 11, marginTop: 6 },
  leaveRound: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#C62828',
    transform: [{ rotate: '135deg' }],
  },
  error: { color: '#FF8A80', textAlign: 'center', padding: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  loadingText: { color: '#FFFFFF', marginTop: 12 },
  backButton: { marginTop: 18, padding: 12 },
  backText: { color: '#FFFFFF', fontWeight: '700' },
});
