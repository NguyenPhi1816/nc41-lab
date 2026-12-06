/* eslint-disable react-hooks/refs -- callbacks read latest handlers through refs on purpose so gestures stay stable while dragging */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
const PAN_ACTIVATE_X = 8;
const PAN_FAIL_Y = 10;

export interface SteppedRulerTrackProps {
  value: number;
  min: number;
  max: number;
  step: number;
  zeroValue?: number;
  tickStride?: number;
  disabled?: boolean;
  /** Called once when the user releases the thumb (or taps / double-taps). */
  onValueChange: (nextValue: number) => void;
  /**
   * Called while dragging with the live value, and with `null` when the
   * interaction ends. Use it for cheap, local feedback (e.g. a readout)
   * without touching expensive state.
   */
  onPreview?: (previewValue: number | null) => void;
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
  onPreview,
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
  const startIdxSV = useSharedValue(currentIdx);

  useEffect(() => {
    stepsCountSV.set(stepsCount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepsCount]);

  // Indices committed by this slider that the parent has not echoed back yet.
  // Echoes of our own commits must not move the thumb again.
  const pendingEmitsRef = useRef<number[]>([]);

  useEffect(() => {
    const pending = pendingEmitsRef.current;
    const pos = pending.indexOf(currentIdx);
    if (pos >= 0) {
      pending.splice(0, pos + 1);
      return;
    }
    // External change (undo/redo/reset/etc.): follow the value.
    pending.length = 0;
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

  const idxToValue = useCallback(
    (idx: number) => {
      const clampedIdx = Math.min(Math.max(idx, 0), stepsCount);
      return Math.min(Math.max(min + clampedIdx * step, min), max);
    },
    [max, min, step, stepsCount]
  );

  // Live feedback while dragging: haptic tick + preview only. The real value
  // is committed once, when the finger is released.
  const previewIndex = useCallback(
    (idx: number) => {
      if (disabled) return;
      triggerDetentTick();
      onPreview?.(idxToValue(idx));
    },
    [disabled, idxToValue, onPreview]
  );

  const commitIndex = useCallback(
    (idx: number, haptic: boolean) => {
      if (disabled) return;
      const clampedIdx = Math.min(Math.max(idx, 0), stepsCount);
      onPreview?.(null);
      if (clampedIdx === currentIdx) return;
      if (haptic) triggerDetentTick();
      pendingEmitsRef.current.push(clampedIdx);
      onValueChange(idxToValue(clampedIdx));
    },
    [currentIdx, disabled, idxToValue, onPreview, onValueChange, stepsCount]
  );

  const emitReset = useCallback(() => {
    if (disabled) return;
    triggerConfirmHaptic();
    onPreview?.(null);
    const rawZeroIdx = Math.round((zeroValue - min) / step);
    const zIdx = Math.min(Math.max(rawZeroIdx, 0), stepsCount);
    if (zIdx !== currentIdx) {
      pendingEmitsRef.current.push(zIdx);
    }
    onValueChange(zeroValue);
  }, [
    currentIdx,
    disabled,
    min,
    onPreview,
    onValueChange,
    step,
    stepsCount,
    zeroValue,
  ]);

  const previewIndexRef = useRef(previewIndex);
  const commitIndexRef = useRef(commitIndex);
  const emitResetRef = useRef(emitReset);

  useEffect(() => {
    previewIndexRef.current = previewIndex;
  }, [previewIndex]);

  useEffect(() => {
    commitIndexRef.current = commitIndex;
  }, [commitIndex]);

  useEffect(() => {
    emitResetRef.current = emitReset;
  }, [emitReset]);

  const triggerPreviewIndex = useCallback((idx: number) => {
    previewIndexRef.current(idx);
  }, []);

  const triggerCommitIndex = useCallback((idx: number, haptic: boolean) => {
    commitIndexRef.current(idx, haptic);
  }, []);

  const triggerEmitReset = useCallback(() => {
    emitResetRef.current();
  }, []);

  // Relative drag: the thumb moves by the same distance as the finger, so a
  // touch-down never makes it jump. The gesture only activates on a clear
  // horizontal movement and gives up on vertical movement, which leaves
  // vertical scrolling to the parent ScrollView.
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .activeOffsetX([-PAN_ACTIVATE_X, PAN_ACTIVATE_X])
        .failOffsetY([-PAN_FAIL_Y, PAN_FAIL_Y])
        .onBegin(() => {
          'worklet';
          startIdxSV.set(idxSV.get());
        })
        .onUpdate((e) => {
          'worklet';
          const usable = Math.max(1, trackWidthSV.get() - THUMB_PADDING * 2);
          const deltaSteps = (e.translationX / usable) * stepsCount;
          const nextIdx = Math.min(
            Math.max(Math.round(startIdxSV.get() + deltaSteps), 0),
            stepsCount
          );
          if (nextIdx !== idxSV.get()) {
            idxSV.set(nextIdx);
            runOnJS(triggerPreviewIndex)(nextIdx);
          }
        })
        .onEnd(() => {
          'worklet';
          runOnJS(triggerCommitIndex)(idxSV.get(), false);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, stepsCount, triggerPreviewIndex, triggerCommitIndex]
  );

  const zeroIdx = useMemo(() => {
    const rawIdx = Math.round((zeroValue - min) / step);
    return Math.min(Math.max(rawIdx, 0), stepsCount);
  }, [zeroValue, min, step, stepsCount]);

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!disabled)
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            idxSV.set(zeroIdx);
            runOnJS(triggerEmitReset)();
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [disabled, triggerEmitReset, zeroIdx]
  );

  // A single tap on the track intentionally does nothing, so accidental
  // touches while scrolling can never change a value.
  const composedGesture = useMemo(
    () => Gesture.Race(panGesture, doubleTapGesture),
    [panGesture, doubleTapGesture]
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
  /** Formats the live value shown in the readout while dragging. */
  formatValue?: (value: number) => string;
  /** Live value while dragging, `null` when the interaction ends. */
  onPreviewValue?: (previewValue: number | null) => void;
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
  formatValue,
  onPreviewValue,
  onValueChange,
}: SteppedSliderRowProps) {
  const [previewValue, setPreviewValue] = useState<number | null>(null);
  const handlePreview = useCallback(
    (v: number | null) => {
      setPreviewValue(v);
      onPreviewValue?.(v);
    },
    [onPreviewValue]
  );
  const readoutText =
    previewValue != null && formatValue ? formatValue(previewValue) : valueText;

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
            <Text style={styles.valueText}>{readoutText}</Text>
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
        onPreview={formatValue || onPreviewValue ? handlePreview : undefined}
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
