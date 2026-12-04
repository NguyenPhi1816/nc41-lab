export * from './Nc41Engine.types';
export {
  default,
  default as Nc41EngineModule,
  default as Nc41EngineNative,
  type Nc41EngineNativeModule,
} from './Nc41EngineModule';
export { Nc41EditorView } from './Nc41EditorView';
export { Nc41CameraView } from './Nc41CameraView';

import {
  FILM_STOCK_META,
  FilmStockId,
  type CameraLensOption,
  type LutEntry,
  type NumericRange,
  type ProExposureSettings,
} from './Nc41Engine.types';

// =========================================================================
// 1. Pro Exposure Controls & Stop Ladders (CameraProControls.kt)
// =========================================================================

// Standard Fujifilm 1/3-stop ISO ladder
const STANDARD_ISOS: readonly number[] = [
  50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250,
  1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800,
];

// Standard camera shutter speeds in nanoseconds (fastest -> slowest, capped at 8s)
const STANDARD_SHUTTERS_NS: readonly number[] = [
  125_000, // 1/8000
  156_250, // 1/6400
  250_000, // 1/4000
  312_500, // 1/3200
  500_000, // 1/2000
  625_000, // 1/1600
  1_000_000, // 1/1000
  1_250_000, // 1/800
  2_000_000, // 1/500
  2_500_000, // 1/400
  4_000_000, // 1/250
  5_000_000, // 1/200
  8_000_000, // 1/125
  10_000_000, // 1/100
  16_666_667, // 1/60
  20_000_000, // 1/50
  33_333_333, // 1/30
  40_000_000, // 1/25
  66_666_667, // 1/15
  100_000_000, // 1/10
  125_000_000, // 1/8
  250_000_000, // 1/4
  500_000_000, // 1/2
  1_000_000_000, // 1s
  2_000_000_000, // 2s
  4_000_000_000, // 4s
  8_000_000_000, // 8s
];

export function isAnyManualExposure(settings: ProExposureSettings): boolean {
  return settings.manualIso !== null || settings.manualShutterNs !== null;
}

export function isFullManual(settings: ProExposureSettings): boolean {
  return settings.manualIso !== null && settings.manualShutterNs !== null;
}

export function hasNonDefaultProSetting(settings: ProExposureSettings): boolean {
  return (
    Math.abs(settings.exposureEv) >= 0.05 ||
    settings.manualIso !== null ||
    settings.manualShutterNs !== null ||
    settings.manualAperture !== null
  );
}

export const CameraProStops = {
  buildIsoSteps(range?: NumericRange | null): number[] {
    if (!range || range.upper <= range.lower) {
      return [100, 200, 400, 800, 1600, 3200];
    }
    const lo = Math.max(range.lower, 25);
    const hi = Math.min(range.upper, 25600);
    const filtered = STANDARD_ISOS.filter((iso) => iso >= lo && iso <= hi);
    if (filtered.length === 0 || filtered[0] > lo + 25) {
      filtered.unshift(lo);
    }
    if (filtered[filtered.length - 1] < hi - 200 && hi <= 12800) {
      filtered.push(hi);
    }
    return Array.from(new Set(filtered)).sort((a, b) => a - b);
  },

  buildShutterSteps(range?: NumericRange | null): number[] {
    if (!range || range.upper <= range.lower) {
      return [
        250_000, 500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000,
        16_666_667, 33_333_333, 66_666_667, 125_000_000, 250_000_000,
        1_000_000_000,
      ];
    }
    const lo = Math.max(range.lower, 50_000);
    const hi = Math.min(range.upper, 8_000_000_000);
    const filtered = STANDARD_SHUTTERS_NS.filter((ns) => ns >= lo && ns <= hi);
    if (filtered.length === 0) {
      filtered.push(lo);
      if (hi > lo) {
        filtered.push(hi);
      }
    }
    return Array.from(new Set(filtered)).sort((a, b) => a - b);
  },

  nearestIsoIndex(steps: readonly number[], targetIso: number): number {
    if (steps.length === 0) return 0;
    const logT = Math.log(Math.max(targetIso, 1));
    let bestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < steps.length; i++) {
      const d = Math.abs(Math.log(Math.max(steps[i], 1)) - logT);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  },

  nearestShutterIndex(steps: readonly number[], targetNs: number): number {
    if (steps.length === 0) return 0;
    const logT = Math.log(Math.max(targetNs, 1));
    let bestIdx = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < steps.length; i++) {
      const d = Math.abs(Math.log(Math.max(steps[i], 1)) - logT);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  },

  formatEv(ev: number): string {
    const rounded = Math.round(ev * 10) / 10;
    const clean = Math.abs(rounded) < 0.05 ? 0.0 : rounded;
    const sign = clean >= 0 ? '+' : '-';
    return `${sign}${Math.abs(clean).toFixed(1)}`;
  },

  formatShutter(ns: number): string {
    if (ns <= 0) return 'AUTO';
    const sec = ns / 1_000_000_000.0;
    if (sec >= 0.95) {
      const r = Math.round(sec);
      return Math.abs(sec - r) < 0.08 ? `${r}s` : `${sec.toFixed(1)}s`;
    }
    if (sec >= 0.35) {
      return `${sec.toFixed(1)}s`;
    }
    const denom = Math.max(2, Math.round(1.0 / sec));
    return `1/${denom}`;
  },

  formatAperture(fStop: number): string {
    if (fStop <= 0.1) return 'f/--';
    return `f/${fStop.toFixed(1)}`;
  },
} as const;

// =========================================================================
// 2. Lens Label Formatting (CameraLensDiscovery.kt)
// =========================================================================

export function formatLensLabel(
  lens: Pick<CameraLensOption, 'displayZoom'>,
  isSelected: boolean
): string {
  const rounded = Math.round(lens.displayZoom);
  const num =
    Math.abs(lens.displayZoom - rounded) < 0.05
      ? String(rounded)
      : lens.displayZoom.toFixed(1);
  return isSelected ? `${num}x` : num;
}

// =========================================================================
// 3. Official Fujifilm .cube LUT Matching (CubeLutParser.kt)
// =========================================================================

export function matchFilmStockFromFileName(
  fileName: string
): FilmStockId | null {
  const normalized = fileName
    .toLowerCase()
    .replace(/\.cube$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (normalized.includes('bleach')) return FilmStockId.BLEACH_BYPASS;
  if (
    normalized.includes('classic neg') ||
    normalized.includes('classicneg')
  ) {
    return FilmStockId.CLASSIC_NEG;
  }
  if (normalized.includes('nostalgic')) return FilmStockId.NOSTALGIC_NEG;
  if (
    normalized.includes('classic chrome') ||
    normalized.includes('classicchrome')
  ) {
    return FilmStockId.CLASSIC_CHROME;
  }
  if (normalized.includes('reala')) return FilmStockId.REALA_ACE;
  if (normalized.includes('eterna')) return FilmStockId.ETERNA;
  if (
    normalized.includes('pro neg hi') ||
    normalized.includes('proneghi')
  ) {
    return FilmStockId.PRO_NEG_HI;
  }
  if (
    normalized.includes('pro neg std') ||
    normalized.includes('pronegstd')
  ) {
    return FilmStockId.PRO_NEG_STD;
  }
  if (normalized.includes('velvia')) return FilmStockId.VELVIA;
  if (normalized.includes('astia')) return FilmStockId.ASTIA;
  if (normalized.includes('provia')) return FilmStockId.PROVIA;
  return null;
}

/**
 * Mirrors CubeLutParser.listOfficialFujifilmLuts filtering and priority sorting
 * on a list of asset paths under luts/.
 */
export function filterAndMapOfficialLuts(
  assetPaths: readonly string[]
): LutEntry[] {
  const cleanSrgbFiles = assetPaths.filter((assetPath) => {
    const slashIdx = assetPath.lastIndexOf('/');
    const name = (
      slashIdx >= 0 ? assetPath.slice(slashIdx + 1) : assetPath
    ).toLowerCase();
    return (
      name.endsWith('.cube') &&
      !name.includes('starter') &&
      !name.includes('provia_') &&
      !name.includes('displayp3') &&
      !name.includes('p3')
    );
  });

  const priorityRank = (assetPath: string): number => {
    const lower = assetPath.toLowerCase();
    if (lower.includes('srgb') && !lower.includes('linear')) return 0;
    if (!lower.includes('linear')) return 1;
    return 2;
  };

  const sortedCandidates = [...cleanSrgbFiles].sort(
    (a, b) => priorityRank(a) - priorityRank(b)
  );

  const mapped = new Map<FilmStockId, LutEntry>();
  for (const assetPath of sortedCandidates) {
    const slashIdx = assetPath.lastIndexOf('/');
    const fileName = slashIdx >= 0 ? assetPath.slice(slashIdx + 1) : assetPath;
    const stock = matchFilmStockFromFileName(fileName);
    if (!stock || mapped.has(stock)) continue;
    mapped.set(stock, {
      stockId: stock,
      displayName: FILM_STOCK_META[stock].displayName,
      assetPath,
    });
  }

  return Array.from(mapped.values()).sort(
    (a, b) =>
      FILM_STOCK_META[a.stockId].sortOrder -
      FILM_STOCK_META[b.stockId].sortOrder
  );
}
