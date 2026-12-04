import CoreVideo
import ExpoModulesCore
import Foundation
import Metal
import MetalKit
import simd
import UIKit

/**
 * Metal real-time viewfinder renderer driving Camera live preview frames using FilmShaders.metal
 * with livePreviewMode = 1 (skipping multi-tap NR/Clarity/Sharpness for 60fps performance)
 * and zero-copy CVMetalTextureCache texture binding.
 */
public final class CameraPreviewRenderer: NSObject, MTKViewDelegate {

  private let lock = NSLock()
  private let engine = MetalEngineContext.shared
  private var textureCache: CVMetalTextureCache?

  private var latestPixelBuffer: CVPixelBuffer? = nil
  private var activeLut: CubeLut? = nil
  private var _params: FilmParams = FilmParams()
  private var _bypassFilter: Bool = false

  public var params: FilmParams {
    get { lock.ncSync { _params } }
    set { lock.ncSync { _params = newValue } }
  }

  public var bypassFilter: Bool {
    get { lock.ncSync { _bypassFilter } }
    set { lock.ncSync { _bypassFilter = newValue } }
  }

  public override init() {
    super.init()
    var cache: CVMetalTextureCache?
    CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, engine.device, nil, &cache)
    self.textureCache = cache
  }

  public func setLut(_ lut: CubeLut?) {
    lock.ncSync {
      activeLut = lut
    }
  }

  public func enqueueLivePixelBuffer(_ pixelBuffer: CVPixelBuffer) {
    lock.ncSync {
      latestPixelBuffer = pixelBuffer
    }
  }

  public func clearLiveFrame() {
    lock.ncSync {
      latestPixelBuffer = nil
    }
    if let cache = textureCache {
      CVMetalTextureCacheFlush(cache, 0)
    }
  }

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  public func draw(in view: MTKView) {
    var pixelBuffer: CVPixelBuffer?
    var curParams: FilmParams
    var curBypass: Bool
    var curLut: CubeLut?

    lock.lock()
    pixelBuffer = latestPixelBuffer
    curParams = _params
    curBypass = _bypassFilter
    curLut = activeLut
    lock.unlock()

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

    if let pb = pixelBuffer,
       let cache = textureCache,
       let pipeline = try? engine.renderPipelineState(for: view.colorPixelFormat) {
      let srcW = CVPixelBufferGetWidth(pb)
      let srcH = CVPixelBufferGetHeight(pb)
      var cvMetalTex: CVMetalTexture?
      let status = CVMetalTextureCacheCreateTextureFromImage(
        kCFAllocatorDefault,
        cache,
        pb,
        nil,
        .bgra8Unorm,
        srcW,
        srcH,
        0,
        &cvMetalTex
      )

      if status == kCVReturnSuccess,
         let wrappedTex = cvMetalTex,
         let tex = CVMetalTextureGetTexture(wrappedTex),
         srcW > 0,
         srcH > 0 {
        let srcAspect = Float(srcW) / Float(max(srcH, 1))
        let viewW = max(1.0, Float(view.drawableSize.width))
        let viewH = max(1.0, Float(view.drawableSize.height))
        let viewAspect = viewW / viewH

        let cropX: Float
        let cropY: Float
        if srcAspect > viewAspect {
          cropX = viewAspect / srcAspect
          cropY = 1.0
        } else {
          cropX = 1.0
          cropY = srcAspect / viewAspect
        }

        let u0 = 0.5 - cropX * 0.5
        let u1 = 0.5 + cropX * 0.5
        let v0 = 0.5 - cropY * 0.5
        let v1 = 0.5 + cropY * 0.5

        var quad: [FilmVertex] = [
          FilmVertex(position: SIMD2<Float>(-1.0, -1.0), texCoord: SIMD2<Float>(u0, v1)),
          FilmVertex(position: SIMD2<Float>( 1.0, -1.0), texCoord: SIMD2<Float>(u1, v1)),
          FilmVertex(position: SIMD2<Float>(-1.0,  1.0), texCoord: SIMD2<Float>(u0, v0)),
          FilmVertex(position: SIMD2<Float>( 1.0,  1.0), texCoord: SIMD2<Float>(u1, v0)),
        ]

        var liveParams = curParams
        liveParams.lutStrength = 1.0
        liveParams.lutExpectsSrgb = true
        liveParams.showOriginal = curBypass

        var uniforms = FilmUniforms.make(
          params: liveParams,
          imageWidth: srcW,
          imageHeight: srcH,
          lutSize: curLut?.size ?? 0,
          hasLut: curLut != nil,
          scaleX: 1.0,
          scaleY: 1.0,
          offsetX: 0.0,
          offsetY: 0.0,
          flipY: false,
          livePreviewMode: true,
          inputIsSrgb: true
        )

        encoder.setRenderPipelineState(pipeline)
        encoder.setVertexBytes(&quad, length: MemoryLayout<FilmVertex>.stride * quad.count, index: 0)
        encoder.setVertexBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
        encoder.setFragmentBytes(&uniforms, length: MemoryLayout<FilmUniforms>.stride, index: 1)
        encoder.setFragmentTexture(tex, index: 0)
        encoder.setFragmentTexture(curLut?.texture ?? engine.dummyLut3DTexture, index: 1)
        encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)

        // Retain cvMetalTex until command buffer finishes
        cmdBuf.addCompletedHandler { _ in
          _ = wrappedTex
        }
      }
    }

    encoder.endEncoding()
    cmdBuf.present(drawable)
    cmdBuf.commit()
  }
}

/**
 * Native ExpoView wrapping Metal MTKView + CameraPreviewRenderer
 * for real-time AVFoundation film simulation viewfinder.
 */
public final class Nc41CameraView: ExpoView {

  private let mtkView: MTKView
  private weak var boundRenderer: CameraPreviewRenderer?

  public required init(appContext: AppContext? = nil) {
    self.mtkView = MTKView(frame: .zero, device: MetalEngineContext.shared.device)
    super.init(appContext: appContext)

    mtkView.isPaused = true
    mtkView.enableSetNeedsDisplay = true
    mtkView.framebufferOnly = true
    mtkView.colorPixelFormat = .bgra8Unorm
    mtkView.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
    mtkView.backgroundColor = .black
    mtkView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(mtkView)

    if let module = appContext?.moduleRegistry.get(moduleWithName: "Nc41Engine") as? Nc41EngineModule {
      module.attachCameraView(self)
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    mtkView.frame = bounds
    if bounds.width > 0 && bounds.height > 0 {
      mtkView.setNeedsDisplay()
    }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      if let module = appContext?.moduleRegistry.get(moduleWithName: "Nc41Engine") as? Nc41EngineModule {
        module.attachCameraView(self)
      }
      mtkView.setNeedsDisplay()
    } else {
      if let module = appContext?.moduleRegistry.get(moduleWithName: "Nc41Engine") as? Nc41EngineModule {
        module.detachCameraView(self)
      }
    }
  }

  public func bindRenderer(_ renderer: CameraPreviewRenderer) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if self.boundRenderer !== renderer {
        self.boundRenderer = renderer
        self.mtkView.delegate = renderer
      }
      self.mtkView.setNeedsDisplay()
    }
  }

  public func requestRender() {
    DispatchQueue.main.async { [weak self] in
      self?.mtkView.setNeedsDisplay()
    }
  }

  public func onPauseView() {
    DispatchQueue.main.async { [weak self] in
      self?.mtkView.isPaused = true
    }
  }

  public func onResumeView() {
    DispatchQueue.main.async { [weak self] in
      self?.mtkView.setNeedsDisplay()
    }
  }

  public func releaseView() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.mtkView.delegate = nil
      self.boundRenderer = nil
    }
  }
}
