import type { ViewProps } from 'react-native';

// =========================================================================
// 1. Film Simulation & Shader Pipeline Types (FilmParams.kt + CubeLutParser.kt)
// =========================================================================

export enum DynamicRangeMode {
  DR100 = 'DR100',
  DR200 = 'DR200',
  DR400 = 'DR400',
}

export const DYNAMIC_RANGE_META: Record<
  DynamicRangeMode,
  { label: string; code: number }
> = {
  [DynamicRangeMode.DR100]: { label: 'DR100', code: 0 },
  [DynamicRangeMode.DR200]: { label: 'DR200', code: 1 },
  [DynamicRangeMode.DR400]: { label: 'DR400', code: 2 },
};

export const DYNAMIC_RANGE_MODES: readonly DynamicRangeMode[] = [
  DynamicRangeMode.DR100,
  DynamicRangeMode.DR200,
  DynamicRangeMode.DR400,
];

export enum EffectStrength {
  OFF = 'OFF',
  WEAK = 'WEAK',
  STRONG = 'STRONG',
}

export const EFFECT_STRENGTH_META: Record<
  EffectStrength,
  { label: string; code: number }
> = {
  [EffectStrength.OFF]: { label: 'Off', code: 0 },
  [EffectStrength.WEAK]: { label: 'Weak', code: 1 },
  [EffectStrength.STRONG]: { label: 'Strong', code: 2 },
};

export const EFFECT_STRENGTH_OPTIONS: readonly EffectStrength[] = [
  EffectStrength.OFF,
  EffectStrength.WEAK,
  EffectStrength.STRONG,
];

export enum GrainMode {
  OFF = 'OFF',
  WEAK = 'WEAK',
  STRONG = 'STRONG',
}

export const GRAIN_MODE_META: Record<
  GrainMode,
  { label: string; code: number }
> = {
  [GrainMode.OFF]: { label: 'Off', code: 0 },
  [GrainMode.WEAK]: { label: 'Weak', code: 1 },
  [GrainMode.STRONG]: { label: 'Strong', code: 2 },
};

export const GRAIN_MODE_OPTIONS: readonly GrainMode[] = [
  GrainMode.OFF,
  GrainMode.WEAK,
  GrainMode.STRONG,
];

export enum GrainSizeMode {
  SMALL = 'SMALL',
  LARGE = 'LARGE',
}

export const GRAIN_SIZE_META: Record<
  GrainSizeMode,
  { label: string; code: number }
> = {
  [GrainSizeMode.SMALL]: { label: 'Small', code: 0 },
  [GrainSizeMode.LARGE]: { label: 'Large', code: 1 },
};

export const GRAIN_SIZE_OPTIONS: readonly GrainSizeMode[] = [
  GrainSizeMode.SMALL,
  GrainSizeMode.LARGE,
];

export enum WhiteBalanceMode {
  AUTO = 'AUTO',
  WHITE_PRIORITY = 'WHITE_PRIORITY',
  AMBIANCE_PRIORITY = 'AMBIANCE_PRIORITY',
  KELVIN = 'KELVIN',
}

export const WHITE_BALANCE_META: Record<
  WhiteBalanceMode,
  { shortLabel: string; fullLabel: string; code: number }
> = {
  [WhiteBalanceMode.AUTO]: { shortLabel: 'Auto', fullLabel: 'Auto', code: 0 },
  [WhiteBalanceMode.WHITE_PRIORITY]: {
    shortLabel: 'White',
    fullLabel: 'White Priority',
    code: 1,
  },
  [WhiteBalanceMode.AMBIANCE_PRIORITY]: {
    shortLabel: 'Amb.',
    fullLabel: 'Ambiance Priority',
    code: 2,
  },
  [WhiteBalanceMode.KELVIN]: {
    shortLabel: 'Kelvin',
    fullLabel: 'Kelvin',
    code: 3,
  },
};

export const WHITE_BALANCE_MODES: readonly WhiteBalanceMode[] = [
  WhiteBalanceMode.AUTO,
  WhiteBalanceMode.WHITE_PRIORITY,
  WhiteBalanceMode.AMBIANCE_PRIORITY,
  WhiteBalanceMode.KELVIN,
];

export interface FilmParams {
  exposureEv: number; // -3.0 .. +3.0 EV (1/3 EV detents)
  dynamicRange: DynamicRangeMode;
  highlightTone: number; // -2.0 .. +4.0 (0.5 step, Fuji polarity)
  shadowTone: number; // -2.0 .. +4.0 (0.5 step, Fuji polarity)
  color: number; // -4 .. +4 (Vibrance / Fuji Color)
  colorChromeEffect: EffectStrength;
  colorChromeBlue: EffectStrength;
  wbMode: WhiteBalanceMode;
  wbKelvin: number; // 2500K .. 10000K (100K step)
  wbShiftRed: number; // -9 .. +9
  wbShiftBlue: number; // -9 .. +9
  wbWhiteR: number; // Per-image physical White Priority RGB gain
  wbWhiteG: number;
  wbWhiteB: number;
  wbAmbR: number; // Per-image physical Ambiance Priority RGB gain
  wbAmbG: number;
  wbAmbB: number;
  clarity: number; // -5 .. +5
  sharpness: number; // -4 .. +4
  noiseReduction: number; // -4 .. +4
  grain: GrainMode;
  grainSize: GrainSizeMode;
  lutStrength: number; // Fixed 1.0 for official Fujifilm LUTs
  lutExpectsSrgb: boolean;
  showOriginal: boolean;
}

export const DEFAULT_FILM_PARAMS: FilmParams = {
  exposureEv: 0.0,
  dynamicRange: DynamicRangeMode.DR100,
  highlightTone: 0.0,
  shadowTone: 0.0,
  color: 0.0,
  colorChromeEffect: EffectStrength.OFF,
  colorChromeBlue: EffectStrength.OFF,
  wbMode: WhiteBalanceMode.AUTO,
  wbKelvin: 5500,
  wbShiftRed: 0,
  wbShiftBlue: 0,
  wbWhiteR: 1.0,
  wbWhiteG: 1.0,
  wbWhiteB: 1.0,
  wbAmbR: 1.0,
  wbAmbG: 1.0,
  wbAmbB: 1.0,
  clarity: 0.0,
  sharpness: 0.0,
  noiseReduction: 0.0,
  grain: GrainMode.OFF,
  grainSize: GrainSizeMode.SMALL,
  lutStrength: 1.0,
  lutExpectsSrgb: true,
  showOriginal: false,
};

export function createFilmParams(overrides?: Partial<FilmParams>): FilmParams {
  return {
    ...DEFAULT_FILM_PARAMS,
    ...overrides,
  };
}

// =========================================================================
// 2. Fujifilm Film Stocks & 3D LUT Entries (CubeLutParser.kt)
// =========================================================================

export enum FilmStockId {
  PROVIA = 'PROVIA',
  VELVIA = 'VELVIA',
  ASTIA = 'ASTIA',
  CLASSIC_CHROME = 'CLASSIC_CHROME',
  CLASSIC_NEG = 'CLASSIC_NEG',
  NOSTALGIC_NEG = 'NOSTALGIC_NEG',
  REALA_ACE = 'REALA_ACE',
  ETERNA = 'ETERNA',
  PRO_NEG_HI = 'PRO_NEG_HI',
  PRO_NEG_STD = 'PRO_NEG_STD',
  BLEACH_BYPASS = 'BLEACH_BYPASS',
}

export interface FilmStockMeta {
  displayName: string;
  canisterTitle: string;
  canisterCode: string;
  sortOrder: number;
}

export const FILM_STOCK_META: Record<FilmStockId, FilmStockMeta> = {
  [FilmStockId.PROVIA]: {
    displayName: 'Provia',
    canisterTitle: 'PROVIA',
    canisterCode: '100F',
    sortOrder: 0,
  },
  [FilmStockId.VELVIA]: {
    displayName: 'Velvia',
    canisterTitle: 'VELVIA',
    canisterCode: 'RVP 50',
    sortOrder: 1,
  },
  [FilmStockId.ASTIA]: {
    displayName: 'Astia',
    canisterTitle: 'ASTIA',
    canisterCode: '100F',
    sortOrder: 2,
  },
  [FilmStockId.CLASSIC_CHROME]: {
    displayName: 'Classic Chrome',
    canisterTitle: 'CHROME',
    canisterCode: 'CC 400',
    sortOrder: 3,
  },
  [FilmStockId.CLASSIC_NEG]: {
    displayName: 'Classic Neg.',
    canisterTitle: 'C.NEG',
    canisterCode: '135-36',
    sortOrder: 4,
  },
  [FilmStockId.NOSTALGIC_NEG]: {
    displayName: 'Nostalgic Neg.',
    canisterTitle: 'N.NEG',
    canisterCode: '160S',
    sortOrder: 5,
  },
  [FilmStockId.REALA_ACE]: {
    displayName: 'Reala Ace',
    canisterTitle: 'REALA',
    canisterCode: 'ACE',
    sortOrder: 6,
  },
  [FilmStockId.ETERNA]: {
    displayName: 'Eterna',
    canisterTitle: 'ETERNA',
    canisterCode: '250D',
    sortOrder: 7,
  },
  [FilmStockId.PRO_NEG_HI]: {
    displayName: 'Pro Neg. Hi',
    canisterTitle: 'PRO HI',
    canisterCode: '160H',
    sortOrder: 8,
  },
  [FilmStockId.PRO_NEG_STD]: {
    displayName: 'Pro Neg. Std',
    canisterTitle: 'PRO STD',
    canisterCode: '160NS',
    sortOrder: 9,
  },
  [FilmStockId.BLEACH_BYPASS]: {
    displayName: 'Bleach Bypass',
    canisterTitle: 'BLEACH',
    canisterCode: 'ET-BB',
    sortOrder: 10,
  },
};

export const ORDERED_FILM_STOCKS: readonly FilmStockId[] = (
  Object.keys(FILM_STOCK_META) as FilmStockId[]
).sort((a, b) => FILM_STOCK_META[a].sortOrder - FILM_STOCK_META[b].sortOrder);

export interface LutEntry {
  stockId: FilmStockId;
  displayName: string;
  assetPath: string;
}

export interface CubeLutInfo {
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  isLinearInputDefault: boolean;
}

// =========================================================================
// 3. Camera Aspect Ratio, Pro Controls & Multi-Lens Discovery
// =========================================================================

export enum CameraAspectRatio {
  RATIO_3_4 = 'RATIO_3_4',
  RATIO_2_3 = 'RATIO_2_3',
  RATIO_1_1 = 'RATIO_1_1',
  RATIO_4_3 = 'RATIO_4_3',
  RATIO_16_9 = 'RATIO_16_9',
}

export const CAMERA_ASPECT_RATIO_META: Record<
  CameraAspectRatio,
  { label: string; ratioWidthOverHeight: number }
> = {
  [CameraAspectRatio.RATIO_3_4]: { label: '3:4', ratioWidthOverHeight: 3 / 4 },
  [CameraAspectRatio.RATIO_2_3]: { label: '2:3', ratioWidthOverHeight: 2 / 3 },
  [CameraAspectRatio.RATIO_1_1]: { label: '1:1', ratioWidthOverHeight: 1 },
  [CameraAspectRatio.RATIO_4_3]: { label: '4:3', ratioWidthOverHeight: 4 / 3 },
  [CameraAspectRatio.RATIO_16_9]: {
    label: '16:9',
    ratioWidthOverHeight: 16 / 9,
  },
};

export const CAMERA_ASPECT_RATIOS: readonly CameraAspectRatio[] = [
  CameraAspectRatio.RATIO_3_4,
  CameraAspectRatio.RATIO_2_3,
  CameraAspectRatio.RATIO_1_1,
  CameraAspectRatio.RATIO_4_3,
  CameraAspectRatio.RATIO_16_9,
];

export enum ProControlTab {
  EV = 'EV',
  ISO = 'ISO',
  SS = 'SS',
  APERTURE = 'APERTURE',
}

export const PRO_CONTROL_TAB_META: Record<
  ProControlTab,
  { shortLabel: string }
> = {
  [ProControlTab.EV]: { shortLabel: 'EV' },
  [ProControlTab.ISO]: { shortLabel: 'ISO' },
  [ProControlTab.SS]: { shortLabel: 'SS' },
  [ProControlTab.APERTURE]: { shortLabel: 'F' },
};

export const PRO_CONTROL_TABS: readonly ProControlTab[] = [
  ProControlTab.EV,
  ProControlTab.ISO,
  ProControlTab.SS,
  ProControlTab.APERTURE,
];

export interface CameraExposureTelemetry {
  iso: number;
  shutterNs: number;
  aperture: number;
  meteredEvDiff: number;
  isManualAe: boolean;
}

export const DEFAULT_CAMERA_EXPOSURE_TELEMETRY: CameraExposureTelemetry = {
  iso: 100,
  shutterNs: 16_666_667, // 1/60s default
  aperture: 1.8,
  meteredEvDiff: 0.0,
  isManualAe: false,
};

export interface ProExposureSettings {
  exposureEv: number;
  manualIso: number | null;
  manualShutterNs: number | null;
  manualAperture: number | null;
}

export const DEFAULT_PRO_EXPOSURE_SETTINGS: ProExposureSettings = {
  exposureEv: 0.0,
  manualIso: null,
  manualShutterNs: null,
  manualAperture: null,
};

export interface NumericRange {
  lower: number;
  upper: number;
}

export interface CameraLensOption {
  id: string;
  cameraId: string;
  displayZoom: number;
  hardwareZoomRatio: number;
  supportsRaw: boolean;
  useRawLivePipeline: boolean;
  focalLength35mm: number;
  isDigitalCrop: boolean;
  isHiddenProbed?: boolean;
}

export interface CameraHardwareInfo {
  supportsRaw: boolean;
  supportsManualSensor: boolean;
  hasFlash: boolean;
  minZoom: number;
  maxZoom: number;
  minEv: number;
  maxEv: number;
  isoSteps: number[];
  shutterSteps: number[];
  availableApertures: number[];
  sensorOrientation: number;
  previewWidth: number;
  previewHeight: number;
  availableLenses: CameraLensOption[];
  activeLens: CameraLensOption | null;
}

export interface RawDecodeInfo {
  handle: string;
  width: number;
  height: number;
  cameraModel: string;
  iso: number;
  shutter: number;
  aperture: number;
  focalLength: number;
  dynamicRange: number;
  wbWhiteR: number;
  wbWhiteG: number;
  wbWhiteB: number;
  wbAmbR: number;
  wbAmbG: number;
  wbAmbB: number;
  exifSummary: string;
  megapixelsText: string;
}

export interface CapturedSensorPayload {
  filePath: string;
  isRawDng: boolean;
  zoomRatio: number;
}

export interface EditorViewport {
  zoom: number;
  panX: number;
  panY: number;
}

export interface ExportJpegOptions {
  filePath?: string;
  lutAssetPath?: string | null;
  params?: Partial<FilmParams>;
  lutLabel?: string;
  thumbnailOutPath?: string | null;
  thumbnailMaxEdge?: number;
  outPath?: string | null;
  cropZoom?: number;
  targetAspectRatio?: number;
  quality?: number;
}

export interface ExportJpegResult {
  displayPath: string;
  contentUri: string | null;
}

export interface RenderThumbnailOptions {
  filePath?: string;
  lutAssetPath?: string | null;
  params?: Partial<FilmParams>;
  outPath: string;
  maxEdge?: number;
  halfSize?: boolean;
}

export interface DevelopQueueState {
  pendingCount: number;
  progress: number;
  lastThumbPath: string | null;
  lastThumbVersion: number;
  lastSavedUri: string | null;
  lastSavedPath: string | null;
  lastPhotoId: string | null;
  lastError: string | null;
}

export interface DevelopedPhotoPayload {
  id: string;
  rawFilePath: string;
  thumbnailPath: string;
  displayName: string;
  exifSummary: string;
  megapixelsText: string;
  filmStock: FilmStockId;
  params: FilmParams;
  activeRecipeId: string | null;
  source: 'CAMERA' | 'IMPORTED';
  exportedUri: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CameraRecipeInput {
  id?: string;
  name?: string;
  filmStock: FilmStockId;
  includeExposure?: boolean;
  exposureEv?: number;
  dynamicRange?: DynamicRangeMode;
  highlightTone?: number;
  shadowTone?: number;
  color?: number;
  colorChromeEffect?: EffectStrength;
  colorChromeBlue?: EffectStrength;
  wbMode?: WhiteBalanceMode;
  wbKelvin?: number;
  wbShiftRed?: number;
  wbShiftBlue?: number;
  clarity?: number;
  sharpness?: number;
  noiseReduction?: number;
  grain?: GrainMode;
  grainSize?: GrainSizeMode;
}

export interface Nc41EditorViewProps extends ViewProps {
  paused?: boolean;
}

export interface Nc41CameraViewProps extends ViewProps {
  paused?: boolean;
  bypassFilter?: boolean;
  aspectRatio?: CameraAspectRatio | string;
}

export type Nc41EngineModuleEvents = {
  onLensesDiscovered: (event: CameraHardwareInfo) => void;
  onTelemetry: (event: CameraExposureTelemetry) => void;
  onDevelopQueueState: (event: DevelopQueueState) => void;
  onPhotoDeveloped: (event: DevelopedPhotoPayload) => void;
  onCameraError: (event: { message: string }) => void;
};
