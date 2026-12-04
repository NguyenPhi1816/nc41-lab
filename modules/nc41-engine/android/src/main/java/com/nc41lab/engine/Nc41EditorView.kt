package com.nc41lab.engine

import android.content.Context
import android.opengl.GLSurfaceView
import android.view.ViewGroup
import com.nc41lab.engine.gl.FilmRenderer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Native ExpoView wrapping OpenGL ES 3.0 GLSurfaceView + FilmRenderer for Darkroom editing.
 */
class Nc41EditorView(
    context: Context,
    appContext: AppContext
) : ExpoView(context, appContext) {

    override val shouldUseAndroidLayout: Boolean = true

    val glSurfaceView: GLSurfaceView = GLSurfaceView(context).apply {
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        setEGLContextClientVersion(3)
        preserveEGLContextOnPause = true
    }

    @Volatile
    private var attachedRenderer: FilmRenderer? = null

    init {
        addView(glSurfaceView)
        appContext.registry.getModule<Nc41EngineModule>()?.attachEditorView(this)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        appContext.registry.getModule<Nc41EngineModule>()?.attachEditorView(this)
    }

    fun bindRenderer(renderer: FilmRenderer) {
        if (attachedRenderer === renderer) return
        attachedRenderer = renderer
        glSurfaceView.setRenderer(renderer)
        glSurfaceView.renderMode = GLSurfaceView.RENDERMODE_WHEN_DIRTY
        glSurfaceView.onResume()
    }

    fun requestRender() {
        glSurfaceView.requestRender()
    }

    fun onPauseView() {
        if (attachedRenderer != null) {
            runCatching { glSurfaceView.onPause() }
        }
    }

    fun onResumeView() {
        if (attachedRenderer != null) {
            runCatching { glSurfaceView.onResume() }
            glSurfaceView.requestRender()
        }
    }

    fun releaseView() {
        if (attachedRenderer != null) {
            runCatching { glSurfaceView.onPause() }
            attachedRenderer = null
        }
    }
}
