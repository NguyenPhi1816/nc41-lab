import Foundation
import Metal
import simd

// =========================================================================
// 1. Enums & Metadata (1:1 port of FilmParams.kt / CubeLutParser.kt / Camera*)
// =========================================================================

public enum FilmStockId: String, CaseIterable {
  case PROVIA = "PROVIA"
  case VELVIA = "VELVIA"
  case ASTIA = "ASTIA"
  case CLASSIC_CHROME = "CLASSIC_CHROME"
  case CLASSIC_NEG = "CLASSIC_NEG"
  case NOSTALGIC_NEG = "NOSTALGIC_NEG"
  case REALA_ACE = "REALA_ACE"
  case ETERNA = "ETERNA"
  case PRO_NEG_HI = "PRO_NEG_HI"
  case PRO_NEG_STD = "PRO_NEG_STD"
  case BLEACH_BYPASS = "BLEACH_BYPASS"

  public var displayName: String {
    switch self {
    case .PROVIA: return "Provia"
    case .VELVIA: return "Velvia"
    case .ASTIA: return "Astia"
    case .CLASSIC_CHROME: return "Classic Chrome"
    case .CLASSIC_NEG: return "Classic Neg."
    case .NOSTALGIC_NEG: return "Nostalgic Neg."
    case .REALA_ACE: return "Reala Ace"
    case .ETERNA: return "Eterna"
    case .PRO_NEG_HI: return "Pro Neg. Hi"
    case .PRO_NEG_STD: return "Pro Neg. Std"
    case .BLEACH_BYPASS: return "Bleach Bypass"
    }
  }

  public var sortOrder: Int {
    switch self {
    case .PROVIA: return 0
    case .VELVIA: return 1
    case .ASTIA: return 2
    case .CLASSIC_CHROME: return 3
    case .CLASSIC_NEG: return 4
    case .NOSTALGIC_NEG: return 5
    case .REALA_ACE: return 6
    case .ETERNA: return 7
    case .PRO_NEG_HI: return 8
    case .PRO_NEG_STD: return 9
    case .BLEACH_BYPASS: return 10
    }
  }

  public static func fromKey(_ raw: String?) -> FilmStockId {
    guard let raw, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      return .CLASSIC_NEG
    }
    let upper = raw.uppercased()
    return FilmStockId.allCases.first { $0.rawValue == upper } ?? .CLASSIC_NEG
  }
}

public enum DynamicRangeMode: String, CaseIterable {
  case DR100 = "DR100"
  case DR200 = "DR200"
  case DR400 = "DR400"

  public var code: Int32 {
    switch self {
    case .DR100: return 0
    case .DR200: return 1
    case .DR400: return 2
    }
  }

  public static func fromAny(_ value: Any?, fallback: DynamicRangeMode = .DR100) -> DynamicRangeMode {
    if let num = value as? NSNumber {
      return allCases.first { $0.code == num.int32Value } ?? fallback
    }
    if let str = value as? String {
      let upper = str.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      return allCases.first { $0.rawValue == upper } ?? fallback
    }
    return fallback
  }
}

public enum EffectStrength: String, CaseIterable {
  case OFF = "OFF"
  case WEAK = "WEAK"
  case STRONG = "STRONG"

  public var code: Int32 {
    switch self {
    case .OFF: return 0
    case .WEAK: return 1
    case .STRONG: return 2
    }
  }

  public static func fromAny(_ value: Any?, fallback: EffectStrength = .OFF) -> EffectStrength {
    if let num = value as? NSNumber {
      return allCases.first { $0.code == num.int32Value } ?? fallback
    }
    if let str = value as? String {
      let upper = str.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      return allCases.first { $0.rawValue == upper } ?? fallback
    }
    return fallback
  }
}

public enum GrainMode: String, CaseIterable {
  case OFF = "OFF"
  case WEAK = "WEAK"
  case STRONG = "STRONG"

  public var code: Int32 {
    switch self {
    case .OFF: return 0
    case .WEAK: return 1
    case .STRONG: return 2
    }
  }

  public static func fromAny(_ value: Any?, fallback: GrainMode = .OFF) -> GrainMode {
    if let num = value as? NSNumber {
      return allCases.first { $0.code == num.int32Value } ?? fallback
    }
    if let str = value as? String {
      let upper = str.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      return allCases.first { $0.rawValue == upper } ?? fallback
    }
    return fallback
  }
}

public enum GrainSizeMode: String, CaseIterable {
  case SMALL = "SMALL"
  case LARGE = "LARGE"

  public var code: Int32 {
    switch self {
    case .SMALL: return 0
    case .LARGE: return 1
    }
  }

  public static func fromAny(_ value: Any?, fallback: GrainSizeMode = .SMALL) -> GrainSizeMode {
    if let num = value as? NSNumber {
      return allCases.first { $0.code == num.int32Value } ?? fallback
    }
    if let str = value as? String {
      let upper = str.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      return allCases.first { $0.rawValue == upper } ?? fallback
    }
    return fallback
  }
}

public enum WhiteBalanceMode: String, CaseIterable {
  case AUTO = "AUTO"
  case WHITE_PRIORITY = "WHITE_PRIORITY"
  case AMBIANCE_PRIORITY = "AMBIANCE_PRIORITY"
  case KELVIN = "KELVIN"

  public var code: Int32 {
    switch self {
    case .AUTO: return 0
    case .WHITE_PRIORITY: return 1
    case .AMBIANCE_PRIORITY: return 2
    case .KELVIN: return 3
    }
  }

  public static func fromAny(_ value: Any?, fallback: WhiteBalanceMode = .AUTO) -> WhiteBalanceMode {
    if let num = value as? NSNumber {
      return allCases.first { $0.code == num.int32Value } ?? fallback
    }
    if let str = value as? String {
      let upper = str.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      switch upper {
      case "AUTO": return .AUTO
      case "WHITE_PRIORITY", "WHITE", "WHITE PRIORITY": return .WHITE_PRIORITY
      case "AMBIANCE_PRIORITY", "AMB.", "AMB", "AMBIANCE PRIORITY": return .AMBIANCE_PRIORITY
      case "KELVIN": return .KELVIN
      default: return fallback
      }
    }
    return fallback
  }
}

public enum CameraAspectRatio: String, CaseIterable {
  case RATIO_3_4 = "RATIO_3_4"
  case RATIO_2_3 = "RATIO_2_3"
  case RATIO_1_1 = "RATIO_1_1"
  case RATIO_4_3 = "RATIO_4_3"
  case RATIO_16_9 = "RATIO_16_9"

  public var label: String {
    switch self {
    case .RATIO_3_4: return "3:4"
    case .RATIO_2_3: return "2:3"
    case .RATIO_1_1: return "1:1"
    case .RATIO_4_3: return "4:3"
    case .RATIO_16_9: return "16:9"
    }
  }

  public var ratioWidthOverHeight: Float {
    switch self {
    case .RATIO_3_4: return 3.0 / 4.0
    case .RATIO_2_3: return 2.0 / 3.0
    case .RATIO_1_1: return 1.0
    case .RATIO_4_3: return 4.0 / 3.0
    case .RATIO_16_9: return 16.0 / 9.0
    }
  }

  public static func fromAny(_ raw: String?) -> CameraAspectRatio {
    guard let v = raw?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() else {
      return .RATIO_3_4
    }
    switch v {
    case "RATIO_3_4", "3:4": return .RATIO_3_4
    case "RATIO_2_3", "2:3": return .RATIO_2_3
    case "RATIO_1_1", "1:1": return .RATIO_1_1
    case "RATIO_4_3", "4:3": return .RATIO_4_3
    case "RATIO_16_9", "16:9": return .RATIO_16_9
    default: return .RATIO_3_4
    }
  }
}

// =========================================================================
// 2. FilmParams & CameraRecipeConfig
// =========================================================================

public struct FilmParams {
  public var exposureEv: Float = 0.0
  public var dynamicRange: DynamicRangeMode = .DR100
  public var highlightTone: Float = 0.0
  public var shadowTone: Float = 0.0
  public var color: Float = 0.0
  public var colorChromeEffect: EffectStrength = .OFF
  public var colorChromeBlue: EffectStrength = .OFF
  public var wbMode: WhiteBalanceMode = .AUTO
  public var wbKelvin: Int = 5500
  public var wbShiftRed: Int = 0
  public var wbShiftBlue: Int = 0
  public var wbWhiteR: Float = 1.0
  public var wbWhiteG: Float = 1.0
  public var wbWhiteB: Float = 1.0
  public var wbAmbR: Float = 1.0
  public var wbAmbG: Float = 1.0
  public var wbAmbB: Float = 1.0
  public var clarity: Float = 0.0
  public var sharpness: Float = 0.0
  public var noiseReduction: Float = 0.0
  public var grain: GrainMode = .OFF
  public var grainSize: GrainSizeMode = .SMALL
  public var lutStrength: Float = 1.0
  public var lutExpectsSrgb: Bool = true
  public var showOriginal: Bool = false

  public init() {}

  public func toDict() -> [String: Any] {
    return [
      "exposureEv": Double(exposureEv),
      "dynamicRange": dynamicRange.rawValue,
      "highlightTone": Double(highlightTone),
      "shadowTone": Double(shadowTone),
      "color": Double(color),
      "colorChromeEffect": colorChromeEffect.rawValue,
      "colorChromeBlue": colorChromeBlue.rawValue,
      "wbMode": wbMode.rawValue,
      "wbKelvin": wbKelvin,
      "wbShiftRed": wbShiftRed,
      "wbShiftBlue": wbShiftBlue,
      "wbWhiteR": Double(wbWhiteR),
      "wbWhiteG": Double(wbWhiteG),
      "wbWhiteB": Double(wbWhiteB),
      "wbAmbR": Double(wbAmbR),
      "wbAmbG": Double(wbAmbG),
      "wbAmbB": Double(wbAmbB),
      "clarity": Double(clarity),
      "sharpness": Double(sharpness),
      "noiseReduction": Double(noiseReduction),
      "grain": grain.rawValue,
      "grainSize": grainSize.rawValue,
      "lutStrength": Double(lutStrength),
      "lutExpectsSrgb": lutExpectsSrgb,
      "showOriginal": showOriginal,
    ]
  }

  public static func fromDict(_ map: [String: Any], base: FilmParams = FilmParams()) -> FilmParams {
    func f(_ key: String, _ def: Float) -> Float {
      return (map[key] as? NSNumber)?.floatValue ?? def
    }
    func i(_ key: String, _ def: Int) -> Int {
      return (map[key] as? NSNumber)?.intValue ?? def
    }
    func b(_ key: String, _ def: Bool) -> Bool {
      if let v = map[key] as? Bool { return v }
      if let n = map[key] as? NSNumber { return n.boolValue }
      return def
    }

    var p = base
    p.exposureEv = f("exposureEv", base.exposureEv)
    p.dynamicRange = DynamicRangeMode.fromAny(map["dynamicRange"], fallback: base.dynamicRange)
    p.highlightTone = f("highlightTone", base.highlightTone)
    p.shadowTone = f("shadowTone", base.shadowTone)
    p.color = f("color", base.color)
    p.colorChromeEffect = EffectStrength.fromAny(map["colorChromeEffect"], fallback: base.colorChromeEffect)
    p.colorChromeBlue = EffectStrength.fromAny(map["colorChromeBlue"], fallback: base.colorChromeBlue)
    p.wbMode = WhiteBalanceMode.fromAny(map["wbMode"], fallback: base.wbMode)
    p.wbKelvin = i("wbKelvin", base.wbKelvin)
    p.wbShiftRed = i("wbShiftRed", base.wbShiftRed)
    p.wbShiftBlue = i("wbShiftBlue", base.wbShiftBlue)
    p.wbWhiteR = f("wbWhiteR", base.wbWhiteR)
    p.wbWhiteG = f("wbWhiteG", base.wbWhiteG)
    p.wbWhiteB = f("wbWhiteB", base.wbWhiteB)
    p.wbAmbR = f("wbAmbR", base.wbAmbR)
    p.wbAmbG = f("wbAmbG", base.wbAmbG)
    p.wbAmbB = f("wbAmbB", base.wbAmbB)
    p.clarity = f("clarity", base.clarity)
    p.sharpness = f("sharpness", base.sharpness)
    p.noiseReduction = f("noiseReduction", base.noiseReduction)
    p.grain = GrainMode.fromAny(map["grain"], fallback: base.grain)
    p.grainSize = GrainSizeMode.fromAny(map["grainSize"], fallback: base.grainSize)
    p.lutStrength = f("lutStrength", base.lutStrength)
    p.lutExpectsSrgb = b("lutExpectsSrgb", base.lutExpectsSrgb)
    p.showOriginal = b("showOriginal", base.showOriginal)
    return p
  }
}

public struct CameraRecipeConfig {
  public var id: String = UUID().uuidString
  public var name: String = "Classic Neg."
  public var filmStock: FilmStockId = .CLASSIC_NEG
  public var includeExposure: Bool = false
  public var exposureEv: Float = 0.0
  public var dynamicRange: DynamicRangeMode = .DR100
  public var highlightTone: Float = 0.0
  public var shadowTone: Float = 0.0
  public var color: Float = 0.0
  public var colorChromeEffect: EffectStrength = .OFF
  public var colorChromeBlue: EffectStrength = .OFF
  public var wbMode: WhiteBalanceMode = .AUTO
  public var wbKelvin: Int = 5500
  public var wbShiftRed: Int = 0
  public var wbShiftBlue: Int = 0
  public var clarity: Float = 0.0
  public var sharpness: Float = 0.0
  public var noiseReduction: Float = 0.0
  public var grain: GrainMode = .OFF
  public var grainSize: GrainSizeMode = .SMALL

  public init() {}

  public func toFilmParams(current: FilmParams) -> FilmParams {
    var p = current
    if includeExposure {
      p.exposureEv = exposureEv
    }
    p.dynamicRange = dynamicRange
    p.highlightTone = highlightTone
    p.shadowTone = shadowTone
    p.color = color
    p.colorChromeEffect = colorChromeEffect
    p.colorChromeBlue = colorChromeBlue
    p.wbMode = wbMode
    p.wbKelvin = wbKelvin
    p.wbShiftRed = wbShiftRed
    p.wbShiftBlue = wbShiftBlue
    p.clarity = clarity
    p.sharpness = sharpness
    p.noiseReduction = noiseReduction
    p.grain = grain
    p.grainSize = grainSize
    p.showOriginal = false
    return p
  }

  public static func fromDict(_ map: [String: Any]) -> CameraRecipeConfig {
    func f(_ key: String, _ def: Float) -> Float { (map[key] as? NSNumber)?.floatValue ?? def }
    func i(_ key: String, _ def: Int) -> Int { (map[key] as? NSNumber)?.intValue ?? def }
    func b(_ key: String, _ def: Bool) -> Bool {
      if let v = map[key] as? Bool { return v }
      if let n = map[key] as? NSNumber { return n.boolValue }
      return def
    }
    func s(_ key: String, _ def: String) -> String {
      if let v = map[key] as? String, !v.isEmpty { return v }
      return def
    }

    var cfg = CameraRecipeConfig()
    cfg.id = s("id", UUID().uuidString)
    cfg.name = s("name", "Classic Neg.")
    cfg.filmStock = FilmStockId.fromKey(map["filmStock"] as? String)
    cfg.includeExposure = b("includeExposure", false)
    cfg.exposureEv = f("exposureEv", 0.0)
    cfg.dynamicRange = DynamicRangeMode.fromAny(map["dynamicRange"], fallback: .DR100)
    cfg.highlightTone = f("highlightTone", 0.0)
    cfg.shadowTone = f("shadowTone", 0.0)
    cfg.color = f("color", 0.0)
    cfg.colorChromeEffect = EffectStrength.fromAny(map["colorChromeEffect"], fallback: .OFF)
    cfg.colorChromeBlue = EffectStrength.fromAny(map["colorChromeBlue"], fallback: .OFF)
    cfg.wbMode = WhiteBalanceMode.fromAny(map["wbMode"], fallback: .AUTO)
    cfg.wbKelvin = i("wbKelvin", 5500)
    cfg.wbShiftRed = i("wbShiftRed", 0)
    cfg.wbShiftBlue = i("wbShiftBlue", 0)
    cfg.clarity = f("clarity", 0.0)
    cfg.sharpness = f("sharpness", 0.0)
    cfg.noiseReduction = f("noiseReduction", 0.0)
    cfg.grain = GrainMode.fromAny(map["grain"], fallback: .OFF)
    cfg.grainSize = GrainSizeMode.fromAny(map["grainSize"], fallback: .SMALL)
    return cfg
  }
}

// =========================================================================
// 3. Camera Pro Controls, Telemetry, Lenses & Develop Queue Types
// =========================================================================

public struct CameraExposureTelemetry {
  public var iso: Int = 100
  public var shutterNs: Int64 = 16_666_667
  public var aperture: Float = 1.8
  public var meteredEvDiff: Float = 0.0
  public var isManualAe: Bool = false

  public func toDict() -> [String: Any] {
    return [
      "iso": iso,
      "shutterNs": Double(shutterNs),
      "aperture": Double(aperture),
      "meteredEvDiff": Double(meteredEvDiff),
      "isManualAe": isManualAe,
    ]
  }
}

public struct ProExposureSettings {
  public var exposureEv: Float = 0.0
  public var manualIso: Int? = nil
  public var manualShutterNs: Int64? = nil
  public var manualAperture: Float? = nil

  public var isAnyManualExposure: Bool {
    return manualIso != nil || manualShutterNs != nil
  }

  public init() {}

  public static func fromDict(_ map: [String: Any]?) -> ProExposureSettings {
    guard let map else { return ProExposureSettings() }
    var s = ProExposureSettings()
    let ev = (map["exposureEv"] as? NSNumber)?.floatValue ?? 0.0
    s.exposureEv = max(-3.0, min(3.0, ev))
    s.manualIso = (map["manualIso"] as? NSNumber)?.intValue
    s.manualShutterNs = (map["manualShutterNs"] as? NSNumber)?.int64Value
    s.manualAperture = (map["manualAperture"] as? NSNumber)?.floatValue
    return s
  }
}

public struct CameraLensOption {
  public let id: String
  public let cameraId: String
  public let displayZoom: Float
  public let hardwareZoomRatio: Float
  public let supportsRaw: Bool
  public let useRawLivePipeline: Bool
  public let focalLength35mm: Float
  public let isDigitalCrop: Bool
  public let isHiddenProbed: Bool

  public func formatLabel(isSelected: Bool) -> String {
    let rounded = displayZoom.rounded()
    let num = abs(displayZoom - rounded) < 0.05 ? String(Int(rounded)) : String(format: "%.1f", displayZoom)
    return isSelected ? "\(num)x" : num
  }

  public func toDict() -> [String: Any] {
    return [
      "id": id,
      "cameraId": cameraId,
      "displayZoom": Double(displayZoom),
      "hardwareZoomRatio": Double(hardwareZoomRatio),
      "supportsRaw": supportsRaw,
      "useRawLivePipeline": useRawLivePipeline,
      "focalLength35mm": Double(focalLength35mm),
      "isDigitalCrop": isDigitalCrop,
      "isHiddenProbed": isHiddenProbed,
    ]
  }
}

public struct CameraHardwareInfo {
  public var supportsRaw: Bool = false
  public var supportsManualSensor: Bool = false
  public var hasFlash: Bool = false
  public var minZoom: Float = 1.0
  public var maxZoom: Float = 1.0
  public var minEv: Float = -2.0
  public var maxEv: Float = 2.0
  public var isoSteps: [Int] = []
  public var shutterSteps: [Int64] = []
  public var availableApertures: [Float] = []
  public var sensorOrientation: Int = 90
  public var previewWidth: Int = 960
  public var previewHeight: Int = 720
  public var availableLenses: [CameraLensOption] = []
  public var activeLens: CameraLensOption? = nil

  public func toDict() -> [String: Any] {
    return [
      "supportsRaw": supportsRaw,
      "supportsManualSensor": supportsManualSensor,
      "hasFlash": hasFlash,
      "minZoom": Double(minZoom),
      "maxZoom": Double(maxZoom),
      "minEv": Double(minEv),
      "maxEv": Double(maxEv),
      "isoSteps": isoSteps,
      "shutterSteps": shutterSteps.map { Double($0) },
      "availableApertures": availableApertures.map { Double($0) },
      "sensorOrientation": sensorOrientation,
      "previewWidth": previewWidth,
      "previewHeight": previewHeight,
      "availableLenses": availableLenses.map { $0.toDict() },
      "activeLens": activeLens?.toDict() ?? NSNull(),
    ]
  }
}

public struct CapturedSensorPayload {
  public let tempFileUrl: URL
  public let isRawDng: Bool
  public let zoomRatio: Float
}

public struct DevelopQueueState {
  public var pendingCount: Int = 0
  public var progress: Float = 0.0
  public var lastThumbPath: String? = nil
  public var lastThumbVersion: Int64 = 0
  public var lastSavedUri: String? = nil
  public var lastSavedPath: String? = nil
  public var lastPhotoId: String? = nil
  public var lastError: String? = nil

  public func toDict() -> [String: Any] {
    return [
      "pendingCount": pendingCount,
      "progress": Double(progress),
      "lastThumbPath": lastThumbPath ?? NSNull(),
      "lastThumbVersion": Double(lastThumbVersion),
      "lastSavedUri": lastSavedUri ?? NSNull(),
      "lastSavedPath": lastSavedPath ?? NSNull(),
      "lastPhotoId": lastPhotoId ?? NSNull(),
      "lastError": lastError ?? NSNull(),
    ]
  }
}

public enum CameraProStops {
  private static let standardIsos: [Int] = [
    50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640,
    800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800
  ]

  private static let standardShuttersNs: [Int64] = [
    125_000, 156_250, 250_000, 312_500, 500_000, 625_000,
    1_000_000, 1_250_000, 2_000_000, 2_500_000, 4_000_000, 5_000_000,
    8_000_000, 10_000_000, 16_666_667, 20_000_000, 33_333_333, 40_000_000,
    66_666_667, 100_000_000, 125_000_000, 250_000_000, 500_000_000,
    1_000_000_000, 2_000_000_000, 4_000_000_000, 8_000_000_000
  ]

  public static func buildIsoSteps(minIso: Int, maxIso: Int) -> [Int] {
    guard maxIso > minIso else { return [100, 200, 400, 800, 1600, 3200] }
    let lo = max(minIso, 25)
    let hi = min(maxIso, 25600)
    var filtered = standardIsos.filter { $0 >= lo && $0 <= hi }
    if filtered.isEmpty || (filtered.first ?? lo) > lo + 25 {
      filtered.insert(lo, at: 0)
    }
    if (filtered.last ?? hi) < hi - 200 && hi <= 12800 {
      filtered.append(hi)
    }
    return Array(Set(filtered)).sorted()
  }

  public static func buildShutterSteps(minNs: Int64, maxNs: Int64) -> [Int64] {
    guard maxNs > minNs else {
      return [
        250_000, 500_000, 1_000_000, 2_000_000, 4_000_000, 8_000_000,
        16_666_667, 33_333_333, 66_666_667, 125_000_000, 250_000_000, 1_000_000_000
      ]
    }
    let lo = max(minNs, 50_000)
    let hi = min(maxNs, 8_000_000_000)
    var filtered = standardShuttersNs.filter { $0 >= lo && $0 <= hi }
    if filtered.isEmpty {
      filtered.append(lo)
      if hi > lo { filtered.append(hi) }
    }
    return Array(Set(filtered)).sorted()
  }
}

// =========================================================================
// 4. Metal Vertex / Uniforms & Shared Context
// =========================================================================

public struct FilmVertex {
  public var position: SIMD2<Float>
  public var texCoord: SIMD2<Float>

  public init(position: SIMD2<Float>, texCoord: SIMD2<Float>) {
    self.position = position
    self.texCoord = texCoord
  }
}

/// Scalar-only 4-byte aligned struct matching FilmShaders.metal `FilmUniforms` byte-for-byte.
public struct FilmUniforms {
  public var scaleX: Float = 1.0
  public var scaleY: Float = 1.0
  public var offsetX: Float = 0.0
  public var offsetY: Float = 0.0
  public var flipY: Int32 = 0

  public var texelSizeX: Float = 1.0 / 1000.0
  public var texelSizeY: Float = 1.0 / 1000.0
  public var hasLut: Int32 = 0
  public var lutSize: Float = 0.0
  public var lutStrength: Float = 1.0
  public var lutExpectsSrgb: Int32 = 1
  public var showOriginal: Int32 = 0
  public var livePreviewMode: Int32 = 0
  public var inputIsSrgb: Int32 = 0

  public var exposureEv: Float = 0.0
  public var wbMode: Int32 = 0
  public var wbKelvin: Float = 5500.0
  public var wbWhiteR: Float = 1.0
  public var wbWhiteG: Float = 1.0
  public var wbWhiteB: Float = 1.0
  public var wbAmbR: Float = 1.0
  public var wbAmbG: Float = 1.0
  public var wbAmbB: Float = 1.0
  public var wbRed: Float = 0.0
  public var wbBlue: Float = 0.0
  public var drMode: Int32 = 0
  public var highlightTone: Float = 0.0
  public var shadowTone: Float = 0.0
  public var color: Float = 0.0
  public var colorChrome: Int32 = 0
  public var colorChromeBlue: Int32 = 0
  public var clarity: Float = 0.0
  public var sharpness: Float = 0.0
  public var noiseReduction: Float = 0.0
  public var grainMode: Int32 = 0
  public var grainSize: Int32 = 0

  public init() {}

  public static func make(
    params p: FilmParams,
    imageWidth: Int,
    imageHeight: Int,
    lutSize: Int,
    hasLut: Bool,
    scaleX: Float = 1.0,
    scaleY: Float = 1.0,
    offsetX: Float = 0.0,
    offsetY: Float = 0.0,
    flipY: Bool = false,
    livePreviewMode: Bool = false,
    inputIsSrgb: Bool = false
  ) -> FilmUniforms {
    var u = FilmUniforms()
    u.scaleX = scaleX
    u.scaleY = scaleY
    u.offsetX = offsetX
    u.offsetY = offsetY
    u.flipY = flipY ? 1 : 0

    u.texelSizeX = 1.0 / Float(max(imageWidth, 1))
    u.texelSizeY = 1.0 / Float(max(imageHeight, 1))
    u.hasLut = (hasLut && lutSize >= 2) ? 1 : 0
    u.lutSize = Float(lutSize)
    u.lutStrength = p.lutStrength
    u.lutExpectsSrgb = p.lutExpectsSrgb ? 1 : 0
    u.showOriginal = p.showOriginal ? 1 : 0
    u.livePreviewMode = livePreviewMode ? 1 : 0
    u.inputIsSrgb = inputIsSrgb ? 1 : 0

    u.exposureEv = p.exposureEv
    u.wbMode = p.wbMode.code
    u.wbKelvin = Float(p.wbKelvin)
    u.wbWhiteR = p.wbWhiteR
    u.wbWhiteG = p.wbWhiteG
    u.wbWhiteB = p.wbWhiteB
    u.wbAmbR = p.wbAmbR
    u.wbAmbG = p.wbAmbG
    u.wbAmbB = p.wbAmbB
    u.wbRed = Float(p.wbShiftRed)
    u.wbBlue = Float(p.wbShiftBlue)
    u.drMode = p.dynamicRange.code
    u.highlightTone = p.highlightTone
    u.shadowTone = p.shadowTone
    u.color = p.color
    u.colorChrome = p.colorChromeEffect.code
    u.colorChromeBlue = p.colorChromeBlue.code
    u.clarity = p.clarity
    u.sharpness = p.sharpness
    u.noiseReduction = p.noiseReduction
    u.grainMode = p.grain.code
    u.grainSize = p.grainSize.code
    return u
  }
}

public final class MetalEngineContext {
  public static let shared = MetalEngineContext()

  public let device: MTLDevice
  public let commandQueue: MTLCommandQueue
  public let library: MTLLibrary
  public let dummyLut3DTexture: MTLTexture

  private var pipelineCache: [MTLPixelFormat: MTLRenderPipelineState] = [:]
  private let lock = NSLock()

  private init() {
    guard let dev = MTLCreateSystemDefaultDevice(),
          let queue = dev.makeCommandQueue() else {
      fatalError("Metal is not supported on this iOS device")
    }
    self.device = dev
    self.commandQueue = queue

    let bundle = Bundle(for: MetalEngineContext.self)
    if let lib = try? dev.makeDefaultLibrary(bundle: bundle) {
      self.library = lib
    } else if let mainLib = dev.makeDefaultLibrary() {
      self.library = mainLib
    } else if let url = bundle.url(forResource: "default", withExtension: "metallib"),
              let urlLib = try? dev.makeLibrary(URL: url) {
      self.library = urlLib
    } else {
      fatalError("Failed to locate FilmShaders.metal library in Nc41Engine bundle")
    }

    let desc = MTLTextureDescriptor()
    desc.textureType = .type3D
    desc.pixelFormat = .rgba16Float
    desc.width = 1
    desc.height = 1
    desc.depth = 1
    desc.mipmapLevelCount = 1
    desc.usage = .shaderRead
    desc.storageMode = .shared
    guard let dummyTex = dev.makeTexture(descriptor: desc) else {
      fatalError("Failed to allocate dummy 3D LUT texture")
    }
    var onePixelHalf: [UInt16] = [0x3C00, 0x3C00, 0x3C00, 0x3C00]
    onePixelHalf.withUnsafeBytes { ptr in
      if let base = ptr.baseAddress {
        dummyTex.replace(
          region: MTLRegionMake3D(0, 0, 0, 1, 1, 1),
          mipmapLevel: 0,
          slice: 0,
          withBytes: base,
          bytesPerRow: 8,
          bytesPerImage: 8
        )
      }
    }
    self.dummyLut3DTexture = dummyTex
  }

  public func renderPipelineState(for pixelFormat: MTLPixelFormat) throws -> MTLRenderPipelineState {
    lock.lock()
    defer { lock.unlock() }
    if let cached = pipelineCache[pixelFormat] {
      return cached
    }

    guard let vertexFn = library.makeFunction(name: "filmVertexShader"),
          let fragmentFn = library.makeFunction(name: "filmFragmentShader") else {
      throw NSError(
        domain: "Nc41Engine.Metal",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "Missing FilmShaders.metal entrypoints"]
      )
    }

    let vertexDesc = MTLVertexDescriptor()
    vertexDesc.attributes[0].format = .float2
    vertexDesc.attributes[0].offset = 0
    vertexDesc.attributes[0].bufferIndex = 0

    vertexDesc.attributes[1].format = .float2
    vertexDesc.attributes[1].offset = MemoryLayout<SIMD2<Float>>.stride
    vertexDesc.attributes[1].bufferIndex = 0

    vertexDesc.layouts[0].stride = MemoryLayout<FilmVertex>.stride
    vertexDesc.layouts[0].stepFunction = .perVertex

    let pipelineDesc = MTLRenderPipelineDescriptor()
    pipelineDesc.vertexFunction = vertexFn
    pipelineDesc.fragmentFunction = fragmentFn
    pipelineDesc.vertexDescriptor = vertexDesc
    pipelineDesc.colorAttachments[0].pixelFormat = pixelFormat

    let state = try device.makeRenderPipelineState(descriptor: pipelineDesc)
    pipelineCache[pixelFormat] = state
    return state
  }
}
