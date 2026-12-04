import {
  CameraProStops,
  DYNAMIC_RANGE_META,
  FILM_STOCK_META,
  type FilmParams,
  type FilmStockId,
} from '@nc41-engine';
import type { CustomRecipe, RecentEdit } from '@/storage/darkroomStorage';

/**
 * Formats an exposure compensation value in EV (e.g. "+0.3", "-1.7", "0.0" -> "+0.0").
 */
export function formatEv(ev: number): string {
  const clean = Math.abs(ev) < 0.05 ? 0 : ev;
  return CameraProStops.formatEv(clean);
}

/**
 * Formats half-step Fujifilm Highlight/Shadow tone values (e.g. "+1.5", "-0.5", "0").
 */
export function formatHalfStep(v: number): string {
  const rounded = Math.round(v * 2) / 2;
  if (Math.abs(rounded) < 0.05) return '0';
  const sign = rounded > 0 ? '+' : '-';
  const absV = Math.abs(rounded);
  return Number.isInteger(absV) || Math.abs(absV - Math.round(absV)) < 0.05
    ? `${sign}${Math.round(absV)}`
    : `${sign}${absV.toFixed(1)}`;
}

/**
 * Formats signed integers (e.g. "+2", "-3", "0").
 */
export function formatSignedInt(v: number): string {
  if (v > 0) return `+${v}`;
  if (v < 0) return `${v}`;
  return '0';
}

/**
 * Ensures local native paths become valid file:// URIs for <Image /> / expo-sharing.
 */
export function toImageUri(pathOrUri: string | null | undefined): string | null {
  if (!pathOrUri) return null;
  const trimmed = pathOrUri.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('file://') ||
    trimmed.startsWith('content://') ||
    trimmed.startsWith('ph://') ||
    trimmed.startsWith('assets-library://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    return trimmed;
  }
  return trimmed.startsWith('/') ? `file://${trimmed}` : `file:///${trimmed}`;
}

/**
 * Builds the monospace spec line shown in the PhotoViewer HUD.
 */
export function buildViewerTechLine(
  edit: RecentEdit,
  recipes: CustomRecipe[]
): string {
  const recipeIdx = edit.activeRecipeId
    ? recipes.findIndex((r) => r.id === edit.activeRecipeId)
    : -1;
  const recipe = recipeIdx >= 0 ? recipes[recipeIdx] : null;
  const parts: string[] = [];
  if (recipe) {
    parts.push(recipe.name);
    parts.push(`C${recipeIdx + 1}`);
  } else {
    parts.push(FILM_STOCK_META[edit.filmStock].displayName);
  }
  parts.push(DYNAMIC_RANGE_META[edit.params.dynamicRange].label);
  if (edit.params.wbShiftRed !== 0 || edit.params.wbShiftBlue !== 0) {
    const r =
      edit.params.wbShiftRed > 0
        ? `+${edit.params.wbShiftRed}`
        : `${edit.params.wbShiftRed}`;
    const b =
      edit.params.wbShiftBlue > 0
        ? `+${edit.params.wbShiftBlue}`
        : `${edit.params.wbShiftBlue}`;
    parts.push(`R${r} B${b}`);
  }
  return parts.join(' · ');
}

export type PhotoSourceFilter = 'ALL' | 'CAMERA' | 'IMPORTED';

export function groupPhotosByDateLabel(
  photos: RecentEdit[]
): { label: string; items: RecentEdit[] }[] {
  if (photos.length === 0) return [];

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yestKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;

  const months = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
  ];

  const grouped = new Map<string, RecentEdit[]>();
  for (const item of photos) {
    const d = new Date(item.createdAt);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    let label: string;
    if (key === todayKey) {
      label = 'TODAY';
    } else if (key === yestKey) {
      label = 'YESTERDAY';
    } else {
      label = `${months[d.getMonth()]} ${d.getFullYear()}`;
    }
    const bucket = grouped.get(label);
    if (bucket) {
      bucket.push(item);
    } else {
      grouped.set(label, [item]);
    }
  }

  return Array.from(grouped.entries()).map(([label, items]) => ({
    label,
    items,
  }));
}

export function paramsChangedComparedTo(a: FilmParams, b: FilmParams): boolean {
  return (
    Math.abs(a.exposureEv - b.exposureEv) > 0.001 ||
    a.dynamicRange !== b.dynamicRange ||
    Math.abs(a.highlightTone - b.highlightTone) > 0.001 ||
    Math.abs(a.shadowTone - b.shadowTone) > 0.001 ||
    Math.abs(a.color - b.color) > 0.001 ||
    a.colorChromeEffect !== b.colorChromeEffect ||
    a.colorChromeBlue !== b.colorChromeBlue ||
    a.wbMode !== b.wbMode ||
    a.wbKelvin !== b.wbKelvin ||
    a.wbShiftRed !== b.wbShiftRed ||
    a.wbShiftBlue !== b.wbShiftBlue ||
    Math.abs(a.clarity - b.clarity) > 0.001 ||
    Math.abs(a.sharpness - b.sharpness) > 0.001 ||
    Math.abs(a.noiseReduction - b.noiseReduction) > 0.001 ||
    a.grain !== b.grain ||
    a.grainSize !== b.grainSize
  );
}

export function fallbackLutEntries(): {
  stockId: FilmStockId;
  displayName: string;
  assetPath: string;
}[] {
  return (Object.keys(FILM_STOCK_META) as FilmStockId[])
    .sort((a, b) => FILM_STOCK_META[a].sortOrder - FILM_STOCK_META[b].sortOrder)
    .map((stockId) => ({
      stockId,
      displayName: FILM_STOCK_META[stockId].displayName,
      assetPath: '',
    }));
}
