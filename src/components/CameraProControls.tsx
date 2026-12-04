import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import {
  CameraProStops,
  isFullManual,
  PRO_CONTROL_TAB_META,
  ProControlTab,
  type CameraExposureTelemetry,
  type CameraHardwareInfo,
  type ProExposureSettings,
} from '@nc41-engine';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { triggerConfirmHaptic, triggerDetentTick } from '@/utils/haptics';
import { SteppedRulerTrack } from './SteppedRulerSlider';

export interface CameraProControlsPanelProps {
  activeTab: ProControlTab;
  onTabSelect: (tab: ProControlTab) => void;
  settings: ProExposureSettings;
  onSettingsChange: (updated: ProExposureSettings) => void;
  telemetry: CameraExposureTelemetry;
  hardwareInfo: CameraHardwareInfo | null;
}

export function CameraProControlsPanel({
  activeTab,
  onTabSelect,
  settings,
  onSettingsChange,
  telemetry,
  hardwareInfo,
}: CameraProControlsPanelProps) {
  const isoSteps = hardwareInfo?.isoSteps ?? [];
  const shutterSteps = hardwareInfo?.shutterSteps ?? [];
  const apertures = hardwareInfo?.availableApertures ?? [];
  const supportsManualSensor = hardwareInfo?.supportsManualSensor ?? false;

  const canAdjustIso = supportsManualSensor && isoSteps.length >= 2;
  const canAdjustShutter = supportsManualSensor && shutterSteps.length >= 2;
  const canAdjustAperture = apertures.length > 1;

  const currentIso = settings.manualIso ?? telemetry.iso;
  const currentShutterNs = settings.manualShutterNs ?? telemetry.shutterNs;
  const currentAperture =
    settings.manualAperture ?? apertures[0] ?? telemetry.aperture;

  const fullManual = isFullManual(settings);

  const isCurrentTabAuto = useMemo(() => {
    switch (activeTab) {
      case ProControlTab.EV:
        return !fullManual && Math.abs(settings.exposureEv) < 0.05;
      case ProControlTab.ISO:
        return settings.manualIso === null;
      case ProControlTab.SS:
        return settings.manualShutterNs === null;
      case ProControlTab.APERTURE:
        return settings.manualAperture === null;
    }
  }, [activeTab, fullManual, settings]);

  const headerReadout = useMemo(() => {
    switch (activeTab) {
      case ProControlTab.EV:
        return `${CameraProStops.formatEv(fullManual ? telemetry.meteredEvDiff : settings.exposureEv)} EV`;
      case ProControlTab.ISO:
        return `${currentIso}`;
      case ProControlTab.SS:
        return CameraProStops.formatShutter(currentShutterNs);
      case ProControlTab.APERTURE:
        return CameraProStops.formatAperture(currentAperture);
    }
  }, [
    activeTab,
    currentAperture,
    currentIso,
    currentShutterNs,
    fullManual,
    settings.exposureEv,
    telemetry.meteredEvDiff,
  ]);

  const resetActiveTab = () => {
    triggerConfirmHaptic();
    switch (activeTab) {
      case ProControlTab.EV:
        if (fullManual) {
          onSettingsChange({
            ...settings,
            exposureEv: 0,
            manualIso: null,
            manualShutterNs: null,
          });
        } else {
          onSettingsChange({ ...settings, exposureEv: 0 });
        }
        break;
      case ProControlTab.ISO:
        onSettingsChange({ ...settings, manualIso: null });
        break;
      case ProControlTab.SS:
        onSettingsChange({ ...settings, manualShutterNs: null });
        break;
      case ProControlTab.APERTURE:
        onSettingsChange({ ...settings, manualAperture: null });
        break;
    }
  };

  const readoutDoubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((_e, success) => {
          'worklet';
          if (success) {
            runOnJS(resetActiveTab)();
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeTab, settings, fullManual]
  );

  const minEv = Math.min(Math.max(hardwareInfo?.minEv ?? -2, -3), -1);
  const maxEv = Math.min(Math.max(hardwareInfo?.maxEv ?? 2, 1), 3);
  const displayEv = Math.min(
    Math.max(fullManual ? telemetry.meteredEvDiff : settings.exposureEv, minEv),
    maxEv
  );

  const showAutoBtn =
    activeTab !== ProControlTab.APERTURE || canAdjustAperture;

  return (
    <View style={styles.panel}>
      {/* 1. Top Row: Parameter Label + AUTO Pill | Readout */}
      <View style={styles.topRow}>
        <View style={styles.topLeft}>
          <Text style={styles.paramLabel}>
            {PRO_CONTROL_TAB_META[activeTab].shortLabel}
          </Text>

          {showAutoBtn ? (
            <Pressable
              onPress={() => {
                triggerDetentTick();
                resetActiveTab();
              }}
              style={[
                styles.autoPill,
                isCurrentTabAuto ? styles.autoPillActive : styles.autoPillIdle,
              ]}
            >
              <Text
                style={[
                  styles.autoText,
                  isCurrentTabAuto
                    ? styles.autoTextActive
                    : styles.autoTextIdle,
                ]}
              >
                AUTO
              </Text>
            </Pressable>
          ) : null}
        </View>

        <GestureDetector gesture={readoutDoubleTap}>
          <View>
            <Text style={styles.readoutText}>{headerReadout}</Text>
          </View>
        </GestureDetector>
      </View>

      {/* 2. Stepped Ruler Track */}
      {activeTab === ProControlTab.EV ? (
        <View style={{ opacity: fullManual ? 0.55 : 1 }}>
          <SteppedRulerTrack
            value={displayEv}
            min={minEv}
            max={maxEv}
            step={1 / 3}
            zeroValue={0}
            disabled={fullManual}
            onValueChange={(newEv) => {
              if (!fullManual) {
                onSettingsChange({ ...settings, exposureEv: newEv });
              }
            }}
          />
        </View>
      ) : activeTab === ProControlTab.ISO ? (
        canAdjustIso ? (
          <SteppedRulerTrack
            value={CameraProStops.nearestIsoIndex(isoSteps, currentIso)}
            min={0}
            max={isoSteps.length - 1}
            step={1}
            zeroValue={CameraProStops.nearestIsoIndex(isoSteps, 100)}
            tickStride={isoSteps.length > 16 ? 2 : 1}
            onValueChange={(idxFloat) => {
              const idx = Math.min(
                Math.max(Math.round(idxFloat), 0),
                isoSteps.length - 1
              );
              onSettingsChange({ ...settings, manualIso: isoSteps[idx] });
            }}
          />
        ) : (
          <View style={styles.fixedBox}>
            <Text style={styles.fixedText}>AUTO ONLY</Text>
          </View>
        )
      ) : activeTab === ProControlTab.SS ? (
        canAdjustShutter ? (
          <SteppedRulerTrack
            value={CameraProStops.nearestShutterIndex(
              shutterSteps,
              currentShutterNs
            )}
            min={0}
            max={shutterSteps.length - 1}
            step={1}
            zeroValue={CameraProStops.nearestShutterIndex(
              shutterSteps,
              16_666_667
            )}
            tickStride={shutterSteps.length > 16 ? 2 : 1}
            onValueChange={(idxFloat) => {
              const idx = Math.min(
                Math.max(Math.round(idxFloat), 0),
                shutterSteps.length - 1
              );
              onSettingsChange({
                ...settings,
                manualShutterNs: shutterSteps[idx],
              });
            }}
          />
        ) : (
          <View style={styles.fixedBox}>
            <Text style={styles.fixedText}>AUTO ONLY</Text>
          </View>
        )
      ) : canAdjustAperture ? (
        <SteppedRulerTrack
          value={Math.max(
            0,
            apertures.findIndex((f) => Math.abs(f - currentAperture) < 0.05)
          )}
          min={0}
          max={apertures.length - 1}
          step={1}
          zeroValue={0}
          onValueChange={(idxFloat) => {
            const idx = Math.min(
              Math.max(Math.round(idxFloat), 0),
              apertures.length - 1
            );
            onSettingsChange({ ...settings, manualAperture: apertures[idx] });
          }}
        />
      ) : (
        <View style={styles.fixedBox}>
          <Text style={styles.fixedText}>
            FIXED {CameraProStops.formatAperture(currentAperture)}
          </Text>
        </View>
      )}

      {/* 3. Bottom Selector Tabs: EV · ISO · SS · F */}
      <View style={styles.divider} />

      <View style={styles.tabsRow}>
        <ProTabItem
          label="EV"
          valueText={CameraProStops.formatEv(
            fullManual ? telemetry.meteredEvDiff : settings.exposureEv
          )}
          selected={activeTab === ProControlTab.EV}
          isManualOverride={!fullManual && Math.abs(settings.exposureEv) >= 0.05}
          enabled
          onPress={() => onTabSelect(ProControlTab.EV)}
        />
        <ProTabItem
          label="ISO"
          valueText={`${currentIso}`}
          selected={activeTab === ProControlTab.ISO}
          isManualOverride={settings.manualIso !== null}
          enabled={canAdjustIso}
          onPress={() => onTabSelect(ProControlTab.ISO)}
        />
        <ProTabItem
          label="SS"
          valueText={CameraProStops.formatShutter(currentShutterNs)}
          selected={activeTab === ProControlTab.SS}
          isManualOverride={settings.manualShutterNs !== null}
          enabled={canAdjustShutter}
          onPress={() => onTabSelect(ProControlTab.SS)}
        />
        <ProTabItem
          label="F"
          valueText={CameraProStops.formatAperture(currentAperture)}
          selected={activeTab === ProControlTab.APERTURE}
          isManualOverride={settings.manualAperture !== null}
          enabled={canAdjustAperture}
          onPress={() => onTabSelect(ProControlTab.APERTURE)}
        />
      </View>
    </View>
  );
}

function ProTabItem({
  label,
  valueText,
  selected,
  isManualOverride,
  enabled,
  onPress,
}: {
  label: string;
  valueText: string;
  selected: boolean;
  isManualOverride: boolean;
  enabled: boolean;
  onPress: () => void;
}) {
  const opacity = selected
    ? 1
    : !enabled
      ? 0.45
      : isManualOverride
        ? 1
        : 0.72;

  return (
    <Pressable
      disabled={!enabled}
      onPress={() => {
        triggerDetentTick();
        onPress();
      }}
      style={[
        styles.tabItem,
        {
          backgroundColor: selected ? DarkroomColors.pureWhite : 'transparent',
          opacity,
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.tabLabel,
          {
            color: selected
              ? DarkroomColors.pureBlack
              : DarkroomColors.pureWhite,
            fontFamily:
              selected || isManualOverride
                ? DarkroomFonts.uiSemiBold
                : DarkroomFonts.uiMedium,
          },
        ]}
      >
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.tabValue,
          {
            color: selected
              ? DarkroomColors.pureBlack
              : DarkroomColors.pureWhite,
            fontFamily:
              selected || isManualOverride
                ? DarkroomFonts.monoSemiBold
                : DarkroomFonts.mono,
          },
        ]}
      >
        {valueText}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: {
    marginHorizontal: 16,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    padding: 12,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  paramLabel: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 12,
  },
  autoPill: {
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  autoPillActive: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  autoPillIdle: {
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
  },
  autoText: {
    fontFamily: DarkroomFonts.monoSemiBold,
    fontSize: 10,
  },
  autoTextActive: {
    color: DarkroomColors.pureBlack,
  },
  autoTextIdle: {
    color: DarkroomColors.white72,
  },
  readoutText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
  },
  fixedBox: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixedText: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontSize: 10,
  },
  divider: {
    height: 1,
    backgroundColor: DarkroomColors.outline,
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tabItem: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 1,
  },
  tabLabel: {
    fontSize: 10,
    lineHeight: 12,
  },
  tabValue: {
    fontSize: 11,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
});
