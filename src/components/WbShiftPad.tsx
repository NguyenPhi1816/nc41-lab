import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import { formatSignedInt } from '@/utils/formatters';
import { triggerConfirmHaptic } from '@/utils/haptics';
import { SteppedRulerTrack } from './SteppedRulerSlider';

export interface WbShiftPadProps {
  redShift: number;
  blueShift: number;
  onChangeRed: (nextRed: number) => void;
  onChangeBlue: (nextBlue: number) => void;
}

export function WbShiftPad({
  redShift,
  blueShift,
  onChangeRed,
  onChangeBlue,
}: WbShiftPadProps) {
  const redResetTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(triggerConfirmHaptic)();
            runOnJS(onChangeRed)(0);
          }
        }),
    [onChangeRed]
  );

  const blueResetTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(triggerConfirmHaptic)();
            runOnJS(onChangeBlue)(0);
          }
        }),
    [onChangeBlue]
  );

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>WB Shift</Text>
        <View style={styles.readouts}>
          <GestureDetector gesture={redResetTap}>
            <View>
              <Text style={styles.readoutText}>
                R {formatSignedInt(redShift)}
              </Text>
            </View>
          </GestureDetector>
          <Text style={styles.dot}>·</Text>
          <GestureDetector gesture={blueResetTap}>
            <View>
              <Text style={styles.readoutText}>
                B {formatSignedInt(blueShift)}
              </Text>
            </View>
          </GestureDetector>
        </View>
      </View>

      <View style={styles.tracksRow}>
        <View style={styles.verticalRule} />
        <View style={styles.tracksCol}>
          <View style={styles.axisRow}>
            <Text style={styles.axisLabel}>R</Text>
            <View style={styles.axisTrack}>
              <SteppedRulerTrack
                value={redShift}
                min={-9}
                max={9}
                step={1}
                zeroValue={0}
                onValueChange={(v) => onChangeRed(Math.round(v))}
              />
            </View>
          </View>

          <View style={styles.axisRow}>
            <Text style={styles.axisLabel}>B</Text>
            <View style={styles.axisTrack}>
              <SteppedRulerTrack
                value={blueShift}
                min={-9}
                max={9}
                step={1}
                zeroValue={0}
                onValueChange={(v) => onChangeBlue(Math.round(v))}
              />
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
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
  readouts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  readoutText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
  },
  dot: {
    color: DarkroomColors.muted,
    fontSize: 12,
  },
  tracksRow: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'center',
  },
  verticalRule: {
    width: 1,
    height: 64,
    backgroundColor: DarkroomColors.outline,
    marginRight: 10,
  },
  tracksCol: {
    flex: 1,
    gap: 8,
  },
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  axisLabel: {
    width: 14,
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontSize: 11,
  },
  axisTrack: {
    flex: 1,
  },
});
