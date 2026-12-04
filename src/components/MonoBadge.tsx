import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';

export type MonoBadgeVariant = 'surface' | 'overlay';

export interface MonoBadgeProps {
  label: string;
  variant?: MonoBadgeVariant;
  mutedText?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact monospace pill badge for slot numbers (C1), counts, and source tags.
 */
export function MonoBadge({
  label,
  variant = 'surface',
  mutedText = false,
  style,
}: MonoBadgeProps) {
  const isOverlay = variant === 'overlay';
  return (
    <View
      style={[
        styles.base,
        isOverlay ? styles.overlay : styles.surface,
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.text,
          isOverlay ? styles.overlayText : styles.surfaceText,
          mutedText && styles.mutedText,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: DarkroomRadii.pill,
    borderWidth: 1,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  surface: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 8,
  },
  overlay: {
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 7,
  },
  text: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoSemiBold,
    fontVariant: ['tabular-nums'],
  },
  surfaceText: {
    fontSize: 10,
  },
  overlayText: {
    fontSize: 9,
  },
  mutedText: {
    color: DarkroomColors.mutedLight,
  },
});
