import Foundation
import Metal

public struct LutEntry {
  public let stockId: FilmStockId
  public let displayName: String
  public let assetPath: String

  public func toDict() -> [String: String] {
    return [
      "stockId": stockId.rawValue,
      "displayName": displayName,
      "assetPath": assetPath,
    ]
  }
}

public final class CubeLut {
  public let name: String
  public let size: Int
  public let texture: MTLTexture
  public let domainMin: [Double]
  public let domainMax: [Double]
  public let isLinearInputDefault: Bool

  public init(
    name: String,
    size: Int,
    texture: MTLTexture,
    domainMin: [Double] = [0.0, 0.0, 0.0],
    domainMax: [Double] = [1.0, 1.0, 1.0],
    isLinearInputDefault: Bool = false
  ) {
    self.name = name
    self.size = size
    self.texture = texture
    self.domainMin = domainMin
    self.domainMax = domainMax
    self.isLinearInputDefault = isLinearInputDefault
  }

  public func toInfoDict() -> [String: Any] {
    return [
      "name": name,
      "size": size,
      "domainMin": domainMin,
      "domainMax": domainMax,
      "isLinearInputDefault": isLinearInputDefault,
    ]
  }
}

public enum CubeLutLoader {

  /**
   * Scans Bundle.main/luts and returns ONLY clean, official Fujifilm sRGB Film Simulations
   * matching CubeLutParser.kt filtering and sorting identically.
   */
  public static func listOfficialFujifilmLuts() -> [LutEntry] {
    guard let lutsRoot = Bundle.main.resourceURL?.appendingPathComponent("luts", isDirectory: true) else {
      return []
    }

    let fm = FileManager.default
    guard let enumerator = fm.enumerator(
      at: lutsRoot,
      includingPropertiesForKeys: [.isRegularFileKey],
      options: [.skipsHiddenFiles]
    ) else {
      return []
    }

    var candidates: [String] = []
    let rootPrefix = lutsRoot.path.hasSuffix("/") ? lutsRoot.path : lutsRoot.path + "/"
    for case let fileUrl as URL in enumerator {
      if fileUrl.pathExtension.lowercased() == "cube" {
        let rel = fileUrl.path.replacingOccurrences(of: rootPrefix, with: "luts/")
        candidates.append(rel)
      }
    }

    let cleanSrgbFiles = candidates.filter { path in
      let name = (path as NSString).lastPathComponent.lowercased()
      return !name.contains("starter") &&
        !name.contains("provia_") &&
        !name.contains("displayp3") &&
        !name.contains("p3")
    }

    let sortedCandidates = cleanSrgbFiles.sorted { a, b in
      func rank(_ path: String) -> Int {
        let lower = path.lowercased()
        if lower.contains("srgb") && !lower.contains("linear") { return 0 }
        if !lower.contains("linear") { return 1 }
        return 2
      }
      return rank(a) < rank(b)
    }

    var mapped: [FilmStockId: LutEntry] = [:]
    for path in sortedCandidates {
      let fileName = (path as NSString).lastPathComponent
      guard let stock = matchFilmStock(fileName: fileName) else { continue }
      if mapped[stock] == nil {
        mapped[stock] = LutEntry(
          stockId: stock,
          displayName: stock.displayName,
          assetPath: path
        )
      }
    }

    return mapped.values.sorted { $0.stockId.sortOrder < $1.stockId.sortOrder }
  }

  public static func matchFilmStock(fileName: String) -> FilmStockId? {
    let base = (fileName as NSString).deletingPathExtension.lowercased()
    let normalized = base
      .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)

    if normalized.contains("bleach") { return .BLEACH_BYPASS }
    if normalized.contains("classic neg") || normalized.contains("classicneg") { return .CLASSIC_NEG }
    if normalized.contains("nostalgic") { return .NOSTALGIC_NEG }
    if normalized.contains("classic chrome") || normalized.contains("classicchrome") { return .CLASSIC_CHROME }
    if normalized.contains("reala") { return .REALA_ACE }
    if normalized.contains("eterna") { return .ETERNA }
    if normalized.contains("pro neg hi") || normalized.contains("proneghi") { return .PRO_NEG_HI }
    if normalized.contains("pro neg std") || normalized.contains("pronegstd") { return .PRO_NEG_STD }
    if normalized.contains("velvia") { return .VELVIA }
    if normalized.contains("astia") { return .ASTIA }
    if normalized.contains("provia") { return .PROVIA }
    return nil
  }

  public static func loadFromAssetPath(
    _ assetPath: String,
    device: MTLDevice,
    fallbackName: String? = nil
  ) throws -> CubeLut {
    let url = try resolveAssetUrl(assetPath)
    let expectsLinear = assetPath.lowercased().contains("linear")
    let content = try String(contentsOf: url, encoding: .utf8)
    let fallback = fallbackName ?? (assetPath as NSString).lastPathComponent
    return try parse(content: content, fallbackName: fallback, expectsLinear: expectsLinear, device: device)
  }

  private static func resolveAssetUrl(_ assetPath: String) throws -> URL {
    let trimmed = assetPath.trimmingCharacters(in: .whitespacesAndNewlines)
    if let resRoot = Bundle.main.resourceURL {
      let direct = resRoot.appendingPathComponent(trimmed)
      if FileManager.default.fileExists(atPath: direct.path) {
        return direct
      }
      let underLuts = trimmed.hasPrefix("luts/") ? direct : resRoot.appendingPathComponent("luts").appendingPathComponent(trimmed)
      if FileManager.default.fileExists(atPath: underLuts.path) {
        return underLuts
      }
    }
    if FileManager.default.fileExists(atPath: trimmed) {
      return URL(fileURLWithPath: trimmed)
    }
    throw NSError(
      domain: "Nc41Engine.LUT",
      code: -1,
      userInfo: [NSLocalizedDescriptionKey: "LUT file not found: \(assetPath)"]
    )
  }

  public static func parse(
    content: String,
    fallbackName: String,
    expectsLinear: Bool = false,
    device: MTLDevice
  ) throws -> CubeLut {
    var title = fallbackName
    var size = 0
    var domainMin: [Double] = [0.0, 0.0, 0.0]
    var domainMax: [Double] = [1.0, 1.0, 1.0]
    var floatData: [Float] = []
    var writeIdx = 0

    content.enumerateLines { rawLine, _ in
      let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
      if line.isEmpty || line.hasPrefix("#") { return }

      let upper = line.uppercased()
      if upper.hasPrefix("TITLE") {
        let after = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
          .trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        if !after.isEmpty { title = after }
      } else if upper.hasPrefix("LUT_3D_SIZE") {
        let parts = line.split(whereSeparator: { $0.isWhitespace })
        if parts.count >= 2, let parsedSize = Int(parts[1]), parsedSize > 1 {
          size = parsedSize
          floatData = [Float](repeating: 0.0, count: parsedSize * parsedSize * parsedSize * 4)
        }
      } else if upper.hasPrefix("DOMAIN_MIN") {
        let parts = line.split(whereSeparator: { $0.isWhitespace })
        if parts.count >= 4,
           let r = Double(parts[1]), let g = Double(parts[2]), let b = Double(parts[3]) {
          domainMin = [r, g, b]
        }
      } else if upper.hasPrefix("DOMAIN_MAX") {
        let parts = line.split(whereSeparator: { $0.isWhitespace })
        if parts.count >= 4,
           let r = Double(parts[1]), let g = Double(parts[2]), let b = Double(parts[3]) {
          domainMax = [r, g, b]
        }
      } else if let firstChar = line.first, firstChar.isNumber || firstChar == "-" || firstChar == "." {
        if !floatData.isEmpty && writeIdx + 3 < floatData.count {
          let parts = line.split(whereSeparator: { $0.isWhitespace })
          if parts.count >= 3,
             let r = Float(parts[0]), let g = Float(parts[1]), let b = Float(parts[2]) {
            floatData[writeIdx] = r
            floatData[writeIdx + 1] = g
            floatData[writeIdx + 2] = b
            floatData[writeIdx + 3] = 1.0
            writeIdx += 4
          }
        }
      }
    }

    guard size >= 2, !floatData.isEmpty else {
      throw NSError(
        domain: "Nc41Engine.LUT",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "Invalid .cube file: missing LUT_3D_SIZE"]
      )
    }

    let expectedFloats = size * size * size * 4
    guard writeIdx == expectedFloats else {
      throw NSError(
        domain: "Nc41Engine.LUT",
        code: -3,
        userInfo: [NSLocalizedDescriptionKey: "Incomplete .cube LUT data (expected \(size * size * size) triples, got \(writeIdx / 4))"]
      )
    }

    guard let halfData = floatData.withUnsafeBufferPointer({ ptr in
      Nc41RawBridge.convertFloatRGBA(ptr.baseAddress!, toHalfWithFloatCount: UInt(expectedFloats))
    }) else {
      throw NSError(
        domain: "Nc41Engine.LUT",
        code: -4,
        userInfo: [NSLocalizedDescriptionKey: "Failed to encode 3D LUT into RGBA16Float"]
      )
    }

    let desc = MTLTextureDescriptor()
    desc.textureType = .type3D
    desc.pixelFormat = .rgba16Float
    desc.width = size
    desc.height = size
    desc.depth = size
    desc.mipmapLevelCount = 1
    desc.usage = .shaderRead
    desc.storageMode = .shared

    guard let tex = device.makeTexture(descriptor: desc) else {
      throw NSError(
        domain: "Nc41Engine.LUT",
        code: -5,
        userInfo: [NSLocalizedDescriptionKey: "Failed to allocate Metal 3D LUT texture (\(size)^3)"]
      )
    }

    halfData.withUnsafeBytes { rawBuf in
      if let base = rawBuf.baseAddress {
        tex.replace(
          region: MTLRegionMake3D(0, 0, 0, size, size, size),
          mipmapLevel: 0,
          slice: 0,
          withBytes: base,
          bytesPerRow: size * 8,
          bytesPerImage: size * size * 8
        )
      }
    }

    return CubeLut(
      name: title,
      size: size,
      texture: tex,
      domainMin: domainMin,
      domainMax: domainMax,
      isLinearInputDefault: expectsLinear
    )
  }
}
