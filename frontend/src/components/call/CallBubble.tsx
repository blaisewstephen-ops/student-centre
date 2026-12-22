import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoomContext } from '@livekit/react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '../../theme/colors';
import AuthenticatedImage from '../common/AuthenticatedImage';

const BUBBLE = 68;
const BADGE = 30;
const BAR_COUNT = 5;
const BAR_SHAPE = [0.55, 0.85, 1, 0.85, 0.55];

export interface BubbleCall {
  callId: string;
  callType: 'audio' | 'video';
  peerName: string;
  peerAvatar: string | null;
}

function LevelBars() {
  const room = useRoomContext();
  const bars = useRef(
    Array.from({ length: BAR_COUNT }, () => new Animated.Value(6))
  ).current;

  useEffect(() => {
    const timer = setInterval(() => {
      let level = room.localParticipant?.audioLevel ?? 0;
      room.remoteParticipants.forEach(participant => {
        level = Math.max(level, participant.audioLevel ?? 0);
      });

      bars.forEach((bar, index) => {
        const active = level > 0.02;
        const target = active
          ? 8 +
            Math.min(1, level * 3) *
              26 *
              BAR_SHAPE[index] *
              (0.7 + Math.random() * 0.6)
          : 6;
        Animated.timing(bar, {
          toValue: target,
          duration: 110,
          useNativeDriver: false,
        }).start();
      });
    }, 120);

    return () => clearInterval(timer);
  }, [room, bars]);

  return (
    <View style={styles.barsRow}>
      {bars.map((height, index) => (
        <Animated.View key={index} style={[styles.bar, { height }]} />
      ))}
    </View>
  );
}

function RippleRings() {
  const first = useRef(new Animated.Value(0)).current;
  const second = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const makeLoop = (value: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(value, {
            toValue: 1,
            duration: 1600,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(value, { toValue: 0, duration: 0, useNativeDriver: true }),
        ])
      );

    const a = makeLoop(first, 0);
    const b = makeLoop(second, 800);
    a.start();
    b.start();
    return () => {
      a.stop();
      b.stop();
      first.setValue(0);
      second.setValue(0);
    };
  }, [first, second]);

  const ring = (value: Animated.Value) => ({
    opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
    transform: [
      { scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, 2.1] }) },
    ],
  });

  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.ripple, ring(first)]} />
      <Animated.View pointerEvents="none" style={[styles.ripple, ring(second)]} />
    </>
  );
}

export default function CallBubble({
  call,
  mode,
  onOpen,
  onClose,
}: {
  call: BubbleCall;
  mode: 'ringing' | 'active';
  onOpen: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = Dimensions.get('window');

  const startPos = { x: width - BUBBLE - 12, y: insets.top + 120 };
  const pos = useRef(new Animated.ValueXY(startPos)).current;
  const current = useRef({ ...startPos });
  const dragStart = useRef({ x: 0, y: 0 });
  const overCloseRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [overClose, setOverClose] = useState(false);
  const callbacks = useRef({ onOpen, onClose });
  callbacks.current = { onOpen, onClose };

  useEffect(() => {
    const id = pos.addListener(value => {
      current.current = value;
    });
    return () => pos.removeListener(id);
  }, [pos]);

  const isOverClose = (x: number, y: number) => {
    const cx = x + BUBBLE / 2;
    const cy = y + BUBBLE / 2;
    return Math.abs(cx - width / 2) < 70 && cy > height - insets.bottom - 190;
  };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        dragStart.current = { ...current.current };
        setDragging(true);
      },
      onPanResponderMove: (_event, gesture) => {
        const nx = dragStart.current.x + gesture.dx;
        const ny = dragStart.current.y + gesture.dy;
        pos.setValue({ x: nx, y: ny });
        const over = isOverClose(nx, ny);
        if (over !== overCloseRef.current) {
          overCloseRef.current = over;
          setOverClose(over);
        }
      },
      onPanResponderRelease: (_event, gesture) => {
        setDragging(false);
        const moved = Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6;

        if (!moved) {
          callbacks.current.onOpen();
          return;
        }

        if (overCloseRef.current) {
          overCloseRef.current = false;
          setOverClose(false);
          callbacks.current.onClose();
          return;
        }

        const targetX =
          current.current.x + BUBBLE / 2 < width / 2 ? 12 : width - BUBBLE - 12;
        const targetY = Math.min(
          Math.max(current.current.y, insets.top + 8),
          height - BUBBLE - insets.bottom - 24
        );
        Animated.spring(pos, {
          toValue: { x: targetX, y: targetY },
          friction: 7,
          useNativeDriver: false,
        }).start();
      },
      onPanResponderTerminate: () => {
        setDragging(false);
        overCloseRef.current = false;
        setOverClose(false);
      },
    })
  ).current;

  const initial = (call.peerName || '?').trim().charAt(0).toUpperCase() || '?';

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {dragging ? (
        <View
          style={[
            styles.closeZone,
            { bottom: insets.bottom + 70 },
            overClose && styles.closeZoneActive,
          ]}
        >
          <Ionicons name="close" size={28} color={colors.white} />
        </View>
      ) : null}

      <Animated.View
        {...responder.panHandlers}
        accessibilityRole="button"
        accessibilityLabel={`Return to call with ${call.peerName}`}
        style={[styles.bubble, { transform: pos.getTranslateTransform() }]}
      >
        {mode === 'ringing' ? (
          <>
            <RippleRings />
            <Ionicons
              name={call.callType === 'video' ? 'videocam' : 'call'}
              size={30}
              color={colors.primary}
            />
          </>
        ) : (
          <LevelBars />
        )}
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{initial}</Text>
          {call.peerAvatar ? (
            <AuthenticatedImage uri={call.peerAvatar} style={styles.badgeImage} />
          ) : null}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: BUBBLE,
    height: BUBBLE,
    borderRadius: BUBBLE / 2,
    backgroundColor: '#D9DDE1',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  ripple: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: BUBBLE,
    height: BUBBLE,
    borderRadius: BUBBLE / 2,
    borderWidth: 2,
    borderColor: colors.primary,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 36,
  },
  bar: {
    width: 4,
    borderRadius: 2,
    backgroundColor: colors.primary,
  },
  badge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  badgeImage: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: BADGE - 4,
    height: BADGE - 4,
    borderRadius: (BADGE - 4) / 2,
  },
  badgeText: { color: colors.white, fontSize: 13, fontWeight: '700' },
  closeZone: {
    position: 'absolute',
    alignSelf: 'center',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(31,41,55,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeZoneActive: {
    backgroundColor: colors.danger,
    transform: [{ scale: 1.2 }],
  },
});
