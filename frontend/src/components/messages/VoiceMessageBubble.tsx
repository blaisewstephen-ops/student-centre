import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';

type Props = {
  audioSrc: string;
  isOutgoing?: boolean;
  duration?: number;
  waveformPeaks?: number[];
};

let activeSound: Audio.Sound | null = null;
let stopActiveSound: (() => Promise<void>) | null = null;

const FALLBACK_PEAKS = Array.from({ length: 36 }, (_, i) => {
  // Deterministic speech-like phrases with short pauses.
  const phrasePause = i % 11 === 0 || i % 17 === 0;
  const variation = 0.22 + Math.abs(Math.sin(i * 1.71) * Math.cos(i * 0.47)) * 0.72;
  return phrasePause ? 0.12 : variation;
});

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export default function VoiceMessageBubble({
  audioSrc,
  isOutgoing = true,
  duration: suppliedDuration,
  waveformPeaks,
}: Props) {
  const soundRef = useRef<Audio.Sound | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(suppliedDuration || 0);
  const [loading, setLoading] = useState(false);

  const peaks = waveformPeaks?.length ? waveformPeaks : FALLBACK_PEAKS;
  const outgoing = isOutgoing;

  const releaseSound = async () => {
    const sound = soundRef.current;
    soundRef.current = null;
    if (sound) {
      try {
        await sound.stopAsync();
      } catch {}
      try {
        await sound.unloadAsync();
      } catch {}
    }
    if (activeSound === sound) activeSound = null;
    if (stopActiveSound) stopActiveSound = null;
  };

  useEffect(() => {
    return () => {
      void releaseSound();
    };
  }, []);

  const ensureSound = async () => {
    if (soundRef.current) return soundRef.current;

    setLoading(true);
    try {
      if (stopActiveSound) await stopActiveSound();

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
      });

      const { sound, status } = await Audio.Sound.createAsync(
        { uri: audioSrc },
        { shouldPlay: false, isMuted },
        (next) => {
          if (!next.isLoaded) return;
          setPosition(next.positionMillis / 1000);
          if (next.durationMillis) setDuration(next.durationMillis / 1000);
          setIsPlaying(next.isPlaying);
          if (next.didJustFinish) {
            setPosition(0);
            setIsPlaying(false);
          }
        }
      );

      soundRef.current = sound;
      activeSound = sound;
      stopActiveSound = async () => {
        try {
          await sound.pauseAsync();
          await sound.setPositionAsync(0);
        } catch {}
      };

      if (status.isLoaded && status.durationMillis) {
        setDuration(status.durationMillis / 1000);
      }
      return sound;
    } finally {
      setLoading(false);
    }
  };

  const togglePlayback = async () => {
    try {
      const sound = await ensureSound();
      const status = await sound.getStatusAsync();
      if (!status.isLoaded) return;

      if (status.isPlaying) {
        await sound.pauseAsync();
        setIsPlaying(false);
      } else {
        if (status.durationMillis && status.positionMillis >= status.durationMillis) {
          await sound.setPositionAsync(0);
        }
        await sound.playAsync();
        setIsPlaying(true);
      }
    } catch (error) {
      console.warn('[VoiceMessageBubble] Playback failed:', error);
    }
  };

  const toggleMute = async () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    try {
      await soundRef.current?.setIsMutedAsync(nextMuted);
    } catch {}
  };

  const seekToPeak = async (index: number) => {
    const sound = soundRef.current;
    if (!sound || !duration) return;
    const target = (index / Math.max(1, peaks.length - 1)) * duration;
    try {
      await sound.setPositionAsync(Math.floor(target * 1000));
      setPosition(target);
    } catch {}
  };

  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  const activePeak = Math.min(peaks.length - 1, Math.floor(progress * peaks.length));

  return (
    <View style={[styles.row, outgoing ? styles.outgoingRow : styles.incomingRow]}>
      <View style={styles.mic}>
        <Ionicons
          name="mic"
          size={18}
          color={outgoing ? (isPlaying ? '#129A51' : '#6B7280') : '#129A51'}
        />
      </View>

      <View style={[styles.pill, outgoing ? styles.outgoingPill : styles.incomingPill]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? 'Pause voice message' : 'Play voice message'}
          style={styles.playButton}
          onPress={togglePlayback}
          disabled={loading}
        >
          <Ionicons
            name={isPlaying ? 'pause' : 'play'}
            size={19}
            color={outgoing ? "#F2FFF7" : "#166534"}
          />
        </TouchableOpacity>

        <Text style={[styles.time, outgoing ? styles.outgoingTime : styles.incomingTime]}>{formatTime(position)}</Text>

        <View style={styles.waveform}>
          {peaks.map((peak, index) => {
            const height = 5 + Math.max(0.08, Math.min(1, peak)) * 25;
            return (
              <Pressable
                key={index}
                onPress={() => void seekToPeak(index)}
                style={[
                  styles.bar,
                  {
                    height,
                    backgroundColor: index <= activePeak
                      ? (outgoing ? '#A7F3D0' : '#16A34A')
                      : (outgoing ? 'rgba(242,255,247,0.34)' : 'rgba(22,101,52,0.28)'),
                  },
                ]}
              />
            );
          })}
        </View>

        <Text style={[styles.time, outgoing ? styles.outgoingTime : styles.incomingTime]}>{formatTime(duration || suppliedDuration || 0)}</Text>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={isMuted ? 'Unmute voice message' : 'Mute voice message'}
          style={styles.muteButton}
          onPress={toggleMute}
        >
          <Ionicons
            name={isMuted ? 'volume-mute' : 'volume-medium'}
            size={17}
            color={outgoing ? "#F2FFF7" : "#166534"}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    width: '100%',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  outgoingRow: {
    alignSelf: 'flex-end',
    justifyContent: 'flex-end',
  },
  incomingRow: {
    alignSelf: 'flex-start',
    justifyContent: 'flex-start',
  },
  mic: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(107,114,128,0.14)',
  },
  pill: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 9999,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    gap: 7,
  },
  outgoingPill: {
    backgroundColor: '#129A51',
  },
  incomingPill: {
    backgroundColor: '#E8F5E9',
  },
  playButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(242,255,247,0.16)',
  },
  time: {
    color: '#F2FFF7',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  outgoingTime: {
    color: '#F2FFF7',
  },
  incomingTime: {
    color: '#166534',
  },
  waveform: {
    flex: 1,
    minWidth: 20,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    overflow: 'hidden',
    gap: 2,
  },
  bar: {
    flex: 1,
    minWidth: 1,
    borderRadius: 2,
  },
  muteButton: {
    width: 27,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(242,255,247,0.16)',
  },
});
