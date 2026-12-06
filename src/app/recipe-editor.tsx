import { router } from "expo-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DarkroomHeader,
  HeaderDivider,
  HeaderIconButton,
  HeaderPillButton,
  HeaderTitle,
} from "@/components/DarkroomHeader";
import { CloseIcon, RedoIcon, UndoIcon } from "@/components/DarkroomIcons";
import { FilmCanisterItem } from "@/components/FilmCanisterItem";
import {
  FilmParamsControls,
  type EditableFilmParams,
} from "@/components/FilmParamsControls";
import { generateUuid, type CustomRecipe } from "@/storage/darkroomStorage";
import { useDarkroomStore } from "@/store/useDarkroomStore";
import { DarkroomColors, DarkroomFonts, DarkroomRadii } from "@/theme/darkroom";
import { triggerDetentTick } from "@/utils/haptics";
import {
  createFilmParams,
  FILM_STOCK_META,
  FilmStockId,
  ORDERED_FILM_STOCKS,
} from "@nc41-engine";

interface RecipeSnapshot {
  name: string;
  filmStock: FilmStockId;
  includeExposure: boolean;
  params: EditableFilmParams;
}

interface RecipeHistoryState {
  past: RecipeSnapshot[];
  present: RecipeSnapshot;
  future: RecipeSnapshot[];
  lastCoalesce: { key: string; timestamp: number } | null;
}

const MAX_UNDO_HISTORY = 50;
const COALESCE_WINDOW_MS = 900;

const SLIDER_COALESCE_KEYS: ReadonlySet<keyof EditableFilmParams> = new Set([
  "exposureEv",
  "highlightTone",
  "shadowTone",
  "color",
  "wbKelvin",
  "wbShiftRed",
  "wbShiftBlue",
  "clarity",
  "sharpness",
  "noiseReduction",
]);

function areParamsEqual(a: EditableFilmParams, b: EditableFilmParams): boolean {
  return (
    Math.abs(a.exposureEv - b.exposureEv) < 1e-6 &&
    a.dynamicRange === b.dynamicRange &&
    Math.abs(a.highlightTone - b.highlightTone) < 1e-6 &&
    Math.abs(a.shadowTone - b.shadowTone) < 1e-6 &&
    Math.abs(a.color - b.color) < 1e-6 &&
    a.colorChromeEffect === b.colorChromeEffect &&
    a.colorChromeBlue === b.colorChromeBlue &&
    a.wbMode === b.wbMode &&
    a.wbKelvin === b.wbKelvin &&
    a.wbShiftRed === b.wbShiftRed &&
    a.wbShiftBlue === b.wbShiftBlue &&
    Math.abs(a.clarity - b.clarity) < 1e-6 &&
    Math.abs(a.sharpness - b.sharpness) < 1e-6 &&
    Math.abs(a.noiseReduction - b.noiseReduction) < 1e-6 &&
    a.grain === b.grain &&
    a.grainSize === b.grainSize
  );
}

function areSnapshotsEqual(a: RecipeSnapshot, b: RecipeSnapshot): boolean {
  return (
    a.name === b.name &&
    a.filmStock === b.filmStock &&
    a.includeExposure === b.includeExposure &&
    areParamsEqual(a.params, b.params)
  );
}

export default function RecipeEditorScreen() {
  const insets = useSafeAreaInsets();
  const recipes = useDarkroomStore((s) => s.recipes);
  const editingRecipeId = useDarkroomStore((s) => s.editingRecipeId);
  const setEditingRecipeId = useDarkroomStore((s) => s.setEditingRecipeId);
  const saveFullRecipe = useDarkroomStore((s) => s.saveFullRecipe);

  const existingIdx = useMemo(
    () =>
      editingRecipeId ? recipes.findIndex((r) => r.id === editingRecipeId) : -1,
    [editingRecipeId, recipes],
  );
  const existingRecipe = existingIdx >= 0 ? recipes[existingIdx] : null;
  const slotNumber = existingIdx >= 0 ? existingIdx + 1 : recipes.length + 1;

  const [history, setHistory] = useState<RecipeHistoryState>(() => ({
    past: [],
    present: {
      name: existingRecipe?.name ?? "",
      filmStock: existingRecipe?.filmStock ?? FilmStockId.CLASSIC_NEG,
      includeExposure: existingRecipe?.includeExposure ?? false,
      params: createFilmParams(
        existingRecipe
          ? {
              exposureEv: existingRecipe.exposureEv,
              dynamicRange: existingRecipe.dynamicRange,
              highlightTone: existingRecipe.highlightTone,
              shadowTone: existingRecipe.shadowTone,
              color: existingRecipe.color,
              colorChromeEffect: existingRecipe.colorChromeEffect,
              colorChromeBlue: existingRecipe.colorChromeBlue,
              wbMode: existingRecipe.wbMode,
              wbKelvin: existingRecipe.wbKelvin,
              wbShiftRed: existingRecipe.wbShiftRed,
              wbShiftBlue: existingRecipe.wbShiftBlue,
              clarity: existingRecipe.clarity,
              sharpness: existingRecipe.sharpness,
              noiseReduction: existingRecipe.noiseReduction,
              grain: existingRecipe.grain,
              grainSize: existingRecipe.grainSize,
            }
          : undefined,
      ),
    },
    future: [],
    lastCoalesce: null,
  }));

  const { name, filmStock, includeExposure, params } = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const filmScrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const stripWidthRef = useRef(0);
  const itemLayoutsRef = useRef<
    Partial<Record<FilmStockId, { x: number; width: number }>>
  >({});
  const hasInitialScrolledRef = useRef(false);

  const scrollToFilmStock = useCallback(
    (stock: FilmStockId, animated: boolean) => {
      const layout = itemLayoutsRef.current[stock];
      const stripWidth = stripWidthRef.current;
      if (!layout || stripWidth <= 0 || !filmScrollRef.current) return false;
      const targetX = Math.max(0, layout.x + layout.width / 2 - stripWidth / 2);
      filmScrollRef.current.scrollTo({ x: targetX, animated });
      return true;
    },
    [],
  );

  const maybeInitialScrollToFilmStock = useCallback(
    (stock: FilmStockId) => {
      if (hasInitialScrolledRef.current) return;
      if (scrollToFilmStock(stock, true)) {
        hasInitialScrolledRef.current = true;
      }
    },
    [scrollToFilmStock],
  );

  useEffect(() => {
    if (hasInitialScrolledRef.current) {
      scrollToFilmStock(filmStock, true);
    }
  }, [filmStock, scrollToFilmStock]);

  const commitSnapshot = useCallback(
    (
      updater: (curr: RecipeSnapshot) => RecipeSnapshot,
      coalesceKey?: string,
    ) => {
      const now = Date.now();
      setHistory((prev) => {
        const next = updater(prev.present);
        if (areSnapshotsEqual(prev.present, next)) {
          return prev;
        }
        const shouldCoalesce =
          coalesceKey != null &&
          prev.lastCoalesce?.key === coalesceKey &&
          now - prev.lastCoalesce.timestamp < COALESCE_WINDOW_MS;

        if (shouldCoalesce) {
          const previousBaseline = prev.past[prev.past.length - 1];
          if (previousBaseline && areSnapshotsEqual(next, previousBaseline)) {
            return {
              past: prev.past.slice(0, -1),
              present: next,
              future: [],
              lastCoalesce: null,
            };
          }
          return {
            ...prev,
            present: next,
            future: [],
            lastCoalesce: { key: coalesceKey, timestamp: now },
          };
        }

        const nextPast = [...prev.past, prev.present];
        if (nextPast.length > MAX_UNDO_HISTORY) {
          nextPast.shift();
        }
        return {
          past: nextPast,
          present: next,
          future: [],
          lastCoalesce: coalesceKey
            ? { key: coalesceKey, timestamp: now }
            : null,
        };
      });
    },
    [],
  );

  const handleParamsChange = useCallback(
    (patch: Partial<EditableFilmParams>) => {
      const keys = Object.keys(patch) as (keyof EditableFilmParams)[];
      const coalesceKey =
        keys.length === 1 && SLIDER_COALESCE_KEYS.has(keys[0])
          ? keys[0]
          : undefined;
      commitSnapshot(
        (curr) => ({ ...curr, params: { ...curr.params, ...patch } }),
        coalesceKey,
      );
    },
    [commitSnapshot],
  );

  const handleNameChange = useCallback(
    (text: string) => {
      const nextName = text.slice(0, 32);
      commitSnapshot((curr) => ({ ...curr, name: nextName }), "name");
    },
    [commitSnapshot],
  );

  const handleFilmStockChange = useCallback(
    (stock: FilmStockId) => {
      commitSnapshot((curr) => ({ ...curr, filmStock: stock }));
    },
    [commitSnapshot],
  );

  const handleIncludeExposureChange = useCallback(
    (include: boolean) => {
      commitSnapshot((curr) => ({ ...curr, includeExposure: include }));
    },
    [commitSnapshot],
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future],
        lastCoalesce: null,
      };
    });
    triggerDetentTick();
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const [next, ...restFuture] = prev.future;
      return {
        past: [...prev.past, prev.present],
        present: next,
        future: restFuture,
        lastCoalesce: null,
      };
    });
    triggerDetentTick();
  }, []);

  const handleClose = () => {
    setEditingRecipeId(null);
    router.back();
  };

  const handleSave = async () => {
    const fallbackName = `${FILM_STOCK_META[filmStock].displayName} C${slotNumber}`;
    const saved: CustomRecipe = {
      id: existingRecipe?.id ?? generateUuid(),
      name: name.trim() || fallbackName,
      filmStock,
      includeExposure,
      ...params,
      exposureEv: includeExposure ? params.exposureEv : 0,
      createdAt: existingRecipe?.createdAt ?? Date.now(),
    };
    await saveFullRecipe(saved, existingRecipe?.id ?? null);
    setEditingRecipeId(null);
    router.back();
  };

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: insets.top }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Top Bar */}
      <DarkroomHeader
        left={
          <>
            <HeaderIconButton onPress={handleClose}>
              <CloseIcon size={20} tint={DarkroomColors.pureWhite} />
            </HeaderIconButton>
            <HeaderTitle>Recipe</HeaderTitle>
          </>
        }
        right={
          <>
            <HeaderIconButton disabled={!canUndo} onPress={handleUndo}>
              <UndoIcon
                size={20}
                tint={canUndo ? DarkroomColors.pureWhite : DarkroomColors.muted}
              />
            </HeaderIconButton>
            <HeaderIconButton disabled={!canRedo} onPress={handleRedo}>
              <RedoIcon
                size={20}
                tint={canRedo ? DarkroomColors.pureWhite : DarkroomColors.muted}
              />
            </HeaderIconButton>
            <HeaderPillButton
              label="Save"
              variant="primary"
              onPress={handleSave}
            />
          </>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 20) + 16 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Name Input */}
        <View style={styles.nameBox}>
          <TextInput
            value={name}
            onChangeText={handleNameChange}
            maxLength={32}
            placeholder={`${FILM_STOCK_META[filmStock].displayName} C${slotNumber}`}
            placeholderTextColor={DarkroomColors.muted}
            selectionColor={DarkroomColors.pureWhite}
            style={styles.nameInput}
          />
        </View>

        {/* Film Simulation Canister Strip */}
        <ScrollView
          ref={filmScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filmStrip}
          onLayout={(e) => {
            stripWidthRef.current = e.nativeEvent.layout.width;
            maybeInitialScrollToFilmStock(filmStock);
          }}
        >
          {ORDERED_FILM_STOCKS.map((stock) => (
            <View
              key={stock}
              onLayout={(e) => {
                itemLayoutsRef.current[stock] = {
                  x: e.nativeEvent.layout.x,
                  width: e.nativeEvent.layout.width,
                };
                if (stock === filmStock) {
                  maybeInitialScrollToFilmStock(stock);
                }
              }}
            >
              <FilmCanisterItem
                stock={stock}
                selected={filmStock === stock}
                onPress={() => handleFilmStockChange(stock)}
              />
            </View>
          ))}
        </ScrollView>

        <HeaderDivider />

        <View style={styles.controlsList}>
          <FilmParamsControls
            params={params}
            onChange={handleParamsChange}
            exposureMode="optional-bottom"
            includeExposure={includeExposure}
            onIncludeExposureChange={handleIncludeExposureChange}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: DarkroomColors.pureBlack,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
    gap: 16,
  },
  nameBox: {
    marginHorizontal: 16,
    height: 46,
    borderRadius: DarkroomRadii.card,
    backgroundColor: DarkroomColors.surfaceLow,
    borderWidth: 1,
    borderColor: DarkroomColors.outline,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  nameInput: {
    color: DarkroomColors.pureWhite,
    fontFamily: DarkroomFonts.uiMedium,
    fontSize: 14,
    paddingVertical: 0,
  },
  filmStrip: {
    paddingHorizontal: 16,
    gap: 12,
    paddingVertical: 4,
  },
  controlsList: {
    paddingHorizontal: 16,
  },
});
