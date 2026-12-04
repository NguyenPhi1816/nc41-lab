import * as MediaLibrary from 'expo-media-library';
import { router, useIsFocused } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  type LayoutChangeEvent,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import {
  CAMERA_ASPECT_RATIO_META,
  CAMERA_ASPECT_RATIOS,
  CameraAspectRatio,
  DEFAULT_CAMERA_EXPOSURE_TELEMETRY,
  DEFAULT_PRO_EXPOSURE_SETTINGS,
  FILM_STOCK_META,
  FilmStockId,
  formatLensLabel,
  hasNonDefaultProSetting,
  Nc41CameraView,
  Nc41EngineNative as Nc41EngineModule,
  ProControlTab,
  type CameraExposureTelemetry,
  type CameraHardwareInfo,
  type ProExposureSettings,
} from '@nc41-engine';
import { CameraProControlsPanel } from '@/components/CameraProControls';
import {
  DarkroomHeader,
  HeaderIconButton,
} from '@/components/DarkroomHeader';
import {
  CameraOutlineIcon,
  CloseIcon,
  ExposurePlusMinusIcon,
  FlashIcon,
  GridRuleOfThirdsIcon,
} from '@/components/DarkroomIcons';
import { FilmStockIcon } from '@/components/FilmStockIcon';
import { SegmentedCapsule } from '@/components/SegmentedCapsule';
import type { CustomRecipe } from '@/storage/darkroomStorage';
import { useDarkroomStore } from '@/store/useDarkroomStore';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { toImageUri } from '@/utils/formatters';
import { triggerConfirmHaptic, triggerDetentTick } from '@/utils/haptics';

export default function CameraScreen() {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();

  const recipes = useDarkroomStore((s) => s.recipes);
  const officialLuts = useDarkroomStore((s) => s.officialLuts);
  const developQueueState = useDarkroomStore((s) => s.developQueueState);
  const recentEdits = useDarkroomStore((s) => s.recentEdits);
  const setViewerTarget = useDarkroomStore((s) => s.setViewerTarget);
  const showToast = useDarkroomStore((s) => s.showToast);

  const effectiveRecipes = useMemo<CustomRecipe[]>(() => {
    if (recipes.length > 0) return recipes;
    return [
      {
        id: 'fallback-classic-neg',
        name: 'Classic Neg.',
        filmStock: FilmStockId.CLASSIC_NEG,
        includeExposure: false,
        exposureEv: 0,
        dynamicRange: 'DR100' as CustomRecipe['dynamicRange'],
        highlightTone: 0,
        shadowTone: 0,
        color: 0,
        colorChromeEffect: 'OFF' as CustomRecipe['colorChromeEffect'],
        colorChromeBlue: 'OFF' as CustomRecipe['colorChromeBlue'],
        wbMode: 'AUTO' as CustomRecipe['wbMode'],
        wbKelvin: 5500,
        wbShiftRed: 0,
        wbShiftBlue: 0,
        clarity: 0,
        sharpness: 0,
        noiseReduction: 0,
        grain: 'OFF' as CustomRecipe['grain'],
        grainSize: 'SMALL' as CustomRecipe['grainSize'],
        createdAt: 0,
      },
    ];
  }, [recipes]);

  const [selectedRecipeId, setSelectedRecipeId] = useState(
    effectiveRecipes[0].id
  );
  const selectedRecipe = useMemo(
    () =>
      effectiveRecipes.find((r) => r.id === selectedRecipeId) ??
      effectiveRecipes[0],
    [effectiveRecipes, selectedRecipeId]
  );

  const [selectedAspect, setSelectedAspect] = useState<CameraAspectRatio>(
    CameraAspectRatio.RATIO_3_4
  );
  const [showAspectSelector, setShowAspectSelector] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [flashEnabled, setFlashEnabled] = useState(false);
  const [bypassFilter, setBypassFilter] = useState(false);
  const [showExposurePanel, setShowExposurePanel] = useState(false);
  const [activeProTab, setActiveProTab] = useState<ProControlTab>(
    ProControlTab.EV
  );
  const [proSettings, setProSettings] = useState<ProExposureSettings>(
    DEFAULT_PRO_EXPOSURE_SETTINGS
  );
  const [telemetry, setTelemetry] = useState<CameraExposureTelemetry>(
    DEFAULT_CAMERA_EXPOSURE_TELEMETRY
  );
  const [hardwareInfo, setHardwareInfo] = useState<CameraHardwareInfo | null>(
    null
  );
  const [selectedLensId, setSelectedLensId] = useState<string | null>(null);
  const [hasCameraPermission, setHasCameraPermission] = useState<boolean>(
    Platform.OS === 'ios'
  );
  const [vfSpace, setVfSpace] = useState({ width: 320, height: 420 });
  const [focusPointNorm, setFocusPointNorm] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [focusVisible, setFocusVisible] = useState(false);
  const [focusTriggerSeq, setFocusTriggerSeq] = useState(0);

  const shutterScaleSV = useSharedValue(1);
  const flashAlphaSV = useSharedValue(0);

  useEffect(() => {
    if (!focusVisible) return;
    const timer = setTimeout(() => {
      setFocusVisible(false);
    }, 1800);
    return () => clearTimeout(timer);
  }, [focusVisible, focusTriggerSeq]);

  const availableLenses = useMemo(
    () => hardwareInfo?.availableLenses ?? [],
    [hardwareInfo?.availableLenses]
  );
  const activeLens = useMemo(
    () =>
      availableLenses.find((l) => l.id === selectedLensId) ??
      hardwareInfo?.activeLens ??
      availableLenses[0] ??
      null,
    [availableLenses, hardwareInfo?.activeLens, selectedLensId]
  );

  const requestAndroidPermission = useCallback(async () => {
    if (Platform.OS !== 'android') return true;
    try {
      const granted = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.CAMERA
      );
      if (granted) {
        setHasCameraPermission(true);
        return true;
      }
      const status = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA
      );
      const ok = status === PermissionsAndroid.RESULTS.GRANTED;
      setHasCameraPermission(ok);
      if (!ok) showToast('Camera permission required');
      return ok;
    } catch {
      return false;
    }
  }, [showToast]);

  // Subscribe to native Camera telemetry & lens discovery
  useEffect(() => {
    if (!Nc41EngineModule?.addListener) return;

    const subLenses = Nc41EngineModule.addListener(
      'onLensesDiscovered',
      (info: CameraHardwareInfo) => {
        setHardwareInfo(info);
        if (info.activeLens) {
          setSelectedLensId(info.activeLens.id);
        }
        if (!info.supportsManualSensor) {
          setProSettings((prev) => ({
            ...prev,
            manualIso: null,
            manualShutterNs: null,
          }));
          setActiveProTab((tab) =>
            tab === ProControlTab.ISO || tab === ProControlTab.SS
              ? ProControlTab.EV
              : tab
          );
        }
        if (info.availableApertures.length <= 1) {
          setProSettings((prev) => ({ ...prev, manualAperture: null }));
          setActiveProTab((tab) =>
            tab === ProControlTab.APERTURE ? ProControlTab.EV : tab
          );
        }
      }
    );

    const subTelemetry = Nc41EngineModule.addListener(
      'onTelemetry',
      (tel: CameraExposureTelemetry) => {
        setTelemetry(tel);
      }
    );

    const subErr = Nc41EngineModule.addListener(
      'onCameraError',
      (err: { message: string }) => {
        if (err?.message) {
          showToast(err.message);
        }
      }
    );

    return () => {
      subLenses.remove();
      subTelemetry.remove();
      subErr.remove();
    };
  }, [showToast]);

  // Request permission & start/stop camera matching navigation focus
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (!isFocused) {
        await Nc41EngineModule?.stopCamera().catch(() => {});
        return;
      }
      if (Platform.OS === 'android') {
        const ok = await requestAndroidPermission();
        if (!ok || cancelled) return;
      }
      if (!Nc41EngineModule) return;
      try {
        await Nc41EngineModule.startCamera();
        if (cancelled) return;
        setHasCameraPermission(true);
        Nc41EngineModule.setAspectRatio(selectedAspect);
        Nc41EngineModule.setFlashEnabled(flashEnabled);
        Nc41EngineModule.setProExposure(proSettings);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('denied')
        ) {
          setHasCameraPermission(false);
          showToast('Camera permission required');
        } else {
          showToast(msg);
        }
      }
    };
    boot();

    return () => {
      cancelled = true;
      Nc41EngineModule?.stopCamera().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, requestAndroidPermission]);

  // Sync active Recipe & LUT into Camera pipeline
  useEffect(() => {
    if (!Nc41EngineModule) return;
    const entry = officialLuts.find(
      (l) => l.stockId === selectedRecipe.filmStock
    );
    Nc41EngineModule.setCameraRecipe(
      {
        id: selectedRecipe.id,
        name: selectedRecipe.name,
        filmStock: selectedRecipe.filmStock,
        includeExposure: selectedRecipe.includeExposure,
        exposureEv: selectedRecipe.includeExposure
          ? selectedRecipe.exposureEv
          : 0,
        dynamicRange: selectedRecipe.dynamicRange,
        highlightTone: selectedRecipe.highlightTone,
        shadowTone: selectedRecipe.shadowTone,
        color: selectedRecipe.color,
        colorChromeEffect: selectedRecipe.colorChromeEffect,
        colorChromeBlue: selectedRecipe.colorChromeBlue,
        wbMode: selectedRecipe.wbMode,
        wbKelvin: selectedRecipe.wbKelvin,
        wbShiftRed: selectedRecipe.wbShiftRed,
        wbShiftBlue: selectedRecipe.wbShiftBlue,
        clarity: selectedRecipe.clarity,
        sharpness: selectedRecipe.sharpness,
        noiseReduction: selectedRecipe.noiseReduction,
        grain: selectedRecipe.grain,
        grainSize: selectedRecipe.grainSize,
      },
      entry?.assetPath ?? null
    ).catch(() => {});
  }, [officialLuts, selectedRecipe]);

  // Sync Aspect / Flash / Pro Exposure
  useEffect(() => {
    Nc41EngineModule?.setAspectRatio(selectedAspect);
  }, [selectedAspect]);

  useEffect(() => {
    Nc41EngineModule?.setFlashEnabled(flashEnabled);
  }, [flashEnabled]);

  useEffect(() => {
    Nc41EngineModule?.setProExposure(proSettings);
  }, [proSettings]);

  // Calculate exact viewfinder dimensions fitting selectedAspect inside vfSpace
  const targetRatio =
    CAMERA_ASPECT_RATIO_META[selectedAspect].ratioWidthOverHeight;
  const availRatio =
    vfSpace.height > 0 ? vfSpace.width / vfSpace.height : targetRatio;
  const vfWidth =
    availRatio > targetRatio ? vfSpace.height * targetRatio : vfSpace.width;
  const vfHeight =
    availRatio > targetRatio ? vfSpace.height : vfSpace.width / targetRatio;

  const triggerFocus = useCallback(
    (x: number, y: number) => {
      if (!hasCameraPermission) return;
      if (showAspectSelector) setShowAspectSelector(false);

      const nx = Math.min(Math.max(x / Math.max(vfWidth, 1), 0.05), 0.95);
      const ny = Math.min(Math.max(y / Math.max(vfHeight, 1), 0.05), 0.95);
      setFocusPointNorm({ x: nx, y: ny });
      setFocusVisible(true);
      setFocusTriggerSeq((seq) => seq + 1);
      triggerDetentTick();

      const orient =
        (((hardwareInfo?.sensorOrientation ?? 90) % 360) + 360) % 360;
      const isRotated = orient === 90 || orient === 270;
      const rawW = hardwareInfo?.previewWidth ?? 1440;
      const rawH = hardwareInfo?.previewHeight ?? 1080;
      const uprightW = isRotated ? rawH : rawW;
      const uprightH = isRotated ? rawW : rawH;
      const uprightAspect = Math.max(uprightW / Math.max(uprightH, 1), 0.1);
      const z =
        hardwareInfo?.supportsRaw && activeLens
          ? Math.min(Math.max(activeLens.hardwareZoomRatio, 1), 4)
          : 1;

      const cropX =
        (uprightAspect > targetRatio ? targetRatio / uprightAspect : 1) / z;
      const cropY =
        (uprightAspect > targetRatio ? 1 : uprightAspect / targetRatio) / z;
      const sensorNx = Math.min(
        Math.max((nx - 0.5) * cropX + 0.5, 0.05),
        0.95
      );
      const sensorNy = Math.min(
        Math.max((ny - 0.5) * cropY + 0.5, 0.05),
        0.95
      );
      Nc41EngineModule?.focusAt(sensorNx, sensorNy);
    },
    [
      activeLens,
      hardwareInfo,
      hasCameraPermission,
      showAspectSelector,
      targetRatio,
      vfHeight,
      vfWidth,
    ]
  );

  const setBypass = useCallback((bypass: boolean) => {
    setBypassFilter(bypass);
    Nc41EngineModule?.setCameraBypassFilter(bypass);
  }, []);

  const tapFocusGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(hasCameraPermission)
        .onEnd((e, success) => {
          'worklet';
          if (success) {
            runOnJS(triggerFocus)(e.x, e.y);
          }
        }),
    [hasCameraPermission, triggerFocus]
  );

  const longPressBypassGesture = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(hasCameraPermission)
        .minDuration(420)
        .onStart(() => {
          'worklet';
          runOnJS(setBypass)(true);
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(setBypass)(false);
        }),
    [hasCameraPermission, setBypass]
  );

  const viewfinderGesture = useMemo(
    () => Gesture.Race(longPressBypassGesture, tapFocusGesture),
    [longPressBypassGesture, tapFocusGesture]
  );

  const handleCapture = async () => {
    if (!hasCameraPermission || !Nc41EngineModule) return;
    if (showAspectSelector) setShowAspectSelector(false);
    triggerConfirmHaptic();

    shutterScaleSV.set(
      withSequence(
        withTiming(0.91, { duration: 75 }),
        withTiming(1, { duration: 95 })
      )
    );
    flashAlphaSV.set(
      withSequence(
        withTiming(0.35, { duration: 40 }),
        withTiming(0, { duration: 130 })
      )
    );

    await MediaLibrary.requestPermissionsAsync(true, ['photo']).catch(() => null);
    try {
      await Nc41EngineModule.capturePhoto();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg);
    }
  };

  const shutterAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: shutterScaleSV.get() }],
  }));

  const flashOverlayStyle = useAnimatedStyle(() => ({
    opacity: flashAlphaSV.get(),
  }));

  const handleLayoutSpace = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setVfSpace({ width: Math.max(1, width), height: Math.max(1, height) });
  };

  const hasActiveManual = hasNonDefaultProSetting(proSettings);

  return (
    <View
      style={[
        styles.root,
        {
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
    >
      {/* 1. Top Control Bar */}
      <View style={styles.topSection}>
        <DarkroomHeader
          showDivider={false}
          style={styles.cameraHeader}
          left={
            <HeaderIconButton size="lg" onPress={() => router.back()}>
              <CloseIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>
          }
          center={
            <Pressable
              onPress={() => {
                triggerDetentTick();
                setShowAspectSelector((v) => {
                  const next = !v;
                  if (next) setShowExposurePanel(false);
                  return next;
                });
              }}
              style={[
                styles.aspectPill,
                showAspectSelector
                  ? styles.aspectPillActive
                  : styles.aspectPillIdle,
              ]}
            >
              <Text
                style={[
                  styles.aspectPillText,
                  {
                    color: showAspectSelector
                      ? DarkroomColors.pureBlack
                      : DarkroomColors.pureWhite,
                    fontFamily: showAspectSelector
                      ? DarkroomFonts.monoSemiBold
                      : DarkroomFonts.monoMedium,
                  },
                ]}
              >
                {CAMERA_ASPECT_RATIO_META[selectedAspect].label}
              </Text>
            </Pressable>
          }
          right={
            <>
              <HeaderIconButton
                size="lg"
                hitSlop={6}
                onPress={() => {
                  triggerDetentTick();
                  setShowGrid((g) => !g);
                }}
              >
                <GridRuleOfThirdsIcon
                  size={20}
                  tint={showGrid ? DarkroomColors.pureWhite : DarkroomColors.muted}
                />
              </HeaderIconButton>

              <HeaderIconButton
                size="lg"
                hitSlop={6}
                onPress={() => {
                  if (hardwareInfo?.hasFlash) {
                    triggerDetentTick();
                    setFlashEnabled((f) => !f);
                  } else {
                    showToast('Flash unavailable on this camera');
                  }
                }}
              >
                <FlashIcon
                  enabled={flashEnabled}
                  size={20}
                  tint={
                    flashEnabled
                      ? DarkroomColors.pureWhite
                      : DarkroomColors.muted
                  }
                />
              </HeaderIconButton>
            </>
          }
        />

        {showAspectSelector ? (
          <SegmentedCapsule
            variant="sheet"
            equalWidth
            mono
            options={CAMERA_ASPECT_RATIOS}
            selected={selectedAspect}
            optionLabel={(ratio) => CAMERA_ASPECT_RATIO_META[ratio].label}
            onSelect={(ratio) => {
              setSelectedAspect(ratio);
              setFocusVisible(false);
            }}
            style={styles.aspectBar}
          />
        ) : null}
      </View>

      {/* 2. Centered Viewfinder */}
      <View style={styles.vfOuter} onLayout={handleLayoutSpace}>
        <GestureDetector gesture={viewfinderGesture}>
          <View
            style={[
              styles.vfBox,
              { width: vfWidth, height: vfHeight },
            ]}
          >
            {hasCameraPermission ? (
              <Nc41CameraView
                paused={!isFocused}
                bypassFilter={bypassFilter}
                aspectRatio={selectedAspect}
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <View style={styles.permissionCenter}>
                <CameraOutlineIcon size={28} tint={DarkroomColors.muted} />
                <Pressable
                  onPress={async () => {
                    if (Platform.OS === 'android') {
                      const ok = await requestAndroidPermission();
                      if (ok) {
                        await Nc41EngineModule?.startCamera().catch(() => {});
                      }
                    } else {
                      Linking.openSettings();
                    }
                  }}
                  style={styles.allowBtn}
                >
                  <Text style={styles.allowBtnText}>Allow Camera</Text>
                </Pressable>
              </View>
            )}

            {/* 3x3 Rule-of-Thirds Grid */}
            {showGrid && hasCameraPermission ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <View style={[styles.gridVLine, { left: '33.333%' }]} />
                <View style={[styles.gridVLine, { left: '66.666%' }]} />
                <View style={[styles.gridHLine, { top: '33.333%' }]} />
                <View style={[styles.gridHLine, { top: '66.666%' }]} />
              </View>
            ) : null}

            {/* 36dp Corner-Bracket Autofocus Reticle */}
            {focusVisible && focusPointNorm && hasCameraPermission ? (
              <View
                pointerEvents="none"
                style={[
                  styles.reticleBox,
                  {
                    left: focusPointNorm.x * vfWidth - 18,
                    top: focusPointNorm.y * vfHeight - 18,
                  },
                ]}
              >
                <Svg width={36} height={36} viewBox="0 0 36 36" fill="none">
                  <Path
                    d="M 2 9 L 2 2 L 9 2 M 27 2 L 34 2 L 34 9 M 34 27 L 34 34 L 27 34 M 9 34 L 2 34 L 2 27"
                    stroke={DarkroomColors.pureWhite}
                    strokeWidth={1.5}
                    strokeLinecap="square"
                  />
                </Svg>
              </View>
            ) : null}

            {/* Floating Multi-Lens Zoom Pill Group */}
            {hasCameraPermission && availableLenses.length > 0 ? (
              <SegmentedCapsule
                variant="overlay"
                mono
                options={availableLenses}
                selected={activeLens ?? availableLenses[0]}
                optionLabel={(lens, selected) =>
                  formatLensLabel(lens, selected)
                }
                onSelect={(lens) => {
                  setSelectedLensId(lens.id);
                  setFocusVisible(false);
                  Nc41EngineModule?.selectLens(lens.id).catch(() => {});
                }}
                style={styles.lensPillGroup}
              />
            ) : null}

            {/* Shutter Flash Feedback */}
            <Animated.View
              pointerEvents="none"
              style={[styles.shutterFlashOverlay, flashOverlayStyle]}
            />
          </View>
        </GestureDetector>
      </View>

      {/* 3. Bottom Control Deck */}
      <View style={styles.bottomDeck}>
        {showExposurePanel ? (
          <CameraProControlsPanel
            activeTab={activeProTab}
            onTabSelect={setActiveProTab}
            settings={proSettings}
            onSettingsChange={setProSettings}
            telemetry={telemetry}
            hardwareInfo={hardwareInfo}
          />
        ) : (
          <FlatList
            data={effectiveRecipes}
            horizontal
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.recipeStrip}
            renderItem={({ item, index }) => {
              const selected = item.id === selectedRecipe.id;
              return (
                <Pressable
                  onPress={() => {
                    triggerDetentTick();
                    setSelectedRecipeId(item.id);
                  }}
                  style={[
                    styles.recipeChip,
                    selected ? styles.recipeChipActive : styles.recipeChipIdle,
                  ]}
                >
                  <FilmStockIcon
                    stock={item.filmStock}
                    width={34}
                    height={26}
                  />
                  <View style={styles.recipeChipMeta}>
                    <Text
                      style={[
                        styles.recipeChipName,
                        {
                          fontFamily: selected
                            ? DarkroomFonts.uiSemiBold
                            : DarkroomFonts.uiMedium,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text style={styles.recipeChipSlot}>
                      C{index + 1} · {FILM_STOCK_META[item.filmStock].canisterTitle}
                    </Text>
                  </View>
                </Pressable>
              );
            }}
          />
        )}

        {/* Bottom Shutter Row */}
        <View style={styles.shutterRow}>
          <CameraThumbnailSlot
            thumbPath={developQueueState.lastThumbPath}
            thumbVersion={developQueueState.lastThumbVersion}
            isDeveloping={developQueueState.pendingCount > 0}
            progress={developQueueState.progress}
            onPress={() => {
              const lastId = developQueueState.lastPhotoId;
              if (
                developQueueState.pendingCount > 0 &&
                (!lastId || !recentEdits.some((r) => r.id === lastId))
              ) {
                showToast('Developing RAW...');
                return;
              }
              if (lastId && recentEdits.some((r) => r.id === lastId)) {
                setViewerTarget(lastId, null);
                router.push('/viewer');
              } else {
                router.push('/library');
              }
            }}
          />

          <Animated.View style={shutterAnimatedStyle}>
            <Pressable
              disabled={!hasCameraPermission}
              onPress={handleCapture}
              style={styles.shutterOuter}
            >
              <View style={styles.shutterInner} />
            </Pressable>
          </Animated.View>

          <Pressable
            onPress={() => {
              triggerDetentTick();
              setShowExposurePanel((v) => {
                const next = !v;
                if (next) setShowAspectSelector(false);
                return next;
              });
            }}
            style={[
              styles.proToggleBtn,
              showExposurePanel
                ? styles.proToggleActive
                : hasActiveManual
                  ? styles.proToggleManual
                  : styles.proToggleIdle,
            ]}
          >
            <ExposurePlusMinusIcon
              size={20}
              tint={
                showExposurePanel
                  ? DarkroomColors.pureBlack
                  : DarkroomColors.pureWhite
              }
            />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function CameraThumbnailSlot({
  thumbPath,
  thumbVersion,
  isDeveloping,
  progress,
  onPress,
}: {
  thumbPath: string | null;
  thumbVersion: number;
  isDeveloping: boolean;
  progress: number;
  onPress: () => void;
}) {
  const thumbUri = toImageUri(thumbPath);
  const clamped = isDeveloping ? Math.min(Math.max(progress, 0.08), 0.96) : 0;
  // Approximate rounded-rect 46x46 perimeter for stroke progress arc
  const perimeter = 46 * 4;

  return (
    <Pressable onPress={onPress} style={styles.thumbSlot}>
      {thumbUri ? (
        <Image
          source={{ uri: `${thumbUri}?v=${thumbVersion}` }}
          style={styles.thumbImg}
          resizeMode="cover"
        />
      ) : null}

      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width={48} height={48} viewBox="0 0 48 48" fill="none">
          <Rect
            x={1}
            y={1}
            width={46}
            height={46}
            rx={11}
            ry={11}
            stroke={DarkroomColors.outline}
            strokeWidth={2}
          />
          {isDeveloping && clamped > 0.01 ? (
            <Rect
              x={1}
              y={1}
              width={46}
              height={46}
              rx={11}
              ry={11}
              stroke={DarkroomColors.pureWhite}
              strokeWidth={2}
              strokeDasharray={`${perimeter} ${perimeter}`}
              strokeDashoffset={perimeter * (1 - clamped)}
              strokeLinecap="round"
            />
          ) : null}
        </Svg>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
    justifyContent: 'space-between',
  },
  topSection: {
    width: '100%',
  },
  cameraHeader: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  aspectPill: {
    borderRadius: DarkroomRadii.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aspectPillActive: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  aspectPillIdle: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
  },
  aspectPillText: {
    fontSize: 11,
  },
  aspectBar: {
    marginHorizontal: 16,
    marginBottom: 10,
  },
  vfOuter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vfBox: {
    backgroundColor: DarkroomColors.surfaceLow,
    overflow: 'hidden',
    position: 'relative',
  },
  permissionCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  allowBtn: {
    borderRadius: DarkroomRadii.pill,
    backgroundColor: DarkroomColors.pureWhite,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  allowBtnText: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 13,
  },
  gridVLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  gridHLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  reticleBox: {
    position: 'absolute',
    width: 36,
    height: 36,
  },
  lensPillGroup: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
  },
  shutterFlashOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: DarkroomColors.pureWhite,
  },
  bottomDeck: {
    backgroundColor: DarkroomColors.pureBlack,
    paddingTop: 16,
    paddingBottom: 14,
    gap: 18,
  },
  recipeStrip: {
    paddingHorizontal: 16,
    gap: 8,
  },
  recipeChip: {
    minWidth: 144,
    height: 54,
    borderRadius: DarkroomRadii.card,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  recipeChipActive: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderWidth: 1,
    borderColor: DarkroomColors.pureWhite,
    opacity: 1,
  },
  recipeChipIdle: {
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    opacity: 0.72,
  },
  recipeChipMeta: {
    gap: 1,
    maxWidth: 110,
  },
  recipeChipName: {
    color: DarkroomColors.pureWhite,
    fontSize: 13,
  },
  recipeChipSlot: {
    color: DarkroomColors.white70,
    fontFamily: DarkroomFonts.mono,
    fontSize: 10,
  },
  shutterRow: {
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  thumbSlot: {
    width: 48,
    height: 48,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    overflow: 'hidden',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  shutterOuter: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2,
    borderColor: DarkroomColors.pureWhite,
    padding: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: {
    width: '100%',
    height: '100%',
    borderRadius: 9999,
    backgroundColor: DarkroomColors.pureWhite,
  },
  proToggleBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proToggleActive: {
    backgroundColor: DarkroomColors.pureWhite,
  },
  proToggleManual: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderWidth: 1,
    borderColor: DarkroomColors.pureWhite,
  },
  proToggleIdle: {
    backgroundColor: DarkroomColors.surfaceSheet,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
  },
});
