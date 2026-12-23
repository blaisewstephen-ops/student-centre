import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Audio } from 'expo-av';
import { fetchCallInvitation } from '../../services/call.service';
import { colors } from '../../theme/colors';

const RING_LIMIT_MS = 62000;

export function useOutgoingRing() {
  const [ringingId, setRingingId] = useState<string | null>(null);
  const [noResponse, setNoResponse] = useState(false);
  const ringingRef = useRef<string | null>(null);

  const watchOutgoing = useCallback((id: string) => {
    ringingRef.current = id;
    setRingingId(id);
    setNoResponse(false);
  }, []);

  const finishOutgoing = useCallback((id: string, status?: string) => {
    if (ringingRef.current !== id) return;
    ringingRef.current = null;
    setRingingId(null);
    if (status === 'expired') setNoResponse(true);
  }, []);

  useEffect(() => {
    if (!ringingId) return;
    let stopped = false;
    let sound: Audio.Sound | null = null;

    Audio.Sound.createAsync(require('../../../assets/sounds/ringback.wav'), {
      shouldPlay: true,
      isLooping: true,
      volume: 0.6,
    })
      .then(({ sound: created }) => {
        if (stopped) void created.unloadAsync().catch(() => undefined);
        else sound = created;
      })
      .catch(() => undefined);

    const poll = setInterval(async () => {
      try {
        const call = await fetchCallInvitation(ringingId);
        if (!stopped && call.status !== 'ringing') finishOutgoing(ringingId, call.status);
      } catch {
        // Try again on the next tick.
      }
    }, 2000);
    const limit = setTimeout(() => finishOutgoing(ringingId, 'expired'), RING_LIMIT_MS);

    return () => {
      stopped = true;
      clearInterval(poll);
      clearTimeout(limit);
      void sound?.unloadAsync().catch(() => undefined);
    };
  }, [ringingId, finishOutgoing]);

  useEffect(() => {
    if (!noResponse) return;
    const timer = setTimeout(() => setNoResponse(false), 3000);
    return () => clearTimeout(timer);
  }, [noResponse]);

  const ringToast = noResponse ? (
    <View pointerEvents="none" style={styles.toast}>
      <Text style={styles.text}>No response</Text>
    </View>
  ) : null;

  return { watchOutgoing, finishOutgoing, ringToast };
}

const styles = StyleSheet.create({
  toast: { position: 'absolute', bottom: 90, alignSelf: 'center', zIndex: 1000, elevation: 10, backgroundColor: '#E9E9EB', borderRadius: 12, paddingHorizontal: 18, paddingVertical: 10 },
  text: { color: colors.primary, fontSize: 14, fontWeight: '600' },
});
