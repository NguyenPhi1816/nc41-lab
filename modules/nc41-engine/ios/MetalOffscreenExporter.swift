import CoreGraphics
import Foundation
import ImageIO
import Metal
import Photos
import simd
import UniformTypeIdentifiers

public struct SavedJpegResult {
  public let displayPath: String
  public let contentUri: String?
}

public enum MetalOffscreenExporter {

  public static func renderAndSaveJpegWithUri(
    decoded: Nc41DecodedImage,
    lut: CubeLut?,
    params: FilmParams,
    lutLabel: String,
    thumbnailOutFile: URL? = nil,
    thumbnailMaxEdge: Int = 540,
    cropZoom: Float = 1.0,
    targetAspectRatio: Float? = nil,
    quality: Int = 95,
    outFileOverride: URL? = nil
  ) throws -> SavedJpegResult {
    let cgImage = try renderToCGImage(
      decoded: decoded,
      lut: lut,
      params: params,
      maxEdgeOverride: nil,
      releaseRawAfterUpload: true,
      cropZoom: cropZoom,
      targetAspectRatio: targetAspectRatio
    )

    if let thumbUrl = thumbnailOutFile {
      try? writeScaledThumbnail(cgImage: cgImage, outUrl: thumbUrl, maxEdge: thumbnailMaxEdge)
    }

    let clampedQuality = max(50, min(100, quality))
    let metadataProps = buildJpegProperties(
      decoded: decoded,
      lutLabel: lutLabel,
      quality: clampedQuality
    )

    if let overrideUrl = outFileOverride {
      try FileManager.default.createDirectory(
        at: overrideUrl.deletingLastPathComponent(),
        withIntermediateDirectories: true,
        attributes: nil
      )
      try writeJpeg(cgImage: cgImage, to: overrideUrl, properties: metadataProps)
      return SavedJpegResult(displayPath: overrideUrl.path, contentUri: overrideUrl.absoluteString)
    }

    return try saveCGImageToPhotos(
      cgImage: cgImage,
      lutLabel: lutLabel,
      properties: metadataProps
    )
  }

  public static func renderThumbnailToFile(
    decoded: Nc41DecodedImage,
    lut: CubeLut?,
    params: FilmParams,
    outFile: URL,
    maxEdge: Int = 540,
    releaseRawAfterUpload: BooleanCompat = false
  ) throws {
    var safeParams = params
    safeParams.showOriginal = false
    let cgImage = try renderToCGImage(
      decoded: decoded,
      lut: lut,
      params: safeParams,
      maxEdgeOverride: maxEdge,
      releaseRawAfterUpload: releaseRawAfterUpload,
      cropZoom: 1.0,
      targetAspectRatio: nil
    )
    try FileManager.default.createDirectory(
      at: outFile.deletingLastPathComponent(),
      withIntermediateDirectories: true,
      attributes: nil
    )
    let props: [CFString: Any] = [
      kCGImageDestinationLossyCompressionQuality: 0.88
    ]
    try writeJpeg(cgImage: cgImage, to: outFile, properties: props)
  }

  public typealias BooleanCompat = Bool

  private static func renderToCGImage(
    decoded: Nc41DecodedImage,
    lut: CubeLut?,
    params: FilmParams,
    maxEdgeOverride: Int?,
    releaseRawAfterUpload: Bool,
    cropZoom: Float,
    targetAspectRatio: Float?
  ) throws -> CGImage {
    let engine = MetalEngineContext.shared
    let srcWidth = decoded.width
    let srcHeight = decoded.height
    guard decoded.isSuccess, srcWidth > 0, srcHeight > 0 else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "RAW pixel buffer is empty or already released"]
      )
    }

    guard let srcTexture = decoded.upload(toMetalDevice: engine.device, existingTexture: nil) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "Failed to upload RGBA16F image to Metal"]
      )
    }
    if releaseRawAfterUpload {
      decoded.releaseNativeBuffer()
    }

    let hwMax = engine.device.supportsFamily(.apple4) ? 16384 : 8192
    let targetMax = maxEdgeOverride.map { min(hwMax, $0) } ?? hwMax

    let safeZoom = max(1.0, min(4.0, cropZoom))
    let srcAspect = Float(srcWidth) / Float(max(srcHeight, 1))
    let desiredAspect = (targetAspectRatio != nil && targetAspectRatio! > 0.05) ? targetAspectRatio! : srcAspect

    let uvSpanX: Float
    let uvSpanY: Float
    let cropBaseW: Float
    let cropBaseH: Float
    if srcAspect > desiredAspect {
      uvSpanX = (desiredAspect / srcAspect) / safeZoom
      uvSpanY = 1.0 / safeZoom
      cropBaseW = Float(srcHeight) * desiredAspect
      cropBaseH = Float(srcHeight)
    } else {
      uvSpanX = 1.0 / safeZoom
      uvSpanY = (srcAspect / desiredAspect) / safeZoom
      cropBaseW = Float(srcWidth)
      cropBaseH = Float(srcWidth) / desiredAspect
    }

    let outWidth: Int
    let outHeight: Int
    if Int(cropBaseW) > targetMax || Int(cropBaseH) > targetMax {
      let scale = Float(targetMax) / max(cropBaseW, cropBaseH)
      outWidth = max(1, Int((cropBaseW * scale).rounded()))
      outHeight = max(1, Int((cropBaseH * scale).rounded()))
    } else {
      outWidth = max(1, Int(cropBaseW.rounded()))
      outHeight = max(1, Int(cropBaseH.rounded()))
    }

    let outDesc = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .rgba8Unorm,
      width: outWidth,
      height: outHeight,
      mipmapped: false
    )
    outDesc.usage = [.renderTarget, .shaderRead]
    outDesc.storageMode = .shared

    guard let outTex = engine.device.makeTexture(descriptor: outDesc) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -3,
        userInfo: [NSLocalizedDescriptionKey: "Failed to allocate offscreen Metal render target (\(outWidth)x\(outHeight))"]
      )
    }

    let pipeline = try engine.renderPipelineState(for: .rgba8Unorm)
    let passDesc = MTLRenderPassDescriptor()
    passDesc.colorAttachments[0].texture = outTex
    passDesc.colorAttachments[0].loadAction = .clear
    passDesc.colorAttachments[0].storeAction = .store
    passDesc.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)

    guard let cmdBuf = engine.commandQueue.makeCommandBuffer(),
          let encoder = cmdBuf.makeRenderCommandEncoder(descriptor: passDesc) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -4,
        userInfo: [NSLocalizedDescriptionKey: "Failed to create Metal render encoder"]
      )
    }

    let u0 = max(0.0, min(1.0, 0.5 - uvSpanX * 0.5))
    let u1 = max(0.0, min(1.0, 0.5 + uvSpanX * 0.5))
    let v0 = max(0.0, min(1.0, 0.5 - uvSpanY * 0.5))
    let v1 = max(0.0, min(1.0, 0.5 + uvSpanY * 0.5))

    // In Metal render targets, NDC +1 maps to row 0 (top), matching top-down CGImage row 0.
    var quad: [FilmVertex] = [
      FilmVertex(position: SIMD2<Float>(-1.0, -1.0), texCoord: SIMD2<Float>(u0, v1)),
      FilmVertex(position: SIMD2<Float>( 1.0, -1.0), texCoord: SIMD2<Float>(u1, v1)),
      FilmVertex(position: SIMD2<Float>(-1.0,  1.0), texCoord: SIMD2<Float>(u0, v0)),
      FilmVertex(position: SIMD2<Float>( 1.0,  1.0), texCoord: SIMD2<Float>(u1, v0)),
    ]

    var uniforms = FilmUniforms.make(
      params: params,
      imageWidth: srcWidth,
      imageHeight: srcHeight,
      lutSize: lut?.size ?? 0,
      hasLut: lut != nil,
      scaleX: 1.0,
      scaleY: 1.0,
      offsetX: 0.0,
      offsetY: 0.0,
      flipY: false,
      livePreviewMode: false,
      inputIsSrgb: false
    )

    encoder.setRenderPipelineState(pipeline)
    encoder.setVertexBytes(&quad, length: MemoryLayout<FilmVertex>.stride * quad.count, index: 0)
    encoder.setVertexBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
    encoder.setFragmentTexture(srcTexture, index: 0)
    encoder.setFragmentTexture(lut?.texture ?? engine.dummyLut3DTexture, index: 1)
    encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
    encoder.endEncoding()

    cmdBuf.commit()
    cmdBuf.waitUntilCompleted()
    if let cmdErr = cmdBuf.error {
      throw cmdErr
    }

    let bytesPerRow = outWidth * 4
    let totalBytes = bytesPerRow * outHeight
    let pixelData = NSMutableData(length: totalBytes)!
    let stripRows = min(256, outHeight)
    var y = 0
    while y < outHeight {
      let rows = min(stripRows, outHeight - y)
      let dstPtr = pixelData.mutableBytes.advanced(by: y * bytesPerRow)
      outTex.getBytes(
        dstPtr,
        bytesPerRow: bytesPerRow,
        from: MTLRegionMake2D(0, y, outWidth, rows),
        mipmapLevel: 0
      )
      y += rows
    }

    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGBitmapInfo(
      rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
    )
    guard let provider = CGDataProvider(data: pixelData),
          let cgImage = CGImage(
            width: outWidth,
            height: outHeight,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo,
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
          ) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -5,
        userInfo: [NSLocalizedDescriptionKey: "Failed to build CGImage from rendered Metal buffer"]
      )
    }
    return cgImage
  }

  private static func writeScaledThumbnail(cgImage: CGImage, outUrl: URL, maxEdge: Int) throws {
    let w = cgImage.width
    let h = cgImage.height
    let longest = max(w, h)
    let thumbImage: CGImage
    if longest > maxEdge {
      let scale = Double(maxEdge) / Double(longest)
      let tw = max(1, Int((Double(w) * scale).rounded()))
      let th = max(1, Int((Double(h) * scale).rounded()))
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
      let bitmapInfo = CGBitmapInfo(
        rawValue: CGImageAlphaInfo.noneSkipLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
      )
      guard let ctx = CGContext(
        data: nil,
        width: tw,
        height: th,
        bitsPerComponent: 8,
        bytesPerRow: tw * 4,
        space: colorSpace,
        bitmapInfo: bitmapInfo.rawValue
      ) else {
        throw NSError(
          domain: "Nc41Engine.Export",
          code: -6,
          userInfo: [NSLocalizedDescriptionKey: "Failed to allocate thumbnail context"]
        )
      }
      ctx.interpolationQuality = .high
      ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: tw, height: th))
      guard let scaled = ctx.makeImage() else {
        throw NSError(
          domain: "Nc41Engine.Export",
          code: -7,
          userInfo: [NSLocalizedDescriptionKey: "Failed to render scaled thumbnail"]
        )
      }
      thumbImage = scaled
    } else {
      thumbImage = cgImage
    }

    try FileManager.default.createDirectory(
      at: outUrl.deletingLastPathComponent(),
      withIntermediateDirectories: true,
      attributes: nil
    )
    try writeJpeg(
      cgImage: thumbImage,
      to: outUrl,
      properties: [kCGImageDestinationLossyCompressionQuality: 0.88]
    )
  }

  private static func buildJpegProperties(
    decoded: Nc41DecodedImage,
    lutLabel: String,
    quality: Int
  ) -> [CFString: Any] {
    var tiff: [CFString: Any] = [
      kCGImagePropertyTIFFSoftware: "NC41 Lab",
      kCGImagePropertyTIFFImageDescription: lutLabel,
    ]
    let modelTrimmed = decoded.cameraModel.trimmingCharacters(in: .whitespacesAndNewlines)
    if !modelTrimmed.isEmpty && modelTrimmed != "IMG" {
      tiff[kCGImagePropertyTIFFModel] = modelTrimmed
    }

    var exif: [CFString: Any] = [
      kCGImagePropertyExifUserComment: "Film Simulation: \(lutLabel)",
    ]
    if decoded.iso > 0 {
      exif[kCGImagePropertyExifISOSpeedRatings] = [Int(decoded.iso.rounded())]
    }
    if decoded.shutter > 0 {
      exif[kCGImagePropertyExifExposureTime] = Double(decoded.shutter)
    }
    if decoded.aperture > 0 {
      exif[kCGImagePropertyExifFNumber] = Double(decoded.aperture)
    }
    if decoded.focalLength > 0 {
      exif[kCGImagePropertyExifFocalLength] = Double(decoded.focalLength)
    }

    return [
      kCGImageDestinationLossyCompressionQuality: Double(quality) / 100.0,
      kCGImagePropertyTIFFDictionary: tiff,
      kCGImagePropertyExifDictionary: exif,
    ]
  }

  private static func writeJpeg(
    cgImage: CGImage,
    to url: URL,
    properties: [CFString: Any]
  ) throws {
    let jpegType: CFString = UTType.jpeg.identifier as CFString
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, jpegType, 1, nil) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -8,
        userInfo: [NSLocalizedDescriptionKey: "Failed to create JPEG destination at \(url.path)"]
      )
    }
    CGImageDestinationAddImage(dest, cgImage, properties as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -9,
        userInfo: [NSLocalizedDescriptionKey: "Failed to finalize JPEG encoding"]
      )
    }
  }

  private static func saveCGImageToPhotos(
    cgImage: CGImage,
    lutLabel: String,
    properties: [CFString: Any]
  ) throws -> SavedJpegResult {
    var status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
    if status == .notDetermined {
      let sema = DispatchSemaphore(value: 0)
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { newStatus in
        status = newStatus
        sema.signal()
      }
      sema.wait()
    }
    guard status == .authorized || status == .limited else {
      throw NSError(
        domain: "Nc41Engine.Export",
        code: -10,
        userInfo: [NSLocalizedDescriptionKey: "Photo Library permission denied"]
      )
    }

    let safeFilm = lutLabel
      .replacingOccurrences(of: "[^A-Za-z0-9]+", with: "_", options: .regularExpression)
      .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
    let filmTag = safeFilm.isEmpty ? "Fuji" : safeFilm

    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyyMMdd_HHmmss_SSS"
    let stamp = formatter.string(from: Date())
    let fileName = "NC41Lab_\(filmTag)_\(stamp).jpg"

    let tempUrl = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
    defer { try? FileManager.default.removeItem(at: tempUrl) }

    try writeJpeg(cgImage: cgImage, to: tempUrl, properties: properties)

    var createdAssetId: String? = nil
    try PHPhotoLibrary.shared().performChangesAndWait {
      let request = PHAssetCreationRequest.forAsset()
      request.addResource(with: .photo, fileURL: tempUrl, options: nil)
      createdAssetId = request.placeholderForCreatedAsset?.localIdentifier
    }

    return SavedJpegResult(
      displayPath: "Photos/NC41Lab/\(fileName)",
      contentUri: createdAssetId.map { "ph://\($0)" }
    )
  }
}
