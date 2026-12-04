import AVFoundation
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

  // =========================================================================
  // Camera & Background Develop State
  // =========================================================================

  private let previewRenderer = CameraPreviewRenderer()
  private weak var activeCameraView: Nc41CameraView? = nil
  private var cameraDesiredActive: Bool = false
  private var activeAspectRatio: CameraAspectRatio = .RATIO_3_4
  private var activeCameraRecipe: CameraRecipeConfig = CameraRecipeConfig()
  private var activeCameraLutPath: String? = nil

  private let capturePromiseLock = NSLock()
  private var pendingCapturePromise: Promise? = nil

  private lazy var developQueue: RawDevelopQueue = RawDevelopQueue(
    onStateChanged: { [weak self] state in
      self?.sendEvent("onDevelopQueueState", state.toDict())
    },
    onPhotoDeveloped: { [weak self] entryMap in
      self?.sendEvent("onPhotoDeveloped", entryMap)
    }
  )

  private lazy var cameraController: ProCameraController = ProCameraController(
    onHardwareReady: { [weak self] info in
      self?.sendEvent("onLensesDiscovered", info.toDict())
    },
    onLivePixelBuffer: { [weak self] pixelBuffer in
      guard let self else { return }
      self.previewRenderer.enqueueLivePixelBuffer(pixelBuffer)
      self.activeCameraView?.requestRender()
    },
    onExposureTelemetry: { [weak self] telemetry in
      self?.sendEvent("onTelemetry", telemetry.toDict())
    },
    onError: { [weak self] message in
      guard let self else { return }
      let promiseToReject: Promise? = self.capturePromiseLock.ncSync {
        let p = self.pendingCapturePromise
        self.pendingCapturePromise = nil
        return p
      }
      promiseToReject?.reject("CAPTURE_ERROR", message)
      self.sendEvent("onCameraError", ["message": message])
    }
  )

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

  internal func attachCameraView(_ view: Nc41CameraView) {
    stateLock.ncSync { activeCameraView = view }
    view.bindRenderer(previewRenderer)
    view.requestRender()
    let shouldStart = stateLock.ncSync { cameraDesiredActive }
    if shouldStart && AVCaptureDevice.authorizationStatus(for: .video) == .authorized {
      cameraController.start()
    }
  }

  internal func detachCameraView(_ view: Nc41CameraView) {
    let wasActive = stateLock.ncSync { () -> Bool in
      guard activeCameraView === view else { return false }
      activeCameraView = nil
      return true
    }
    if wasActive {
      cameraController.stop()
      previewRenderer.clearLiveFrame()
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
    developQueue.updateFilmEntries(loaded)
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

    Events(
      "onLensesDiscovered",
      "onTelemetry",
      "onDevelopQueueState",
      "onPhotoDeveloped",
      "onCameraError"
    )

    OnCreate {
      _ = self.developQueue
    }

    OnAppEntersBackground {
      let desired = self.stateLock.ncSync { self.cameraDesiredActive }
      if desired {
        self.cameraController.stop()
        self.previewRenderer.clearLiveFrame()
      }
      self.activeCameraView?.onPauseView()
      self.activeEditorView?.onPauseView()
    }

    OnAppBecomesActive {
      self.activeEditorView?.onResumeView()
      self.activeCameraView?.onResumeView()
      let shouldRestart = self.stateLock.ncSync {
        self.cameraDesiredActive && self.activeCameraView != nil
      }
      if shouldRestart && AVCaptureDevice.authorizationStatus(for: .video) == .authorized {
        self.cameraController.start()
      }
    }

    OnDestroy {
      self.stateLock.ncSync { self.cameraDesiredActive = false }
      self.cameraController.stop()
      self.previewRenderer.clearLiveFrame()
      self.activeEditorView?.releaseView()
      self.activeCameraView?.releaseView()
      self.stateLock.ncSync {
        self.activeEditorView = nil
        self.activeCameraView = nil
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
    // Camera & Background Develop API
    // =======================================================================

    AsyncFunction("startCamera") { (promise: Promise) in
      let beginCamera: () -> Void = {
        self.stateLock.ncSync { self.cameraDesiredActive = true }
        _ = self.developQueue
        self.activeCameraView?.onResumeView()
        let lenses = self.cameraController.discoverLensesSnapshot()
        if self.cameraController.hardwareInfo.availableLenses.isEmpty && !lenses.isEmpty {
          var info = self.cameraController.hardwareInfo
          info.availableLenses = lenses
          info.activeLens = info.activeLens
            ?? lenses.first(where: { abs($0.displayZoom - 1.0) < 0.05 })
            ?? lenses.first
          self.sendEvent("onLensesDiscovered", info.toDict())
        }
        self.cameraController.start()
        promise.resolve(true)
      }

      let status = AVCaptureDevice.authorizationStatus(for: .video)
      switch status {
      case .authorized:
        beginCamera()
      case .notDetermined:
        AVCaptureDevice.requestAccess(for: .video) { granted in
          if granted {
            beginCamera()
          } else {
            promise.reject("CAMERA_PERMISSION_DENIED", "Camera permission is required")
          }
        }
      default:
        promise.reject("CAMERA_PERMISSION_DENIED", "Camera permission is required")
      }
    }

    AsyncFunction("stopCamera") { (promise: Promise) in
      self.stateLock.ncSync { self.cameraDesiredActive = false }
      self.cameraController.stop()
      self.previewRenderer.clearLiveFrame()
      let pending: Promise? = self.capturePromiseLock.ncSync {
        let p = self.pendingCapturePromise
        self.pendingCapturePromise = nil
        return p
      }
      pending?.reject("CAPTURE_CANCELLED", "Camera stopped")
      self.activeCameraView?.onPauseView()
      promise.resolve(nil)
    }

    AsyncFunction("selectLens") { (lensId: String) -> Bool in
      return self.cameraController.selectLensById(lensId)
    }

    Function("setAspectRatio") { (ratio: String) in
      self.stateLock.ncSync {
        self.activeAspectRatio = CameraAspectRatio.fromAny(ratio)
      }
    }

    Function("setFlashEnabled") { (enabled: Bool) in
      self.cameraController.setFlashEnabled(enabled)
    }

    Function("setZoomRatio") { (ratio: Double) in
      self.cameraController.setZoomRatio(Float(ratio))
    }

    Function("focusAt") { (x: Double, y: Double) in
      let nx = Float(max(0.05, min(0.95, x)))
      let ny = Float(max(0.05, min(0.95, y)))

      let hw = self.cameraController.hardwareInfo
      let uprightW = Float(min(hw.previewWidth, hw.previewHeight))
      let uprightH = Float(max(hw.previewWidth, hw.previewHeight))
      let uprightAspect = max(0.1, uprightW / max(1.0, uprightH))
      let targetRatio = self.stateLock.ncSync { self.activeAspectRatio.ratioWidthOverHeight }

      let cropX = (uprightAspect > targetRatio) ? (targetRatio / uprightAspect) : 1.0
      let cropY = (uprightAspect > targetRatio) ? 1.0 : (uprightAspect / targetRatio)
      let sensorNx = max(0.05, min(0.95, (nx - 0.5) * cropX + 0.5))
      let sensorNy = max(0.05, min(0.95, (ny - 0.5) * cropY + 0.5))
      self.cameraController.focusAt(normalizedX: sensorNx, normalizedY: sensorNy)
    }

    Function("setProExposure") { (settingsMap: [String: Any]) in
      self.cameraController.setProExposureSettings(ProExposureSettings.fromDict(settingsMap))
    }

    AsyncFunction("setCameraRecipe") { (recipeMap: [String: Any], lutAssetPath: String?) -> Bool in
      let recipe = CameraRecipeConfig.fromDict(recipeMap)
      let resolvedPath: String?
      if let path = lutAssetPath?.trimmingCharacters(in: .whitespacesAndNewlines), !path.isEmpty {
        resolvedPath = path
      } else {
        resolvedPath = self.ensureLutEntries().first(where: { $0.stockId == recipe.filmStock })?.assetPath
      }

      let lut = try self.loadLutCached(resolvedPath, fallbackStock: recipe.filmStock)

      self.stateLock.ncSync {
        self.activeCameraRecipe = recipe
        self.activeCameraLutPath = resolvedPath
      }

      var nextParams = recipe.toFilmParams(current: self.previewRenderer.params)
      nextParams.exposureEv = recipe.includeExposure ? recipe.exposureEv : 0.0
      nextParams.lutStrength = 1.0
      nextParams.lutExpectsSrgb = lut.map { !$0.isLinearInputDefault } ?? true
      nextParams.showOriginal = false

      self.previewRenderer.params = nextParams
      self.previewRenderer.setLut(lut)
      self.activeCameraView?.requestRender()
      return true
    }

    Function("setCameraBypassFilter") { (bypass: Bool) in
      self.previewRenderer.bypassFilter = bypass
      self.activeCameraView?.requestRender()
    }

    AsyncFunction("capturePhoto") { (promise: Promise) in
      let alreadyBusy: Bool = self.capturePromiseLock.ncSync {
        if self.pendingCapturePromise != nil {
          return true
        }
        self.pendingCapturePromise = promise
        return false
      }
      if alreadyBusy {
        promise.reject("CAPTURE_BUSY", "A photo capture is already in progress")
        return
      }

      let recipeSnapshot = self.stateLock.ncSync { self.activeCameraRecipe }
      let lutPathSnapshot = self.stateLock.ncSync { self.activeCameraLutPath }
      let ratioSnapshot = self.stateLock.ncSync { self.activeAspectRatio }

      self.cameraController.capturePhoto { [weak self] payload in
        guard let self else { return }
        self.developQueue.enqueue(
          payload: payload,
          recipe: recipeSnapshot,
          lutAssetPath: lutPathSnapshot,
          aspectRatio: ratioSnapshot
        )
        let toResolve: Promise? = self.capturePromiseLock.ncSync {
          let p = self.pendingCapturePromise
          self.pendingCapturePromise = nil
          return p
        }
        toResolve?.resolve([
          "filePath": payload.tempFileUrl.absoluteString,
          "isRawDng": payload.isRawDng,
          "zoomRatio": Double(payload.zoomRatio),
        ])
      }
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

    View(Nc41CameraView.self) {
      ViewName("Nc41CameraView")

      Prop("paused") { (view: Nc41CameraView, paused: Bool?) in
        if paused == true {
          view.onPauseView()
        } else {
          view.onResumeView()
        }
      }

      Prop("bypassFilter") { (_: Nc41CameraView, bypass: Bool?) in
        if let bypass {
          self.previewRenderer.bypassFilter = bypass
          self.activeCameraView?.requestRender()
        }
      }

      Prop("aspectRatio") { (_: Nc41CameraView, ratio: String?) in
        if let ratio, !ratio.isEmpty {
          self.stateLock.ncSync {
            self.activeAspectRatio = CameraAspectRatio.fromAny(ratio)
          }
        }
      }
    }
  }
}
