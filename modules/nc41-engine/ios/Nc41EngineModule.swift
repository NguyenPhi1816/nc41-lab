import ExpoModulesCore
import Foundation

public final class Nc41EngineModule: Module {

  private let stateLock = NSLock()

  // =========================================================================
  // Darkroom Editor State
  // =========================================================================

  private let editorRenderer = MetalFilmRenderer()
  private weak var activeEditorView: Nc41EditorView? = nil
  private var activeEditorFilePath: String? = nil
  private var activeEditorLut: CubeLut? = nil

  private var lutCache: [String: CubeLut] = [:]
  private var cachedLutEntries: [LutEntry] = []

  // MARK: - View Attachment Helpers

  internal func attachEditorView(_ view: Nc41EditorView) {
    stateLock.ncSync { activeEditorView = view }
    view.bindRenderer(editorRenderer)
    view.requestRender()
  }

  internal func detachEditorView(_ view: Nc41EditorView) {
    stateLock.ncSync {
      if activeEditorView === view {
        activeEditorView = nil
      }
    }
  }

  // MARK: - Helpers

  private func resolveLocalPath(_ pathOrUri: String) -> String {
    let trimmed = pathOrUri.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("file://"), let url = URL(string: trimmed), !url.path.isEmpty {
      return url.path
    }
    return trimmed
  }

  private func resolveWritableFileUrl(_ pathOrUri: String?) -> URL? {
    guard let trimmed = pathOrUri?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
      return nil
    }
    if trimmed.hasPrefix("file://"), let url = URL(string: trimmed), !url.path.isEmpty {
      return url
    }
    return URL(fileURLWithPath: trimmed)
  }

  private func ensureLutEntries() -> [LutEntry] {
    let existing = stateLock.ncSync { cachedLutEntries }
    if !existing.isEmpty { return existing }
    let loaded = CubeLutLoader.listOfficialFujifilmLuts()
    stateLock.ncSync { cachedLutEntries = loaded }
    return loaded
  }

  private func loadLutCached(_ assetPath: String?, fallbackStock: FilmStockId? = nil) throws -> CubeLut? {
    let device = MetalEngineContext.shared.device
    if let path = assetPath, !path.isEmpty {
      if let cached = stateLock.ncSync({ lutCache[path] }) {
        return cached
      }
      let lut = try CubeLutLoader.loadFromAssetPath(path, device: device)
      stateLock.ncSync { lutCache[path] = lut }
      return lut
    }
    if let stock = fallbackStock {
      guard let entry = ensureLutEntries().first(where: { $0.stockId == stock }) else {
        return nil
      }
      if let cached = stateLock.ncSync({ lutCache[entry.assetPath] }) {
        return cached
      }
      let lut = try CubeLutLoader.loadFromAssetPath(entry.assetPath, device: device, fallbackName: entry.displayName)
      stateLock.ncSync { lutCache[entry.assetPath] = lut }
      return lut
    }
    return nil
  }

  // MARK: - Expo Module Definition (100% Parity with Android Nc41EngineModule.kt)

  public func definition() -> ModuleDefinition {
    Name("Nc41Engine")

    OnAppEntersBackground {
      self.activeEditorView?.onPauseView()
    }

    OnAppBecomesActive {
      self.activeEditorView?.onResumeView()
    }

    OnDestroy {
      self.activeEditorView?.releaseView()
      self.stateLock.ncSync {
        self.activeEditorView = nil
      }
    }

    // =======================================================================
    // Darkroom Editor API
    // =======================================================================

    AsyncFunction("listOfficialLuts") { () -> [[String: String]] in
      let entries = self.ensureLutEntries()
      return entries.map { $0.toDict() }
    }

    AsyncFunction("loadRawIntoEditor") { (filePath: String, halfSize: Bool) -> [String: Any] in
      let localPath = self.resolveLocalPath(filePath)
      let decoded = Nc41RawBridge.decodeFile(atPath: localPath, halfSize: halfSize)
      guard decoded.isSuccess else {
        let msg = decoded.errorMessage.isEmpty ? "Failed to decode RAW file" : decoded.errorMessage
        decoded.releaseNativeBuffer()
        throw NSError(domain: "Nc41Engine.Decode", code: -1, userInfo: [NSLocalizedDescriptionKey: msg])
      }

      let exifSummary = decoded.formattedExif()
      let ext = (localPath as NSString).pathExtension.lowercased()
      let isRawExt = !["jpg", "jpeg", "png", "webp", "heic", "heif"].contains(ext)
      let estFullW = (halfSize && isRawExt) ? decoded.width * 2 : decoded.width
      let estFullH = (halfSize && isRawExt) ? decoded.height * 2 : decoded.height
      let mp = max(1, Int((Double(estFullW) * Double(estFullH) / 1_000_000.0).rounded()))

      let info: [String: Any] = [
        "handle": localPath,
        "width": decoded.width,
        "height": decoded.height,
        "cameraModel": decoded.cameraModel,
        "iso": Double(decoded.iso),
        "shutter": Double(decoded.shutter),
        "aperture": Double(decoded.aperture),
        "focalLength": Double(decoded.focalLength),
        "dynamicRange": decoded.dynamicRange,
        "wbWhiteR": Double(decoded.wbWhiteR),
        "wbWhiteG": Double(decoded.wbWhiteG),
        "wbWhiteB": Double(decoded.wbWhiteB),
        "wbAmbR": Double(decoded.wbAmbR),
        "wbAmbG": Double(decoded.wbAmbG),
        "wbAmbB": Double(decoded.wbAmbB),
        "exifSummary": exifSummary,
        "megapixelsText": "\(mp)MP",
      ]

      self.stateLock.ncSync {
        self.activeEditorFilePath = localPath
      }
      var nextParams = self.editorRenderer.params
      nextParams.wbWhiteR = decoded.wbWhiteR
      nextParams.wbWhiteG = decoded.wbWhiteG
      nextParams.wbWhiteB = decoded.wbWhiteB
      nextParams.wbAmbR = decoded.wbAmbR
      nextParams.wbAmbG = decoded.wbAmbG
      nextParams.wbAmbB = decoded.wbAmbB
      self.editorRenderer.params = nextParams
      self.editorRenderer.resetViewport()
      self.editorRenderer.setImage(decoded)
      self.activeEditorView?.requestRender()
      return info
    }

    AsyncFunction("setEditorLut") { (assetPath: String?) -> [String: Any]? in
      guard let path = assetPath?.trimmingCharacters(in: .whitespacesAndNewlines), !path.isEmpty else {
        self.stateLock.ncSync { self.activeEditorLut = nil }
        self.editorRenderer.setLut(nil)
        var p = self.editorRenderer.params
        p.lutExpectsSrgb = true
        self.editorRenderer.params = p
        self.activeEditorView?.requestRender()
        return nil
      }

      guard let lut = try self.loadLutCached(path) else {
        throw NSError(domain: "Nc41Engine.LUT", code: -1, userInfo: [NSLocalizedDescriptionKey: "LUT not found: \(path)"])
      }
      self.stateLock.ncSync { self.activeEditorLut = lut }
      self.editorRenderer.setLut(lut)
      var p = self.editorRenderer.params
      p.lutExpectsSrgb = !lut.isLinearInputDefault
      self.editorRenderer.params = p
      self.activeEditorView?.requestRender()
      return lut.toInfoDict()
    }

    // Synchronous fast-path for 60fps parameter slider scrubbing
    Function("updateEditorParams") { (paramsMap: [String: Any]) in
      let current = self.editorRenderer.params
      var updated = FilmParams.fromDict(paramsMap, base: current)
      let currentLut = self.stateLock.ncSync { self.activeEditorLut }
      if paramsMap["lutExpectsSrgb"] == nil, let currentLut {
        updated.lutExpectsSrgb = !currentLut.isLinearInputDefault
      }
      self.editorRenderer.params = updated
      self.activeEditorView?.requestRender()
    }

    // Synchronous fast-path for pinch-to-zoom / pan viewport gestures
    Function("setEditorViewport") { (zoom: Double, panX: Double, panY: Double) -> [String: Double] in
      let z = Float(max(1.0, min(8.0, zoom)))
      let (clampedX, clampedY) = self.editorRenderer.clampPan(zoom: z, panX: Float(panX), panY: Float(panY))
      self.editorRenderer.viewportTransform = MetalFilmRenderer.ViewportTransform(zoom: z, panX: clampedX, panY: clampedY)
      self.activeEditorView?.requestRender()
      return [
        "zoom": Double(z),
        "panX": Double(clampedX),
        "panY": Double(clampedY),
      ]
    }

    AsyncFunction("exportJpeg") { (options: [String: Any]) -> [String: Any] in
      let requestedPath = (options["filePath"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      let fallbackPath = self.stateLock.ncSync { self.activeEditorFilePath }
      guard let rawPath = (requestedPath?.isEmpty == false ? requestedPath : fallbackPath) else {
        throw NSError(domain: "Nc41Engine.Export", code: -1, userInfo: [NSLocalizedDescriptionKey: "No RAW image loaded for export"])
      }
      let localPath = self.resolveLocalPath(rawPath)

      let lutPathProvided = options.keys.contains("lutAssetPath")
      let lutPathStr = options["lutAssetPath"] as? String
      let lut: CubeLut?
      if lutPathProvided {
        lut = try self.loadLutCached(lutPathStr)
      } else {
        lut = self.stateLock.ncSync { self.activeEditorLut }
      }

      let decoded = Nc41RawBridge.decodeFile(atPath: localPath, halfSize: false)
      defer { decoded.releaseNativeBuffer() }
      guard decoded.isSuccess else {
        let msg = decoded.errorMessage.isEmpty ? "Failed to decode full-res RAW for export" : decoded.errorMessage
        throw NSError(domain: "Nc41Engine.Export", code: -2, userInfo: [NSLocalizedDescriptionKey: msg])
      }

      let rawParamsMap = options["params"] as? [String: Any]
      var finalParams = rawParamsMap != nil
        ? FilmParams.fromDict(rawParamsMap!, base: self.editorRenderer.params)
        : self.editorRenderer.params
      finalParams.wbWhiteR = decoded.wbWhiteR
      finalParams.wbWhiteG = decoded.wbWhiteG
      finalParams.wbWhiteB = decoded.wbWhiteB
      finalParams.wbAmbR = decoded.wbAmbR
      finalParams.wbAmbG = decoded.wbAmbG
      finalParams.wbAmbB = decoded.wbAmbB
      finalParams.lutStrength = 1.0
      finalParams.lutExpectsSrgb = lut.map { !$0.isLinearInputDefault } ?? true
      finalParams.showOriginal = false

      let requestedLabel = (options["lutLabel"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      let lutLabel = (requestedLabel?.isEmpty == false ? requestedLabel! : (lut?.name ?? "NC41"))
      let thumbFileUrl = self.resolveWritableFileUrl(options["thumbnailOutPath"] as? String)
      let thumbMaxEdge = (options["thumbnailMaxEdge"] as? NSNumber)?.intValue ?? 540
      let outFileOverride = self.resolveWritableFileUrl(options["outPath"] as? String)
      let cropZoom = (options["cropZoom"] as? NSNumber)?.floatValue ?? 1.0
      let targetAspect = (options["targetAspectRatio"] as? NSNumber)?.floatValue
      let quality = (options["quality"] as? NSNumber)?.intValue ?? 95

      let saved = try MetalOffscreenExporter.renderAndSaveJpegWithUri(
        decoded: decoded,
        lut: lut,
        params: finalParams,
        lutLabel: lutLabel,
        thumbnailOutFile: thumbFileUrl,
        thumbnailMaxEdge: thumbMaxEdge,
        cropZoom: cropZoom,
        targetAspectRatio: targetAspect,
        quality: quality,
        outFileOverride: outFileOverride
      )

      return [
        "displayPath": saved.displayPath,
        "contentUri": saved.contentUri ?? NSNull(),
      ]
    }

    AsyncFunction("renderThumbnail") { (options: [String: Any]) -> String in
      let requestedPath = (options["filePath"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      let fallbackPath = self.stateLock.ncSync { self.activeEditorFilePath }
      guard let rawPath = (requestedPath?.isEmpty == false ? requestedPath : fallbackPath) else {
        throw NSError(domain: "Nc41Engine.Thumbnail", code: -1, userInfo: [NSLocalizedDescriptionKey: "No source image specified for thumbnail"])
      }
      guard let outFileUrl = self.resolveWritableFileUrl(options["outPath"] as? String) else {
        throw NSError(domain: "Nc41Engine.Thumbnail", code: -2, userInfo: [NSLocalizedDescriptionKey: "outPath is required for renderThumbnail"])
      }

      let lutPathProvided = options.keys.contains("lutAssetPath")
      let lutPathStr = options["lutAssetPath"] as? String
      let lut: CubeLut?
      if lutPathProvided {
        lut = try self.loadLutCached(lutPathStr)
      } else {
        lut = self.stateLock.ncSync { self.activeEditorLut }
      }

      let halfSize = (options["halfSize"] as? Bool) ?? (options["halfSize"] as? NSNumber)?.boolValue ?? true
      let maxEdge = (options["maxEdge"] as? NSNumber)?.intValue ?? 540

      let decoded = Nc41RawBridge.decodeFile(atPath: self.resolveLocalPath(rawPath), halfSize: halfSize)
      defer { decoded.releaseNativeBuffer() }
      guard decoded.isSuccess else {
        let msg = decoded.errorMessage.isEmpty ? "Failed to decode source image for thumbnail" : decoded.errorMessage
        throw NSError(domain: "Nc41Engine.Thumbnail", code: -3, userInfo: [NSLocalizedDescriptionKey: msg])
      }

      let rawParamsMap = options["params"] as? [String: Any]
      var finalParams = rawParamsMap != nil
        ? FilmParams.fromDict(rawParamsMap!, base: self.editorRenderer.params)
        : self.editorRenderer.params
      finalParams.wbWhiteR = decoded.wbWhiteR
      finalParams.wbWhiteG = decoded.wbWhiteG
      finalParams.wbWhiteB = decoded.wbWhiteB
      finalParams.wbAmbR = decoded.wbAmbR
      finalParams.wbAmbG = decoded.wbAmbG
      finalParams.wbAmbB = decoded.wbAmbB
      finalParams.lutStrength = 1.0
      finalParams.lutExpectsSrgb = lut.map { !$0.isLinearInputDefault } ?? true
      finalParams.showOriginal = false

      try MetalOffscreenExporter.renderThumbnailToFile(
        decoded: decoded,
        lut: lut,
        params: finalParams,
        outFile: outFileUrl,
        maxEdge: maxEdge,
        releaseRawAfterUpload: true
      )
      return outFileUrl.absoluteString
    }

    // =======================================================================
    // Native Metal Views
    // =======================================================================

    View(Nc41EditorView.self) {
      ViewName("Nc41EditorView")

      Prop("paused") { (view: Nc41EditorView, paused: Bool?) in
        if paused == true {
          view.onPauseView()
        } else {
          view.onResumeView()
        }
      }
    }
  }
}
