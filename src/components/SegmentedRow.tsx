import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import { SegmentedCapsule } from './SegmentedCapsule';

export interface SegmentedRowProps<T> {
  label: string;
  options: readonly T[];
  selected: T;
  optionLabel: (option: T) => string;
  monoOptions?: boolean;
  onSelect: (option: T) => void;
}

export function SegmentedRow<T>({
  label,
  options,
  selected,
  optionLabel,
  monoOptions = false,
  onSelect,
}: SegmentedRowProps<T>) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <SegmentedCapsule
        options={options}
        selected={selected}
        optionLabel={optionLabel}
        mono={monoOptions}
        onSelect={onSelect}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
});
