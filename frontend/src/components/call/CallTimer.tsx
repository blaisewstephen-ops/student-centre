import React, { useEffect, useState } from 'react';
import { StyleProp, Text, TextStyle } from 'react-native';
import { useCallSession } from '../../context/CallSessionContext';
import { colors } from '../../theme/colors';

// The start time lives outside the component, so it survives minimising the call.
let current: { callId: string; startedAt: number } | null = null;

function format(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function CallTimer({
  connected,
  style,
}: {
  connected: boolean;
  style?: StyleProp<TextStyle>;
}) {
  const { session } = useCallSession();
  const callId = session?.callId || '';
  const [, setTick] = useState(0);

  if (connected && callId && current?.callId !== callId) {
    current = { callId, startedAt: Date.now() };
  }

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const elapsed =
    current && current.callId === callId
      ? Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000))
      : 0;

  return (
    <Text
      style={[{ color: colors.primary, fontSize: 22, fontWeight: '800', textAlign: 'center' }, style]}
    >
      {format(elapsed)}
    </Text>
  );
}
