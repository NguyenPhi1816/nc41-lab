package com.nc41lab.engine.gl

import android.opengl.GLES30
import android.opengl.GLSurfaceView
import com.nc41lab.engine.lut.CubeLut
import com.nc41lab.engine.raw.RawDecodeResult
import java.nio.FloatBuffer
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10

class FilmRenderer : GLSurfaceView.Renderer {

    private var program = 0
    private var imageTexId = 0
    private var lutTexId = 0

    data class ViewportTransform(
        val zoom: Float = 1f,
        val panX: Float = 0f,
        val panY: Float = 0f
    )

    @Volatile private var imageWidth = 0
    @Volatile private var imageHeight = 0
    private var lutSize = 0
    @Volatile private var viewWidth = 1
    @Volatile private var viewHeight = 1

    private val pendingImage = AtomicReference<RawDecodeResult?>(null)
    private val pendingLut = AtomicReference<CubeLut?>(null)
    private val clearLutRequested = AtomicBoolean(false)
    @Volatile private var lastLut: CubeLut? = null
    @Volatile var params: FilmParams = FilmParams()
    @Volatile var viewportTransform: ViewportTransform = ViewportTransform()

    fun resetViewport() {
        viewportTransform = ViewportTransform()
    }

    fun clampPan(zoom: Float, panX: Float, panY: Float): Pair<Float, Float> {
        if (imageWidth <= 0 || imageHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) {
            return 0f to 0f
        }
        val (fitScaleX, fitScaleY) = computeFitScale()
        val maxPanX = ((fitScaleX * zoom - 1f) * viewWidth / 2f).coerceAtLeast(0f)
        val maxPanY = ((fitScaleY * zoom - 1f) * viewHeight / 2f).coerceAtLeast(0f)
        return panX.coerceIn(-maxPanX, maxPanX) to panY.coerceIn(-maxPanY, maxPanY)
    }

    private fun computeFitScale(): Pair<Float, Float> {
        val imgAspect = imageWidth.toFloat() / imageHeight.toFloat()
        val viewAspect = viewWidth.toFloat() / viewHeight.toFloat()
        return if (imgAspect > viewAspect) {
            1f to (viewAspect / imgAspect)
        } else {
            (imgAspect / viewAspect) to 1f
        }
    }

    private val quadBuffer: FloatBuffer = GlUtils.toFloatBuffer(
        floatArrayOf(
            -1f, -1f, 0f, 1f,
             1f, -1f, 1f, 1f,
            -1f,  1f, 0f, 0f,
             1f,  1f, 1f, 0f
        )
    )

    fun setImage(decoded: RawDecodeResult) {
        val previous = pendingImage.getAndSet(decoded)
        if (previous != null && previous !== decoded) {
            previous.release()
        }
    }

    fun setLut(lut: CubeLut?) {
        lastLut = lut
        if (lut != null) {
            clearLutRequested.set(false)
            pendingLut.set(lut)
        } else {
            pendingLut.set(null)
            clearLutRequested.set(true)
            lutSize = 0
        }
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES30.glClearColor(0f, 0f, 0f, 1f)
        program = GlUtils.createProgram(FilmShaders.VERTEX_SHADER, FilmShaders.FRAGMENT_SHADER)
        // Reset texture handles if GL context was recreated
        imageTexId = 0
        lutTexId = 0
        lutSize = 0
        lastLut?.let { pendingLut.set(it) }
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        viewWidth = width.coerceAtLeast(1)
        viewHeight = height.coerceAtLeast(1)
        GLES30.glViewport(0, 0, viewWidth, viewHeight)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)

        pendingImage.getAndSet(null)?.let { img ->
            try {
                val buf = img.pixelBuffer
                if (buf != null && img.isSuccess) {
                    imageTexId = GlUtils.uploadHalfFloatImageTexture(imageTexId, img.width, img.height, buf)
                    imageWidth = img.width
                    imageHeight = img.height
                }
            } finally {
                // Free native RGBA16F memory immediately once uploaded to GPU VRAM
                img.release()
            }
        }

        if (clearLutRequested.compareAndSet(true, false)) {
            lutSize = 0
        }

        val lutToUpload = pendingLut.getAndSet(null) ?: if (lutTexId == 0) lastLut else null
        if (lutToUpload != null) {
            lutTexId = GlUtils.uploadLut3DTexture(lutTexId, lutToUpload.size, lutToUpload.rgbaData)
            lutSize = lutToUpload.size
        }

        if (imageTexId == 0 || imageWidth == 0 || imageHeight == 0) return

        val (fitScaleX, fitScaleY) = computeFitScale()
        val vt = viewportTransform
        val zoom = vt.zoom.coerceIn(1f, 8f)
        val (clampedPanX, clampedPanY) = clampPan(zoom, vt.panX, vt.panY)
        val scaleX = fitScaleX * zoom
        val scaleY = fitScaleY * zoom
        val offsetX = (2f * clampedPanX) / viewWidth.toFloat()
        val offsetY = -(2f * clampedPanY) / viewHeight.toFloat()

        drawQuad(
            program, quadBuffer, imageTexId, lutTexId,
            imageWidth, imageHeight, lutSize, params,
            scaleX, scaleY, flipY = false,
            offsetX = offsetX, offsetY = offsetY
        )
    }

    companion object {
        fun drawQuad(
            program: Int,
            quadBuffer: FloatBuffer,
            imageTexId: Int,
            lutTexId: Int,
            imageWidth: Int,
            imageHeight: Int,
            lutSize: Int,
            p: FilmParams,
            scaleX: Float,
            scaleY: Float,
            flipY: Boolean,
            offsetX: Float = 0f,
            offsetY: Float = 0f
        ) {
            GLES30.glUseProgram(program)

            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, imageTexId)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uImage"), 0)

            val hasLut = if (lutTexId != 0 && lutSize >= 2) 1 else 0
            if (hasLut == 1) {
                GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, lutTexId)
                GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uLutTex"), 1)
            }

            GLES30.glUniform2f(GLES30.glGetUniformLocation(program, "uScale"), scaleX, scaleY)
            GLES30.glUniform2f(GLES30.glGetUniformLocation(program, "uOffset"), offsetX, offsetY)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uFlipY"), if (flipY) 1 else 0)
            GLES30.glUniform2f(GLES30.glGetUniformLocation(program, "uTexelSize"), 1f / imageWidth, 1f / imageHeight)

            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uHasLut"), hasLut)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uLutSize"), lutSize.toFloat())
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uLutStrength"), p.lutStrength)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uLutExpectsSrgb"), if (p.lutExpectsSrgb) 1 else 0)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uShowOriginal"), if (p.showOriginal) 1 else 0)

            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uExposureEv"), p.exposureEv)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uWbMode"), p.wbMode.code)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uWbKelvin"), p.wbKelvin.toFloat())
            GLES30.glUniform3f(GLES30.glGetUniformLocation(program, "uWbWhiteGain"), p.wbWhiteR, p.wbWhiteG, p.wbWhiteB)
            GLES30.glUniform3f(GLES30.glGetUniformLocation(program, "uWbAmbGain"), p.wbAmbR, p.wbAmbG, p.wbAmbB)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uWbRed"), p.wbShiftRed.toFloat())
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uWbBlue"), p.wbShiftBlue.toFloat())
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uDrMode"), p.dynamicRange.code)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uHighlightTone"), p.highlightTone)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uShadowTone"), p.shadowTone)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uColor"), p.color)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uColorChrome"), p.colorChromeEffect.code)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uColorChromeBlue"), p.colorChromeBlue.code)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uClarity"), p.clarity)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uSharpness"), p.sharpness)
            GLES30.glUniform1f(GLES30.glGetUniformLocation(program, "uNoiseReduction"), p.noiseReduction)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uGrainMode"), p.grain.code)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(program, "uGrainSize"), p.grainSize.code)

            quadBuffer.position(0)
            GLES30.glEnableVertexAttribArray(0)
            GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 16, quadBuffer)

            quadBuffer.position(2)
            GLES30.glEnableVertexAttribArray(1)
            GLES30.glVertexAttribPointer(1, 2, GLES30.GL_FLOAT, false, 16, quadBuffer)

            GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)

            GLES30.glDisableVertexAttribArray(0)
            GLES30.glDisableVertexAttribArray(1)
        }
    }
}
