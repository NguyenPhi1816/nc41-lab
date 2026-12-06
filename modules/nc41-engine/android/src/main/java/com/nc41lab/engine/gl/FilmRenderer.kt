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
    private var programUniforms: ProgramUniforms? = null
    private var blitProgram = 0
    private var blitImageLoc = -1
    private var blitScaleLoc = -1
    private var blitOffsetLoc = -1
    private var blitFlipYLoc = -1
    private var imageTexId = 0
    private var lutTexId = 0
    private var bakedFboId = 0
    private var bakedTexId = 0
    private var bakedWidth = 0
    private var bakedHeight = 0
    private var maxGpuTexSize = 4096
    private var texVersion = 0
    private var lutVersion = 0
    private var renderedTexVersion = -1
    private var renderedLutVersion = -1
    private var renderedParams: FilmParams? = null
    private var prevSeenParams: FilmParams? = null
    private var lastParamChangeNs = 0L
    private var fboBakeFailedForTexVersion = -1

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

    /** Set by the hosting view so the renderer can schedule follow-up frames. */
    @Volatile var renderRequester: (() -> Unit)? = null
    @Volatile var delayedRenderRequester: ((Long) -> Unit)? = null

    private class StripUpload(
        val img: RawDecodeResult,
        val texId: Int,
        val rowsPerStrip: Int,
        var nextRow: Int = 0
    )
    private var stripUpload: StripUpload? = null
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
        programUniforms = ProgramUniforms(program)
        blitProgram = GlUtils.createProgram(FilmShaders.VERTEX_SHADER, FilmShaders.PASSTHROUGH_FRAGMENT_SHADER)
        blitImageLoc = GLES30.glGetUniformLocation(blitProgram, "uTexture")
        blitScaleLoc = GLES30.glGetUniformLocation(blitProgram, "uScale")
        blitOffsetLoc = GLES30.glGetUniformLocation(blitProgram, "uOffset")
        blitFlipYLoc = GLES30.glGetUniformLocation(blitProgram, "uFlipY")

        val maxTexArr = IntArray(1)
        val maxRbArr = IntArray(1)
        GLES30.glGetIntegerv(GLES30.GL_MAX_TEXTURE_SIZE, maxTexArr, 0)
        GLES30.glGetIntegerv(GLES30.GL_MAX_RENDERBUFFER_SIZE, maxRbArr, 0)
        maxGpuTexSize = minOf(maxTexArr[0].coerceAtLeast(2048), maxRbArr[0].coerceAtLeast(2048))

        // Reset texture handles if GL context was recreated
        imageTexId = 0
        lutTexId = 0
        lutSize = 0
        bakedFboId = 0
        bakedTexId = 0
        bakedWidth = 0
        bakedHeight = 0
        renderedTexVersion = -1
        renderedLutVersion = -1
        renderedParams = null
        fboBakeFailedForTexVersion = -1
        stripUpload?.img?.release()
        stripUpload = null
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
            val buf0 = img.pixelBuffer
            val isLarge = img.width.toLong() * img.height > LARGE_IMAGE_PIXELS
            if (buf0 != null && img.isSuccess && imageTexId != 0 && isLarge) {
                // Large replacement texture: upload in small strips across frames so a
                // single huge glTexImage2D never stalls the GL thread mid-gesture.
                stripUpload?.img?.release()
                val ids = IntArray(1)
                GLES30.glGenTextures(1, ids, 0)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, ids[0])
                GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
                GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
                GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
                GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
                GLES30.glTexImage2D(
                    GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA16F,
                    img.width, img.height, 0,
                    GLES30.GL_RGBA, GLES30.GL_HALF_FLOAT, null
                )
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
                val rows = (STRIP_BYTES / (img.width * 8L)).toInt().coerceAtLeast(16)
                stripUpload = StripUpload(img, ids[0], rows)
            } else {
                try {
                    val buf = buf0
                    if (buf != null && img.isSuccess) {
                        imageTexId = GlUtils.uploadHalfFloatImageTexture(imageTexId, img.width, img.height, buf)
                        imageWidth = img.width
                        imageHeight = img.height
                        texVersion++
                    }
                } finally {
                    // Free native RGBA16F memory immediately once uploaded to GPU VRAM
                    img.release()
                }
            }
        }

        stripUpload?.let { up ->
            val buf = up.img.pixelBuffer
            if (buf == null) {
                GLES30.glDeleteTextures(1, intArrayOf(up.texId), 0)
                stripUpload = null
            } else {
                val w = up.img.width
                val h = up.img.height
                val rows = minOf(up.rowsPerStrip, h - up.nextRow)
                val rowBytes = w * 8
                val slice = buf.duplicate().apply {
                    order(java.nio.ByteOrder.nativeOrder())
                    position(up.nextRow * rowBytes)
                    limit((up.nextRow + rows) * rowBytes)
                }
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, up.texId)
                GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 4)
                GLES30.glTexSubImage2D(
                    GLES30.GL_TEXTURE_2D, 0, 0, up.nextRow, w, rows,
                    GLES30.GL_RGBA, GLES30.GL_HALF_FLOAT, slice
                )
                GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
                up.nextRow += rows
                if (up.nextRow >= h) {
                    val old = imageTexId
                    imageTexId = up.texId
                    imageWidth = w
                    imageHeight = h
                    texVersion++
                    if (old != 0) GLES30.glDeleteTextures(1, intArrayOf(old), 0)
                    up.img.release()
                    stripUpload = null
                } else {
                    renderRequester?.invoke()
                }
            }
        }

        if (clearLutRequested.compareAndSet(true, false)) {
            lutSize = 0
            lutVersion++
        }

        val lutToUpload = pendingLut.getAndSet(null) ?: if (lutTexId == 0) lastLut else null
        if (lutToUpload != null) {
            lutTexId = GlUtils.uploadLut3DTexture(lutTexId, lutToUpload.size, lutToUpload.rgbaData)
            lutSize = lutToUpload.size
            lutVersion++
        }

        if (imageTexId == 0 || imageWidth == 0 || imageHeight == 0) return

        val currentParams = params
        val nowNs = System.nanoTime()
        if (currentParams != prevSeenParams) {
            prevSeenParams = currentParams
            lastParamChangeNs = nowNs
        }

        val (fitScaleX, fitScaleY) = computeFitScale()
        val vt = viewportTransform
        val zoom = vt.zoom.coerceIn(1f, 8f)
        val (clampedPanX, clampedPanY) = clampPan(zoom, vt.panX, vt.panY)
        val scaleX = fitScaleX * zoom
        val scaleY = fitScaleY * zoom
        val offsetX = (2f * clampedPanX) / viewWidth.toFloat()
        val offsetY = -(2f * clampedPanY) / viewHeight.toFloat()

        val cacheValid = bakedTexId != 0 &&
            renderedTexVersion == texVersion &&
            renderedLutVersion == lutVersion &&
            renderedParams == currentParams

        if (cacheValid) {
            drawBlitQuad(scaleX, scaleY, offsetX, offsetY)
            return
        }

        // While scrubbing sliders, render the viewport directly to stay responsive and
        // defer baking the full image FBO until the user pauses.
        val hasBaselineBake = bakedTexId != 0 &&
            renderedTexVersion == texVersion &&
            renderedLutVersion == lutVersion &&
            renderedParams != null
        val isScrubbing = hasBaselineBake && (nowNs - lastParamChangeNs) < SCRUB_BAKE_DELAY_NS
        if (isScrubbing) {
            drawQuad(
                program, quadBuffer, imageTexId, lutTexId,
                imageWidth, imageHeight, lutSize, currentParams,
                scaleX, scaleY, flipY = false,
                offsetX = offsetX, offsetY = offsetY,
                uniforms = programUniforms
            )
            val remainingMs = ((SCRUB_BAKE_DELAY_NS - (nowNs - lastParamChangeNs)) / 1_000_000L)
                .coerceIn(16L, 160L)
            delayedRenderRequester?.invoke(remainingMs)
            return
        }

        if (fboBakeFailedForTexVersion != texVersion && bakeToFbo(currentParams)) {
            renderedTexVersion = texVersion
            renderedLutVersion = lutVersion
            renderedParams = currentParams
            drawBlitQuad(scaleX, scaleY, offsetX, offsetY)
            return
        }

        // Fallback if FBO allocation/completeness failed on this device
        drawQuad(
            program, quadBuffer, imageTexId, lutTexId,
            imageWidth, imageHeight, lutSize, currentParams,
            scaleX, scaleY, flipY = false,
            offsetX = offsetX, offsetY = offsetY,
            uniforms = programUniforms
        )
    }

    private fun bakeToFbo(p: FilmParams): Boolean {
        val targetW: Int
        val targetH: Int
        if (imageWidth > maxGpuTexSize || imageHeight > maxGpuTexSize) {
            val s = maxGpuTexSize.toFloat() / maxOf(imageWidth, imageHeight).toFloat()
            targetW = (imageWidth * s).toInt().coerceAtLeast(1)
            targetH = (imageHeight * s).toInt().coerceAtLeast(1)
        } else {
            targetW = imageWidth
            targetH = imageHeight
        }

        if (bakedFboId == 0) {
            val fbos = IntArray(1)
            GLES30.glGenFramebuffers(1, fbos, 0)
            bakedFboId = fbos[0]
        }

        if (bakedTexId == 0 || bakedWidth != targetW || bakedHeight != targetH) {
            if (bakedTexId == 0) {
                val texs = IntArray(1)
                GLES30.glGenTextures(1, texs, 0)
                bakedTexId = texs[0]
            }
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, bakedTexId)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR_MIPMAP_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexImage2D(
                GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA8,
                targetW, targetH, 0,
                GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, null
            )
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
            bakedWidth = targetW
            bakedHeight = targetH
        }

        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, bakedFboId)
        GLES30.glFramebufferTexture2D(
            GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0,
            GLES30.GL_TEXTURE_2D, bakedTexId, 0
        )

        val status = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER)
        if (status != GLES30.GL_FRAMEBUFFER_COMPLETE) {
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
            if (bakedTexId != 0) {
                GLES30.glDeleteTextures(1, intArrayOf(bakedTexId), 0)
                bakedTexId = 0
            }
            bakedWidth = 0
            bakedHeight = 0
            fboBakeFailedForTexVersion = texVersion
            return false
        }

        GLES30.glViewport(0, 0, targetW, targetH)
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)
        drawQuad(
            program, quadBuffer, imageTexId, lutTexId,
            imageWidth, imageHeight, lutSize, p,
            scaleX = 1f, scaleY = 1f, flipY = true,
            offsetX = 0f, offsetY = 0f,
            uniforms = programUniforms
        )
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        GLES30.glViewport(0, 0, viewWidth, viewHeight)
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)

        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, bakedTexId)
        GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
        return true
    }

    private fun drawBlitQuad(scaleX: Float, scaleY: Float, offsetX: Float, offsetY: Float) {
        GLES30.glUseProgram(blitProgram)
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, bakedTexId)
        GLES30.glUniform1i(blitImageLoc, 0)
        GLES30.glUniform2f(blitScaleLoc, scaleX, scaleY)
        GLES30.glUniform2f(blitOffsetLoc, offsetX, offsetY)
        GLES30.glUniform1i(blitFlipYLoc, 0)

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

    class ProgramUniforms(program: Int) {
        val uImage = GLES30.glGetUniformLocation(program, "uImage")
        val uLutTex = GLES30.glGetUniformLocation(program, "uLutTex")
        val uScale = GLES30.glGetUniformLocation(program, "uScale")
        val uOffset = GLES30.glGetUniformLocation(program, "uOffset")
        val uFlipY = GLES30.glGetUniformLocation(program, "uFlipY")
        val uTexelSize = GLES30.glGetUniformLocation(program, "uTexelSize")
        val uHasLut = GLES30.glGetUniformLocation(program, "uHasLut")
        val uLutSize = GLES30.glGetUniformLocation(program, "uLutSize")
        val uLutStrength = GLES30.glGetUniformLocation(program, "uLutStrength")
        val uLutExpectsSrgb = GLES30.glGetUniformLocation(program, "uLutExpectsSrgb")
        val uShowOriginal = GLES30.glGetUniformLocation(program, "uShowOriginal")
        val uExposureEv = GLES30.glGetUniformLocation(program, "uExposureEv")
        val uWbMode = GLES30.glGetUniformLocation(program, "uWbMode")
        val uWbKelvin = GLES30.glGetUniformLocation(program, "uWbKelvin")
        val uWbWhiteGain = GLES30.glGetUniformLocation(program, "uWbWhiteGain")
        val uWbAmbGain = GLES30.glGetUniformLocation(program, "uWbAmbGain")
        val uWbRed = GLES30.glGetUniformLocation(program, "uWbRed")
        val uWbBlue = GLES30.glGetUniformLocation(program, "uWbBlue")
        val uDrMode = GLES30.glGetUniformLocation(program, "uDrMode")
        val uHighlightTone = GLES30.glGetUniformLocation(program, "uHighlightTone")
        val uShadowTone = GLES30.glGetUniformLocation(program, "uShadowTone")
        val uColor = GLES30.glGetUniformLocation(program, "uColor")
        val uColorChrome = GLES30.glGetUniformLocation(program, "uColorChrome")
        val uColorChromeBlue = GLES30.glGetUniformLocation(program, "uColorChromeBlue")
        val uClarity = GLES30.glGetUniformLocation(program, "uClarity")
        val uSharpness = GLES30.glGetUniformLocation(program, "uSharpness")
        val uNoiseReduction = GLES30.glGetUniformLocation(program, "uNoiseReduction")
        val uGrainMode = GLES30.glGetUniformLocation(program, "uGrainMode")
        val uGrainSize = GLES30.glGetUniformLocation(program, "uGrainSize")
    }

    companion object {
        private const val LARGE_IMAGE_PIXELS = 12_000_000L
        private const val STRIP_BYTES = 8L * 1024 * 1024
        private const val SCRUB_BAKE_DELAY_NS = 140_000_000L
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
            offsetY: Float = 0f,
            uniforms: ProgramUniforms? = null
        ) {
            val u = uniforms ?: ProgramUniforms(program)
            GLES30.glUseProgram(program)

            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, imageTexId)
            GLES30.glUniform1i(u.uImage, 0)

            val hasLut = if (lutTexId != 0 && lutSize >= 2) 1 else 0
            if (hasLut == 1) {
                GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
                GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, lutTexId)
                GLES30.glUniform1i(u.uLutTex, 1)
            }

            GLES30.glUniform2f(u.uScale, scaleX, scaleY)
            GLES30.glUniform2f(u.uOffset, offsetX, offsetY)
            GLES30.glUniform1i(u.uFlipY, if (flipY) 1 else 0)
            GLES30.glUniform2f(u.uTexelSize, 1f / imageWidth, 1f / imageHeight)

            GLES30.glUniform1i(u.uHasLut, hasLut)
            GLES30.glUniform1f(u.uLutSize, lutSize.toFloat())
            GLES30.glUniform1f(u.uLutStrength, p.lutStrength)
            GLES30.glUniform1i(u.uLutExpectsSrgb, if (p.lutExpectsSrgb) 1 else 0)
            GLES30.glUniform1i(u.uShowOriginal, if (p.showOriginal) 1 else 0)

            GLES30.glUniform1f(u.uExposureEv, p.exposureEv)
            GLES30.glUniform1i(u.uWbMode, p.wbMode.code)
            GLES30.glUniform1f(u.uWbKelvin, p.wbKelvin.toFloat())
            GLES30.glUniform3f(u.uWbWhiteGain, p.wbWhiteR, p.wbWhiteG, p.wbWhiteB)
            GLES30.glUniform3f(u.uWbAmbGain, p.wbAmbR, p.wbAmbG, p.wbAmbB)
            GLES30.glUniform1f(u.uWbRed, p.wbShiftRed.toFloat())
            GLES30.glUniform1f(u.uWbBlue, p.wbShiftBlue.toFloat())
            GLES30.glUniform1i(u.uDrMode, p.dynamicRange.code)
            GLES30.glUniform1f(u.uHighlightTone, p.highlightTone)
            GLES30.glUniform1f(u.uShadowTone, p.shadowTone)
            GLES30.glUniform1f(u.uColor, p.color)
            GLES30.glUniform1i(u.uColorChrome, p.colorChromeEffect.code)
            GLES30.glUniform1i(u.uColorChromeBlue, p.colorChromeBlue.code)
            GLES30.glUniform1f(u.uClarity, p.clarity)
            GLES30.glUniform1f(u.uSharpness, p.sharpness)
            GLES30.glUniform1f(u.uNoiseReduction, p.noiseReduction)
            GLES30.glUniform1i(u.uGrainMode, p.grain.code)
            GLES30.glUniform1i(u.uGrainSize, p.grainSize.code)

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
