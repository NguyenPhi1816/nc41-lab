import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  DYNAMIC_RANGE_META,
  DYNAMIC_RANGE_MODES,
  EFFECT_STRENGTH_META,
  EFFECT_STRENGTH_OPTIONS,
  type FilmParams,
  GRAIN_MODE_META,
  GRAIN_MODE_OPTIONS,
  GRAIN_SIZE_META,
  GRAIN_SIZE_OPTIONS,
  GrainMode,
  WHITE_BALANCE_META,
  WHITE_BALANCE_MODES,
  WhiteBalanceMode,
} from '@nc41-engine';
import { DarkroomColors, DarkroomFonts } from '@/theme/darkroom';
import { formatEv, formatHalfStep, formatSignedInt } from '@/utils/formatters';
import { MonochromeSwitch } from './MonochromeSwitch';
import { SegmentedRow } from './SegmentedRow';
import { StackedSegmentedRow } from './StackedSegmentedRow';
import { SteppedSliderRow } from './SteppedRulerSlider';
import { WbShiftPad } from './WbShiftPad';

export type EditableFilmParams = Pick<
  FilmParams,
  | 'exposureEv'
  | 'dynamicRange'
  | 'highlightTone'
  | 'shadowTone'
  | 'color'
  | 'colorChromeEffect'
  | 'colorChromeBlue'
  | 'wbMode'
  | 'wbKelvin'
  | 'wbShiftRed'
  | 'wbShiftBlue'
  | 'clarity'
  | 'sharpness'
  | 'noiseReduction'
  | 'grain'
  | 'grainSize'
>;

export interface FilmParamsControlsProps {
  params: EditableFilmParams;
  onChange: (patch: Partial<EditableFilmParams>) => void;
  /** Live patch while a slider is being dragged (before it is committed). */
  onPreview?: (patch: Partial<EditableFilmParams>) => void;
  exposureMode?: 'top' | 'optional-bottom' | 'none';
  showDynamicRange?: boolean;
  includeExposure?: boolean;
  onIncludeExposureChange?: (include: boolean) => void;
}

function IndentedSubControl({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.indentedRow}>
      <View style={styles.indentRule} />
      <View style={styles.indentBody}>{children}</View>
    </View>
  );
}

/**
 * Shared X-Processor 5 film simulation parameter controls used by both
 * EditorScreen and RecipeEditorScreen.
 */
export function FilmParamsControls({
  params,
  onChange,
  onPreview,
  exposureMode = 'none',
  showDynamicRange = true,
  includeExposure = false,
  onIncludeExposureChange,
}: FilmParamsControlsProps) {
  const wbReadout =
    params.wbMode === WhiteBalanceMode.KELVIN
      ? `${params.wbKelvin}K`
      : WHITE_BALANCE_META[params.wbMode].fullLabel;

  const exposureSlider = (
    <SteppedSliderRow
      label="Exposure"
      valueText={formatEv(params.exposureEv)}
      formatValue={formatEv}
      value={params.exposureEv}
      min={-3}
      max={3}
      step={1 / 3}
      zeroValue={0}
      onValueChange={(v) => onChange({ exposureEv: v })}
      onPreviewValue={(v) => v != null && onPreview?.({ exposureEv: v })}
    />
  );

  return (
    <View style={styles.list}>
      {exposureMode === 'top' ? exposureSlider : null}

      {showDynamicRange ? (
        <SegmentedRow
          label="Dynamic Range"
          options={DYNAMIC_RANGE_MODES}
          selected={params.dynamicRange}
          optionLabel={(d) => DYNAMIC_RANGE_META[d].label}
          monoOptions
          onSelect={(d) => onChange({ dynamicRange: d })}
        />
      ) : null}

      <SteppedSliderRow
        label="Highlight"
        valueText={formatHalfStep(params.highlightTone)}
        formatValue={(v) => formatHalfStep(Math.round(v * 2) / 2)}
        value={params.highlightTone}
        min={-2}
        max={4}
        step={0.5}
        zeroValue={0}
        onValueChange={(v) =>
          onChange({ highlightTone: Math.round(v * 2) / 2 })
        }
        onPreviewValue={(v) =>
          v != null && onPreview?.({ highlightTone: Math.round(v * 2) / 2 })
        }
      />

      <SteppedSliderRow
        label="Shadow"
        valueText={formatHalfStep(params.shadowTone)}
        formatValue={(v) => formatHalfStep(Math.round(v * 2) / 2)}
        value={params.shadowTone}
        min={-2}
        max={4}
        step={0.5}
        zeroValue={0}
        onValueChange={(v) => onChange({ shadowTone: Math.round(v * 2) / 2 })}
        onPreviewValue={(v) =>
          v != null && onPreview?.({ shadowTone: Math.round(v * 2) / 2 })
        }
      />

      <SteppedSliderRow
        label="Color"
        valueText={formatSignedInt(Math.round(params.color))}
        formatValue={(v) => formatSignedInt(Math.round(v))}
        value={params.color}
        min={-4}
        max={4}
        step={1}
        zeroValue={0}
        onValueChange={(v) => onChange({ color: Math.round(v) })}
        onPreviewValue={(v) =>
          v != null && onPreview?.({ color: Math.round(v) })
        }
      />

      <SegmentedRow
        label="Color Chrome"
        options={EFFECT_STRENGTH_OPTIONS}
        selected={params.colorChromeEffect}
        optionLabel={(e) => EFFECT_STRENGTH_META[e].label}
        onSelect={(e) => onChange({ colorChromeEffect: e })}
      />

      <SegmentedRow
        label="Color Chrome Blue"
        options={EFFECT_STRENGTH_OPTIONS}
        selected={params.colorChromeBlue}
        optionLabel={(e) => EFFECT_STRENGTH_META[e].label}
        onSelect={(e) => onChange({ colorChromeBlue: e })}
      />

      <View style={styles.subGroup}>
        <StackedSegmentedRow
          label="White Balance"
          valueText={wbReadout}
          options={WHITE_BALANCE_MODES}
          selected={params.wbMode}
          optionLabel={(w) => WHITE_BALANCE_META[w].shortLabel}
          onSelect={(w) => onChange({ wbMode: w })}
        />
        {params.wbMode === WhiteBalanceMode.KELVIN ? (
          <IndentedSubControl>
            <SteppedSliderRow
              label="Color Temp"
              valueText={`${params.wbKelvin}K`}
              formatValue={(v) => `${Math.round(v)}K`}
              value={params.wbKelvin}
              min={2500}
              max={10000}
              step={100}
              zeroValue={5500}
              tickStride={5}
              onValueChange={(v) =>
                onChange({
                  wbKelvin: Math.min(
                    Math.max(Math.round(v / 100) * 100, 2500),
                    10000
                  ),
                })
              }
              onPreviewValue={(v) =>
                v != null &&
                onPreview?.({
                  wbKelvin: Math.min(
                    Math.max(Math.round(v / 100) * 100, 2500),
                    10000
                  ),
                })
              }
            />
          </IndentedSubControl>
        ) : null}
      </View>

      <WbShiftPad
        redShift={params.wbShiftRed}
        blueShift={params.wbShiftBlue}
        onChangeRed={(r) => onChange({ wbShiftRed: r })}
        onChangeBlue={(b) => onChange({ wbShiftBlue: b })}
        onPreviewRed={(r) => onPreview?.({ wbShiftRed: r })}
        onPreviewBlue={(b) => onPreview?.({ wbShiftBlue: b })}
      />

      <SteppedSliderRow
        label="Clarity"
        valueText={formatSignedInt(Math.round(params.clarity))}
        formatValue={(v) => formatSignedInt(Math.round(v))}
        value={params.clarity}
        min={-5}
        max={5}
        step={1}
        zeroValue={0}
        onValueChange={(v) => onChange({ clarity: Math.round(v) })}
        onPreviewValue={(v) =>
          v != null && onPreview?.({ clarity: Math.round(v) })
        }
      />

      <SteppedSliderRow
        label="Sharpness"
        valueText={formatSignedInt(Math.round(params.sharpness))}
        formatValue={(v) => formatSignedInt(Math.round(v))}
        value={params.sharpness}
        min={-4}
        max={4}
        step={1}
        zeroValue={0}
        onValueChange={(v) => onChange({ sharpness: Math.round(v) })}
        onPreviewValue={(v) =>
          v != null && onPreview?.({ sharpness: Math.round(v) })
        }
      />

      <SteppedSliderRow
        label="Noise Reduction"
        valueText={formatSignedInt(Math.round(params.noiseReduction))}
        formatValue={(v) => formatSignedInt(Math.round(v))}
        value={params.noiseReduction}
        min={-4}
        max={4}
        step={1}
        zeroValue={0}
        onValueChange={(v) => onChange({ noiseReduction: Math.round(v) })}
        onPreviewValue={(v) =>
          v != null && onPreview?.({ noiseReduction: Math.round(v) })
        }
      />

      <View style={styles.subGroup}>
        <SegmentedRow
          label="Grain"
          options={GRAIN_MODE_OPTIONS}
          selected={params.grain}
          optionLabel={(g) => GRAIN_MODE_META[g].label}
          onSelect={(g) => onChange({ grain: g })}
        />
        {params.grain !== GrainMode.OFF ? (
          <IndentedSubControl>
            <SegmentedRow
              label="Grain Size"
              options={GRAIN_SIZE_OPTIONS}
              selected={params.grainSize}
              optionLabel={(s) => GRAIN_SIZE_META[s].label}
              onSelect={(s) => onChange({ grainSize: s })}
            />
          </IndentedSubControl>
        ) : null}
      </View>

      {exposureMode === 'optional-bottom' ? (
        <>
          <View style={styles.divider} />
          <View style={styles.subGroup}>
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Include Exposure</Text>
              <MonochromeSwitch
                checked={includeExposure}
                onCheckedChange={(checked) =>
                  onIncludeExposureChange?.(checked)
                }
              />
            </View>
            {includeExposure ? (
              <IndentedSubControl>{exposureSlider}</IndentedSubControl>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: 20,
  },
  subGroup: {
    gap: 10,
  },
  indentedRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  indentRule: {
    width: 1,
    backgroundColor: DarkroomColors.outline,
  },
  indentBody: {
    flex: 1,
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(38, 38, 38, 0.7)',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchLabel: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 13,
  },
});
