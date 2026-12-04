import Foundation

private struct DevelopJob {
  let payload: CapturedSensorPayload
  let recipe: CameraRecipeConfig
  let lutAssetPath: String?
  let aspectRatio: CameraAspectRatio
}

/**
 * Single-worker sequential background RAW -> Film Recipe -> Photos Library JPEG pipeline.
 * Ensures only 1 full-res RAW is decoded at a time (zero OOM) and immediately deletes
 * the temporary .dng/.jpg sensor file once developed & persisted.
 */
public final class RawDevelopQueue {

  private let developQueue = DispatchQueue(label: "com.nc41lab.develop.queue", qos: .utility)
  private let stateLock = NSLock()
  private var lutCacheByPath: [String: CubeLut] = [:]
  private var lutCacheByStock: [FilmStockId: CubeLut] = [:]
  private var cachedEntries: [LutEntry] = []

  private var state: DevelopQueueState
  private let onStateChanged: (DevelopQueueState) -> Void
  private let onPhotoDeveloped: ([String: Any]) -> Void

  private var lastThumbFileUrl: URL {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return caches.appendingPathComponent("camera_last_thumb.jpg")
  }

  public init(
    onStateChanged: @escaping (DevelopQueueState) -> Void,
    onPhotoDeveloped: @escaping ([String: Any]) -> Void
  ) {
    self.onStateChanged = onStateChanged
    self.onPhotoDeveloped = onPhotoDeveloped

    var initialState = DevelopQueueState()
    let thumbUrl = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("camera_last_thumb.jpg")
    if let thumbUrl, FileManager.default.fileExists(atPath: thumbUrl.path) {
      initialState.lastThumbPath = thumbUrl.absoluteString
      let attrs = try? FileManager.default.attributesOfItem(atPath: thumbUrl.path)
      if let mtime = attrs?[.modificationDate] as? Date {
        initialState.lastThumbVersion = Int64(mtime.timeIntervalSince1970 * 1000.0)
      }
    }
    self.state = initialState
  }

  public func updateFilmEntries(_ entries: [LutEntry]) {
    if !entries.isEmpty {
      stateLock.ncSync {
        cachedEntries = entries
      }
    }
  }

  public func enqueue(
    payload: CapturedSensorPayload,
    recipe: CameraRecipeConfig,
    lutAssetPath: String? = nil,
    aspectRatio: CameraAspectRatio = .RATIO_3_4
  ) {
    updateState { s in
      var next = s
      next.pendingCount += 1
      if s.pendingCount == 0 {
        next.progress = 0.14
      }
      next.lastError = nil
      return next
    }
    let job = DevelopJob(
      payload: payload,
      recipe: recipe,
      lutAssetPath: lutAssetPath,
      aspectRatio: aspectRatio
    )
    developQueue.async { [weak self] in
      self?.processJob(job)
    }
  }

  public func clearError() {
    updateState { s in
      var next = s
      next.lastError = nil
      return next
    }
  }

  private func updateState(_ transform: (DevelopQueueState) -> DevelopQueueState) {
    let updated: DevelopQueueState = stateLock.ncSync {
      let next = transform(state)
      state = next
      return next
    }
    onStateChanged(updated)
  }

  private func ensureEntries() -> [LutEntry] {
    let existing = stateLock.ncSync { cachedEntries }
    if !existing.isEmpty { return existing }
    let loaded = CubeLutLoader.listOfficialFujifilmLuts()
    if !loaded.isEmpty {
      stateLock.ncSync { cachedEntries = loaded }
    }
    return loaded
  }

  private func loadLutCached(stock: FilmStockId, explicitAssetPath: String?) -> CubeLut? {
    let device = MetalEngineContext.shared.device
    if let path = explicitAssetPath, !path.isEmpty {
      if let cached = stateLock.ncSync({ lutCacheByPath[path] }) {
        return cached
      }
      if let lut = try? CubeLutLoader.loadFromAssetPath(path, device: device, fallbackName: stock.displayName) {
        stateLock.ncSync {
          lutCacheByPath[path] = lut
          lutCacheByStock[stock] = lut
        }
        return lut
      }
    }

    if let cached = stateLock.ncSync({ lutCacheByStock[stock] }) {
      return cached
    }
    guard let entry = ensureEntries().first(where: { $0.stockId == stock }) else {
      return nil
    }
    guard let lut = try? CubeLutLoader.loadFromAssetPath(entry.assetPath, device: device, fallbackName: entry.displayName) else {
      return nil
    }
    stateLock.ncSync {
      lutCacheByStock[stock] = lut
      lutCacheByPath[entry.assetPath] = lut
    }
    return lut
  }

  private func copyToRecentRaw(srcUrl: URL, photoId: String, ext: String) throws -> URL {
    let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let rawsDir = docsDir.appendingPathComponent("recent_raws", isDirectory: true)
    try FileManager.default.createDirectory(at: rawsDir, withIntermediateDirectories: true, attributes: nil)
    let dst = rawsDir.appendingPathComponent("\(photoId).\(ext)")
    if FileManager.default.fileExists(atPath: dst.path) {
      try FileManager.default.removeItem(at: dst)
    }
    try FileManager.default.copyItem(at: srcUrl, to: dst)
    return dst
  }

  private func thumbnailFileFor(photoId: String) throws -> URL {
    let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let thumbsDir = docsDir.appendingPathComponent("recent_thumbs", isDirectory: true)
    try FileManager.default.createDirectory(at: thumbsDir, withIntermediateDirectories: true, attributes: nil)
    return thumbsDir.appendingPathComponent("\(photoId).jpg")
  }

  private func processJob(_ job: DevelopJob) {
    let tempUrl = job.payload.tempFileUrl
    defer {
      // Strictly delete temporary sensor RAW / JPEG immediately after developing
      try? FileManager.default.removeItem(at: tempUrl)
    }

    do {
      updateState { s in
        var next = s
        next.progress = 0.28
        return next
      }

      let lut = loadLutCached(stock: job.recipe.filmStock, explicitAssetPath: job.lutAssetPath)
      let decoded = Nc41RawBridge.decodeFile(atPath: tempUrl.path, halfSize: false)
      defer { decoded.releaseNativeBuffer() }

      guard decoded.isSuccess else {
        throw NSError(
          domain: "Nc41Engine.Develop",
          code: -1,
          userInfo: [
            NSLocalizedDescriptionKey: decoded.errorMessage.isEmpty ? "Failed to decode captured RAW" : decoded.errorMessage
          ]
        )
      }

      updateState { s in
        var next = s
        next.progress = 0.62
        return next
      }

      let drCompEv: Float
      switch job.recipe.dynamicRange {
      case .DR100: drCompEv = 0.0
      case .DR200: drCompEv = -0.54
      case .DR400: drCompEv = -1.04
      }
      let hasLut = (lut != nil)
      let baseExposureEv: Float = job.payload.isRawDng
        ? (-0.65 + drCompEv)
        : ((hasLut ? -2.0 : -1.0) + drCompEv)
      let recipeEvOffset: Float = job.recipe.includeExposure ? job.recipe.exposureEv : 0.0

      var baseParams = FilmParams()
      baseParams.exposureEv = baseExposureEv
      baseParams.wbWhiteR = decoded.wbWhiteR
      baseParams.wbWhiteG = decoded.wbWhiteG
      baseParams.wbWhiteB = decoded.wbWhiteB
      baseParams.wbAmbR = decoded.wbAmbR
      baseParams.wbAmbG = decoded.wbAmbG
      baseParams.wbAmbB = decoded.wbAmbB
      baseParams.lutStrength = 1.0
      baseParams.lutExpectsSrgb = lut.map { !$0.isLinearInputDefault } ?? true
      baseParams.showOriginal = false

      var finalParams = job.recipe.toFilmParams(current: baseParams)
      finalParams.exposureEv = max(-3.0, min(3.0, baseExposureEv + recipeEvOffset))

      updateState { s in
        var next = s
        next.progress = 0.85
        return next
      }

      let exifSummary = decoded.formattedExif()
      let mp = max(1, Int((Double(decoded.width) * Double(decoded.height) / 1_000_000.0).rounded()))
      let mpText = "\(mp)MP"

      let photoId = UUID().uuidString
      let rawExt = job.payload.isRawDng ? "dng" : "jpg"
      let persistedRawUrl = try copyToRecentRaw(srcUrl: tempUrl, photoId: photoId, ext: rawExt)
      let photoThumbUrl = try thumbnailFileFor(photoId: photoId)

      let label = "\(job.recipe.name)_\(job.recipe.filmStock.displayName)"
      let saved = try MetalOffscreenExporter.renderAndSaveJpegWithUri(
        decoded: decoded,
        lut: lut,
        params: finalParams,
        lutLabel: label,
        thumbnailOutFile: photoThumbUrl,
        thumbnailMaxEdge: 540,
        cropZoom: job.payload.isRawDng ? job.payload.zoomRatio : 1.0,
        targetAspectRatio: job.aspectRatio.ratioWidthOverHeight
      )

      if FileManager.default.fileExists(atPath: photoThumbUrl.path) {
        let thumbDst = lastThumbFileUrl
        try? FileManager.default.removeItem(at: thumbDst)
        try? FileManager.default.copyItem(at: photoThumbUrl, to: thumbDst)
      }

      let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
      let formatter = DateFormatter()
      formatter.locale = Locale(identifier: "en_US_POSIX")
      formatter.dateFormat = "yyyyMMdd_HHmmss"
      let stamp = formatter.string(from: Date())

      var cleanParams = finalParams
      cleanParams.showOriginal = false

      let entryMap: [String: Any] = [
        "id": photoId,
        "rawFilePath": persistedRawUrl.absoluteString,
        "thumbnailPath": photoThumbUrl.absoluteString,
        "displayName": "CAM_\(stamp).\(rawExt.uppercased())",
        "exifSummary": exifSummary,
        "megapixelsText": mpText,
        "filmStock": job.recipe.filmStock.rawValue,
        "params": cleanParams.toDict(),
        "activeRecipeId": job.recipe.id,
        "source": "CAMERA",
        "exportedUri": saved.contentUri ?? NSNull(),
        "createdAt": Double(nowMs),
        "updatedAt": Double(nowMs),
      ]
      onPhotoDeveloped(entryMap)

      let thumbDst = lastThumbFileUrl
      let hasLastThumb = FileManager.default.fileExists(atPath: thumbDst.path)
      updateState { s in
        var next = s
        let remaining = max(0, s.pendingCount - 1)
        next.pendingCount = remaining
        next.progress = remaining > 0 ? 0.14 : 1.0
        next.lastThumbPath = hasLastThumb ? thumbDst.absoluteString : nil
        next.lastThumbVersion = Int64(Date().timeIntervalSince1970 * 1000.0)
        next.lastSavedUri = saved.contentUri
        next.lastSavedPath = saved.displayPath
        next.lastPhotoId = photoId
        next.lastError = nil
        return next
      }
    } catch {
      updateState { s in
        var next = s
        let remaining = max(0, s.pendingCount - 1)
        next.pendingCount = remaining
        next.progress = remaining > 0 ? 0.14 : 0.0
        next.lastError = error.localizedDescription
        return next
      }
    }
  }
}
