import { Directory, File, Paths } from 'expo-file-system';
import { Asset } from 'expo-media-library';

import {
  createFilmParams,
  DYNAMIC_RANGE_META,
  DynamicRangeMode,
  EFFECT_STRENGTH_META,
  EffectStrength,
  FILM_STOCK_META,
  FilmStockId,
  GRAIN_MODE_META,
  GRAIN_SIZE_META,
  GrainMode,
  GrainSizeMode,
  WhiteBalanceMode,
  type FilmParams,
} from '../../modules/nc41-engine';

// =========================================================================
// 1. Models & Formatting Helpers (1:1 port of DarkroomStorage.kt)
// =========================================================================

export interface CustomRecipe {
  id: string;
  name: string;
  filmStock: FilmStockId;
  includeExposure: boolean;
  exposureEv: number;
  dynamicRange: DynamicRangeMode;
  highlightTone: number;
  shadowTone: number;
  color: number;
  colorChromeEffect: EffectStrength;
  colorChromeBlue: EffectStrength;
  wbMode: WhiteBalanceMode;
  wbKelvin: number;
  wbShiftRed: number;
  wbShiftBlue: number;
  clarity: number;
  sharpness: number;
  noiseReduction: number;
  grain: GrainMode;
  grainSize: GrainSizeMode;
  createdAt: number;
}

export enum PhotoSource {
  CAMERA = 'CAMERA',
  IMPORTED = 'IMPORTED',
}

export interface RecentEdit {
  id: string;
  rawFilePath: string;
  thumbnailPath: string;
  displayName: string;
  exifSummary: string;
  megapixelsText: string;
  filmStock: FilmStockId;
  params: FilmParams;
  activeRecipeId: string | null;
  source: PhotoSource;
  exportedUri: string | null;
  createdAt: number;
  updatedAt: number;
}

export function generateUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function signedInt(v: number): string {
  const clean = Math.trunc(v) === 0 ? 0 : Math.trunc(v);
  return clean > 0 ? `+${clean}` : `${clean}`;
}

function formatHalfSpaced(v: number): string {
  const snapped = Math.round(v * 2) / 2;
  if (Math.abs(snapped) < 0.01) return '0.0';
  const sign = snapped > 0 ? '+' : '-';
  return `${sign}${Math.abs(snapped).toFixed(1)}`;
}

function formatHalfCompact(v: number): string {
  const snapped = Math.round(v * 2) / 2;
  if (Math.abs(snapped) < 0.01) return '0';
  const rounded = Math.round(snapped);
  const isWhole = Math.abs(snapped - rounded) < 0.01;
  if (isWhole) return signedInt(rounded);
  const sign = snapped > 0 ? '+' : '-';
  return `${sign}${Math.abs(snapped).toFixed(1)}`;
}

function formatEv(ev: number): string {
  const rounded = Math.round(ev * 10) / 10;
  const clean = Math.abs(rounded) < 0.05 ? 0.0 : rounded;
  const sign = clean >= 0 ? '+' : '-';
  return `${sign}${Math.abs(clean).toFixed(1)}`;
}

export function applyRecipeToFilmParams(
  recipe: CustomRecipe,
  current: FilmParams
): FilmParams {
  return {
    ...current,
    exposureEv: recipe.includeExposure ? recipe.exposureEv : current.exposureEv,
    dynamicRange: recipe.dynamicRange,
    highlightTone: recipe.highlightTone,
    shadowTone: recipe.shadowTone,
    color: recipe.color,
    colorChromeEffect: recipe.colorChromeEffect,
    colorChromeBlue: recipe.colorChromeBlue,
    wbMode: recipe.wbMode,
    wbKelvin: recipe.wbKelvin,
    wbShiftRed: recipe.wbShiftRed,
    wbShiftBlue: recipe.wbShiftBlue,
    clarity: recipe.clarity,
    sharpness: recipe.sharpness,
    noiseReduction: recipe.noiseReduction,
    grain: recipe.grain,
    grainSize: recipe.grainSize,
    showOriginal: false,
  };
}

/**
 * Compact 1-line technical summary for Darkroom horizontal C1-C7 cards.
 * Example: "DR400 · R+4 B-5 · CL-2"
 */
export function shortSummary(recipe: CustomRecipe): string {
  const parts: string[] = [];
  if (recipe.wbMode === WhiteBalanceMode.KELVIN) {
    parts.push(`${recipe.wbKelvin}K`);
  } else {
    parts.push(DYNAMIC_RANGE_META[recipe.dynamicRange].label);
    if (recipe.wbMode === WhiteBalanceMode.WHITE_PRIORITY) {
      parts.push('W.P');
    } else if (recipe.wbMode === WhiteBalanceMode.AMBIANCE_PRIORITY) {
      parts.push('A.P');
    }
  }

  if (recipe.wbShiftRed !== 0 || recipe.wbShiftBlue !== 0) {
    parts.push(
      `R${signedInt(recipe.wbShiftRed)} B${signedInt(recipe.wbShiftBlue)}`
    );
  }
  if (Math.round(recipe.clarity) !== 0 && parts.length < 3) {
    parts.push(`CL${signedInt(Math.round(recipe.clarity))}`);
  }
  if (Math.abs(recipe.highlightTone) > 0.01 && parts.length < 3) {
    parts.push(`H${formatHalfCompact(recipe.highlightTone)}`);
  }
  if (Math.abs(recipe.shadowTone) > 0.01 && parts.length < 3) {
    parts.push(`S${formatHalfCompact(recipe.shadowTone)}`);
  }
  if (recipe.colorChromeEffect !== EffectStrength.OFF && parts.length < 3) {
    parts.push(`CC ${EFFECT_STRENGTH_META[recipe.colorChromeEffect].label}`);
  }
  if (recipe.grain !== GrainMode.OFF && parts.length < 3) {
    const sz = recipe.grainSize === GrainSizeMode.LARGE ? 'L' : 'S';
    parts.push(`GR ${sz}`);
  }
  if (parts.length < 2) {
    parts.push(
      `H${formatHalfCompact(recipe.highlightTone)} S${formatHalfCompact(recipe.shadowTone)}`
    );
  }
  return parts.slice(0, 3).join(' · ');
}

/**
 * Spec line 1 for Recipes Library full-width cards.
 */
export function specLine1(recipe: CustomRecipe): string {
  return [
    DYNAMIC_RANGE_META[recipe.dynamicRange].label,
    `H ${formatHalfSpaced(recipe.highlightTone)}`,
    `S ${formatHalfSpaced(recipe.shadowTone)}`,
    `Color ${signedInt(Math.round(recipe.color))}`,
    `CC ${EFFECT_STRENGTH_META[recipe.colorChromeEffect].label}`,
    `Blue ${EFFECT_STRENGTH_META[recipe.colorChromeBlue].label}`,
  ].join(' · ');
}

/**
 * Spec line 2 for Recipes Library full-width cards.
 */
export function specLine2(recipe: CustomRecipe): string {
  let wbStr: string;
  switch (recipe.wbMode) {
    case WhiteBalanceMode.AUTO:
      wbStr = 'WB Auto';
      break;
    case WhiteBalanceMode.WHITE_PRIORITY:
      wbStr = 'WB White';
      break;
    case WhiteBalanceMode.AMBIANCE_PRIORITY:
      wbStr = 'WB Amb.';
      break;
    case WhiteBalanceMode.KELVIN:
      wbStr = `WB ${recipe.wbKelvin}K`;
      break;
  }

  const grainStr =
    recipe.grain === GrainMode.OFF
      ? 'Grain Off'
      : `Grain ${GRAIN_MODE_META[recipe.grain].label} / ${recipe.grainSize === GrainSizeMode.LARGE ? 'L' : 'S'}`;

  const detailParts: string[] = [
    wbStr,
    `R ${signedInt(recipe.wbShiftRed)} B ${signedInt(recipe.wbShiftBlue)}`,
    `CL ${signedInt(Math.round(recipe.clarity))}`,
  ];
  if (Math.round(recipe.sharpness) !== 0) {
    detailParts.push(`Sharp ${signedInt(Math.round(recipe.sharpness))}`);
  } else {
    detailParts.push(`NR ${signedInt(Math.round(recipe.noiseReduction))}`);
  }
  detailParts.push(grainStr);
  if (recipe.includeExposure) {
    detailParts.push(`EV ${formatEv(recipe.exposureEv)}`);
  }
  return detailParts.join(' · ');
}

export function toShareableText(recipe: CustomRecipe): string {
  let wbStr: string;
  switch (recipe.wbMode) {
    case WhiteBalanceMode.AUTO:
      wbStr = 'Auto';
      break;
    case WhiteBalanceMode.WHITE_PRIORITY:
      wbStr = 'Auto (White Priority)';
      break;
    case WhiteBalanceMode.AMBIANCE_PRIORITY:
      wbStr = 'Auto (Ambiance Priority)';
      break;
    case WhiteBalanceMode.KELVIN:
      wbStr = `${recipe.wbKelvin}K`;
      break;
  }

  const grainStr =
    recipe.grain === GrainMode.OFF
      ? 'Off'
      : `${GRAIN_MODE_META[recipe.grain].label}, ${GRAIN_SIZE_META[recipe.grainSize].label}`;

  const lines: string[] = [
    recipe.name,
    `Film Simulation: ${FILM_STOCK_META[recipe.filmStock].displayName}`,
    `Dynamic Range: ${DYNAMIC_RANGE_META[recipe.dynamicRange].label}`,
    `Highlight: ${formatHalfSpaced(recipe.highlightTone)}`,
    `Shadow: ${formatHalfSpaced(recipe.shadowTone)}`,
    `Color: ${signedInt(Math.round(recipe.color))}`,
    `Color Chrome Effect: ${EFFECT_STRENGTH_META[recipe.colorChromeEffect].label}`,
    `Color Chrome FX Blue: ${EFFECT_STRENGTH_META[recipe.colorChromeBlue].label}`,
    `White Balance: ${wbStr} (R:${signedInt(recipe.wbShiftRed)}, B:${signedInt(recipe.wbShiftBlue)})`,
    `Clarity: ${signedInt(Math.round(recipe.clarity))}`,
    `Sharpness: ${signedInt(Math.round(recipe.sharpness))}`,
    `Noise Reduction: ${signedInt(Math.round(recipe.noiseReduction))}`,
    `Grain Effect: ${grainStr}`,
  ];
  if (recipe.includeExposure) {
    lines.push(`Exposure: ${formatEv(recipe.exposureEv)} EV`);
  }
  return lines.join('\n');
}

export function createRecipeFromParams(
  name: string,
  filmStock: FilmStockId,
  params: FilmParams,
  includeExposure: boolean
): CustomRecipe {
  return {
    id: generateUuid(),
    name: name.trim(),
    filmStock,
    includeExposure,
    exposureEv: includeExposure ? params.exposureEv : 0.0,
    dynamicRange: params.dynamicRange,
    highlightTone: params.highlightTone,
    shadowTone: params.shadowTone,
    color: params.color,
    colorChromeEffect: params.colorChromeEffect,
    colorChromeBlue: params.colorChromeBlue,
    wbMode: params.wbMode,
    wbKelvin: params.wbKelvin,
    wbShiftRed: params.wbShiftRed,
    wbShiftBlue: params.wbShiftBlue,
    clarity: params.clarity,
    sharpness: params.sharpness,
    noiseReduction: params.noiseReduction,
    grain: params.grain,
    grainSize: params.grainSize,
    createdAt: Date.now(),
  };
}

export function updateRecipeFromParams(
  existing: CustomRecipe,
  name: string,
  filmStock: FilmStockId,
  params: FilmParams,
  includeExposure: boolean
): CustomRecipe {
  return {
    ...existing,
    name: name.trim(),
    filmStock,
    includeExposure,
    exposureEv: includeExposure ? params.exposureEv : 0.0,
    dynamicRange: params.dynamicRange,
    highlightTone: params.highlightTone,
    shadowTone: params.shadowTone,
    color: params.color,
    colorChromeEffect: params.colorChromeEffect,
    colorChromeBlue: params.colorChromeBlue,
    wbMode: params.wbMode,
    wbKelvin: params.wbKelvin,
    wbShiftRed: params.wbShiftRed,
    wbShiftBlue: params.wbShiftBlue,
    clarity: params.clarity,
    sharpness: params.sharpness,
    noiseReduction: params.noiseReduction,
    grain: params.grain,
    grainSize: params.grainSize,
  };
}

export function buildSaveSheetSummary(
  filmStock: FilmStockId,
  params: FilmParams,
  includeExposure: boolean
): string {
  const parts: string[] = [
    FILM_STOCK_META[filmStock].displayName,
    DYNAMIC_RANGE_META[params.dynamicRange].label,
    `H ${formatHalfSpaced(params.highlightTone)}`,
    `S ${formatHalfSpaced(params.shadowTone)}`,
  ];
  if (params.wbMode === WhiteBalanceMode.KELVIN) {
    parts.push(`${params.wbKelvin}K`);
  } else if (params.wbMode === WhiteBalanceMode.WHITE_PRIORITY) {
    parts.push('WB White');
  } else if (params.wbMode === WhiteBalanceMode.AMBIANCE_PRIORITY) {
    parts.push('WB Amb.');
  }
  if (params.wbShiftRed !== 0 || params.wbShiftBlue !== 0) {
    parts.push(
      `R${signedInt(params.wbShiftRed)} B${signedInt(params.wbShiftBlue)}`
    );
  }
  if (Math.round(params.clarity) !== 0) {
    parts.push(`CL ${signedInt(Math.round(params.clarity))}`);
  }
  if (params.colorChromeEffect !== EffectStrength.OFF) {
    parts.push(`CC ${EFFECT_STRENGTH_META[params.colorChromeEffect].label}`);
  }
  if (params.colorChromeBlue !== EffectStrength.OFF) {
    parts.push(`Blue ${EFFECT_STRENGTH_META[params.colorChromeBlue].label}`);
  }
  if (params.grain !== GrainMode.OFF) {
    const sz = params.grainSize === GrainSizeMode.LARGE ? 'L' : 'S';
    parts.push(`Grain ${GRAIN_MODE_META[params.grain].label}/${sz}`);
  }
  if (includeExposure) {
    parts.push(`EV ${formatEv(params.exposureEv)}`);
  }
  return parts.join(' · ');
}

const STANDARD_IMAGE_EXTENSIONS = new Set(['JPG', 'JPEG', 'PNG', 'WEBP']);

export function getRecentFileExtensionUpper(edit: RecentEdit): string {
  const dotIdx = edit.rawFilePath.lastIndexOf('.');
  if (dotIdx < 0 || dotIdx === edit.rawFilePath.length - 1) {
    return 'RAW';
  }
  const ext = edit.rawFilePath.slice(dotIdx + 1).toUpperCase().trim();
  return ext.length > 0 ? ext : 'RAW';
}

export function isRecentRawFormat(edit: RecentEdit): boolean {
  return !STANDARD_IMAGE_EXTENSIONS.has(getRecentFileExtensionUpper(edit));
}

export function hasRecentExportedJpeg(edit: RecentEdit): boolean {
  return !isRecentRawFormat(edit) || Boolean(edit.exportedUri?.trim());
}

export function getRecentSourceBadgeLabel(edit: RecentEdit): string {
  return edit.source === PhotoSource.CAMERA
    ? 'CAM'
    : getRecentFileExtensionUpper(edit);
}

export function getRecentViewerSourcePill(edit: RecentEdit): string {
  const prefix = edit.source === PhotoSource.CAMERA ? 'CAM' : 'IMPORT';
  return `${prefix} · ${getRecentFileExtensionUpper(edit)}`;
}

// =========================================================================
// 2. Non-Destructive JSON & Cache Persistence (DarkroomStorage.kt)
// =========================================================================

const RECIPES_FILE = 'recipes.json';
const RECENTS_FILE = 'recent_edits.json';

let recentsMutex: Promise<void> = Promise.resolve();

function withRecentsLock<T>(task: () => Promise<T>): Promise<T> {
  const run = recentsMutex.then(task, task);
  recentsMutex = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function toFileUri(pathOrUri: string): string {
  if (
    pathOrUri.startsWith('file://') ||
    pathOrUri.startsWith('content://') ||
    pathOrUri.startsWith('ph://')
  ) {
    return pathOrUri;
  }
  return pathOrUri.startsWith('/') ? `file://${pathOrUri}` : `file:///${pathOrUri}`;
}

function normalizePathForCompare(pathOrUri: string): string {
  let normalized = pathOrUri.trim();
  if (normalized.startsWith('file://')) {
    normalized = normalized.slice('file://'.length);
  }
  try {
    normalized = decodeURIComponent(normalized);
  } catch {
    // Keep raw path if not valid URI encoding
  }
  return normalized.replace(/\/+$/, '');
}

function ensureDirectory(dir: Directory): Directory {
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function enumOrDefault<T extends Record<string, string>>(
  enumObj: T,
  raw: unknown,
  fallback: T[keyof T]
): T[keyof T] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return fallback;
  }
  const values = Object.values(enumObj) as string[];
  return values.includes(raw) ? (raw as T[keyof T]) : fallback;
}

function optNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function optInt(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val)
    ? Math.trunc(val)
    : fallback;
}

function optString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function optBoolean(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function recipeToJson(r: CustomRecipe): Record<string, unknown> {
  return {
    id: r.id,
    name: r.name,
    filmStock: r.filmStock,
    includeExposure: r.includeExposure,
    exposureEv: r.exposureEv,
    dynamicRange: r.dynamicRange,
    highlightTone: r.highlightTone,
    shadowTone: r.shadowTone,
    color: r.color,
    colorChromeEffect: r.colorChromeEffect,
    colorChromeBlue: r.colorChromeBlue,
    wbMode: r.wbMode,
    wbKelvin: r.wbKelvin,
    wbShiftRed: r.wbShiftRed,
    wbShiftBlue: r.wbShiftBlue,
    clarity: r.clarity,
    sharpness: r.sharpness,
    noiseReduction: r.noiseReduction,
    grain: r.grain,
    grainSize: r.grainSize,
    createdAt: r.createdAt,
  };
}

function recipeFromJson(o: Record<string, unknown>): CustomRecipe {
  return {
    id: optString(o.id, generateUuid()),
    name: optString(o.name, 'Custom Recipe'),
    filmStock: enumOrDefault(FilmStockId, o.filmStock, FilmStockId.CLASSIC_NEG),
    includeExposure: optBoolean(o.includeExposure, false),
    exposureEv: optNumber(o.exposureEv, 0.0),
    dynamicRange: enumOrDefault(
      DynamicRangeMode,
      o.dynamicRange,
      DynamicRangeMode.DR100
    ),
    highlightTone: optNumber(o.highlightTone, 0.0),
    shadowTone: optNumber(o.shadowTone, 0.0),
    color: optNumber(o.color, 0.0),
    colorChromeEffect: enumOrDefault(
      EffectStrength,
      o.colorChromeEffect,
      EffectStrength.OFF
    ),
    colorChromeBlue: enumOrDefault(
      EffectStrength,
      o.colorChromeBlue,
      EffectStrength.OFF
    ),
    wbMode: enumOrDefault(
      WhiteBalanceMode,
      o.wbMode,
      WhiteBalanceMode.AUTO
    ),
    wbKelvin: optInt(o.wbKelvin, 5500),
    wbShiftRed: optInt(o.wbShiftRed, 0),
    wbShiftBlue: optInt(o.wbShiftBlue, 0),
    clarity: optNumber(o.clarity, 0.0),
    sharpness: optNumber(o.sharpness, 0.0),
    noiseReduction: optNumber(o.noiseReduction, 0.0),
    grain: enumOrDefault(GrainMode, o.grain, GrainMode.OFF),
    grainSize: enumOrDefault(
      GrainSizeMode,
      o.grainSize,
      GrainSizeMode.SMALL
    ),
    createdAt: optInt(o.createdAt, Date.now()),
  };
}

function paramsToJson(p: FilmParams): Record<string, unknown> {
  return {
    exposureEv: p.exposureEv,
    dynamicRange: p.dynamicRange,
    highlightTone: p.highlightTone,
    shadowTone: p.shadowTone,
    color: p.color,
    colorChromeEffect: p.colorChromeEffect,
    colorChromeBlue: p.colorChromeBlue,
    wbMode: p.wbMode,
    wbKelvin: p.wbKelvin,
    wbShiftRed: p.wbShiftRed,
    wbShiftBlue: p.wbShiftBlue,
    clarity: p.clarity,
    sharpness: p.sharpness,
    noiseReduction: p.noiseReduction,
    grain: p.grain,
    grainSize: p.grainSize,
  };
}

function paramsFromJson(o: Record<string, unknown> | null | undefined): FilmParams {
  if (!o || typeof o !== 'object') {
    return createFilmParams();
  }
  return createFilmParams({
    exposureEv: optNumber(o.exposureEv, 0.0),
    dynamicRange: enumOrDefault(
      DynamicRangeMode,
      o.dynamicRange,
      DynamicRangeMode.DR100
    ),
    highlightTone: optNumber(o.highlightTone, 0.0),
    shadowTone: optNumber(o.shadowTone, 0.0),
    color: optNumber(o.color, 0.0),
    colorChromeEffect: enumOrDefault(
      EffectStrength,
      o.colorChromeEffect,
      EffectStrength.OFF
    ),
    colorChromeBlue: enumOrDefault(
      EffectStrength,
      o.colorChromeBlue,
      EffectStrength.OFF
    ),
    wbMode: enumOrDefault(
      WhiteBalanceMode,
      o.wbMode,
      WhiteBalanceMode.AUTO
    ),
    wbKelvin: optInt(o.wbKelvin, 5500),
    wbShiftRed: optInt(o.wbShiftRed, 0),
    wbShiftBlue: optInt(o.wbShiftBlue, 0),
    clarity: optNumber(o.clarity, 0.0),
    sharpness: optNumber(o.sharpness, 0.0),
    noiseReduction: optNumber(o.noiseReduction, 0.0),
    grain: enumOrDefault(GrainMode, o.grain, GrainMode.OFF),
    grainSize: enumOrDefault(
      GrainSizeMode,
      o.grainSize,
      GrainSizeMode.SMALL
    ),
    lutStrength: 1.0,
    lutExpectsSrgb: true,
    showOriginal: false,
  });
}

function recentToJson(e: RecentEdit): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    id: e.id,
    rawFilePath: e.rawFilePath,
    thumbnailPath: e.thumbnailPath,
    displayName: e.displayName,
    exifSummary: e.exifSummary,
    megapixelsText: e.megapixelsText,
    filmStock: e.filmStock,
    params: paramsToJson(e.params),
    source: e.source,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
  if (e.activeRecipeId && e.activeRecipeId.trim().length > 0) {
    obj.activeRecipeId = e.activeRecipeId;
  }
  if (e.exportedUri && e.exportedUri.trim().length > 0) {
    obj.exportedUri = e.exportedUri;
  }
  return obj;
}

function recentFromJson(o: Record<string, unknown>): RecentEdit {
  const updated = optInt(o.updatedAt, Date.now());
  const rawActiveId =
    typeof o.activeRecipeId === 'string' && o.activeRecipeId.trim().length > 0
      ? o.activeRecipeId
      : null;
  const rawExportedUri =
    typeof o.exportedUri === 'string' && o.exportedUri.trim().length > 0
      ? o.exportedUri
      : null;

  return {
    id: optString(o.id, generateUuid()),
    rawFilePath: typeof o.rawFilePath === 'string' ? o.rawFilePath : '',
    thumbnailPath: typeof o.thumbnailPath === 'string' ? o.thumbnailPath : '',
    displayName: optString(o.displayName, 'photo.raf'),
    exifSummary: optString(o.exifSummary, 'RAW'),
    megapixelsText: optString(o.megapixelsText, '24MP'),
    filmStock: enumOrDefault(FilmStockId, o.filmStock, FilmStockId.CLASSIC_NEG),
    params: paramsFromJson(
      o.params && typeof o.params === 'object'
        ? (o.params as Record<string, unknown>)
        : null
    ),
    activeRecipeId: rawActiveId,
    source: enumOrDefault(PhotoSource, o.source, PhotoSource.IMPORTED),
    exportedUri: rawExportedUri,
    createdAt: optInt(o.createdAt, updated),
    updatedAt: updated,
  };
}

export function defaultStarterRecipes(): CustomRecipe[] {
  const now = Date.now();
  return [
    {
      id: generateUuid(),
      name: 'Classic Cuban',
      filmStock: FilmStockId.CLASSIC_NEG,
      includeExposure: false,
      exposureEv: 0.0,
      dynamicRange: DynamicRangeMode.DR400,
      highlightTone: -1.0,
      shadowTone: 1.0,
      color: 4.0,
      colorChromeEffect: EffectStrength.STRONG,
      colorChromeBlue: EffectStrength.WEAK,
      wbMode: WhiteBalanceMode.AUTO,
      wbKelvin: 5500,
      wbShiftRed: 4,
      wbShiftBlue: -5,
      clarity: -2.0,
      sharpness: 0.0,
      noiseReduction: -4.0,
      grain: GrainMode.WEAK,
      grainSize: GrainSizeMode.LARGE,
      createdAt: now,
    },
    {
      id: generateUuid(),
      name: 'Night Street',
      filmStock: FilmStockId.CLASSIC_CHROME,
      includeExposure: false,
      exposureEv: 0.0,
      dynamicRange: DynamicRangeMode.DR200,
      highlightTone: 0.5,
      shadowTone: 1.5,
      color: -2.0,
      colorChromeEffect: EffectStrength.WEAK,
      colorChromeBlue: EffectStrength.OFF,
      wbMode: WhiteBalanceMode.WHITE_PRIORITY,
      wbKelvin: 5500,
      wbShiftRed: -1,
      wbShiftBlue: 2,
      clarity: 1.0,
      sharpness: 1.0,
      noiseReduction: -2.0,
      grain: GrainMode.WEAK,
      grainSize: GrainSizeMode.SMALL,
      createdAt: now,
    },
    {
      id: generateUuid(),
      name: 'Warm Afternoon',
      filmStock: FilmStockId.NOSTALGIC_NEG,
      includeExposure: false,
      exposureEv: 0.0,
      dynamicRange: DynamicRangeMode.DR400,
      highlightTone: -1.5,
      shadowTone: 0.5,
      color: 2.0,
      colorChromeEffect: EffectStrength.STRONG,
      colorChromeBlue: EffectStrength.OFF,
      wbMode: WhiteBalanceMode.KELVIN,
      wbKelvin: 5800,
      wbShiftRed: 3,
      wbShiftBlue: -3,
      clarity: -3.0,
      sharpness: 0.0,
      noiseReduction: -2.0,
      grain: GrainMode.STRONG,
      grainSize: GrainSizeMode.LARGE,
      createdAt: now,
    },
    {
      id: generateUuid(),
      name: 'Cinema Moody',
      filmStock: FilmStockId.ETERNA,
      includeExposure: false,
      exposureEv: 0.0,
      dynamicRange: DynamicRangeMode.DR400,
      highlightTone: -2.0,
      shadowTone: -1.0,
      color: -1.0,
      colorChromeEffect: EffectStrength.OFF,
      colorChromeBlue: EffectStrength.WEAK,
      wbMode: WhiteBalanceMode.KELVIN,
      wbKelvin: 4800,
      wbShiftRed: -2,
      wbShiftBlue: 3,
      clarity: 0.0,
      sharpness: 0.0,
      noiseReduction: -3.0,
      grain: GrainMode.WEAK,
      grainSize: GrainSizeMode.SMALL,
      createdAt: now,
    },
  ];
}

async function writeTextFile(file: File, text: string): Promise<void> {
  if (!file.exists) {
    file.create({ intermediates: true, overwrite: true });
  }
  await file.write(text);
}

async function readRecentEditsUnlocked(): Promise<RecentEdit[]> {
  const file = new File(Paths.document, RECENTS_FILE);
  if (!file.exists) return [];
  try {
    const raw = await file.text();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: RecentEdit[] = [];
    for (const itemObj of parsed) {
      if (!itemObj || typeof itemObj !== 'object') continue;
      const item = recentFromJson(itemObj as Record<string, unknown>);
      if (item.rawFilePath.trim().length > 0) {
        const rawFile = new File(toFileUri(item.rawFilePath));
        if (rawFile.exists) {
          list.push(item);
        }
      }
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

async function saveRecentEditsUnlocked(recents: RecentEdit[]): Promise<void> {
  const sorted = [...recents].sort((a, b) => b.updatedAt - a.updatedAt);
  const jsonText = JSON.stringify(sorted.map(recentToJson), null, 2);
  await writeTextFile(new File(Paths.document, RECENTS_FILE), jsonText);

  // Clean up orphaned RAW & thumbnail files
  const validRawPaths = new Set(
    sorted.map((item) => normalizePathForCompare(item.rawFilePath))
  );
  const validThumbPaths = new Set(
    sorted.map((item) => normalizePathForCompare(item.thumbnailPath))
  );

  const rawsDir = DarkroomStorage.recentRawsDir();
  for (const entry of rawsDir.list()) {
    if (
      entry instanceof File &&
      !validRawPaths.has(normalizePathForCompare(entry.uri))
    ) {
      try {
        entry.delete();
      } catch {
        // ignore deletion errors for already-removed files
      }
    }
  }

  const thumbsDir = DarkroomStorage.recentThumbsDir();
  for (const entry of thumbsDir.list()) {
    if (
      entry instanceof File &&
      !validThumbPaths.has(normalizePathForCompare(entry.uri))
    ) {
      try {
        entry.delete();
      } catch {
        // ignore deletion errors for already-removed files
      }
    }
  }
}

export const DarkroomStorage = {
  recentRawsDir(): Directory {
    return ensureDirectory(new Directory(Paths.document, 'recent_raws'));
  },

  recentThumbsDir(): Directory {
    return ensureDirectory(new Directory(Paths.document, 'recent_thumbs'));
  },

  async copyUriToRecentRaw(
    uri: string,
    id: string,
    extension: string
  ): Promise<File> {
    const safeExt =
      extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'raf';
    const outFile = new File(this.recentRawsDir(), `${id}.${safeExt}`);
    const srcFile = new File(toFileUri(uri));
    await srcFile.copy(outFile, { overwrite: true });
    return outFile;
  },

  async copyFileToRecentRaw(
    srcFilePath: string,
    id: string,
    extension: string
  ): Promise<File> {
    const safeExt =
      extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'dng';
    const outFile = new File(this.recentRawsDir(), `${id}.${safeExt}`);
    const srcFile = new File(toFileUri(srcFilePath));
    await srcFile.copy(outFile, { overwrite: true });
    return outFile;
  },

  async deletePhotoAssets(edit: RecentEdit): Promise<void> {
    try {
      if (edit.rawFilePath.trim().length > 0) {
        const raw = new File(toFileUri(edit.rawFilePath));
        if (raw.exists) raw.delete();
      }
    } catch {
      // ignore
    }

    try {
      if (edit.thumbnailPath.trim().length > 0) {
        const thumb = new File(toFileUri(edit.thumbnailPath));
        if (thumb.exists) thumb.delete();
      }
    } catch {
      // ignore
    }

    if (edit.source === PhotoSource.CAMERA && edit.exportedUri?.trim()) {
      try {
        await new Asset(edit.exportedUri).delete();
      } catch {
        // ignore if media library asset was already removed or denied
      }
    }
  },

  thumbnailFileFor(id: string): File {
    return new File(this.recentThumbsDir(), `${id}.jpg`);
  },

  async loadRecipes(): Promise<CustomRecipe[]> {
    const file = new File(Paths.document, RECIPES_FILE);
    if (!file.exists) {
      const starters = defaultStarterRecipes();
      await this.saveRecipes(starters);
      return starters;
    }
    try {
      const raw = await file.text();
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const list: CustomRecipe[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        list.push(recipeFromJson(item as Record<string, unknown>));
      }
      return list;
    } catch {
      return [];
    }
  },

  async saveRecipes(recipes: CustomRecipe[]): Promise<void> {
    const jsonText = JSON.stringify(recipes.map(recipeToJson), null, 2);
    await writeTextFile(new File(Paths.document, RECIPES_FILE), jsonText);
  },

  loadRecentEdits(): Promise<RecentEdit[]> {
    return withRecentsLock(readRecentEditsUnlocked);
  },

  saveRecentEdits(recents: RecentEdit[]): Promise<void> {
    return withRecentsLock(() => saveRecentEditsUnlocked(recents));
  },

  appendRecentEdit(entry: RecentEdit): Promise<RecentEdit[]> {
    return withRecentsLock(async () => {
      const current = (await readRecentEditsUnlocked()).filter(
        (item) => item.id !== entry.id
      );
      const updated = [entry, ...current];
      await saveRecentEditsUnlocked(updated);
      return updated;
    });
  },

  clearRecentCache(): Promise<void> {
    return withRecentsLock(async () => {
      for (const entry of this.recentRawsDir().list()) {
        try {
          entry.delete();
        } catch {
          // ignore
        }
      }
      for (const entry of this.recentThumbsDir().list()) {
        try {
          entry.delete();
        } catch {
          // ignore
        }
      }
      const recentsFile = new File(Paths.document, RECENTS_FILE);
      if (recentsFile.exists) {
        try {
          recentsFile.delete();
        } catch {
          // ignore
        }
      }
    });
  },

  recentCacheSizeMb(): Promise<number> {
    return withRecentsLock(async () => {
      let bytes = 0;
      for (const entry of this.recentRawsDir().list()) {
        if (entry instanceof File) {
          bytes += entry.size;
        }
      }
      for (const entry of this.recentThumbsDir().list()) {
        if (entry instanceof File) {
          bytes += entry.size;
        }
      }
      return bytes / (1024 * 1024);
    });
  },

  shortSummary,
  specLine1,
  specLine2,
  toShareableText,
};

export default DarkroomStorage;
