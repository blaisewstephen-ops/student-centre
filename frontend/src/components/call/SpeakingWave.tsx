import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useRoomContext } from '@livekit/react-native';

const BASE_HEIGHTS = [14, 26, 38, 22, 44, 22, 34, 16, 28];
const MIN_HEIGHT = 6;

/** Bars that move with the live audio level of either person on the call. */
export default function SpeakingWave() {
  const room = useRoomContext();
  const bars = useRef(BASE_HEIGHTS.map(() => new Animated.Value(MIN_HEIGHT))).current;

  useEffect(() => {
    const timer = setInterval(() => {
      let level = 0;
      try {
        level = room.localParticipant?.audioLevel || 0;
        room.remoteParticipants.forEach((participant) => {
          level = Math.max(level, participant.audioLevel || 0);
        });
      } catch {
        level = 0;
      }
      const boosted = Math.min(1, level * 3.5);
      bars.forEach((bar, index) => {
        const jitter = 0.6 + Math.random() * 0.4;
        const target = boosted < 0.03
          ? MIN_HEIGHT
          : MIN_HEIGHT + (BASE_HEIGHTS[index] - MIN_HEIGHT) * boosted * jitter;
        Animated.timing(bar, { toValue: target, duration: 90, useNativeDriver: false }).start();
      });
    }, 100);
    return () => clearInterval(timer);
  }, [room, bars]);

  return (
    <View style={styles.row}>
      {bars.map((height, index) => (
        <Animated.View key={index} style={[styles.bar, { height }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 28,
  },
  bar: { width: 5, borderRadius: 4, backgroundColor: '#86C98A' },
});
