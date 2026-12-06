import { NativeModule, requireOptionalNativeModule } from 'expo';

import type {
  CameraAspectRatio,
  CameraRecipeInput,
  CapturedSensorPayload,
  CubeLutInfo,
  EditorViewport,
  ExportJpegOptions,
  ExportJpegResult,
  FilmParams,
  LutEntry,
  Nc41EngineModuleEvents,
  ProExposureSettings,
  RawDecodeInfo,
  RenderThumbnailOptions,
} from './Nc41Engine.types';

export declare class Nc41EngineNativeModule extends NativeModule<Nc41EngineModuleEvents> {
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

  // =======================================================================
  // Camera2 & Background Develop API
  // =======================================================================

  /**
   * Starts the Camera2 session (discovering lenses & streaming live RAW_SENSOR/OES frames).
   */
  startCamera(): Promise<boolean>;

  /**
   * Stops the active Camera2 session and pauses the preview GL thread.
   */
  stopCamera(): Promise<void>;

  /**
   * Switches between dynamically discovered back-facing lenses by option id.
   */
  selectLens(lensId: string): Promise<boolean>;

  /**
   * Updates the viewfinder crop & develop target aspect ratio.
   */
  setAspectRatio(ratio: CameraAspectRatio | string): void;

  /**
   * Enables or disables camera flash / torch trigger for capture.
   */
  setFlashEnabled(enabled: boolean): void;

  /**
   * Updates hardware/crop zoom ratio on the active lens.
   */
  setZoomRatio(ratio: number): void;

  /**
   * Triggers tap-to-focus & metering at normalized viewfinder coordinates [0..1].
   */
  focusAt(x: number, y: number): void;

  /**
   * Updates Pro exposure settings (EV bias, manual ISO, manual shutter, variable aperture).
   */
  setProExposure(settings: ProExposureSettings): void;

  /**
   * Applies a live Film Simulation recipe & .cube LUT to the Camera viewfinder & develop queue.
   */
  setCameraRecipe(
    recipe: CameraRecipeInput,
    lutAssetPath?: string | null
  ): Promise<boolean>;

  /**
   * Temporarily bypasses film simulation on the live viewfinder (long-press before/after peek).
   */
  setCameraBypassFilter(bypass: boolean): void;

  /**
   * Captures a full-resolution sensor frame (ZSL DNG when supported, else JPEG) and enqueues develop.
   */
  capturePhoto(): Promise<CapturedSensorPayload>;
}

export default requireOptionalNativeModule<Nc41EngineNativeModule>('Nc41Engine');
