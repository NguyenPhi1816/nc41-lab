import React, { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { DarkroomColors, DarkroomRadii } from '@/theme/darkroom';
import { triggerDetentTick } from '@/utils/haptics';

export interface MonochromeSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export function MonochromeSwitch({
  checked,
  onCheckedChange,
}: MonochromeSwitchProps) {
  const progress = useSharedValue(checked ? 1 : 0);

  useEffect(() => {
    progress.value = withTiming(checked ? 1 : 0, {
      duration: 120,
      easing: Easing.out(Easing.quad),
    });
  }, [checked, progress]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: 16 * progress.value }],
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked }}
      onPress={() => {
        triggerDetentTick();
        onCheckedChange(!checked);
      }}
      style={[
        styles.track,
        {
          backgroundColor: checked
            ? DarkroomColors.pureWhite
            : DarkroomColors.outline,
        },
      ]}
    >
      <Animated.View
        style={[
          styles.thumb,
          {
            backgroundColor: checked
              ? DarkroomColors.pureBlack
              : DarkroomColors.muted,
          },
          thumbStyle,
        ]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 40,
    height: 24,
    borderRadius: DarkroomRadii.pill,
    padding: 4,
    justifyContent: 'center',
  },
  thumb: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
});
