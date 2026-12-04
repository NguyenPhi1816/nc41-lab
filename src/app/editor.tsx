import { router, useIsFocused } from 'expo-router';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BackHandler,
  FlatList,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Nc41EditorView,
  type LutEntry,
} from '@nc41-engine';
import {
  DarkroomHeader,
  HeaderDivider,
  HeaderIconButton,
} from '@/components/DarkroomHeader';
import {
  ChevronLeftIcon,
  ChevronToggleIcon,
  CompareSplitIcon,
  ExportIcon,
  ImportPhotoIcon,
  ResetIcon,
  SlidersHeaderIcon,
} from '@/components/DarkroomIcons';
import {
  ExportBottomSheet,
  type ExportSheetStep,
} from '@/components/ExportBottomSheet';
import { EmptyImportCard } from '@/components/EmptyImportCard';
import { FilmCanisterItem } from '@/components/FilmCanisterItem';
import {
  FilmParamsControls,
  type EditableFilmParams,
} from '@/components/FilmParamsControls';
import { useDarkroomStore } from '@/store/useDarkroomStore';
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from '@/theme/darkroom';
import { pickAndOpenRawInEditor } from '@/utils/rawPicker';

let activeEditorZoomRaf: number | null = null;
const liveViewport = { zoom: 1, panX: 0, panY: 0 };
const canvasSizeLive = { width: 1, height: 1 };

// Live zoom broadcast so the badge can update without re-rendering the whole screen.
const liveZoomListeners = new Set<(zoom: number) => void>();
function emitLiveZoom(zoom: number): void {
  liveZoomListeners.forEach((l) => l(zoom));
}

const ZoomBadge = React.memo(function ZoomBadge({
  storeZoom,
  onPress,
}: {
  storeZoom: number;
  onPress: () => void;
}) {
  const [zoom, setZoom] = useState(storeZoom);
  const [prevStoreZoom, setPrevStoreZoom] = useState(storeZoom);
  if (prevStoreZoom !== storeZoom) {
    setPrevStoreZoom(storeZoom);
    setZoom(storeZoom);
  }
  useEffect(() => {
    const listener = (z: number) =>
      setZoom((prev) => (prev.toFixed(1) === z.toFixed(1) ? prev : z));
    liveZoomListeners.add(listener);
    return () => {
      liveZoomListeners.delete(listener);
    };
  }, []);
  if (zoom <= 1.02) return null;
  return (
    <Pressable onPress={onPress} style={styles.zoomBadge}>
      <Text style={styles.zoomBadgeText}>{zoom.toFixed(1)}x</Text>
    </Pressable>
  );
});

function cancelEditorZoomRaf(): void {
  if (activeEditorZoomRaf !== null) {
    cancelAnimationFrame(activeEditorZoomRaf);
    activeEditorZoomRaf = null;
  }
}

export default function EditorScreen() {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const { height: screenHeight } = useWindowDimensions();

  const session = useDarkroomStore((s) => s.activeEditorSession);
  const officialLuts = useDarkroomStore((s) => s.officialLuts);
  const recipes = useDarkroomStore((s) => s.recipes);
  const busyMessage = useDarkroomStore((s) => s.busyMessage);
  const showToast = useDarkroomStore((s) => s.showToast);

  const selectEditorFilm = useDarkroomStore((s) => s.selectEditorFilm);
  const applyEditorParams = useDarkroomStore((s) => s.applyEditorParams);
  const resetEditorParams = useDarkroomStore((s) => s.resetEditorParams);
  const setEditorComparingToggle = useDarkroomStore(
    (s) => s.setEditorComparingToggle
  );
  const setEditorViewport = useDarkroomStore((s) => s.setEditorViewport);
  const previewEditorViewport = useDarkroomStore((s) => s.previewEditorViewport);
  const leaveEditor = useDarkroomStore((s) => s.leaveEditor);
  const exportEditorFullRes = useDarkroomStore((s) => s.exportEditorFullRes);
  const saveOrUpdateRecipe = useDarkroomStore((s) => s.saveOrUpdateRecipe);

  const isBusy = busyMessage !== null;
  const [isSheetExpanded, setIsSheetExpanded] = useState(false);
  const [exportStep, setExportStep] = useState<ExportSheetStep | null>(null);
  

  const filmListRef = useRef<FlatList<LutEntry>>(null);
  const pinchStartZoomSV = useSharedValue(1);
  const pinchStartPanXSV = useSharedValue(0);
  const pinchStartPanYSV = useSharedValue(0);
  const panStartXSV = useSharedValue(0);
  const panStartYSV = useSharedValue(0);

  const params = session.params;
  const sheetContentHeight = Math.min(Math.max(screenHeight * 0.45, 280), 420);

  // Keep live viewport in sync with committed store values (external resets etc.)
  useEffect(() => {
    Object.assign(liveViewport, {
      zoom: session.zoomScale,
      panX: session.panX,
      panY: session.panY,
    });
  }, [session.zoomScale, session.panX, session.panY]);

  // Fast path: native only, no zustand write / React re-render.
  const applyViewportLive = useCallback(
    (zoom: number, panX: number, panY: number) => {
      const v = previewEditorViewport(zoom, panX, panY);
      Object.assign(liveViewport, v);
      emitLiveZoom(v.zoom);
    },
    [previewEditorViewport]
  );

  const commitViewport = useCallback(() => {
    const v = liveViewport;
    setEditorViewport(v.zoom, v.panX, v.panY);
  }, [setEditorViewport]);

  const animateViewport = useCallback(
    (targetZoom: number, focalX: number, focalY: number) => {
      cancelEditorZoomRaf();
      const { zoom: startZoom, panX: startPanX, panY: startPanY } =
        liveViewport;
      const clampedTarget = Math.min(Math.max(targetZoom, 1), 8);
      const size = canvasSizeLive;

      let endPanX = 0;
      let endPanY = 0;
      if (clampedTarget > 1.001) {
        const cx = focalX - size.width / 2;
        const cy = focalY - size.height / 2;
        const ratio = clampedTarget / Math.max(startZoom, 1);
        endPanX = cx - (cx - startPanX) * ratio;
        endPanY = cy - (cy - startPanY) * ratio;
      }

      const startTime = Date.now();
      const durationMs = clampedTarget <= 1.001 ? 220 : 240;

      const step = () => {
        const rawT = Math.min((Date.now() - startTime) / durationMs, 1);
        const t = 1 - Math.pow(1 - rawT, 3);
        applyViewportLive(
          startZoom + (clampedTarget - startZoom) * t,
          startPanX + (endPanX - startPanX) * t,
          startPanY + (endPanY - startPanY) * t
        );
        if (rawT < 1) {
          activeEditorZoomRaf = requestAnimationFrame(step);
        } else {
          activeEditorZoomRaf = null;
          commitViewport();
        }
      };

      activeEditorZoomRaf = requestAnimationFrame(step);
    },
    [applyViewportLive, commitViewport]
  );

  const handleLeave = useCallback(async () => {
    cancelEditorZoomRaf();
    setExportStep(null);
    setIsSheetExpanded(false);
    await leaveEditor();
    router.back();
  }, [leaveEditor]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (exportStep === 'SAVE_ONLY' || exportStep === 'EXPORT_AND_SAVE') {
        setExportStep('MENU');
        return true;
      }
      if (exportStep === 'MENU') {
        setExportStep(null);
        return true;
      }
      if (isSheetExpanded) {
        setIsSheetExpanded(false);
        return true;
      }
      if (!isBusy) {
        handleLeave();
      }
      return true;
    });
    return () => sub.remove();
  }, [exportStep, isSheetExpanded, isBusy, handleLeave]);

  useEffect(() => {
    return () => {
      cancelEditorZoomRaf();
    };
  }, []);

  // Auto-scroll bottom strip toward active film stock
  useEffect(() => {
    const idx = officialLuts.findIndex((l) => l.stockId === session.filmStock);
    if (idx >= 0 && filmListRef.current) {
      try {
        filmListRef.current.scrollToIndex({
          index: Math.max(0, idx - 1),
          animated: true,
        });
      } catch {
        // ignore if list not measured yet
      }
    }
  }, [officialLuts, session.filmStock]);

  // Canvas Touch Gestures
  const onLongPressCompareStart = useCallback(() => {
    if (!useDarkroomStore.getState().activeEditorSession.hasImage) return;
    cancelEditorZoomRaf();
    const cur = useDarkroomStore.getState().activeEditorSession;
    applyEditorParams({ ...cur.params, showOriginal: true }, false);
  }, [applyEditorParams]);

  const onLongPressCompareEnd = useCallback(() => {
    const cur = useDarkroomStore.getState().activeEditorSession;
    if (!cur.hasImage) return;
    applyEditorParams(
      { ...cur.params, showOriginal: cur.isComparingToggle },
      false
    );
  }, [applyEditorParams]);

  const onPinchBegin = useCallback(() => {
    cancelEditorZoomRaf();
    const cur = liveViewport;
    pinchStartZoomSV.set(cur.zoom);
    pinchStartPanXSV.set(cur.panX);
    pinchStartPanYSV.set(cur.panY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPinchUpdate = useCallback(
    (scale: number, focalX: number, focalY: number) => {
      const startZoom = pinchStartZoomSV.get();
      const startPanX = pinchStartPanXSV.get();
      const startPanY = pinchStartPanYSV.get();
      const newZoom = Math.min(Math.max(startZoom * scale, 1), 8);
      if (newZoom <= 1.001) {
        applyViewportLive(1, 0, 0);
        return;
      }
      const ratio = newZoom / Math.max(startZoom, 1);
      const size = canvasSizeLive;
      const cx = focalX - size.width / 2;
      const cy = focalY - size.height / 2;
      const newPanX = cx - (cx - startPanX) * ratio;
      const newPanY = cy - (cy - startPanY) * ratio;
      applyViewportLive(newZoom, newPanX, newPanY);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyViewportLive]
  );

  const onPanBegin = useCallback(() => {
    cancelEditorZoomRaf();
    const cur = liveViewport;
    panStartXSV.set(cur.panX);
    panStartYSV.set(cur.panY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPanUpdate = useCallback(
    (tx: number, ty: number) => {
      const cur = liveViewport;
      if (cur.zoom <= 1.01) return;
      applyViewportLive(
        cur.zoom,
        panStartXSV.get() + tx,
        panStartYSV.get() + ty
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyViewportLive]
  );

  const onDoubleTapCanvas = useCallback(
    (x: number, y: number) => {
      const cur = useDarkroomStore.getState().activeEditorSession;
      if (!cur.hasImage) return;
      if (liveViewport.zoom > 1.02) {
        animateViewport(1, x, y);
      } else {
        animateViewport(2.5, x, y);
      }
    },
    [animateViewport]
  );

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(session.hasImage)
        .onStart(() => {
          'worklet';
          runOnJS(onPinchBegin)();
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(onPinchUpdate)(e.scale, e.focalX, e.focalY);
        })
        .onEnd(() => {
          'worklet';
          runOnJS(commitViewport)();
        }),
    [onPinchBegin, onPinchUpdate, commitViewport, session.hasImage]
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(session.hasImage)
        .minDistance(4)
        .onStart(() => {
          'worklet';
          runOnJS(onPanBegin)();
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(onPanUpdate)(e.translationX, e.translationY);
        })
        .onEnd(() => {
          'worklet';
          runOnJS(commitViewport)();
        }),
    [onPanBegin, onPanUpdate, commitViewport, session.hasImage]
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(session.hasImage)
        .numberOfTaps(2)
        .onEnd((e, success) => {
          'worklet';
          if (success) {
            runOnJS(onDoubleTapCanvas)(e.x, e.y);
          }
        }),
    [onDoubleTapCanvas, session.hasImage]
  );

  const longPressGesture = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(session.hasImage)
        .minDuration(180)
        .maxDistance(14)
        .onStart(() => {
          'worklet';
          runOnJS(onLongPressCompareStart)();
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(onLongPressCompareEnd)();
        }),
    [onLongPressCompareEnd, onLongPressCompareStart, session.hasImage]
  );

  const canvasGesture = useMemo(
    () =>
      Gesture.Race(
        longPressGesture,
        doubleTapGesture,
        Gesture.Simultaneous(pinchGesture, panGesture)
      ),
    [doubleTapGesture, longPressGesture, panGesture, pinchGesture]
  );

  // Sheet header vertical swipe to expand/collapse
  const sheetHandlePan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(12)
        .onEnd((e) => {
          'worklet';
          if (e.translationY < -20) {
            runOnJS(setIsSheetExpanded)(true);
          } else if (e.translationY > 20) {
            runOnJS(setIsSheetExpanded)(false);
          }
        }),
    []
  );

  const handleCanvasLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const next = { width: Math.max(1, width), height: Math.max(1, height) };
    Object.assign(canvasSizeLive, next);
  };

  const activeRecipeIdx = useMemo(
    () =>
      session.activeRecipeId
        ? recipes.findIndex((r) => r.id === session.activeRecipeId)
        : -1,
    [recipes, session.activeRecipeId]
  );
  const linkedRecipe = activeRecipeIdx >= 0 ? recipes[activeRecipeIdx] : null;
  const linkedSlotNumber = activeRecipeIdx >= 0 ? activeRecipeIdx + 1 : null;

  const isExportActive = exportStep !== null;

  const handleParamsChange = useCallback(
    (patch: Partial<EditableFilmParams>) => {
      const currentParams =
        useDarkroomStore.getState().activeEditorSession.params;
      applyEditorParams({ ...currentParams, ...patch });
    },
    [applyEditorParams]
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* 1. Top Header Bar + Monospace EXIF Bar */}
      <DarkroomHeader
        left={
          <HeaderIconButton disabled={isBusy} onPress={handleLeave}>
            <ChevronLeftIcon size={18} tint={DarkroomColors.pureWhite} />
          </HeaderIconButton>
        }
        right={
          <>
            <HeaderIconButton
              disabled={isBusy}
              onPress={() => pickAndOpenRawInEditor({ navigateToEditor: false })}
            >
              <ImportPhotoIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>

            <HeaderIconButton
              disabled={!session.hasImage || isBusy}
              onPress={resetEditorParams}
            >
              <ResetIcon
                size={20}
                tint={
                  session.hasImage
                    ? DarkroomColors.pureWhite
                    : DarkroomColors.muted
                }
              />
            </HeaderIconButton>

            <HeaderIconButton
              disabled={!session.hasImage || isBusy}
              active={isExportActive}
              onPress={() => setExportStep('MENU')}
            >
              <ExportIcon
                size={20}
                tint={
                  isExportActive
                    ? DarkroomColors.pureBlack
                    : session.hasImage
                      ? DarkroomColors.pureWhite
                      : DarkroomColors.muted
                }
              />
            </HeaderIconButton>
          </>
        }
        subtitle={session.hasImage ? session.exifText : undefined}
      />

      {/* 2. Native OpenGL / Metal Photo Canvas */}
      <GestureDetector gesture={canvasGesture}>
        <View style={styles.canvasArea} onLayout={handleCanvasLayout}>
          {session.hasImage ? (
            <Nc41EditorView
              paused={!isFocused}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <View style={styles.emptyCanvasOverlay}>
              <EmptyImportCard
                disabled={isBusy}
                onPress={() =>
                  pickAndOpenRawInEditor({ navigateToEditor: false })
                }
                badgeLabel={
                  linkedRecipe
                    ? `${linkedSlotNumber ? `C${linkedSlotNumber} · ` : ''}${linkedRecipe.name}`
                    : null
                }
                style={styles.emptyImportCard}
              />
            </View>
          )}

          {session.hasImage && !isBusy ? (
            <ZoomBadge
              storeZoom={session.zoomScale}
              onPress={() =>
                animateViewport(
                  1,
                  canvasSizeLive.width / 2,
                  canvasSizeLive.height / 2
                )
              }
            />
          ) : null}

          {session.hasImage && !isBusy ? (
            <Pressable
              onPress={() =>
                setEditorComparingToggle(!session.isComparingToggle)
              }
              style={[
                styles.compareBtn,
                (session.isComparingToggle || params.showOriginal) &&
                  styles.compareBtnActive,
              ]}
            >
              <CompareSplitIcon size={16} tint={DarkroomColors.pureWhite} />
            </Pressable>
          ) : null}
        </View>
      </GestureDetector>

      {/* 3. Collapsible X-Processor 5 Adjustments Sheet */}
      <View
        style={[
          styles.sheetPanel,
          {
            backgroundColor: isSheetExpanded
              ? DarkroomColors.surfaceLow
              : DarkroomColors.surfaceSheet,
          },
        ]}
      >
        <GestureDetector gesture={sheetHandlePan}>
          <Pressable
            onPress={() => setIsSheetExpanded((v) => !v)}
            style={styles.sheetHeader}
          >
            <View style={styles.dragHandle} />
            <View style={styles.sheetHeaderRow}>
              <View style={styles.sheetTitleLeft}>
                <SlidersHeaderIcon size={16} tint={DarkroomColors.pureWhite} />
                <Text style={styles.sheetTitleText}>Adjustments</Text>
              </View>
              <ChevronToggleIcon
                expanded={isSheetExpanded}
                size={16}
                tint={DarkroomColors.pureWhite}
              />
            </View>
          </Pressable>
        </GestureDetector>

        {isSheetExpanded ? (
          <View>
            <HeaderDivider />
            <ScrollView
              style={{ height: sheetContentHeight }}
              contentContainerStyle={styles.slidersContent}
              showsVerticalScrollIndicator={false}
            >
              <FilmParamsControls
                params={params}
                onChange={handleParamsChange}
                exposureMode="top"
                showDynamicRange={false}
              />
            </ScrollView>
          </View>
        ) : null}
      </View>

      {/* 4. Persistent Film Simulation Canister Strip */}
      <HeaderDivider />
      <View
        style={[
          styles.filmStripWrap,
          { paddingBottom: Math.max(insets.bottom, 12) + 2 },
        ]}
      >
        <FlatList
          ref={filmListRef}
          data={officialLuts}
          horizontal
          keyExtractor={(item) => item.stockId}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filmStripList}
          onScrollToIndexFailed={() => {}}
          renderItem={({ item }) => (
            <FilmCanisterItem
              stock={item.stockId}
              selected={session.filmStock === item.stockId}
              onPress={() => selectEditorFilm(item)}
            />
          )}
        />
      </View>

      {/* 5. Export & Save Recipe Bottom Sheet */}
      <ExportBottomSheet
        step={exportStep}
        filmStock={session.filmStock}
        megapixelsText={session.megapixelsText}
        params={params}
        nextSlotNumber={recipes.length + 1}
        activeRecipe={linkedRecipe}
        activeRecipeSlotNumber={linkedSlotNumber}
        onStepChange={setExportStep}
        onDismiss={() => setExportStep(null)}
        onExportPhotoOnly={() => {
          setExportStep(null);
          exportEditorFullRes(null);
        }}
        onSaveRecipe={async ({
          name,
          includeExposure,
          alsoExport,
          updateRecipeId,
        }) => {
          setExportStep(null);
          const result = await saveOrUpdateRecipe({
            name,
            includeExposure,
            updateRecipeId,
            linkToEditor: true,
          });
          if (alsoExport) {
            await exportEditorFullRes(`${result.slotTag} · ${name}`);
          } else {
            showToast(
              `${result.updated ? 'Updated' : 'Saved'} ${result.slotTag} · ${name}`
            );
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
  },
  canvasArea: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
    position: 'relative',
  },
  emptyCanvasOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  emptyImportCard: {
    width: '100%',
    maxWidth: 260,
  },
  zoomBadge: {
    position: 'absolute',
    top: 10,
    left: 12,
    borderRadius: DarkroomRadii.pill,
    backgroundColor: 'rgba(18, 18, 18, 0.8)',
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  zoomBadgeText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
  },
  compareBtn: {
    position: 'absolute',
    top: 10,
    right: 12,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(18, 18, 18, 0.8)',
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compareBtnActive: {
    borderColor: DarkroomColors.pureWhite,
  },
  sheetPanel: {
    borderTopLeftRadius: DarkroomRadii.sheetTop,
    borderTopRightRadius: DarkroomRadii.sheetTop,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: DarkroomColors.outlineSheet,
    overflow: 'hidden',
  },
  sheetHeader: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  dragHandle: {
    alignSelf: 'center',
    width: 32,
    height: 2,
    borderRadius: 1,
    backgroundColor: DarkroomColors.white80,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitleText: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
    letterSpacing: -0.1,
  },
  slidersContent: {
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  filmStripWrap: {
    backgroundColor: DarkroomColors.pureBlack,
    paddingTop: 12,
  },
  filmStripList: {
    paddingHorizontal: 14,
    gap: 12,
    alignItems: 'flex-end',
  },
});
