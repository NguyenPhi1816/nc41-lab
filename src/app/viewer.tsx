import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Image,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ConfirmDeleteRecentModal } from "@/components/ConfirmDeleteModal";
import {
  DarkroomHeader,
  HeaderIconButton,
  HeaderTitle,
} from "@/components/DarkroomHeader";
import {
  BackArrowIcon,
  BookmarkIcon,
  InfoCircleIcon,
  ShareIcon,
  TrashIcon,
} from "@/components/DarkroomIcons";
import { FilmStockIcon } from "@/components/FilmStockIcon";
import { PhotoInfoModal, PhotoRecipeModal } from "@/components/ViewerModals";
import {
  createRecipeFromParams,
  getRecentViewerSourcePill,
  toShareableText,
  type RecentEdit,
} from "@/storage/darkroomStorage";
import { useDarkroomStore } from "@/store/useDarkroomStore";
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from "@/theme/darkroom";
import { buildViewerTechLine, toImageUri } from "@/utils/formatters";
import { FILM_STOCK_META } from "@nc41-engine";

interface ZoomablePhotoSlideProps {
  photo: RecentEdit;
  width: number;
  height: number;
  onZoomStateChange: (zoomed: boolean) => void;
}

function ZoomablePhotoSlide({
  photo,
  width,
  height,
  onZoomStateChange,
}: ZoomablePhotoSlideProps) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  const [isZoomed, setIsZoomed] = useState(false);
  const [neededTier, setNeededTier] = useState(1);
  const reportScale = useCallback((s: number) => {
    setNeededTier((prev) => Math.max(prev, s > 3 ? 5 : s > 1.02 ? 2 : 1));
  }, []);

  const updateZoomFlag = useCallback(
    (zoomed: boolean) => {
      setIsZoomed(zoomed);
      onZoomStateChange(zoomed);
    },
    [onZoomStateChange],
  );

  const clampPan = (tx: number, ty: number, z: number) => {
    "worklet";
    const maxX = Math.max(0, ((z - 1) * width) / 2);
    const maxY = Math.max(0, ((z - 1) * height) / 2);
    return {
      x: Math.min(Math.max(tx, -maxX), maxX),
      y: Math.min(Math.max(ty, -maxY), maxY),
    };
  };

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          "worklet";
          savedScale.set(scale.get());
        })
        .onUpdate((e) => {
          "worklet";
          const next = Math.min(Math.max(savedScale.get() * e.scale, 1), 5);
          scale.set(next);
          const clamped = clampPan(translateX.get(), translateY.get(), next);
          translateX.set(clamped.x);
          translateY.set(clamped.y);
          runOnJS(updateZoomFlag)(next > 1.02);
        })
        .onEnd(() => {
          "worklet";
          if (scale.get() <= 1.02) {
            scale.set(withTiming(1, { duration: 180 }));
            translateX.set(withTiming(0, { duration: 180 }));
            translateY.set(withTiming(0, { duration: 180 }));
            savedScale.set(1);
            savedX.set(0);
            savedY.set(0);
            runOnJS(updateZoomFlag)(false);
          } else {
            savedScale.set(scale.get());
            savedX.set(translateX.get());
            savedY.set(translateY.get());
            runOnJS(updateZoomFlag)(true);
            runOnJS(reportScale)(scale.get());
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width, height, updateZoomFlag],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isZoomed)
        .onStart(() => {
          "worklet";
          savedX.set(translateX.get());
          savedY.set(translateY.get());
        })
        .onUpdate((e) => {
          "worklet";
          const clamped = clampPan(
            savedX.get() + e.translationX,
            savedY.get() + e.translationY,
            scale.get(),
          );
          translateX.set(clamped.x);
          translateY.set(clamped.y);
        })
        .onEnd(() => {
          "worklet";
          savedX.set(translateX.get());
          savedY.set(translateY.get());
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isZoomed, width, height],
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((e, success) => {
          "worklet";
          if (!success) return;
          if (scale.get() > 1.02) {
            scale.set(withTiming(1, { duration: 220 }));
            translateX.set(withTiming(0, { duration: 220 }));
            translateY.set(withTiming(0, { duration: 220 }));
            savedScale.set(1);
            savedX.set(0);
            savedY.set(0);
            runOnJS(updateZoomFlag)(false);
          } else {
            const target = 2.5;
            const cx = e.x - width / 2;
            const cy = e.y - height / 2;
            const clamped = clampPan(
              -cx * (target - 1),
              -cy * (target - 1),
              target,
            );
            scale.set(withTiming(target, { duration: 220 }));
            translateX.set(withTiming(clamped.x, { duration: 220 }));
            translateY.set(withTiming(clamped.y, { duration: 220 }));
            savedScale.set(target);
            savedX.set(clamped.x);
            savedY.set(clamped.y);
            runOnJS(updateZoomFlag)(true);
            runOnJS(reportScale)(target);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width, height, updateZoomFlag],
  );

  const composed = useMemo(
    () =>
      Gesture.Race(
        doubleTapGesture,
        Gesture.Simultaneous(pinchGesture, panGesture),
      ),
    [doubleTapGesture, pinchGesture, panGesture],
  );

  const thumbUri = toImageUri(photo.thumbnailPath);
  const ensureViewerPreview = useDarkroomStore((s) => s.ensureViewerPreview);
  const { width: dw, height: dh } = useWindowDimensions();
  const baseEdge = Math.ceil(Math.max(dw, dh) * PixelRatio.get());
  const photoKey = `${photo.id}_${photo.updatedAt}`;
  const [shown, setShown] = useState<{
    key: string;
    tier: number;
    uri: string;
  } | null>(null);
  const current = shown?.key === photoKey ? shown : null;
  const previewUri = current?.uri ?? null;
  // Layout is enlarged by the tier so the native decoder keeps full detail,
  // then scaled back down via the transform.
  const layoutK = current?.tier ?? 1;

  const animatedImgStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() / layoutK },
    ],
  }));

  // Progressive levels of detail: fit-to-screen, then 2x, then 5x. Each is
  // rendered on demand and cached on disk, so repeats are instant.
  useEffect(() => {
    let cancelled = false;
    const tiers = [1, 2, 5].filter((t) => t <= neededTier);
    (async () => {
      for (const t of tiers) {
        const u = await ensureViewerPreview(
          photo,
          Math.min(4096, baseEdge * t),
        );
        if (cancelled) return;
        if (u) {
          setShown((prev) =>
            prev && prev.key === photoKey && prev.tier >= t
              ? prev
              : { key: photoKey, tier: t, uri: u },
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ensureViewerPreview, photo.id, photo.updatedAt, neededTier, baseEdge]); // eslint-disable-line react-hooks/exhaustive-deps

  const uri = previewUri ?? thumbUri;

  return (
    <GestureDetector gesture={composed}>
      <View style={[styles.slideContainer, { width, height }]}>
        {uri ? (
          <Animated.View
            style={[
              styles.slideInner,
              {
                width: width * layoutK,
                height: height * layoutK,
                left: (-width * (layoutK - 1)) / 2,
                top: (-height * (layoutK - 1)) / 2,
              },
              animatedImgStyle,
            ]}
          >
            <Image
              source={{
                uri: previewUri ? previewUri : `${uri}?t=${photo.updatedAt}`,
              }}
              fadeDuration={0}
              style={styles.slideImage}
              resizeMode="contain"
            />
          </Animated.View>
        ) : (
          <FilmStockIcon stock={photo.filmStock} width={56} height={42} />
        )}
      </View>
    </GestureDetector>
  );
}

export default function PhotoViewerScreen() {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const recentEdits = useDarkroomStore((s) => s.recentEdits);
  const recipes = useDarkroomStore((s) => s.recipes);
  const viewerPhotoId = useDarkroomStore((s) => s.viewerPhotoId);
  const viewerPhotoListIds = useDarkroomStore((s) => s.viewerPhotoListIds);
  const setViewerTarget = useDarkroomStore((s) => s.setViewerTarget);
  const openRecentInEditor = useDarkroomStore((s) => s.openRecentInEditor);
  const shareRecentPhotos = useDarkroomStore((s) => s.shareRecentPhotos);
  const deleteRecentEdits = useDarkroomStore((s) => s.deleteRecentEdits);
  const saveRecipeFromViewerPhoto = useDarkroomStore(
    (s) => s.saveRecipeFromViewerPhoto,
  );
  const showToast = useDarkroomStore((s) => s.showToast);

  const viewerPhotos = useMemo(() => {
    if (!viewerPhotoListIds) return recentEdits;
    const allowed = new Set(viewerPhotoListIds);
    return recentEdits.filter((item) => allowed.has(item.id));
  }, [recentEdits, viewerPhotoListIds]);

  const initialIndex = useMemo(() => {
    if (!viewerPhotoId || viewerPhotos.length === 0) return 0;
    const idx = viewerPhotos.findIndex((p) => p.id === viewerPhotoId);
    return idx >= 0 ? idx : 0;
  }, [viewerPhotoId, viewerPhotos]);

  const currentPhoto = viewerPhotos[initialIndex] ?? viewerPhotos[0] ?? null;

  const [isZoomed, setIsZoomed] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [showRecipeSheet, setShowRecipeSheet] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const canvasHeight = Math.max(
    240,
    screenHeight - insets.top - insets.bottom - 180,
  );

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (screenWidth <= 0 || viewerPhotos.length === 0) return;
      const idx = Math.min(
        Math.max(Math.round(e.nativeEvent.contentOffset.x / screenWidth), 0),
        viewerPhotos.length - 1,
      );
      const target = viewerPhotos[idx];
      if (target && target.id !== viewerPhotoId) {
        setViewerTarget(target.id, viewerPhotoListIds);
        setIsZoomed(false);
      }
    },
    [
      screenWidth,
      setViewerTarget,
      viewerPhotoId,
      viewerPhotoListIds,
      viewerPhotos,
    ],
  );

  if (!currentPhoto) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <DarkroomHeader
          showDivider={false}
          left={
            <HeaderIconButton onPress={() => router.back()}>
              <BackArrowIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>
          }
        />
        <View style={styles.emptyCenter}>
          <Text style={styles.emptyText}>No Photo</Text>
        </View>
      </View>
    );
  }

  const techLine = buildViewerTechLine(currentPhoto, recipes);
  const sourcePill = getRecentViewerSourcePill(currentPhoto);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Top Header */}
      <DarkroomHeader
        showDivider={false}
        left={
          <>
            <HeaderIconButton onPress={() => router.back()}>
              <BackArrowIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>
            <HeaderTitle style={styles.photoTitle}>
              {currentPhoto.displayName}
            </HeaderTitle>
          </>
        }
        right={
          <HeaderIconButton onPress={() => setShowInfo(true)}>
            <InfoCircleIcon size={20} tint={DarkroomColors.pureWhite} />
          </HeaderIconButton>
        }
      />

      {/* Swipeable Zoomable Pager */}
      <View style={styles.pagerWrap}>
        <FlatList
          data={viewerPhotos}
          keyExtractor={(item) => item.id}
          horizontal
          pagingEnabled
          scrollEnabled={!isZoomed}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={initialIndex}
          getItemLayout={(_data, index) => ({
            length: screenWidth,
            offset: screenWidth * index,
            index,
          })}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          renderItem={({ item }) => (
            <ZoomablePhotoSlide
              key={item.id}
              photo={item}
              width={screenWidth}
              height={canvasHeight}
              onZoomStateChange={setIsZoomed}
            />
          )}
        />
      </View>

      {/* Bottom 2-Line HUD & Action Bar */}
      <View
        style={[
          styles.bottomHud,
          { paddingBottom: Math.max(insets.bottom, 12) + 8 },
        ]}
      >
        <View style={styles.actionBar}>
          <Pressable
            onPress={async () => {
              router.push("/editor");
              await openRecentInEditor(currentPhoto);
            }}
            style={({ pressed }) => [
              styles.editPill,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.editPillText}>Edit</Text>
          </Pressable>

          <Pressable
            onPress={() => setShowRecipeSheet(true)}
            style={({ pressed }) => [
              styles.circleActionBtn,
              pressed && styles.pressed,
            ]}
          >
            <BookmarkIcon size={18} tint={DarkroomColors.pureWhite} />
          </Pressable>

          <Pressable
            onPress={() => shareRecentPhotos([currentPhoto])}
            style={({ pressed }) => [
              styles.circleActionBtn,
              pressed && styles.pressed,
            ]}
          >
            <ShareIcon size={18} tint={DarkroomColors.pureWhite} />
          </Pressable>

          <Pressable
            onPress={() => setShowDeleteModal(true)}
            style={({ pressed }) => [
              styles.circleActionBtn,
              pressed && styles.pressed,
            ]}
          >
            <TrashIcon size={18} tint={DarkroomColors.pureWhite} />
          </Pressable>
        </View>
      </View>

      <PhotoInfoModal
        visible={showInfo}
        photo={currentPhoto}
        onDismiss={() => setShowInfo(false)}
      />

      <PhotoRecipeModal
        visible={showRecipeSheet}
        photo={currentPhoto}
        recipes={recipes}
        onDismiss={() => setShowRecipeSheet(false)}
        onCopy={async () => {
          const tempRecipe = createRecipeFromParams(
            FILM_STOCK_META[currentPhoto.filmStock].displayName,
            currentPhoto.filmStock,
            currentPhoto.params,
            false,
          );
          await Clipboard.setStringAsync(toShareableText(tempRecipe));
          setShowRecipeSheet(false);
          showToast("Copied recipe");
        }}
        onSaveRecipe={async (defaultName) => {
          setShowRecipeSheet(false);
          await saveRecipeFromViewerPhoto(currentPhoto, defaultName);
        }}
      />

      <ConfirmDeleteRecentModal
        recent={showDeleteModal ? currentPhoto : null}
        onDismiss={() => setShowDeleteModal(false)}
        onConfirm={async () => {
          setShowDeleteModal(false);
          const idx = viewerPhotos.findIndex((p) => p.id === currentPhoto.id);
          const nextPhoto =
            viewerPhotos[idx + 1] ?? viewerPhotos[idx - 1] ?? null;
          await deleteRecentEdits([currentPhoto]);
          if (nextPhoto) {
            setViewerTarget(nextPhoto.id, viewerPhotoListIds);
          } else {
            router.back();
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
  photoTitle: {
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
  },
  pagerWrap: {
    flex: 1,
    justifyContent: "center",
  },
  slideContainer: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  slideInner: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  slideImage: {
    width: "100%",
    height: "100%",
  },
  emptyCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 13,
  },
  bottomHud: {
    backgroundColor: DarkroomColors.pureBlack,
    borderTopWidth: 1,
    borderTopColor: "rgba(38, 38, 38, 0.7)",
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 14,
  },
  techRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  techTextCol: {
    flex: 1,
    gap: 2,
  },
  techLine: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.monoMedium,
    fontVariant: ["tabular-nums"],
    fontSize: 12,
  },
  exifLine: {
    color: DarkroomColors.muted,
    fontFamily: DarkroomFonts.mono,
    fontVariant: ["tabular-nums"],
    fontSize: 11,
  },
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  editPill: {
    flex: 1,
    height: 44,
    borderRadius: DarkroomRadii.pill,
    backgroundColor: DarkroomColors.pureWhite,
    alignItems: "center",
    justifyContent: "center",
  },
  editPillText: {
    color: DarkroomColors.pureBlack,
    fontFamily: DarkroomFonts.uiSemiBold,
    fontSize: 14,
  },
  circleActionBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: DarkroomColors.surfaceHigh,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.82,
  },
});
