import ExpoModulesCore
import Foundation
import MetalKit
import UIKit

/**
 * Native ExpoView wrapping Metal MTKView + MetalFilmRenderer for Darkroom editing.
 */
public final class Nc41EditorView: ExpoView {

  private let mtkView: MTKView
  private weak var boundRenderer: MetalFilmRenderer?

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
      module.attachEditorView(self)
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
        module.attachEditorView(self)
      }
      mtkView.setNeedsDisplay()
    } else {
      if let module = appContext?.moduleRegistry.get(moduleWithName: "Nc41Engine") as? Nc41EngineModule {
        module.detachEditorView(self)
      }
    }
  }

  public func bindRenderer(_ renderer: MetalFilmRenderer) {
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
