import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { triggerDetentTick } from '@/utils/haptics';

export type SegmentedCapsuleVariant = 'surface' | 'sheet' | 'overlay' | 'dark';

export interface SegmentedCapsuleProps<T> {
  options: readonly T[];
  selected: T;
  optionLabel: (option: T, isSelected: boolean) => string;
  onSelect: (option: T) => void;
  mono?: boolean;
  equalWidth?: boolean;
  allowReselect?: boolean;
  variant?: SegmentedCapsuleVariant;
  style?: StyleProp<ViewStyle>;
}

/**
 * Shared segmented pill/capsule selector used across parameter rows,
 * camera overlays (aspect/lens), and export mode toggle.
 */
export function SegmentedCapsule<T>({
  options,
  selected,
  optionLabel,
  onSelect,
  mono = false,
  equalWidth = false,
  allowReselect = false,
  variant = 'surface',
  style,
}: SegmentedCapsuleProps<T>) {
  const isDark = variant === 'dark';
  const isOverlay = variant === 'overlay';

  return (
    <View
      style={[
        styles.container,
        variant === 'surface' && styles.containerSurface,
        variant === 'sheet' && styles.containerSheet,
        variant === 'overlay' && styles.containerOverlay,
        variant === 'dark' && styles.containerDark,
        equalWidth && styles.containerFullWidth,
        style,
      ]}
    >
      {options.map((option, index) => {
        const isSelected = option === selected;
        return (
          <Pressable
            key={index}
            onPress={() => {
              if (allowReselect || !isSelected) {
                triggerDetentTick();
                onSelect(option);
              }
            }}
            style={[
              styles.option,
              equalWidth && styles.optionFlex,
              isDark
                ? styles.optionDark
                : isOverlay
                  ? styles.optionOverlay
                  : styles.optionPill,
              isSelected && styles.optionSelected,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                isDark ? styles.textDark : styles.textDefault,
                {
                  color: isSelected
                    ? DarkroomColors.pureBlack
                    : isDark
                      ? DarkroomColors.muted
                      : DarkroomColors.white70,
                  fontFamily: mono
                    ? isSelected
                      ? DarkroomFonts.monoSemiBold
                      : DarkroomFonts.monoMedium
                    : isSelected
                      ? DarkroomFonts.uiSemiBold
                      : DarkroomFonts.uiMedium,
                  fontVariant: mono ? ['tabular-nums'] : undefined,
                },
              ]}
            >
              {optionLabel(option, isSelected)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  containerFullWidth: {
    alignSelf: 'stretch',
  },
  containerSurface: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderColor: DarkroomColors.outline,
    borderRadius: DarkroomRadii.pill,
  },
  containerSheet: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderColor: DarkroomColors.outlineSheet,
    borderRadius: DarkroomRadii.pill,
  },
  containerOverlay: {
    backgroundColor: DarkroomColors.black75,
    borderColor: 'rgba(38, 38, 38, 0.85)',
    borderRadius: DarkroomRadii.pill,
  },
  containerDark: {
    backgroundColor: DarkroomColors.pureBlack,
    borderColor: DarkroomColors.outline,
    borderRadius: 10,
  },
  option: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionFlex: {
    flex: 1,
  },
  optionPill: {
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  optionOverlay: {
    minWidth: 32,
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  optionDark: {
    borderRadius: 7,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  optionSelected: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  textDefault: {
    fontSize: 11,
  },
  textDark: {
    fontSize: 12,
  },
});
