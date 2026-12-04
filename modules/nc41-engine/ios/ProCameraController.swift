import AVFoundation
import CoreMedia
import CoreVideo
import Foundation

public final class ProCameraController: NSObject {

  // 3 dedicated DispatchQueues mirroring Android's 3-thread isolation
  private let cameraControlQueue = DispatchQueue(label: "com.nc41lab.camera.control", qos: .userInitiated)
  private let liveRenderQueue = DispatchQueue(label: "com.nc41lab.camera.liverender", qos: .userInteractive)
  private let rawIoQueue = DispatchQueue(label: "com.nc41lab.camera.rawio", qos: .utility)

  private let lock = NSLock()

  private var session: AVCaptureSession?
  private var activeInput: AVCaptureDeviceInput?
  private var activeDevice: AVCaptureDevice?
  private var videoOutput: AVCaptureVideoDataOutput?
  private var photoOutput: AVCapturePhotoOutput?

  private var discoveredDevicesById: [String: AVCaptureDevice] = [:]
  private var discoveredLenses: [CameraLensOption] = []
  private var currentLens: CameraLensOption?

  private var _hardwareInfo: CameraHardwareInfo = CameraHardwareInfo()
  public var hardwareInfo: CameraHardwareInfo {
    return lock.ncSync { _hardwareInfo }
  }

  private var _zoomRatio: Float = 1.0
  public var zoomRatio: Float {
    return lock.ncSync { _zoomRatio }
  }

  private var flashEnabled: Bool = false
  private var proSettings: ProExposureSettings = ProExposureSettings()
  private var meteredBaseExposureProduct: Double = 100.0 * 16_666_667.0
  private var lastTelemetryEmitMs: Int64 = 0
  private var isRunning: Bool = false

  private var activeDelegates: [Int64: PhotoCaptureCoordinator] = [:]
  private let delegatesLock = NSLock()

  private let onHardwareReady: (CameraHardwareInfo) -> Void
  private let onLivePixelBuffer: (CVPixelBuffer) -> Void
  private let onExposureTelemetry: (CameraExposureTelemetry) -> Void
  private let onError: (String) -> Void

  public init(
    onHardwareReady: @escaping (CameraHardwareInfo) -> Void,
    onLivePixelBuffer: @escaping (CVPixelBuffer) -> Void,
    onExposureTelemetry: @escaping (CameraExposureTelemetry) -> Void,
    onError: @escaping (String) -> Void
  ) {
    self.onHardwareReady = onHardwareReady
    self.onLivePixelBuffer = onLivePixelBuffer
    self.onExposureTelemetry = onExposureTelemetry
    self.onError = onError
    super.init()
  }

  // MARK: - Dynamic OEM-Agnostic Back Lens Discovery

  public func discoverLensesSnapshot() -> [CameraLensOption] {
    let existing = lock.ncSync { discoveredLenses }
    if !existing.isEmpty { return existing }

    let discovery = AVCaptureDevice.DiscoverySession(
      deviceTypes: [.builtInUltraWideCamera, .builtInWideAngleCamera, .builtInTelephotoCamera],
      mediaType: .video,
      position: .back
    )
    let devices = discovery.devices

    var devMap: [String: AVCaptureDevice] = [:]
    for d in devices {
      devMap[d.uniqueID] = d
    }

    guard !devices.isEmpty else {
      let fallback = CameraLensOption(
        id: "main_back",
        cameraId: "back",
        displayZoom: 1.0,
        hardwareZoomRatio: 1.0,
        supportsRaw: false,
        useRawLivePipeline: false,
        focalLength35mm: 26.0,
        isDigitalCrop: false,
        isHiddenProbed: false
      )
      lock.ncSync {
        discoveredDevicesById = devMap
        discoveredLenses = [fallback]
      }
      return [fallback]
    }

    let mainDevice = devices.first { $0.deviceType == .builtInWideAngleCamera } ?? devices[0]
    let mainEq35 = computeEquivalent35mm(mainDevice)

    var buckets: [Int: CameraLensOption] = [:]

    func putLens(_ option: CameraLensOption) {
      let key = Int((option.displayZoom * 10.0).rounded())
      if let existing = buckets[key] {
        // Prefer optical over digital crop
        if existing.isDigitalCrop && !option.isDigitalCrop {
          buckets[key] = option
        }
      } else {
        buckets[key] = option
      }
    }

    // 1x Primary Wide
    putLens(CameraLensOption(
      id: "cam_\(mainDevice.uniqueID)_1.0",
      cameraId: mainDevice.uniqueID,
      displayZoom: 1.0,
      hardwareZoomRatio: 1.0,
      supportsRaw: true,
      useRawLivePipeline: true,
      focalLength35mm: mainEq35,
      isDigitalCrop: false,
      isHiddenProbed: false
    ))

    // Additional physical Ultra Wide / Telephoto sensors discovered by AVFoundation
    for dev in devices where dev.uniqueID != mainDevice.uniqueID {
      let eq35 = computeEquivalent35mm(dev)
      let rawRatio = eq35 / max(mainEq35, 1.0)
      let snapped = quantizeZoomStep(rawRatio)
      if abs(snapped - 1.0) < 0.05 || snapped < 0.45 || snapped > 10.0 {
        continue
      }
      putLens(CameraLensOption(
        id: "cam_\(dev.uniqueID)_\(snapped)",
        cameraId: dev.uniqueID,
        displayZoom: snapped,
        hardwareZoomRatio: 1.0,
        supportsRaw: true,
        useRawLivePipeline: true,
        focalLength35mm: eq35,
        isDigitalCrop: false,
        isHiddenProbed: false
      ))
    }

    // 2x Clean sensor crop if no optical telephoto sits near 2x
    let hasNear2x = buckets.values.contains { (1.7...2.4).contains($0.displayZoom) }
    if !hasNear2x && Float(mainDevice.activeFormat.videoMaxZoomFactor) >= 1.9 {
      putLens(CameraLensOption(
        id: "crop_\(mainDevice.uniqueID)_2.0",
        cameraId: mainDevice.uniqueID,
        displayZoom: 2.0,
        hardwareZoomRatio: 2.0,
        supportsRaw: true,
        useRawLivePipeline: true,
        focalLength35mm: mainEq35 * 2.0,
        isDigitalCrop: true,
        isHiddenProbed: false
      ))
    }

    let sorted = buckets.values.sorted { $0.displayZoom < $1.displayZoom }
    let finalLenses: [CameraLensOption]
    if sorted.count <= 5 {
      finalLenses = sorted
    } else {
      var picked: [CameraLensOption] = []
      if let uw = sorted.first(where: { $0.displayZoom < 0.9 }) { picked.append(uw) }
      if let wide = sorted.first(where: { abs($0.displayZoom - 1.0) < 0.05 }) { picked.append(wide) }
      picked.append(contentsOf: sorted.filter { $0.displayZoom > 1.1 }.prefix(3))
      finalLenses = picked.sorted { $0.displayZoom < $1.displayZoom }
    }

    lock.ncSync {
      discoveredDevicesById = devMap
      discoveredLenses = finalLenses
    }
    return finalLenses
  }

  private func computeEquivalent35mm(_ device: AVCaptureDevice) -> Float {
    let fov = device.activeFormat.videoFieldOfView
    guard fov > 1.0 && fov < 170.0 else { return 26.0 }
    let rad = (Double(fov) * .pi) / 180.0
    let focal = 18.0 / tan(rad / 2.0)
    return Float(max(10.0, min(300.0, focal)))
  }

  private func quantizeZoomStep(_ ratio: Float) -> Float {
    if ratio < 0.85 {
      return max(0.5, min(0.8, (ratio * 10.0).rounded() / 10.0))
    } else if ratio <= 1.25 {
      return 1.0
    } else if ratio < 2.4 {
      return max(1.5, min(2.0, (ratio * 2.0).rounded() / 2.0))
    } else {
      return min(10.0, ratio.rounded())
    }
  }

  // MARK: - Session Lifecycle

  public func start() {
    cameraControlQueue.async { [weak self] in
      guard let self else { return }
      let lenses = self.discoverLensesSnapshot()
      let chosen = self.lock.ncSync {
        self.currentLens.flatMap { prev in lenses.first { $0.id == prev.id } }
      } ?? lenses.first(where: { abs($0.displayZoom - 1.0) < 0.05 }) ?? lenses.first

      guard let lens = chosen else {
        self.onError("No back camera found on this device")
        return
      }
      self.openLensInternal(lens)
    }
  }

  public func stop() {
    cameraControlQueue.async { [weak self] in
      guard let self else { return }
      self.teardownSessionInternal()
    }
  }

  @discardableResult
  public func selectLensById(_ lensId: String) -> Bool {
    let lenses = discoverLensesSnapshot()
    guard let target = lenses.first(where: { $0.id == lensId }) else {
      return false
    }
    cameraControlQueue.async { [weak self] in
      guard let self else { return }
      let prev = self.lock.ncSync { self.currentLens }
      let running = self.lock.ncSync { self.isRunning }
      if let prev, prev.id == target.id && running {
        return
      }
      if let prev, prev.cameraId == target.cameraId, running, let dev = self.activeDevice {
        // Instant hot-switch (e.g. 1x <-> 2x crop on same physical sensor)
        let clampedZoom = self.clampZoomForDevice(target.hardwareZoomRatio, device: dev)
        try? dev.lockForConfiguration()
        dev.videoZoomFactor = CGFloat(clampedZoom)
        dev.unlockForConfiguration()

        let updatedInfo: CameraHardwareInfo = self.lock.ncSync {
          self.currentLens = target
          self._zoomRatio = clampedZoom
          self._hardwareInfo.activeLens = target
          return self._hardwareInfo
        }
        self.onHardwareReady(updatedInfo)
        return
      }
      self.openLensInternal(target)
    }
    return true
  }

  private func openLensInternal(_ lens: CameraLensOption) {
    teardownSessionInternal()

    let dev = lock.ncSync { discoveredDevicesById[lens.cameraId] }
      ?? AVCaptureDevice(uniqueID: lens.cameraId)
      ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)

    guard let device = dev else {
      onError("Camera device unavailable for lens \(lens.formatLabel(isSelected: true))")
      return
    }

    do {
      let captureSession = AVCaptureSession()
      captureSession.beginConfiguration()
      if captureSession.canSetSessionPreset(.photo) {
        captureSession.sessionPreset = .photo
      }

      let input = try AVCaptureDeviceInput(device: device)
      guard captureSession.canAddInput(input) else {
        captureSession.commitConfiguration()
        onError("Failed to attach camera input")
        return
      }
      captureSession.addInput(input)

      let vOut = AVCaptureVideoDataOutput()
      vOut.videoSettings = [
        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
      ]
      vOut.alwaysDiscardsLateVideoFrames = true
      vOut.setSampleBufferDelegate(self, queue: liveRenderQueue)
      guard captureSession.canAddOutput(vOut) else {
        captureSession.commitConfiguration()
        onError("Failed to attach video preview output")
        return
      }
      captureSession.addOutput(vOut)

      if let conn = vOut.connection(with: .video) {
        configurePortraitConnection(conn)
      }

      let pOut = AVCapturePhotoOutput()
      if #available(iOS 16.0, *) {
        if let maxDim = device.activeFormat.supportedMaxPhotoDimensions.max(by: {
          ($0.width * $0.height) < ($1.width * $1.height)
        }) {
          pOut.maxPhotoDimensions = maxDim
        }
      } else {
        pOut.isHighResolutionCaptureEnabled = true
      }
      guard captureSession.canAddOutput(pOut) else {
        captureSession.commitConfiguration()
        onError("Failed to attach still photo output")
        return
      }
      captureSession.addOutput(pOut)
      if #available(iOS 14.3, *) {
        if pOut.isAppleProRAWSupported {
          pOut.isAppleProRAWEnabled = false
        }
      }
      if let conn = pOut.connection(with: .video) {
        configurePortraitConnection(conn)
      }

      captureSession.commitConfiguration()

      // Query hardware capabilities after attaching input & outputs
      let format = device.activeFormat
      let minZ: Float = 1.0
      let maxZ: Float = max(1.0, Float(min(10.0, format.videoMaxZoomFactor)))
      let clampedZoom = max(minZ, min(maxZ, lens.hardwareZoomRatio))

      let minIso = Int(ceil(format.minISO))
      let maxIso = Int(floor(format.maxISO))
      let minShutterNs = Int64(CMTimeGetSeconds(format.minExposureDuration) * 1_000_000_000.0)
      let maxShutterNs = Int64(CMTimeGetSeconds(format.maxExposureDuration) * 1_000_000_000.0)

      let isoSteps = CameraProStops.buildIsoSteps(minIso: minIso, maxIso: maxIso)
      let shutterSteps = CameraProStops.buildShutterSteps(minNs: minShutterNs, maxNs: maxShutterNs)
      let supportsManual = (maxIso > minIso) && (maxShutterNs > minShutterNs)

      let rawFormats = pOut.availableRawPhotoPixelFormatTypes
      let supportsRaw = !rawFormats.isEmpty
      let resolvedLens = CameraLensOption(
        id: lens.id,
        cameraId: lens.cameraId,
        displayZoom: lens.displayZoom,
        hardwareZoomRatio: lens.hardwareZoomRatio,
        supportsRaw: supportsRaw,
        useRawLivePipeline: true,
        focalLength35mm: lens.focalLength35mm,
        isDigitalCrop: lens.isDigitalCrop,
        isHiddenProbed: lens.isHiddenProbed
      )

      let dims = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
      let updatedLenses = lock.ncSync {
        discoveredLenses.map { $0.id == resolvedLens.id ? resolvedLens : $0 }
      }

      let hwInfo = CameraHardwareInfo(
        supportsRaw: supportsRaw,
        supportsManualSensor: supportsManual,
        hasFlash: device.hasFlash,
        minZoom: minZ,
        maxZoom: maxZ,
        minEv: max(-2.0, device.minExposureTargetBias),
        maxEv: min(2.0, device.maxExposureTargetBias),
        isoSteps: isoSteps,
        shutterSteps: shutterSteps,
        availableApertures: device.lensAperture > 0.1 ? [device.lensAperture] : [],
        sensorOrientation: 90,
        previewWidth: Int(dims.width),
        previewHeight: Int(dims.height),
        availableLenses: updatedLenses,
        activeLens: resolvedLens
      )

      try? device.lockForConfiguration()
      if device.isFocusModeSupported(.continuousAutoFocus) {
        device.focusMode = .continuousAutoFocus
      }
      device.videoZoomFactor = CGFloat(clampedZoom)
      applyExposureLocked(device: device)
      device.unlockForConfiguration()

      lock.ncSync {
        self.session = captureSession
        self.activeInput = input
        self.activeDevice = device
        self.videoOutput = vOut
        self.photoOutput = pOut
        self.currentLens = resolvedLens
        self.discoveredLenses = updatedLenses
        self._zoomRatio = clampedZoom
        self._hardwareInfo = hwInfo
        self.isRunning = true
      }

      captureSession.startRunning()
      onHardwareReady(hwInfo)
    } catch {
      onError("Camera configuration failed: \(error.localizedDescription)")
    }
  }

  private func configurePortraitConnection(_ connection: AVCaptureConnection) {
    if #available(iOS 17.0, *) {
      if connection.isVideoRotationAngleSupported(90) {
        connection.videoRotationAngle = 90
      }
    } else if connection.isVideoOrientationSupported {
      connection.videoOrientation = .portrait
    }
  }

  private func teardownSessionInternal() {
    let oldSession: AVCaptureSession? = lock.ncSync {
      let s = session
      session = nil
      activeInput = nil
      activeDevice = nil
      videoOutput = nil
      photoOutput = nil
      isRunning = false
      return s
    }
    if let oldSession, oldSession.isRunning {
      oldSession.stopRunning()
    }
  }

  private func clampZoomForDevice(_ desired: Float, device: AVCaptureDevice) -> Float {
    let maxZ = max(1.0, Float(min(10.0, device.activeFormat.videoMaxZoomFactor)))
    return max(1.0, min(maxZ, desired))
  }

  // MARK: - Pro Controls, Focus & Zoom

  public func setFlashEnabled(_ enabled: Bool) {
    cameraControlQueue.async { [weak self] in
      self?.lock.ncSync {
        self?.flashEnabled = enabled
      }
    }
  }

  public func setZoomRatio(_ ratio: Float) {
    cameraControlQueue.async { [weak self] in
      guard let self, let device = self.lock.ncSync({ self.activeDevice }) else { return }
      let clamped = self.clampZoomForDevice(ratio, device: device)
      do {
        try device.lockForConfiguration()
        device.videoZoomFactor = CGFloat(clamped)
        device.unlockForConfiguration()
        self.lock.ncSync { self._zoomRatio = clamped }
      } catch {
        // Ignore transient lock errors
      }
    }
  }

  public func setProExposureSettings(_ settings: ProExposureSettings) {
    cameraControlQueue.async { [weak self] in
      guard let self else { return }
      self.lock.ncSync {
        self.proSettings = settings
      }
      guard let device = self.lock.ncSync({ self.activeDevice }) else { return }
      do {
        try device.lockForConfiguration()
        self.applyExposureLocked(device: device)
        device.unlockForConfiguration()
      } catch {
        // Ignore transient configuration errors
      }
    }
  }

  private func applyExposureLocked(device: AVCaptureDevice) {
    let settings = lock.ncSync { proSettings }
    let format = device.activeFormat
    let baseProduct = lock.ncSync { meteredBaseExposureProduct }

    if settings.isAnyManualExposure {
      let minIso = format.minISO
      let maxIso = format.maxISO
      let minSec = CMTimeGetSeconds(format.minExposureDuration)
      let maxSec = CMTimeGetSeconds(format.maxExposureDuration)
      let targetProduct = baseProduct * pow(2.0, Double(settings.exposureEv))

      let finalIso: Float
      let finalSec: Double

      if let mIso = settings.manualIso, let mShutterNs = settings.manualShutterNs {
        finalIso = max(minIso, min(maxIso, Float(mIso)))
        finalSec = max(minSec, min(maxSec, Double(mShutterNs) / 1_000_000_000.0))
      } else if let mIso = settings.manualIso {
        finalIso = max(minIso, min(maxIso, Float(mIso)))
        let computedSec = (targetProduct / Double(finalIso)) / 1_000_000_000.0
        let maxAutoSec = min(maxSec, 0.1)
        finalSec = max(minSec, min(maxAutoSec, computedSec))
      } else {
        let mShutterNs = settings.manualShutterNs ?? 16_666_667
        finalSec = max(minSec, min(maxSec, Double(mShutterNs) / 1_000_000_000.0))
        let computedIso = Float(targetProduct / (finalSec * 1_000_000_000.0))
        finalIso = max(minIso, min(maxIso, computedIso))
      }

      if device.isExposureModeSupported(.custom) {
        let duration = CMTimeMakeWithSeconds(finalSec, preferredTimescale: 1_000_000_000)
        device.setExposureModeCustom(duration: duration, iso: finalIso, completionHandler: nil)
      }
    } else {
      if device.isExposureModeSupported(.continuousAutoExposure) {
        device.exposureMode = .continuousAutoExposure
      }
      let clampedBias = max(device.minExposureTargetBias, min(device.maxExposureTargetBias, settings.exposureEv))
      device.setExposureTargetBias(clampedBias, completionHandler: nil)
    }
  }

  public func focusAt(normalizedX: Float, normalizedY: Float) {
    cameraControlQueue.async { [weak self] in
      guard let self, let device = self.lock.ncSync({ self.activeDevice }) else { return }
      let nx = max(0.05, min(0.95, normalizedX))
      let ny = max(0.05, min(0.95, normalizedY))
      // Portrait normalized (nx, ny) -> AVFoundation landscape-right focusPointOfInterest
      let interestPoint = CGPoint(x: Double(ny), y: Double(1.0 - nx))

      do {
        try device.lockForConfiguration()
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = interestPoint
          if device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
          } else if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
          }
        }
        let isManual = self.lock.ncSync { self.proSettings.isAnyManualExposure }
        if !isManual && device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = interestPoint
          if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
          }
        }
        device.unlockForConfiguration()
      } catch {
        // Ignore transient focus lock errors
      }
    }
  }

  // MARK: - Still Capture (Bayer RAW DNG primary + JPEG fallback)

  public func capturePhoto(onCaptured: @escaping (CapturedSensorPayload) -> Void) {
    cameraControlQueue.async { [weak self] in
      guard let self else { return }
      guard let pOut = self.lock.ncSync({ self.photoOutput }),
            let device = self.lock.ncSync({ self.activeDevice }),
            self.lock.ncSync({ self.isRunning }) else {
        self.onError("Camera not ready")
        return
      }

      let snapZoom = self.lock.ncSync { self._zoomRatio }
      let wantsFlash = self.lock.ncSync { self.flashEnabled } && device.hasFlash

      let rawFormat: OSType?
      if #available(iOS 14.3, *) {
        rawFormat = pOut.availableRawPhotoPixelFormatTypes.first { fmt in
          !AVCapturePhotoOutput.isAppleProRAWPixelFormat(fmt)
        } ?? pOut.availableRawPhotoPixelFormatTypes.first
      } else {
        rawFormat = pOut.availableRawPhotoPixelFormatTypes.first
      }

      let settings: AVCapturePhotoSettings
      let isRawCapture: Bool
      if let rawFmt = rawFormat {
        settings = AVCapturePhotoSettings(rawPixelFormatType: rawFmt)
        isRawCapture = true
      } else {
        settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
        isRawCapture = false
      }

      let desiredFlash: AVCaptureDevice.FlashMode = wantsFlash ? .on : .off
      if pOut.supportedFlashModes.contains(desiredFlash) {
        settings.flashMode = desiredFlash
      }

      let captureId = settings.uniqueID
      let coordinator = PhotoCaptureCoordinator(
        uniqueId: captureId,
        isRawExpected: isRawCapture,
        zoomRatio: snapZoom,
        ioQueue: self.rawIoQueue,
        onCaptured: { payload in
          onCaptured(payload)
        },
        onFailed: { [weak self] errMsg in
          self?.onError(errMsg)
        },
        onFinished: { [weak self] id in
          self?.delegatesLock.ncSync {
            self?.activeDelegates.removeValue(forKey: id)
          }
        }
      )

      self.delegatesLock.ncSync {
        self.activeDelegates[captureId] = coordinator
      }
      pOut.capturePhoto(with: settings, delegate: coordinator)
    }
  }
}

extension ProCameraController: AVCaptureVideoDataOutputSampleBufferDelegate {
  public func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    if let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) {
      onLivePixelBuffer(pixelBuffer)
    }

    let nowMs = Int64(Date().timeIntervalSince1970 * 1000.0)
    guard let device = lock.ncSync({ activeDevice }) else { return }

    let shouldEmit: Bool = lock.ncSync {
      let curPro = proSettings
      let iso = Double(device.iso)
      let expNs = CMTimeGetSeconds(device.exposureDuration) * 1_000_000_000.0
      let isManualAe = (device.exposureMode == .custom)

      if !isManualAe && !curPro.isAnyManualExposure && iso > 0 && expNs > 0 {
        let evDiv = max(0.05, pow(2.0, Double(curPro.exposureEv)))
        let instantBase = (iso * expNs) / evDiv
        if meteredBaseExposureProduct <= 1.0 {
          meteredBaseExposureProduct = instantBase
        } else {
          meteredBaseExposureProduct = meteredBaseExposureProduct * 0.72 + instantBase * 0.28
        }
      }

      if nowMs - lastTelemetryEmitMs >= 160 {
        lastTelemetryEmitMs = nowMs
        return true
      }
      return false
    }

    if shouldEmit {
      let isoInt = max(1, Int(device.iso.rounded()))
      let shutterNs = max(1, Int64((CMTimeGetSeconds(device.exposureDuration) * 1_000_000_000.0).rounded()))
      let aperture = device.lensAperture > 0.1 ? device.lensAperture : 1.8
      let isManualAe = (device.exposureMode == .custom)
      let curProd = Double(isoInt) * Double(shutterNs)
      let baseProd = lock.ncSync { meteredBaseExposureProduct }
      let meterEv: Float
      if baseProd > 1.0 && curProd > 1.0 {
        meterEv = Float(max(-3.0, min(3.0, log2(curProd / baseProd))))
      } else {
        meterEv = 0.0
      }

      onExposureTelemetry(CameraExposureTelemetry(
        iso: isoInt,
        shutterNs: shutterNs,
        aperture: aperture,
        meteredEvDiff: meterEv,
        isManualAe: isManualAe
      ))
    }
  }
}

private final class PhotoCaptureCoordinator: NSObject, AVCapturePhotoCaptureDelegate {
  private let uniqueId: Int64
  private let isRawExpected: Bool
  private let zoomRatio: Float
  private let ioQueue: DispatchQueue
  private let onCaptured: (CapturedSensorPayload) -> Void
  private let onFailed: (String) -> Void
  private let onFinished: (Int64) -> Void

  init(
    uniqueId: Int64,
    isRawExpected: Bool,
    zoomRatio: Float,
    ioQueue: DispatchQueue,
    onCaptured: @escaping (CapturedSensorPayload) -> Void,
    onFailed: @escaping (String) -> Void,
    onFinished: @escaping (Int64) -> Void
  ) {
    self.uniqueId = uniqueId
    self.isRawExpected = isRawExpected
    self.zoomRatio = zoomRatio
    self.ioQueue = ioQueue
    self.onCaptured = onCaptured
    self.onFailed = onFailed
    self.onFinished = onFinished
  }

  func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishProcessingPhoto photo: AVCapturePhoto,
    error: Error?
  ) {
    if let error {
      onFailed("Capture error: \(error.localizedDescription)")
      return
    }
    guard let data = photo.fileDataRepresentation() else {
      onFailed("Failed to extract captured photo data")
      return
    }

    let isRaw = photo.isRawPhoto || isRawExpected
    let ext = isRaw ? "dng" : "jpg"
    let zoom = zoomRatio

    ioQueue.async { [onCaptured, onFailed] in
      do {
        let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("camera_raw_tmp", isDirectory: true)
        try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true, attributes: nil)
        let outUrl = tmpDir.appendingPathComponent("cap_\(UUID().uuidString).\(ext)")
        try data.write(to: outUrl, options: .atomic)
        onCaptured(CapturedSensorPayload(tempFileUrl: outUrl, isRawDng: isRaw, zoomRatio: zoom))
      } catch {
        onFailed("Capture write failed: \(error.localizedDescription)")
      }
    }
  }

  func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishCaptureFor resolvedSettings: AVCaptureResolvedPhotoSettings,
    error: Error?
  ) {
    if let error {
      onFailed("Capture finish error: \(error.localizedDescription)")
    }
    onFinished(uniqueId)
  }
}
