import Foundation
import Metal
import MetalKit
import simd

public final class MetalFilmRenderer: NSObject, MTKViewDelegate {

  public struct ViewportTransform {
    public var zoom: Float = 1.0
    public var panX: Float = 0.0
    public var panY: Float = 0.0

    public init(zoom: Float = 1.0, panX: Float = 0.0, panY: Float = 0.0) {
      self.zoom = zoom
      self.panX = panX
      self.panY = panY
    }
  }

  private let lock = NSLock()
  private let engine = MetalEngineContext.shared

  private var pendingImage: Nc41DecodedImage? = nil
  private var imageTexture: MTLTexture? = nil
  private var imageWidth: Int = 0
  private var imageHeight: Int = 0

  private var activeLut: CubeLut? = nil
  private var viewWidth: Float = 1.0
  private var viewHeight: Float = 1.0
  private var viewScale: Float = 1.0

  private var _params: FilmParams = FilmParams()
  public var params: FilmParams {
    get { lock.ncSync { _params } }
    set { lock.ncSync { _params = newValue } }
  }

  private var _viewportTransform: ViewportTransform = ViewportTransform()
  public var viewportTransform: ViewportTransform {
    get { lock.ncSync { _viewportTransform } }
    set { lock.ncSync { _viewportTransform = newValue } }
  }

  private static let quadVertices: [FilmVertex] = [
    FilmVertex(position: SIMD2<Float>(-1.0, -1.0), texCoord: SIMD2<Float>(0.0, 1.0)),
    FilmVertex(position: SIMD2<Float>( 1.0, -1.0), texCoord: SIMD2<Float>(1.0, 1.0)),
    FilmVertex(position: SIMD2<Float>(-1.0,  1.0), texCoord: SIMD2<Float>(0.0, 0.0)),
    FilmVertex(position: SIMD2<Float>( 1.0,  1.0), texCoord: SIMD2<Float>(1.0, 0.0)),
  ]

  public func setImage(_ decoded: Nc41DecodedImage) {
    lock.lock()
    let prev = pendingImage
    pendingImage = decoded
    lock.unlock()
    if let prev, prev !== decoded {
      prev.releaseNativeBuffer()
    }
  }

  public func setLut(_ lut: CubeLut?) {
    lock.ncSync {
      activeLut = lut
    }
  }

  public func resetViewport() {
    lock.ncSync {
      _viewportTransform = ViewportTransform()
    }
  }

  public func clampPan(zoom: Float, panX: Float, panY: Float) -> (Float, Float) {
    lock.lock()
    let iw = imageWidth
    let ih = imageHeight
    let vw = viewWidth
    let vh = viewHeight
    let scale = max(1.0, viewScale)
    lock.unlock()

    guard iw > 0, ih > 0, vw > 0, vh > 0 else {
      return (0.0, 0.0)
    }
    let (fitScaleX, fitScaleY) = computeFitScale(imgW: iw, imgH: ih, viewW: vw, viewH: vh)
    let logicalW = vw / scale
    let logicalH = vh / scale
    let maxPanX = max(0.0, (fitScaleX * zoom - 1.0) * logicalW / 2.0)
    let maxPanY = max(0.0, (fitScaleY * zoom - 1.0) * logicalH / 2.0)
    return (
      max(-maxPanX, min(maxPanX, panX)),
      max(-maxPanY, min(maxPanY, panY))
    )
  }

  private func computeFitScale(imgW: Int, imgH: Int, viewW: Float, viewH: Float) -> (Float, Float) {
    let imgAspect = Float(imgW) / Float(max(imgH, 1))
    let viewAspect = viewW / max(viewH, 1.0)
    if imgAspect > viewAspect {
      return (1.0, viewAspect / imgAspect)
    } else {
      return (imgAspect / viewAspect, 1.0)
    }
  }

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {
    let scale = Float(view.contentScaleFactor > 0 ? view.contentScaleFactor : 1.0)
    lock.ncSync {
      viewWidth = max(1.0, Float(size.width))
      viewHeight = max(1.0, Float(size.height))
      viewScale = scale
    }
  }

  public func draw(in view: MTKView) {
    var imgToUpload: Nc41DecodedImage? = nil
    var curParams: FilmParams
    var curViewport: ViewportTransform
    var curLut: CubeLut?
    var curTex: MTLTexture?
    var iw: Int
    var ih: Int
    var vw: Float
    var vh: Float

    lock.lock()
    imgToUpload = pendingImage
    pendingImage = nil
    curParams = _params
    curViewport = _viewportTransform
    curLut = activeLut
    curTex = imageTexture
    iw = imageWidth
    ih = imageHeight
    let dSize = view.drawableSize
    if dSize.width >= 1 && dSize.height >= 1 {
      viewWidth = Float(dSize.width)
      viewHeight = Float(dSize.height)
    }
    vw = viewWidth
    vh = viewHeight
    lock.unlock()

    if let decoded = imgToUpload {
      defer { decoded.releaseNativeBuffer() }
      if decoded.isSuccess,
         let uploaded = decoded.upload(toMetalDevice: engine.device, existingTexture: curTex) {
        lock.lock()
        imageTexture = uploaded
        imageWidth = decoded.width
        imageHeight = decoded.height
        curTex = uploaded
        iw = decoded.width
        ih = decoded.height
        lock.unlock()
      }
    }

    guard let passDesc = view.currentRenderPassDescriptor,
          let drawable = view.currentDrawable,
          let cmdBuf = engine.commandQueue.makeCommandBuffer() else {
      return
    }

    passDesc.colorAttachments[0].loadAction = .clear
    passDesc.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)

    guard let encoder = cmdBuf.makeRenderCommandEncoder(descriptor: passDesc) else {
      return
    }

    if let tex = curTex, iw > 0, ih > 0,
       let pipeline = try? engine.renderPipelineState(for: view.colorPixelFormat) {
      let scaleFactor = Float(view.contentScaleFactor > 0 ? view.contentScaleFactor : 1.0)
      let zoom = max(1.0, min(8.0, curViewport.zoom))
      let (fitScaleX, fitScaleY) = computeFitScale(imgW: iw, imgH: ih, viewW: vw, viewH: vh)

      let panPxX = curViewport.panX * scaleFactor
      let panPxY = curViewport.panY * scaleFactor
      let maxPanX = max(0.0, (fitScaleX * zoom - 1.0) * vw / 2.0)
      let maxPanY = max(0.0, (fitScaleY * zoom - 1.0) * vh / 2.0)
      let clampedX = max(-maxPanX, min(maxPanX, panPxX))
      let clampedY = max(-maxPanY, min(maxPanY, panPxY))

      let scaleX = fitScaleX * zoom
      let scaleY = fitScaleY * zoom
      let offsetX = (2.0 * clampedX) / max(vw, 1.0)
      let offsetY = -(2.0 * clampedY) / max(vh, 1.0)

      var uniforms = FilmUniforms.make(
        params: curParams,
        imageWidth: iw,
        imageHeight: ih,
        lutSize: curLut?.size ?? 0,
        hasLut: curLut != nil,
        scaleX: scaleX,
        scaleY: scaleY,
        offsetX: offsetX,
        offsetY: offsetY,
        flipY: false,
        livePreviewMode: false,
        inputIsSrgb: false
      )

      var vertices = Self.quadVertices
      encoder.setRenderPipelineState(pipeline)
      encoder.setVertexBytes(&vertices, length: MemoryLayout<FilmVertex>.stride * vertices.count, index: 0)
      encoder.setVertexBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
      encoder.setFragmentBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
      encoder.setFragmentTexture(tex, index: 0)
      encoder.setFragmentTexture(curLut?.texture ?? engine.dummyLut3DTexture, index: 1)
      encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
    }

    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}

extension NSLock {
  func ncSync<T>(_ body: () -> T) -> T {
    lock()
    defer { unlock() }
    return body()
  }
}
