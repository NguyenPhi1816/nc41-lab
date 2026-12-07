import { NativeModule, requireOptionalNativeModule } from 'expo';

import type {
  CubeLutInfo,
  EditorViewport,
  ExportJpegOptions,
  ExportJpegResult,
  FilmParams,
  LutEntry,
  RawDecodeInfo,
  RenderThumbnailOptions,
} from './Nc41Engine.types';

export declare class Nc41EngineNativeModule extends NativeModule {
  // =======================================================================
  // Darkroom Editor API
  // =======================================================================

  /**
   * Lists official Fujifilm sRGB 3D LUTs bundled inside native assets/luts (Android)
   * or Bundle.main luts/ (iOS), filtered and ordered by FilmStockId.sortOrder.
   */
  listOfficialLuts(): Promise<LutEntry[]>;

  /**
   * Decodes a .RAF / .DNG (or standard image) into native-heap RGBA16F and uploads
   * it to the active Darkroom Editor FilmRenderer without crossing the JS bridge.
   */
  loadRawIntoEditor(filePath: string, halfSize: boolean): Promise<RawDecodeInfo>;

  /**
   * Loads a Fujifilm .cube 3D LUT onto the Editor GL renderer (or clears if null).
   */
  setEditorLut(assetPath: string | null): Promise<CubeLutInfo | null>;

  /**
   * Synchronously updates FilmParams on the Editor GL renderer for 60fps slider dragging.
   */
  updateEditorParams(params: Partial<FilmParams>): void;

  /**
   * Swaps the half-res editor texture for a full-res decode (Android only for
   * now). Resolves true when upgraded; false when skipped or unsupported.
   */
  upgradeEditorResolution?(): Promise<boolean>;

  /**
   * Synchronously updates zoom & pan viewport transform with native boundary clamping.
   */
  setEditorViewport(zoom: number, panX: number, panY: number): EditorViewport;

  /**
   * Exports a full-resolution processed JPEG using strip-based FBO rendering.
   */
  exportJpeg(options: ExportJpegOptions): Promise<ExportJpegResult>;

  /**
   * Renders a scaled JPEG thumbnail from a RAW/image source directly to a local file.
   */
  renderThumbnail(options: RenderThumbnailOptions): Promise<string>;
}

export default requireOptionalNativeModule<Nc41EngineNativeModule>('Nc41Engine');
