import React, { useEffect } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDarkroomStore } from '@/store/useDarkroomStore';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

export function DarkroomGlobalOverlays() {
  const busyMessage = useDarkroomStore((s) => s.busyMessage);
  const toastMessage = useDarkroomStore((s) => s.toastMessage);
  const toastVersion = useDarkroomStore((s) => s.toastVersion);
  const clearToast = useDarkroomStore((s) => s.clearToast);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      clearToast();
    }, 2600);
    return () => clearTimeout(timer);
  }, [toastMessage, toastVersion, clearToast]);

  return (
    <>
      {busyMessage ? (
        <View style={styles.busyBackdrop} pointerEvents="auto">
          <ActivityIndicator size="small" color={DarkroomColors.pureWhite} />
          <Text style={styles.busyText}>{busyMessage}</Text>
        </View>
      ) : null}

      {toastMessage ? (
        <View
          pointerEvents="none"
          style={[
            styles.toastWrapper,
            { bottom: Math.max(insets.bottom, 16) + 74 },
          ]}
        >
          <Animated.View
            entering={FadeInDown.duration(160)}
            exiting={FadeOutDown.duration(140)}
            style={styles.toastPill}
          >
            <Text style={styles.toastText} numberOfLines={2}>
              {toastMessage}
            </Text>
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  busyBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.80)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    zIndex: 999,
  },
  busyText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.mono,
    fontSize: 12,
  },
  toastWrapper: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 1000,
  },
  toastPill: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
    borderRadius: DarkroomRadii.card,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: 420,
  },
  toastText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
    textAlign: 'center',
  },
});
