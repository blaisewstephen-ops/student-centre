import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme/colors';

export default function ConnectionToast() {
  const [visible, setVisible] = useState(false);
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(80)).current;

  useEffect(() => {
    if (!visible) return;
    slide.setValue(80);
    Animated.timing(slide, { toValue: 0, duration: 250, useNativeDriver: true }).start();
  }, [visible, slide]);

  useEffect(() => {
    let wasOffline = false;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = NetInfo.addEventListener((state) => {
      const usable = state.isConnected !== false && state.isInternetReachable !== false;
      clearTimeout(settle);
      if (!usable) {
        wasOffline = true;
        clearTimeout(hide);
        setVisible(false);
      } else if (wasOffline) {
        settle = setTimeout(() => {
          wasOffline = false;
          setVisible(true);
          hide = setTimeout(() => setVisible(false), 5000);
        }, 2000);
      }
    });
    return () => {
      clearTimeout(settle);
      clearTimeout(hide);
      unsubscribe();
    };
  }, []);

  if (!visible) return null;

  return (
    <Animated.View pointerEvents="none" style={[styles.toast, { bottom: Math.max(insets.bottom, 8) + 12, transform: [{ translateY: slide }] }]}>
      <Text style={styles.text}>You’re now connected</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: { position: 'absolute', alignSelf: 'center', zIndex: 1000, elevation: 10, backgroundColor: '#E9E9EB', borderRadius: 12, paddingHorizontal: 18, paddingVertical: 10 },
  text: { color: colors.primary, fontSize: 14, fontWeight: '600' },
});
