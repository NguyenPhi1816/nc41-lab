import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { PixelRatio, Platform } from 'react-native';
import { create } from 'zustand';

import {
  createFilmParams,
  DynamicRangeMode,
  FILM_STOCK_META,
  FilmStockId,
  Nc41EngineNative,
  type DevelopQueueState,
  type DevelopedPhotoPayload,
  type FilmParams,
  type LutEntry,
} from '@nc41-engine';
import {
  applyRecipeToFilmParams,
  createRecipeFromParams,
  DarkroomStorage,
  generateUuid,
  PhotoSource,
  toFileUri,
  updateRecipeFromParams,
  type CustomRecipe,
  type RecentEdit,
} from '@/storage/darkroomStorage';
import { fallbackLutEntries, toImageUri } from '@/utils/formatters';

const Nc41EngineModule = Nc41EngineNative;
const viewerPreviewJobs = new Map<string, Promise<string | null>>();

// Progressive detail: once the user zooms past this level in the editor, ask
// the native engine to swap the half-res texture for a full-res decode.
const EDITOR_FULLRES_ZOOM = 1.8;
let editorFullResRequested = false;
function requestEditorFullRes(zoom: number): void {
  if (editorFullResRequested || zoom < EDITOR_FULLRES_ZOOM) return;
  const upgrade = Nc41EngineModule?.upgradeEditorResolution;
  if (!Nc41EngineModule || !upgrade) return;
  editorFullResRequested = true;
  upgrade.call(Nc41EngineModule).catch(() => {
    editorFullResRequested = false;
  });
}

export type HomeTab = 'DARKROOM' | 'RECIPES';

export interface ActiveEditorSession {
  recentId: string | null;
  rawFilePath: string | null;
  displayName: string;
  exifText: string;
  megapixelsText: string;
  filmStock: FilmStockId;
  lutAssetPath: string | null;
  lutExpectsSrgb: boolean;
  activeRecipeId: string | null;
  params: FilmParams;
  zoomScale: number;
  panX: number;
  panY: number;
  isComparingToggle: boolean;
  hasImage: boolean;
  hasUnsavedThumbChanges: boolean;
}

const DEFAULT_EDITOR_SESSION: ActiveEditorSession = {
  recentId: null,
  rawFilePath: null,
  displayName: 'photo.raf',
  exifText: 'NO IMAGE',
  megapixelsText: '24MP',
  filmStock: FilmStockId.CLASSIC_NEG,
  lutAssetPath: null,
  lutExpectsSrgb: true,
  activeRecipeId: null,
  params: createFilmParams(),
  zoomScale: 1,
  panX: 0,
  panY: 0,
  isComparingToggle: false,
  hasImage: false,
  hasUnsavedThumbChanges: false,
};

const DEFAULT_DEVELOP_STATE: DevelopQueueState = {
  pendingCount: 0,
  progress: 0,
  lastThumbPath: null,
  lastThumbVersion: 0,
  lastSavedUri: null,
  lastSavedPath: null,
  lastPhotoId: null,
  lastError: null,
};

interface DarkroomStoreState {
  initialized: boolean;
  recipes: CustomRecipe[];
  recentEdits: RecentEdit[];
  officialLuts: LutEntry[];
  cacheSizeMb: number;
  busyMessage: string | null;
  toastMessage: string | null;
  toastVersion: number;
  activeHomeTab: HomeTab;
  pendingRecipeToApply: CustomRecipe | null;
  hasPreImageEdits: boolean;
  editingRecipeId: string | null;
  viewerPhotoId: string | null;
  viewerPhotoListIds: string[] | null;
  developQueueState: DevelopQueueState;
  activeEditorSession: ActiveEditorSession;

  hydrate: () => Promise<void>;
  setActiveHomeTab: (tab: HomeTab) => void;
  setPendingRecipeToApply: (recipe: CustomRecipe | null) => void;
  prepareEmptyEditor: (recipeToApply?: CustomRecipe | null) => void;
  setEditingRecipeId: (id: string | null) => void;
  setViewerTarget: (photoId: string | null, listIds?: string[] | null) => void;
  showToast: (message: string) => void;
  clearToast: () => void;

  // Editor actions
  openRawUriInEditor: (
    uri: string,
    displayName?: string | null,
    recipeToApply?: CustomRecipe | null
  ) => Promise<boolean>;
  openRecentInEditor: (
    edit: RecentEdit,
    recipeToApply?: CustomRecipe | null
  ) => Promise<boolean>;
  selectEditorFilm: (entry: LutEntry) => Promise<void>;
  applyEditorParams: (nextParams: FilmParams, markThumbDirty?: boolean) => void;
  previewEditorParams: (nextParams: FilmParams) => void;
  resetEditorParams: () => void;
  setEditorComparingToggle: (active: boolean) => void;
  setEditorViewport: (zoom: number, panX: number, panY: number) => void;
  /** Pushes viewport to the native engine only (no store write / re-render). Returns clamped values in dp. */
  previewEditorViewport: (
    zoom: number,
    panX: number,
    panY: number
  ) => { zoom: number; panX: number; panY: number };
  leaveEditor: () => Promise<void>;
  exportEditorFullRes: (savedRecipeLabel?: string | null) => Promise<void>;

  // Recipe actions
  saveOrUpdateRecipe: (options: {
    name: string;
    filmStock?: FilmStockId;
    params?: FilmParams;
    includeExposure: boolean;
    updateRecipeId?: string | null;
    linkToEditor?: boolean;
  }) => Promise<{ recipe: CustomRecipe; slotTag: string; updated: boolean }>;
  saveFullRecipe: (recipe: CustomRecipe, existingId?: string | null) => Promise<number>;
  renameRecipe: (recipeId: string, newName: string) => Promise<void>;
  duplicateRecipe: (recipe: CustomRecipe) => Promise<void>;
  deleteRecipe: (recipeId: string) => Promise<void>;
  saveRecipeFromViewerPhoto: (edit: RecentEdit, name: string) => Promise<void>;

  // Recent photo actions
  deleteRecentEdits: (targets: RecentEdit[]) => Promise<void>;
  shareRecentPhotos: (targets: RecentEdit[]) => Promise<void>;
  ensureViewerPreview: (
    photo: RecentEdit,
    maxEdge: number
  ) => Promise<string | null>;
  exportRecentPhotosBatch: (targets: RecentEdit[]) => Promise<void>;
  clearRecentCache: () => Promise<void>;
  refreshCacheSize: () => Promise<void>;
}

let listenersAttached = false;

function getFileExtensionLower(nameOrPath: string, fallback = 'raf'): string {
  const clean = nameOrPath.split('?')[0].split('#')[0];
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return fallback;
  return clean.slice(dot + 1).toLowerCase().trim() || fallback;
}

function getFileNameFromUri(uri: string, fallback = 'photo.raf'): string {
  const clean = uri.split('?')[0].split('#')[0];
  const slash = clean.lastIndexOf('/');
  const segment = slash >= 0 ? clean.slice(slash + 1) : clean;
  try {
    return decodeURIComponent(segment) || fallback;
  } catch {
    return segment || fallback;
  }
}

async function ensurePhotoLibraryWritePermission(): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  if (Platform.OS === 'android' && Number(Platform.Version) >= 29) {
    // Android 10+ uses Scoped Storage / MediaStore directly in native OffscreenExporter
    return true;
  }
  try {
    const res = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
    return res.granted || res.status === MediaLibrary.PermissionStatus.GRANTED;
  } catch {
    return true;
  }
}

export const useDarkroomStore = create<DarkroomStoreState>((set, get) => {
  const showToast = (message: string) => {
    set((state) => ({
      toastMessage: message,
      toastVersion: state.toastVersion + 1,
    }));
  };

  const persistRecipes = async (updated: CustomRecipe[]) => {
    set({ recipes: updated });
    await DarkroomStorage.saveRecipes(updated);
  };

  const persistRecents = async (updated: RecentEdit[]) => {
    const sorted = [...updated].sort((a, b) => b.updatedAt - a.updatedAt);
    set({ recentEdits: sorted });
    await DarkroomStorage.saveRecentEdits(sorted);
    const cacheSizeMb = await DarkroomStorage.recentCacheSizeMb();
    set({ cacheSizeMb });
  };

  const upsertRecentEntry = async (params: {
    id: string;
    rawFilePath: string;
    thumbnailPath: string;
    displayName: string;
    exifSummary: string;
    megapixelsText: string;
    filmStock: FilmStockId;
    filmParams: FilmParams;
    activeRecipeId?: string | null;
    source?: PhotoSource;
    exportedUri?: string | null;
    createdAt?: number;
  }) => {
    const currentList = get().recentEdits;
    const existing = currentList.find((r) => r.id === params.id);
    const now = Date.now();
    const entry: RecentEdit = {
      id: params.id,
      rawFilePath: params.rawFilePath,
      thumbnailPath: params.thumbnailPath,
      displayName: params.displayName,
      exifSummary: params.exifSummary,
      megapixelsText: params.megapixelsText,
      filmStock: params.filmStock,
      params: { ...params.filmParams, showOriginal: false },
      activeRecipeId:
        params.activeRecipeId !== undefined
          ? params.activeRecipeId
          : existing?.activeRecipeId ?? null,
      source: params.source ?? existing?.source ?? PhotoSource.IMPORTED,
      exportedUri:
        params.exportedUri !== undefined
          ? params.exportedUri
          : existing?.exportedUri ?? null,
      createdAt: params.createdAt ?? existing?.createdAt ?? now,
      updatedAt: now,
    };
    const nextList = [entry, ...currentList.filter((r) => r.id !== params.id)];
    await persistRecents(nextList);
  };

  const attachEngineListenersOnce = () => {
    if (listenersAttached || !Nc41EngineModule?.addListener) return;
    listenersAttached = true;

    Nc41EngineModule.addListener(
      'onDevelopQueueState',
      (queueState: DevelopQueueState) => {
        set({ developQueueState: queueState });
        if (queueState.lastError) {
          showToast(`Develop error: ${queueState.lastError}`);
        }
      }
    );

    Nc41EngineModule.addListener(
      'onPhotoDeveloped',
      async (payload: DevelopedPhotoPayload) => {
        const entry: RecentEdit = {
          id: payload.id,
          rawFilePath: payload.rawFilePath,
          thumbnailPath: payload.thumbnailPath,
          displayName: payload.displayName,
          exifSummary: payload.exifSummary,
          megapixelsText: payload.megapixelsText,
          filmStock: payload.filmStock,
          params: { ...payload.params, showOriginal: false },
          activeRecipeId: payload.activeRecipeId ?? null,
          source:
            payload.source === 'CAMERA'
              ? PhotoSource.CAMERA
              : PhotoSource.IMPORTED,
          exportedUri: payload.exportedUri ?? null,
          createdAt: payload.createdAt,
          updatedAt: payload.updatedAt,
        };
        try {
          const updated = await DarkroomStorage.appendRecentEdit(entry);
          const sorted = [...updated].sort((a, b) => b.updatedAt - a.updatedAt);
          const cacheSizeMb = await DarkroomStorage.recentCacheSizeMb();
          set({ recentEdits: sorted, cacheSizeMb });
        } catch {
          set((state) => ({
            recentEdits: [
              entry,
              ...state.recentEdits.filter((item) => item.id !== entry.id),
            ].sort((a, b) => b.updatedAt - a.updatedAt),
          }));
        }
      }
    );
  };

  const resolveLutEntryForStock = (stock: FilmStockId): LutEntry | null => {
    const luts = get().officialLuts;
    return luts.find((l) => l.stockId === stock) ?? luts[0] ?? null;
  };

  const openInternalIntoEditor = async (options: {
    recentId: string;
    rawFilePath: string;
    displayName: string;
    existingRecent?: RecentEdit | null;
    recipeToApply?: CustomRecipe | null;
  }): Promise<boolean> => {
    if (!Nc41EngineModule) {
      showToast('Native RAW engine unavailable');
      return false;
    }
    set({ busyMessage: 'Decoding RAW...' });
    try {
      const prevSession = get().activeEditorSession;
      const wasPreImageCustomized =
        !prevSession.hasImage && get().hasPreImageEdits;
      const decoded = await Nc41EngineModule.loadRawIntoEditor(
        options.rawFilePath,
        true
      );
      editorFullResRequested = false;
      const targetStock =
        options.recipeToApply?.filmStock ??
        options.existingRecent?.filmStock ??
        prevSession.filmStock ??
        FilmStockId.CLASSIC_NEG;

      const lutEntry = resolveLutEntryForStock(targetStock);
      const lutAssetPath = lutEntry?.assetPath || null;
      const lutInfo = lutAssetPath
        ? await Nc41EngineModule.setEditorLut(lutAssetPath)
        : await Nc41EngineModule.setEditorLut(null);

      const autoDr =
        decoded.dynamicRange >= 350
          ? DynamicRangeMode.DR400
          : decoded.dynamicRange >= 180
            ? DynamicRangeMode.DR200
            : DynamicRangeMode.DR100;

      const lutExpectsSrgb = lutInfo ? !lutInfo.isLinearInputDefault : true;

      const baseWithWb = createFilmParams({
        dynamicRange: autoDr,
        wbWhiteR: decoded.wbWhiteR,
        wbWhiteG: decoded.wbWhiteG,
        wbWhiteB: decoded.wbWhiteB,
        wbAmbR: decoded.wbAmbR,
        wbAmbG: decoded.wbAmbG,
        wbAmbB: decoded.wbAmbB,
        lutStrength: 1.0,
        lutExpectsSrgb,
        showOriginal: false,
      });

      const finalParams: FilmParams = options.recipeToApply
        ? applyRecipeToFilmParams(options.recipeToApply, baseWithWb)
        : options.existingRecent
          ? {
              ...options.existingRecent.params,
              wbWhiteR: decoded.wbWhiteR,
              wbWhiteG: decoded.wbWhiteG,
              wbWhiteB: decoded.wbWhiteB,
              wbAmbR: decoded.wbAmbR,
              wbAmbG: decoded.wbAmbG,
              wbAmbB: decoded.wbAmbB,
              lutStrength: 1.0,
              lutExpectsSrgb,
              showOriginal: false,
            }
          : wasPreImageCustomized
            ? {
                ...prevSession.params,
                wbWhiteR: decoded.wbWhiteR,
                wbWhiteG: decoded.wbWhiteG,
                wbWhiteB: decoded.wbWhiteB,
                wbAmbR: decoded.wbAmbR,
                wbAmbG: decoded.wbAmbG,
                wbAmbB: decoded.wbAmbB,
                lutStrength: 1.0,
                lutExpectsSrgb,
                showOriginal: false,
              }
            : baseWithWb;

      Nc41EngineModule.updateEditorParams(finalParams);
      Nc41EngineModule.setEditorViewport(1, 0, 0);

      const thumbFile = DarkroomStorage.thumbnailFileFor(options.recentId);
      const shouldRenderThumb =
        !options.existingRecent ||
        !thumbFile.exists ||
        Boolean(options.recipeToApply);

      if (shouldRenderThumb) {
        await Nc41EngineModule.renderThumbnail({
          filePath: options.rawFilePath,
          lutAssetPath,
          params: finalParams,
          outPath: thumbFile.uri,
          maxEdge: 540,
          halfSize: true,
        }).catch(() => null);
      }

      const resolvedRecipeId = options.recipeToApply
        ? options.recipeToApply.id
        : options.existingRecent
          ? options.existingRecent.activeRecipeId ?? null
          : wasPreImageCustomized
            ? prevSession.activeRecipeId
            : null;

      set({
        pendingRecipeToApply: null,
        hasPreImageEdits: false,
        activeEditorSession: {
          recentId: options.recentId,
          rawFilePath: options.rawFilePath,
          displayName: options.displayName,
          exifText: decoded.exifSummary || 'RAW',
          megapixelsText: decoded.megapixelsText || '24MP',
          filmStock: targetStock,
          lutAssetPath,
          lutExpectsSrgb,
          activeRecipeId: resolvedRecipeId,
          params: finalParams,
          zoomScale: 1,
          panX: 0,
          panY: 0,
          isComparingToggle: false,
          hasImage: true,
          hasUnsavedThumbChanges: false,
        },
      });

      await upsertRecentEntry({
        id: options.recentId,
        rawFilePath: options.rawFilePath,
        thumbnailPath: thumbFile.uri,
        displayName: options.displayName,
        exifSummary: decoded.exifSummary || 'RAW',
        megapixelsText: decoded.megapixelsText || '24MP',
        filmStock: targetStock,
        filmParams: finalParams,
        activeRecipeId: resolvedRecipeId,
        source: options.existingRecent?.source ?? PhotoSource.IMPORTED,
        exportedUri: options.existingRecent?.exportedUri,
        createdAt: options.existingRecent?.createdAt,
      });

      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Open failed: ${msg}`);
      return false;
    } finally {
      set({ busyMessage: null });
    }
  };

  return {
    initialized: false,
    recipes: [],
    recentEdits: [],
    officialLuts: fallbackLutEntries(),
    cacheSizeMb: 0,
    busyMessage: null,
    toastMessage: null,
    toastVersion: 0,
    activeHomeTab: 'DARKROOM',
    pendingRecipeToApply: null,
    hasPreImageEdits: false,
    editingRecipeId: null,
    viewerPhotoId: null,
    viewerPhotoListIds: null,
    developQueueState: DEFAULT_DEVELOP_STATE,
    activeEditorSession: DEFAULT_EDITOR_SESSION,

    hydrate: async () => {
      attachEngineListenersOnce();
      try {
        const [recipes, recentEdits, cacheSizeMb, nativeLuts] = await Promise.all([
          DarkroomStorage.loadRecipes(),
          DarkroomStorage.loadRecentEdits(),
          DarkroomStorage.recentCacheSizeMb(),
          Nc41EngineModule
            ? Nc41EngineModule.listOfficialLuts().catch(() => [])
            : Promise.resolve([]),
        ]);
        const officialLuts =
          nativeLuts.length > 0 ? nativeLuts : fallbackLutEntries();
        const defaultLut =
          officialLuts.find((l) => l.stockId === FilmStockId.CLASSIC_NEG) ??
          officialLuts[0] ??
          null;

        set((state) => ({
          initialized: true,
          recipes,
          recentEdits: [...recentEdits].sort((a, b) => b.updatedAt - a.updatedAt),
          officialLuts,
          cacheSizeMb,
          activeEditorSession: state.activeEditorSession.hasImage
            ? state.activeEditorSession
            : {
                ...state.activeEditorSession,
                filmStock: defaultLut?.stockId ?? FilmStockId.CLASSIC_NEG,
                lutAssetPath: defaultLut?.assetPath || null,
              },
        }));
      } catch {
        set({ initialized: true });
      }
    },

    setActiveHomeTab: (tab) => set({ activeHomeTab: tab }),
    setPendingRecipeToApply: (recipe) => set({ pendingRecipeToApply: recipe }),
    prepareEmptyEditor: (recipeToApply = null) => {
      const targetStock =
        recipeToApply?.filmStock ?? FilmStockId.CLASSIC_NEG;
      const defaultLut = resolveLutEntryForStock(targetStock);
      const initialParams = recipeToApply
        ? applyRecipeToFilmParams(recipeToApply, createFilmParams())
        : createFilmParams();
      Nc41EngineModule?.setEditorViewport(1, 0, 0);
      set({
        pendingRecipeToApply: recipeToApply ?? null,
        hasPreImageEdits: false,
        activeEditorSession: {
          ...DEFAULT_EDITOR_SESSION,
          filmStock: defaultLut?.stockId ?? targetStock,
          lutAssetPath: defaultLut?.assetPath ?? null,
          activeRecipeId: recipeToApply?.id ?? null,
          params: initialParams,
          hasImage: false,
          hasUnsavedThumbChanges: false,
        },
      });
    },
    setEditingRecipeId: (id) => set({ editingRecipeId: id }),
    setViewerTarget: (photoId, listIds = null) =>
      set({ viewerPhotoId: photoId, viewerPhotoListIds: listIds }),
    showToast,
    clearToast: () => set({ toastMessage: null }),

    openRawUriInEditor: async (uri, displayName, recipeToApply = null) => {
      const recentId = generateUuid();
      const resolvedName =
        displayName?.trim() || getFileNameFromUri(uri, 'photo.raf');
      const ext = getFileExtensionLower(resolvedName, 'raf');
      set({ busyMessage: 'Decoding RAW...' });
      try {
        const copied = await DarkroomStorage.copyUriToRecentRaw(
          uri,
          recentId,
          ext
        );
        return await openInternalIntoEditor({
          recentId,
          rawFilePath: copied.uri,
          displayName: resolvedName,
          existingRecent: null,
          recipeToApply,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Import failed: ${msg}`);
        set({ busyMessage: null });
        return false;
      }
    },

    openRecentInEditor: async (edit, recipeToApply = null) => {
      const fileUri = toFileUri(edit.rawFilePath);
      const rawFile = new File(fileUri);
      if (!rawFile.exists) {
        showToast('Cached RAW file not found');
        return false;
      }
      set({
        pendingRecipeToApply: null,
        hasPreImageEdits: false,
      });
      return openInternalIntoEditor({
        recentId: edit.id,
        rawFilePath: rawFile.uri,
        displayName: edit.displayName,
        existingRecent: edit,
        recipeToApply,
      });
    },

    selectEditorFilm: async (entry) => {
      const current = get().activeEditorSession;
      set((state) => ({
        pendingRecipeToApply: !current.hasImage
          ? null
          : state.pendingRecipeToApply,
        hasPreImageEdits: !current.hasImage ? true : state.hasPreImageEdits,
        activeEditorSession: {
          ...current,
          filmStock: entry.stockId,
          lutAssetPath: entry.assetPath || null,
        },
      }));
      if (!Nc41EngineModule) return;
      try {
        const lutInfo = entry.assetPath
          ? await Nc41EngineModule.setEditorLut(entry.assetPath)
          : await Nc41EngineModule.setEditorLut(null);
        const lutExpectsSrgb = lutInfo ? !lutInfo.isLinearInputDefault : true;
        const latest = get().activeEditorSession;
        const nextParams: FilmParams = {
          ...latest.params,
          lutStrength: 1.0,
          lutExpectsSrgb,
        };
        Nc41EngineModule.updateEditorParams(nextParams);
        set({
          activeEditorSession: {
            ...latest,
            lutExpectsSrgb,
            params: nextParams,
            hasUnsavedThumbChanges: latest.hasImage
              ? true
              : latest.hasUnsavedThumbChanges,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`LUT error: ${msg}`);
      }
    },

    applyEditorParams: (nextParams, markThumbDirty = true) => {
      const session = get().activeEditorSession;
      set((state) => ({
        pendingRecipeToApply: !session.hasImage
          ? null
          : state.pendingRecipeToApply,
        hasPreImageEdits: !session.hasImage ? true : state.hasPreImageEdits,
        activeEditorSession: {
          ...session,
          params: nextParams,
          hasUnsavedThumbChanges:
            markThumbDirty && session.hasImage
              ? true
              : session.hasUnsavedThumbChanges,
        },
      }));
      Nc41EngineModule?.updateEditorParams(nextParams);
    },

    previewEditorParams: (nextParams) => {
      // Live GPU preview only: no store update, so dragging a slider does not
      // re-render the UI. The final value is committed via applyEditorParams.
      if (!get().activeEditorSession.hasImage) return;
      Nc41EngineModule?.updateEditorParams(nextParams);
    },

    resetEditorParams: () => {
      const session = get().activeEditorSession;
      const resetParams = createFilmParams({
        lutStrength: 1.0,
        lutExpectsSrgb: session.lutExpectsSrgb,
        wbWhiteR: session.params.wbWhiteR,
        wbWhiteG: session.params.wbWhiteG,
        wbWhiteB: session.params.wbWhiteB,
        wbAmbR: session.params.wbAmbR,
        wbAmbG: session.params.wbAmbG,
        wbAmbB: session.params.wbAmbB,
        showOriginal: false,
      });
      set({
        activeEditorSession: {
          ...session,
          isComparingToggle: false,
          params: resetParams,
          hasUnsavedThumbChanges: session.hasImage
            ? true
            : session.hasUnsavedThumbChanges,
        },
      });
      Nc41EngineModule?.updateEditorParams(resetParams);
    },

    setEditorComparingToggle: (active) => {
      const session = get().activeEditorSession;
      const nextParams: FilmParams = {
        ...session.params,
        showOriginal: active,
      };
      set({
        activeEditorSession: {
          ...session,
          isComparingToggle: active,
          params: nextParams,
        },
      });
      Nc41EngineModule?.updateEditorParams(nextParams);
    },

    previewEditorViewport: (zoom, panX, panY) => {
      const pxScale = Platform.OS === 'android' ? PixelRatio.get() : 1;
      const clamped = Nc41EngineModule
        ? Nc41EngineModule.setEditorViewport(
            zoom,
            panX * pxScale,
            panY * pxScale
          )
        : { zoom: Math.min(Math.max(zoom, 1), 8), panX, panY };
      return {
        zoom: clamped.zoom,
        panX: clamped.panX / pxScale,
        panY: clamped.panY / pxScale,
      };
    },

    setEditorViewport: (zoom, panX, panY) => {
      const pxScale = Platform.OS === 'android' ? PixelRatio.get() : 1;
      const clamped = Nc41EngineModule
        ? Nc41EngineModule.setEditorViewport(
            zoom,
            panX * pxScale,
            panY * pxScale
          )
        : { zoom: Math.min(Math.max(zoom, 1), 8), panX, panY };
      requestEditorFullRes(clamped.zoom);
      set((state) => ({
        activeEditorSession: {
          ...state.activeEditorSession,
          zoomScale: clamped.zoom,
          panX: clamped.panX / pxScale,
          panY: clamped.panY / pxScale,
        },
      }));
    },

    leaveEditor: async () => {
      const snap = get().activeEditorSession;
      Nc41EngineModule?.setEditorViewport(1, 0, 0);
      set({
        pendingRecipeToApply: null,
        hasPreImageEdits: false,
        activeEditorSession: {
          ...snap,
          zoomScale: 1,
          panX: 0,
          panY: 0,
          hasUnsavedThumbChanges: false,
        },
      });

      if (!snap.hasImage || !snap.recentId || !snap.rawFilePath) return;
      const thumbFile = DarkroomStorage.thumbnailFileFor(snap.recentId);
      const cleanParams: FilmParams = { ...snap.params, showOriginal: false };

      await upsertRecentEntry({
        id: snap.recentId,
        rawFilePath: snap.rawFilePath,
        thumbnailPath: thumbFile.uri,
        displayName: snap.displayName,
        exifSummary: snap.exifText,
        megapixelsText: snap.megapixelsText,
        filmStock: snap.filmStock,
        filmParams: cleanParams,
        activeRecipeId: snap.activeRecipeId,
      });

      if (snap.hasUnsavedThumbChanges && Nc41EngineModule) {
        try {
          await Nc41EngineModule.renderThumbnail({
            filePath: snap.rawFilePath,
            lutAssetPath: snap.lutAssetPath,
            params: cleanParams,
            outPath: thumbFile.uri,
            maxEdge: 540,
            halfSize: true,
          });
          await upsertRecentEntry({
            id: snap.recentId,
            rawFilePath: snap.rawFilePath,
            thumbnailPath: thumbFile.uri,
            displayName: snap.displayName,
            exifSummary: snap.exifText,
            megapixelsText: snap.megapixelsText,
            filmStock: snap.filmStock,
            filmParams: cleanParams,
            activeRecipeId: snap.activeRecipeId,
          });
        } catch {
          // Thumbnail refresh best-effort
        }
      }
    },

    exportEditorFullRes: async (savedRecipeLabel = null) => {
      const snap = get().activeEditorSession;
      if (!snap.hasImage || !snap.rawFilePath || !Nc41EngineModule) return;

      const permitted = await ensurePhotoLibraryWritePermission();
      if (!permitted) {
        showToast('Photo library permission required');
        return;
      }

      set({ busyMessage: 'Exporting JPEG...' });
      try {
        const cleanParams: FilmParams = { ...snap.params, showOriginal: false };
        const thumbFile = snap.recentId
          ? DarkroomStorage.thumbnailFileFor(snap.recentId)
          : null;
        const lutLabel = FILM_STOCK_META[snap.filmStock].displayName;
        const result = await Nc41EngineModule.exportJpeg({
          filePath: snap.rawFilePath,
          lutAssetPath: snap.lutAssetPath,
          params: cleanParams,
          lutLabel,
          thumbnailOutPath: thumbFile?.uri ?? null,
          thumbnailMaxEdge: 540,
        });

        if (snap.recentId && thumbFile) {
          set((state) => ({
            activeEditorSession: {
              ...state.activeEditorSession,
              hasUnsavedThumbChanges: false,
            },
          }));
          await upsertRecentEntry({
            id: snap.recentId,
            rawFilePath: snap.rawFilePath,
            thumbnailPath: thumbFile.uri,
            displayName: snap.displayName,
            exifSummary: snap.exifText,
            megapixelsText: snap.megapixelsText,
            filmStock: snap.filmStock,
            filmParams: cleanParams,
            activeRecipeId: snap.activeRecipeId,
            exportedUri: result.contentUri ?? undefined,
          });
        }

        if (savedRecipeLabel) {
          showToast(`Saved ${savedRecipeLabel} · ${result.displayPath}`);
        } else {
          showToast(`Saved: ${result.displayPath}`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Export failed: ${msg}`);
      } finally {
        set({ busyMessage: null });
      }
    },

    saveOrUpdateRecipe: async ({
      name,
      filmStock,
      params,
      includeExposure,
      updateRecipeId = null,
      linkToEditor = true,
    }) => {
      const session = get().activeEditorSession;
      const targetStock = filmStock ?? session.filmStock;
      const targetParams = params ?? session.params;
      const recipes = get().recipes;
      const existingIdx = updateRecipeId
        ? recipes.findIndex((r) => r.id === updateRecipeId)
        : -1;

      if (existingIdx >= 0) {
        const updatedRecipe = updateRecipeFromParams(
          recipes[existingIdx],
          name,
          targetStock,
          targetParams,
          includeExposure
        );
        const updatedList = [...recipes];
        updatedList[existingIdx] = updatedRecipe;
        await persistRecipes(updatedList);
        if (linkToEditor) {
          set((state) => ({
            activeEditorSession: {
              ...state.activeEditorSession,
              activeRecipeId: updatedRecipe.id,
            },
          }));
        }
        return {
          recipe: updatedRecipe,
          slotTag: `C${existingIdx + 1}`,
          updated: true,
        };
      }

      const newRecipe = createRecipeFromParams(
        name,
        targetStock,
        targetParams,
        includeExposure
      );
      const nextSlot = recipes.length + 1;
      await persistRecipes([...recipes, newRecipe]);
      if (linkToEditor) {
        set((state) => ({
          activeEditorSession: {
            ...state.activeEditorSession,
            activeRecipeId: newRecipe.id,
          },
        }));
      }
      return {
        recipe: newRecipe,
        slotTag: `C${nextSlot}`,
        updated: false,
      };
    },

    saveFullRecipe: async (recipe, existingId = null) => {
      const recipes = get().recipes;
      const idx = existingId
        ? recipes.findIndex((r) => r.id === existingId)
        : -1;
      if (idx >= 0) {
        const updated = [...recipes];
        updated[idx] = recipe;
        await persistRecipes(updated);
        showToast(`Updated C${idx + 1} · ${recipe.name}`);
        return idx + 1;
      }
      const nextSlot = recipes.length + 1;
      await persistRecipes([...recipes, recipe]);
      showToast(`Saved C${nextSlot} · ${recipe.name}`);
      return nextSlot;
    },

    renameRecipe: async (recipeId, newName) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const updated = get().recipes.map((r) =>
        r.id === recipeId ? { ...r, name: trimmed } : r
      );
      await persistRecipes(updated);
      showToast(`Renamed to ${trimmed}`);
    },

    duplicateRecipe: async (recipe) => {
      const copy: CustomRecipe = {
        ...recipe,
        id: generateUuid(),
        name: `${recipe.name} Copy`.slice(0, 32),
        createdAt: Date.now(),
      };
      await persistRecipes([...get().recipes, copy]);
      showToast(`Duplicated ${copy.name}`);
    },

    deleteRecipe: async (recipeId) => {
      const target = get().recipes.find((r) => r.id === recipeId);
      const updated = get().recipes.filter((r) => r.id !== recipeId);
      await persistRecipes(updated);
      if (get().activeEditorSession.activeRecipeId === recipeId) {
        set((state) => ({
          activeEditorSession: {
            ...state.activeEditorSession,
            activeRecipeId: null,
          },
        }));
      }
      if (target) {
        showToast(`Deleted ${target.name}`);
      }
    },

    saveRecipeFromViewerPhoto: async (edit, name) => {
      const newRecipe = createRecipeFromParams(
        name,
        edit.filmStock,
        edit.params,
        false
      );
      const updatedRecipes = [...get().recipes, newRecipe];
      await persistRecipes(updatedRecipes);
      const updatedRecents = get().recentEdits.map((item) =>
        item.id === edit.id ? { ...item, activeRecipeId: newRecipe.id } : item
      );
      await persistRecents(updatedRecents);
      showToast(`Saved C${updatedRecipes.length} · ${name}`);
    },

    deleteRecentEdits: async (targets) => {
      if (targets.length === 0) return;
      const targetIds = new Set(targets.map((t) => t.id));
      const activeId = get().activeEditorSession.recentId;
      if (activeId && targetIds.has(activeId)) {
        set({ activeEditorSession: DEFAULT_EDITOR_SESSION });
      }
      const remaining = get().recentEdits.filter((e) => !targetIds.has(e.id));
      set({ recentEdits: remaining });
      for (const item of targets) {
        await DarkroomStorage.deletePhotoAssets(item);
      }
      await persistRecents(remaining);
      showToast(
        targets.length === 1
          ? `Deleted ${targets[0].displayName}`
          : `Deleted ${targets.length} photos`
      );
    },

    ensureViewerPreview: (photo, maxEdge) => {
      if (!Nc41EngineModule) return Promise.resolve(null);
      const edge = Math.round(maxEdge);
      const key = `${photo.id}_${photo.updatedAt}_${edge}`;
      const pending = viewerPreviewJobs.get(key);
      if (pending) return pending;
      const job = (async () => {
        try {
          const dir = new Directory(Paths.cache, 'viewer_previews');
          if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
          const outFile = new File(dir, `${key}.jpg`);
          if (!outFile.exists) {
            // Drop stale previews of this photo from older edits
            for (const entry of dir.list()) {
              if (
                entry instanceof File &&
                entry.name.startsWith(`${photo.id}_`) &&
                !entry.name.startsWith(`${photo.id}_${photo.updatedAt}_`)
              ) {
                try {
                  entry.delete();
                } catch {
                  // ignore
                }
              }
            }
            const lutEntry = resolveLutEntryForStock(photo.filmStock);
            await Nc41EngineModule.renderThumbnail({
              filePath: toImageUri(photo.rawFilePath) ?? photo.rawFilePath,
              lutAssetPath: lutEntry?.assetPath ?? null,
              params: { ...photo.params, showOriginal: false },
              outPath: outFile.uri,
              maxEdge: edge,
              halfSize: edge <= 3000,
            });
          }
          return outFile.exists ? outFile.uri : null;
        } catch {
          return null;
        } finally {
          viewerPreviewJobs.delete(key);
        }
      })();
      viewerPreviewJobs.set(key, job);
      return job;
    },

    shareRecentPhotos: async (targets) => {
      if (targets.length === 0 || get().busyMessage) return;
      set({
        busyMessage:
          targets.length === 1
            ? 'Preparing photo...'
            : `Preparing ${targets.length} photos...`,
      });
      try {
        const available = await Sharing.isAvailableAsync();
        if (!available) {
          showToast('Sharing unavailable on this device');
          return;
        }
        const shareDir = new Directory(Paths.cache, 'shared');
        if (!shareDir.exists) {
          shareDir.create({ intermediates: true, idempotent: true });
        }

        const outUris: string[] = [];
        for (const photo of targets) {
          const outFile = new File(
            shareDir,
            `${photo.id}_${photo.updatedAt}.jpg`
          );
          if (!outFile.exists && Nc41EngineModule) {
            const lutEntry = resolveLutEntryForStock(photo.filmStock);
            await Nc41EngineModule.renderThumbnail({
              filePath: toImageUri(photo.rawFilePath) ?? photo.rawFilePath,
              lutAssetPath: lutEntry?.assetPath ?? null,
              params: { ...photo.params, showOriginal: false },
              outPath: outFile.uri,
              maxEdge: 2400,
              halfSize: true,
            }).catch(() => null);
          }
          if (outFile.exists) {
            outUris.push(outFile.uri);
          } else {
            const thumbUri = toImageUri(photo.thumbnailPath);
            if (thumbUri && new File(thumbUri).exists) {
              outUris.push(thumbUri);
            }
          }
        }

        if (outUris.length === 0) {
          showToast('No shareable images found');
          return;
        }

        // Clear overlay before presenting OS share sheet
        set({ busyMessage: null });
        for (const uri of outUris) {
          await Sharing.shareAsync(uri, {
            mimeType: 'image/jpeg',
            UTI: 'public.jpeg',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Share failed: ${msg}`);
      } finally {
        set({ busyMessage: null });
      }
    },

    exportRecentPhotosBatch: async (targets) => {
      if (targets.length === 0 || get().busyMessage || !Nc41EngineModule) {
        return;
      }
      const permitted = await ensurePhotoLibraryWritePermission();
      if (!permitted) {
        showToast('Photo library permission required');
        return;
      }

      set({
        busyMessage:
          targets.length === 1
            ? 'Exporting photo...'
            : `Exporting ${targets.length} photos...`,
      });
      try {
        const updatedMap = new Map<string, RecentEdit>();
        for (const photo of targets) {
          const lutEntry = resolveLutEntryForStock(photo.filmStock);
          const thumbFile = DarkroomStorage.thumbnailFileFor(photo.id);
          const result = await Nc41EngineModule.exportJpeg({
            filePath: toImageUri(photo.rawFilePath) ?? photo.rawFilePath,
            lutAssetPath: lutEntry?.assetPath ?? null,
            params: { ...photo.params, showOriginal: false },
            lutLabel: FILM_STOCK_META[photo.filmStock].displayName,
            thumbnailOutPath: thumbFile.uri,
            thumbnailMaxEdge: 540,
          }).catch(() => null);
          if (result) {
            updatedMap.set(photo.id, {
              ...photo,
              exportedUri: result.contentUri ?? photo.exportedUri,
              updatedAt: Date.now(),
            });
          }
        }
        if (updatedMap.size > 0) {
          const merged = get().recentEdits.map(
            (item) => updatedMap.get(item.id) ?? item
          );
          await persistRecents(merged);
          showToast(`Exported ${updatedMap.size} photos`);
        } else {
          showToast('Export failed');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`Export failed: ${msg}`);
      } finally {
        set({ busyMessage: null });
      }
    },

    clearRecentCache: async () => {
      await DarkroomStorage.clearRecentCache();
      set({
        recentEdits: [],
        cacheSizeMb: 0,
        activeEditorSession: DEFAULT_EDITOR_SESSION,
      });
      showToast('Darkroom cache cleared');
    },

    refreshCacheSize: async () => {
      const cacheSizeMb = await DarkroomStorage.recentCacheSizeMb();
      set({ cacheSizeMb });
    },
  };
});

export default useDarkroomStore;
