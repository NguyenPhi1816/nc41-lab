import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import { SegmentedCapsule } from './SegmentedCapsule';

export interface StackedSegmentedRowProps<T> {
  label: string;
  valueText: string;
  options: readonly T[];
  selected: T;
  optionLabel: (option: T) => string;
  onSelect: (option: T) => void;
}

export function StackedSegmentedRow<T>({
  label,
  valueText,
  options,
  selected,
  optionLabel,
  onSelect,
}: StackedSegmentedRowProps<T>) {
  return (
    <View style={styles.wrapper}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.valueText}>{valueText}</Text>
      </View>

      <SegmentedCapsule
        options={options}
        selected={selected}
        optionLabel={optionLabel}
        equalWidth
        onSelect={onSelect}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
  valueText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
  },
});
