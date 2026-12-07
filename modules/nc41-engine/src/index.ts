export * from './Nc41Engine.types';
export {
  default,
  default as Nc41EngineModule,
  default as Nc41EngineNative,
  type Nc41EngineNativeModule,
} from './Nc41EngineModule';
export { Nc41EditorView } from './Nc41EditorView';

import {
  FILM_STOCK_META,
  FilmStockId,
  type LutEntry,
} from './Nc41Engine.types';

// =========================================================================
// Official Fujifilm .cube LUT Matching (CubeLutParser.kt)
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
