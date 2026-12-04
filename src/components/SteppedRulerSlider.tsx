import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import { triggerConfirmHaptic, triggerDetentTick } from '@/utils/haptics';

const THUMB_PADDING = 7;
const THUMB_RADIUS = 6;
const TRACK_HEIGHT = 28;

export interface SteppedRulerTrackProps {
  value: number;
  min: number;
  max: number;
  step: number;
  zeroValue?: number;
  tickStride?: number;
  disabled?: boolean;
  onValueChange: (nextValue: number) => void;
}

export function SteppedRulerTrack({
  value,
  min,
  max,
  step,
  zeroValue = 0,
  tickStride = 1,
  disabled = false,
  onValueChange,
}: SteppedRulerTrackProps) {
  const stepsCount = useMemo(
    () => Math.max(1, Math.round((max - min) / step)),
    [min, max, step]
  );

  const [trackWidth, setTrackWidth] = useState(200);
  const trackWidthSV = useSharedValue(200);
  const stepsCountSV = useSharedValue(stepsCount);
  const currentIdx = useMemo(() => {
    const rawIdx = Math.round((value - min) / step);
    return Math.min(Math.max(rawIdx, 0), stepsCount);
  }, [value, min, step, stepsCount]);

  const idxSV = useSharedValue(currentIdx);

  useEffect(() => {
    stepsCountSV.set(stepsCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepsCount]);

  useEffect(() => {
    idxSV.set(currentIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIdx]);

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = Math.max(1, e.nativeEvent.layout.width);
      setTrackWidth(w);
      trackWidthSV.set(w);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const emitIndexChange = useCallback(
    (idx: number) => {
      if (disabled) return;
      const clampedIdx = Math.min(Math.max(idx, 0), stepsCount);
      const snapped = Math.min(Math.max(min + clampedIdx * step, min), max);
      triggerDetentTick();
      onValueChange(snapped);
    },
    [disabled, max, min, onValueChange, step, stepsCount]
  );

  const emitReset = useCallback(() => {
    if (disabled) return;
    triggerConfirmHaptic();
    onValueChange(zeroValue);
  }, [disabled, onValueChange, zeroValue]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .minDistance(2)
        .onBegin((e) => {
          'worklet';
          const usable = Math.max(1, trackWidthSV.get() - THUMB_PADDING * 2);
          const ratio = Math.min(
            Math.max((e.x - THUMB_PADDING) / usable, 0),
            1
          );
          const nextIdx = Math.min(
            Math.max(Math.round(ratio * stepsCount), 0),
            stepsCount
          );
          if (nextIdx !== idxSV.get()) {
            idxSV.set(nextIdx);
            runOnJS(emitIndexChange)(nextIdx);
          }
        })
        .onUpdate((e) => {
          'worklet';
          const usable = Math.max(1, trackWidthSV.get() - THUMB_PADDING * 2);
          const ratio = Math.min(
            Math.max((e.x - THUMB_PADDING) / usable, 0),
            1
          );
          const nextIdx = Math.min(
            Math.max(Math.round(ratio * stepsCount), 0),
            stepsCount
          );
          if (nextIdx !== idxSV.get()) {
            idxSV.set(nextIdx);
            runOnJS(emitIndexChange)(nextIdx);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, emitIndexChange, stepsCount]
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!disabled)
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(emitReset)();
          }
        }),
    [disabled, emitReset]
  );

  const singleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!disabled)
        .numberOfTaps(1)
        .onEnd((e, success) => {
          'worklet';
          if (!success) return;
          const usable = Math.max(1, trackWidthSV.get() - THUMB_PADDING * 2);
          const ratio = Math.min(
            Math.max((e.x - THUMB_PADDING) / usable, 0),
            1
          );
          const nextIdx = Math.min(
            Math.max(Math.round(ratio * stepsCount), 0),
            stepsCount
          );
          if (nextIdx !== idxSV.get()) {
            idxSV.set(nextIdx);
            runOnJS(emitIndexChange)(nextIdx);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, emitIndexChange, stepsCount]
  );

  const composedGesture = useMemo(
    () =>
      Gesture.Race(
        panGesture,
        Gesture.Exclusive(doubleTapGesture, singleTapGesture)
      ),
    [panGesture, doubleTapGesture, singleTapGesture]
  );

  const ticks = useMemo(() => {
    const safeStride = Math.max(1, tickStride);
    const usableW = Math.max(1, trackWidth - THUMB_PADDING * 2);
    const list: { left: number; isZero: boolean }[] = [];
    for (let i = 0; i <= stepsCount; i++) {
      const tickVal = min + i * step;
      const isZero = Math.abs(tickVal - zeroValue) < step * 0.25;
      if (!isZero && i % safeStride !== 0 && i !== stepsCount) continue;
      const x = THUMB_PADDING + (i / stepsCount) * usableW;
      list.push({ left: x, isZero });
    }
    return list;
  }, [min, step, stepsCount, tickStride, trackWidth, zeroValue]);

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    const usable = Math.max(1, trackWidthSV.get() - THUMB_PADDING * 2);
    const totalSteps = Math.max(1, stepsCountSV.get());
    const thumbX = THUMB_PADDING + (idxSV.get() / totalSteps) * usable;
    return {
      transform: [{ translateX: thumbX - (THUMB_RADIUS + 1) }],
    };
  });

  return (
    <GestureDetector gesture={composedGesture}>
      <View style={styles.trackContainer} onLayout={handleLayout}>
        <View style={styles.hairline} />
        {ticks.map((tick, index) => (
          <View
            key={index}
            pointerEvents="none"
            style={[
              styles.tick,
              {
                left: tick.left - 0.5,
                height: tick.isZero ? 16 : 8,
                top: (TRACK_HEIGHT - (tick.isZero ? 16 : 8)) / 2,
                backgroundColor: tick.isZero
                  ? DarkroomColors.pureWhite
                  : 'rgba(122, 122, 122, 0.6)',
              },
            ]}
          />
        ))}
        <Animated.View
          pointerEvents="none"
          style={[styles.thumbHalo, thumbAnimatedStyle]}
        >
          <View style={styles.thumbCore} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export interface SteppedSliderRowProps {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  zeroValue?: number;
  tickStride?: number;
  disabled?: boolean;
  onValueChange: (nextValue: number) => void;
}

export function SteppedSliderRow({
  label,
  valueText,
  value,
  min,
  max,
  step,
  zeroValue = 0,
  tickStride = 1,
  disabled = false,
  onValueChange,
}: SteppedSliderRowProps) {
  const handleDoubleReset = useCallback(() => {
    if (disabled) return;
    triggerConfirmHaptic();
    onValueChange(zeroValue);
  }, [disabled, onValueChange, zeroValue]);

  const readoutDoubleTap = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!disabled)
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(handleDoubleReset)();
          }
        }),
    [disabled, handleDoubleReset]
  );

  return (
    <View style={styles.rowWrapper}>
      <View style={styles.labelRow}>
        <Text style={styles.labelText}>{label}</Text>
        <GestureDetector gesture={readoutDoubleTap}>
          <View style={styles.readoutHit}>
            <Text style={styles.valueText}>{valueText}</Text>
          </View>
        </GestureDetector>
      </View>

      <SteppedRulerTrack
        value={value}
        min={min}
        max={max}
        step={step}
        zeroValue={zeroValue}
        tickStride={tickStride}
        disabled={disabled}
        onValueChange={onValueChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rowWrapper: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  labelText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
  readoutHit: {
    paddingVertical: 2,
    paddingLeft: 8,
  },
  valueText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
  },
  trackContainer: {
    width: '100%',
    height: TRACK_HEIGHT,
    justifyContent: 'center',
    position: 'relative',
  },
  hairline: {
    position: 'absolute',
    left: THUMB_PADDING,
    right: THUMB_PADDING,
    height: 1,
    top: (TRACK_HEIGHT - 1) / 2,
    backgroundColor: DarkroomColors.outline,
  },
  tick: {
    position: 'absolute',
    width: 1,
  },
  thumbHalo: {
    position: 'absolute',
    top: (TRACK_HEIGHT - (THUMB_RADIUS + 1) * 2) / 2,
    left: 0,
    width: (THUMB_RADIUS + 1) * 2,
    height: (THUMB_RADIUS + 1) * 2,
    borderRadius: THUMB_RADIUS + 1,
    backgroundColor: DarkroomColors.pureBlack,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCore: {
    width: THUMB_RADIUS * 2,
    height: THUMB_RADIUS * 2,
    borderRadius: THUMB_RADIUS,
    backgroundColor: DarkroomColors.pureWhite,
  },
});
