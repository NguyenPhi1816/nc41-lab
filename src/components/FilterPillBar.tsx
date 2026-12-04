import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { triggerDetentTick } from '@/utils/haptics';

export interface FilterPillOption<T> {
  key: T;
  label: string;
}

export interface FilterPillBarProps<T> {
  options: readonly FilterPillOption<T>[];
  selected: T;
  onSelect: (key: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Horizontal pill filter strip used for recipe stock filtering and library source filtering.
 */
export function FilterPillBar<T extends string | null>({
  options,
  selected,
  onSelect,
  scrollable = false,
  style,
}: FilterPillBarProps<T>) {
  const pills = options.map((opt) => {
    const isSelected = selected === opt.key;
    return (
      <Pressable
        key={opt.key ?? '__all__'}
        onPress={() => {
          triggerDetentTick();
          onSelect(opt.key);
        }}
        style={[
          styles.pill,
          isSelected ? styles.pillSelected : styles.pillIdle,
        ]}
      >
        <Text
          style={[
            styles.text,
            isSelected ? styles.textSelected : styles.textIdle,
          ]}
        >
          {opt.label}
        </Text>
      </Pressable>
    );
  });

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        style={[styles.scroll, style]}
      >
        {pills}
      </ScrollView>
    );
  }

  return <View style={[styles.row, style]}>{pills}</View>;
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  pill: {
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillSelected: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  pillIdle: {
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
  },
  text: {
    fontSize: 12,
  },
  textSelected: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
  },
  textIdle: {
    color: DarkroomColors.mutedLight,
    fontFamily: DarkroomFonts.uiMedium,
  },
});
