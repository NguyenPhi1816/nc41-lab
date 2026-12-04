package com.nc41lab.engine.camera

import android.graphics.SurfaceTexture
import android.opengl.GLES11Ext
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import com.nc41lab.engine.gl.DynamicRangeMode
import com.nc41lab.engine.gl.FilmParams
import com.nc41lab.engine.gl.FilmRenderer
import com.nc41lab.engine.gl.FilmShaders
import com.nc41lab.engine.gl.GlUtils
import com.nc41lab.engine.lut.CubeLut
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10

data class RawLiveFrame(
    val generation: Int,
    val slotIndex: Int,
    val halfFloatBuffer: ByteBuffer,
    val width: Int,
    val height: Int,
    val sensorOrientation: Int,
    val wbWhiteR: Float,
    val wbWhiteG: Float,
    val wbWhiteB: Float,
    val wbAmbR: Float,
    val wbAmbG: Float,
    val wbAmbB: Float
)

data class WriteSlotLease(
    val generation: Int,
    val slotIndex: Int,
    val buffer: ByteBuffer
)

/**
 * Lock-safe Triple-Buffer Mailbox shared between Camera2 C++ demosaic producer
 * and OpenGL GLThread consumer.
 *
 * Ownership invariant (3 slots):
 * - At most 1 slot is WRITING (owned exclusively by Camera2/C++ thread).
 * - At most 1 slot is READING (owned exclusively by GLThread during glTexSubImage2D).
 * - At most 1 slot is READY   (latest completed atomic frame waiting for GLThread).
 *
 * Guarantees the producer can NEVER overwrite a buffer while OpenGL is reading it,
 * completely eliminating screen tearing during fast camera panning.
 */
class RawLiveMailbox {
    private enum class SlotState { FREE, WRITING, READY, READING }

    private val lock = Any()
    private var generation = 0
    private var width = 0
    private var height = 0
    private var buffers: Array<ByteBuffer>? = null
    private val states = arrayOf(SlotState.FREE, SlotState.FREE, SlotState.FREE)
    private val readyFrames = arrayOfNulls<RawLiveFrame>(3)

    fun configure(outWidth: Int, outHeight: Int) {
        synchronized(lock) {
            if (buffers != null && width == outWidth && height == outHeight) {
                // Reuse existing native direct buffers; drop any stale READY frame
                for (i in 0 until 3) {
                    if (states[i] == SlotState.READY) {
                        states[i] = SlotState.FREE
                        readyFrames[i] = null
                    }
                }
                return
            }
            generation++
            width = outWidth
            height = outHeight
            val byteCount = outWidth * outHeight * 8
            buffers = Array(3) {
                ByteBuffer.allocateDirect(byteCount).order(ByteOrder.nativeOrder())
            }
            for (i in 0 until 3) {
                states[i] = SlotState.FREE
                readyFrames[i] = null
            }
        }
    }

    fun acquireWriteSlot(): WriteSlotLease? {
        synchronized(lock) {
            val bufs = buffers ?: return null
            // Find any FREE slot (guaranteed to exist since <=1 READING and <=1 READY)
            var chosen = -1
            for (i in 0 until 3) {
                if (states[i] == SlotState.FREE) {
                    chosen = i
                    break
                }
            }
            if (chosen < 0) return null
            states[chosen] = SlotState.WRITING
            bufs[chosen].position(0)
            return WriteSlotLease(generation, chosen, bufs[chosen])
        }
    }

    fun abortWriteSlot(lease: WriteSlotLease) {
        synchronized(lock) {
            if (lease.generation != generation) return
            if (states[lease.slotIndex] == SlotState.WRITING) {
                states[lease.slotIndex] = SlotState.FREE
                readyFrames[lease.slotIndex] = null
            }
        }
    }

    fun publishWriteSlot(
        lease: WriteSlotLease,
        sensorOrientation: Int,
        wbWhiteR: Float,
        wbWhiteG: Float,
        wbWhiteB: Float,
        wbAmbR: Float,
        wbAmbG: Float,
        wbAmbB: Float
    ): Boolean {
        synchronized(lock) {
            if (lease.generation != generation || states[lease.slotIndex] != SlotState.WRITING) {
                return false
            }
            // Supersede any previously unread READY frame so GLThread always gets the freshest frame
            for (i in 0 until 3) {
                if (states[i] == SlotState.READY) {
                    states[i] = SlotState.FREE
                    readyFrames[i] = null
                }
            }
            states[lease.slotIndex] = SlotState.READY
            readyFrames[lease.slotIndex] = RawLiveFrame(
                generation = lease.generation,
                slotIndex = lease.slotIndex,
                halfFloatBuffer = lease.buffer,
                width = width,
                height = height,
                sensorOrientation = sensorOrientation,
                wbWhiteR = wbWhiteR,
                wbWhiteG = wbWhiteG,
                wbWhiteB = wbWhiteB,
                wbAmbR = wbAmbR,
                wbAmbG = wbAmbG,
                wbAmbB = wbAmbB
            )
            return true
        }
    }

    fun acquireReadFrame(): RawLiveFrame? {
        synchronized(lock) {
            for (i in 0 until 3) {
                if (states[i] == SlotState.READY) {
                    val frame = readyFrames[i]
                    readyFrames[i] = null
                    if (frame != null) {
                        states[i] = SlotState.READING
                        return frame
                    } else {
                        states[i] = SlotState.FREE
                    }
                }
            }
            return null
        }
    }

    fun releaseReadFrame(frame: RawLiveFrame) {
        synchronized(lock) {
            if (frame.generation != generation) return
            if (states[frame.slotIndex] == SlotState.READING) {
                states[frame.slotIndex] = SlotState.FREE
            }
        }
    }

    fun clearPending() {
        synchronized(lock) {
            for (i in 0 until 3) {
                if (states[i] == SlotState.READY) {
                    states[i] = SlotState.FREE
                    readyFrames[i] = null
                }
            }
        }
    }
}

/**
 * Real-time OpenGL ES 3.0 viewfinder renderer.
 * - RAW Live Mode (default on all RAW-capable Android devices): Consumes atomic linear RGBA16F
 *   frames from RawLiveMailbox into Ping-Pong GPU textures (zero tearing, zero pipeline stall)
 *   and executes the EXACT same FilmShaders.FRAGMENT_SHADER used by the Editor & Exporter.
 * - OES Fallback Mode: Automatically used on devices/emulators without RAW_SENSOR streaming.
 */
class CameraPreviewRenderer(
    private val rawMailbox: RawLiveMailbox,
    private val onSurfaceTextureReady: (SurfaceTexture) -> Unit,
    private val onFrameAvailableRequestRender: () -> Unit
) : GLSurfaceView.Renderer {

    // Program A: Exact FilmShaders.FRAGMENT_SHADER with Ping-Pong RGBA16F textures
    private var rawProgram = 0
    private val rawTexIds = intArrayOf(0, 0)
    private val rawTexAllocated = booleanArrayOf(false, false)
    private var activeRawTexIdx = 0
    private var rawTexWidth = 0
    private var rawTexHeight = 0
    private var rawSensorOrientation = 90

    // Program B: Lightweight OES SurfaceTexture fallback (non-RAW devices / startup)
    private var oesProgram = 0
    private var oesTexId = 0

    // Shared 3D Film Simulation LUT texture
    private var lutTexId = 0
    private var lutSize = 0

    private var viewWidth = 1
    private var viewHeight = 1
    @Volatile private var oesBufferWidth = 960
    @Volatile private var oesBufferHeight = 720
    @Volatile private var oesOrientation = 90

    private var surfaceTexture: SurfaceTexture? = null
    private val oesFrameAvailable = AtomicBoolean(false)
    private val stMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }

    private var liveWbWhiteR = 1.0f
    private var liveWbWhiteG = 1.0f
    private var liveWbWhiteB = 1.0f
    private var liveWbAmbR = 1.0f
    private var liveWbAmbG = 1.0f
    private var liveWbAmbB = 1.0f
    @Volatile private var hasReceivedRawFrame = false

    private val pendingLut = AtomicReference<CubeLut?>(null)
    @Volatile private var clearLutRequested = false
    @Volatile private var lastLut: CubeLut? = null
    @Volatile var params: FilmParams = FilmParams()
    @Volatile var bypassFilter: Boolean = false
    @Volatile var zoomRatio: Float = 1.0f

    // Reusable quad buffers
    private val rawQuadData = FloatArray(16)
    private val rawQuadBuffer: FloatBuffer = GlUtils.toFloatBuffer(FloatArray(16))

    private val oesQuadBuffer: FloatBuffer = GlUtils.toFloatBuffer(
        floatArrayOf(
            -1f, -1f, 0f, 0f,
             1f, -1f, 1f, 0f,
            -1f,  1f, 0f, 1f,
             1f,  1f, 1f, 1f
        )
    )

    fun setLut(lut: CubeLut?) {
        lastLut = lut
        if (lut != null) {
            clearLutRequested = false
            pendingLut.set(lut)
        } else {
            pendingLut.set(null)
            clearLutRequested = true
            lutSize = 0
        }
    }

    fun setCameraBufferGeometry(width: Int, height: Int, orientationDegrees: Int) {
        oesBufferWidth = width.coerceAtLeast(1)
        oesBufferHeight = height.coerceAtLeast(1)
        oesOrientation = orientationDegrees
    }

    fun notifyRawFrameReady() {
        hasReceivedRawFrame = true
        onFrameAvailableRequestRender()
    }

    fun resetRawLiveState() {
        hasReceivedRawFrame = false
        rawMailbox.clearPending()
    }

    fun releaseSurfaceTexture() {
        surfaceTexture?.setOnFrameAvailableListener(null)
        surfaceTexture?.release()
        surfaceTexture = null
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES30.glClearColor(0f, 0f, 0f, 1f)
        rawProgram = GlUtils.createProgram(FilmShaders.VERTEX_SHADER, FilmShaders.FRAGMENT_SHADER)
        oesProgram = GlUtils.createProgram(OES_VERTEX_SHADER, OES_FRAGMENT_SHADER)

        rawTexIds[0] = 0
        rawTexIds[1] = 0
        rawTexAllocated[0] = false
        rawTexAllocated[1] = false
        activeRawTexIdx = 0
        rawTexWidth = 0
        rawTexHeight = 0
        lutTexId = 0
        lutSize = 0
        lastLut?.let { pendingLut.set(it) }

        val ids = IntArray(1)
        GLES30.glGenTextures(1, ids, 0)
        oesTexId = ids[0]

        GLES30.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTexId)
        GLES30.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, 0)

        releaseSurfaceTexture()
        val st = SurfaceTexture(oesTexId)
        st.setOnFrameAvailableListener {
            oesFrameAvailable.set(true)
            if (!hasReceivedRawFrame) {
                onFrameAvailableRequestRender()
            }
        }
        surfaceTexture = st
        onSurfaceTextureReady(st)
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        viewWidth = width.coerceAtLeast(1)
        viewHeight = height.coerceAtLeast(1)
        GLES30.glViewport(0, 0, viewWidth, viewHeight)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)

        // Always reset active texture unit to GL_TEXTURE0 before updateTexImage() & uploads
        // so SurfaceTexture never clobbers GL_TEXTURE1 (3D Film LUT) on Adreno GPUs.
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)

        // Keep helper SurfaceTexture drained so Camera2 3A never stalls
        val st = surfaceTexture
        if (st != null && oesFrameAvailable.compareAndSet(true, false)) {
            runCatching {
                st.updateTexImage()
                st.getTransformMatrix(stMatrix)
            }
        }

        if (clearLutRequested) {
            clearLutRequested = false
            if (lutTexId != 0) {
                GLES30.glDeleteTextures(1, intArrayOf(lutTexId), 0)
                lutTexId = 0
            }
            lutSize = 0
        }

        // Upload pending 3D Film LUT (and auto-recover if lastLut exists but lutTexId was cleared)
        val lutToUpload = pendingLut.getAndSet(null) ?: if (lutTexId == 0) lastLut else null
        if (lutToUpload != null) {
            GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
            lutTexId = GlUtils.uploadLut3DTexture(lutTexId, lutToUpload.size, lutToUpload.rgbaData)
            lutSize = lutToUpload.size
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        }

        // Atomically acquire the newest completed RAW frame from Triple-Buffer Mailbox
        val frameToUpload = rawMailbox.acquireReadFrame()
        if (frameToUpload != null) {
            try {
                uploadIntoPingPongTexture(frameToUpload)
                rawSensorOrientation = frameToUpload.sensorOrientation
                liveWbWhiteR = frameToUpload.wbWhiteR
                liveWbWhiteG = frameToUpload.wbWhiteG
                liveWbWhiteB = frameToUpload.wbWhiteB
                liveWbAmbR = frameToUpload.wbAmbR
                liveWbAmbG = frameToUpload.wbAmbG
                liveWbAmbB = frameToUpload.wbAmbB
                hasReceivedRawFrame = true
            } finally {
                // Release slot back to FREE only AFTER glTexSubImage2D has completely consumed the buffer
                rawMailbox.releaseReadFrame(frameToUpload)
            }
        }

        val currentTexId = rawTexIds[activeRawTexIdx]
        if (hasReceivedRawFrame && currentTexId != 0 && rawTexWidth > 0 && rawTexHeight > 0 && rawProgram != 0) {
            drawTrueRawLiveView(currentTexId)
        } else if (oesProgram != 0 && oesTexId != 0) {
            drawOesFallback()
        }
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
    }

    private fun uploadIntoPingPongTexture(frame: RawLiveFrame) {
        val buf = frame.halfFloatBuffer
        buf.position(0)

        if (rawTexWidth != frame.width || rawTexHeight != frame.height) {
            rawTexWidth = frame.width
            rawTexHeight = frame.height
            rawTexAllocated[0] = false
            rawTexAllocated[1] = false
        }

        // Upload into the back texture (not currently sampled by the GPU's previous frame)
        val backIdx = if (!rawTexAllocated[0] && !rawTexAllocated[1]) 0 else (activeRawTexIdx xor 1)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        if (!rawTexAllocated[backIdx] || rawTexIds[backIdx] == 0) {
            rawTexIds[backIdx] = GlUtils.uploadHalfFloatImageTexture(
                existingTexId = rawTexIds[backIdx],
                width = frame.width,
                height = frame.height,
                rgbaHalfBuffer = buf
            )
            rawTexAllocated[backIdx] = true
        } else {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, rawTexIds[backIdx])
            GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 4)
            GLES30.glTexSubImage2D(
                GLES30.GL_TEXTURE_2D,
                0,
                0,
                0,
                frame.width,
                frame.height,
                GLES30.GL_RGBA,
                GLES30.GL_HALF_FLOAT,
                buf
            )
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
        }

        activeRawTexIdx = backIdx
    }

    /**
     * Renders the true linear RAW_SENSOR RGBA16F texture using the EXACT FilmShaders.FRAGMENT_SHADER
     * and the EXACT same exposure/DR compensation math as RawDevelopQueue.kt (100% WYSIWYG).
     */
    private fun drawTrueRawLiveView(textureId: Int) {
        val orient = ((rawSensorOrientation % 360) + 360) % 360
        val isRotated = (orient == 90 || orient == 270)
        val uprightW = if (isRotated) rawTexHeight.toFloat() else rawTexWidth.toFloat()
        val uprightH = if (isRotated) rawTexWidth.toFloat() else rawTexHeight.toFloat()
        val uprightAspect = (uprightW / uprightH.coerceAtLeast(1f)).coerceAtLeast(0.1f)
        val viewAspect = (viewWidth.toFloat() / viewHeight.toFloat().coerceAtLeast(1f)).coerceAtLeast(0.1f)
        val z = zoomRatio.coerceIn(1.0f, 4.0f)

        val cropX = (if (uprightAspect > viewAspect) viewAspect / uprightAspect else 1f) / z
        val cropY = (if (uprightAspect > viewAspect) 1f else uprightAspect / viewAspect) / z

        fun mapCorner(sx: Float, sy: Float): Pair<Float, Float> {
            val cx = (sx - 0.5f) * cropX + 0.5f
            val cy = (sy - 0.5f) * cropY + 0.5f
            return when (orient) {
                90 -> Pair(cy, 1f - cx)
                180 -> Pair(1f - cx, 1f - cy)
                270 -> Pair(1f - cy, cx)
                else -> Pair(cx, cy)
            }
        }

        val bl = mapCorner(0f, 1f)
        val br = mapCorner(1f, 1f)
        val tl = mapCorner(0f, 0f)
        val tr = mapCorner(1f, 0f)

        rawQuadData[0] = -1f; rawQuadData[1] = -1f; rawQuadData[2] = bl.first; rawQuadData[3] = bl.second
        rawQuadData[4] =  1f; rawQuadData[5] = -1f; rawQuadData[6] = br.first; rawQuadData[7] = br.second
        rawQuadData[8] = -1f; rawQuadData[9] =  1f; rawQuadData[10] = tl.first; rawQuadData[11] = tl.second
        rawQuadData[12] = 1f; rawQuadData[13] = 1f; rawQuadData[14] = tr.first; rawQuadData[15] = tr.second

        rawQuadBuffer.clear()
        rawQuadBuffer.put(rawQuadData)
        rawQuadBuffer.position(0)

        val baseP = params
        val drCompEv = when (baseP.dynamicRange) {
            DynamicRangeMode.DR100 -> 0.0f
            DynamicRangeMode.DR200 -> -0.54f
            DynamicRangeMode.DR400 -> -1.04f
        }
        // Live View GPU Fast-Pass: short-circuit multi-tap spatial filters (9-tap NR,
        // 17-tap Clarity, 5-tap Sharpness) to 1 texture fetch/pixel (~15x faster on mobile GPUs)
        // while keeping 100% exact Exposure, WB/Shift, DR, 3D LUT, Tone, Color Chrome & Grain.
        // Full Clarity, Sharpness & NR are always applied on Gallery JPEG export & Editor.
        val effectiveParams = baseP.copy(
            exposureEv = (-0.65f + drCompEv + baseP.exposureEv).coerceIn(-3.0f, 3.0f),
            wbWhiteR = liveWbWhiteR,
            wbWhiteG = liveWbWhiteG,
            wbWhiteB = liveWbWhiteB,
            wbAmbR = liveWbAmbR,
            wbAmbG = liveWbAmbG,
            wbAmbB = liveWbAmbB,
            clarity = 0.0f,
            sharpness = 0.0f,
            noiseReduction = -4.0f,
            lutStrength = 1.0f,
            lutExpectsSrgb = true,
            showOriginal = bypassFilter
        )

        FilmRenderer.drawQuad(
            program = rawProgram,
            quadBuffer = rawQuadBuffer,
            imageTexId = textureId,
            lutTexId = lutTexId,
            imageWidth = rawTexWidth,
            imageHeight = rawTexHeight,
            lutSize = lutSize,
            p = effectiveParams,
            scaleX = 1f,
            scaleY = 1f,
            flipY = false
        )
    }

    private fun drawOesFallback() {
        val isRotated = (oesOrientation == 90 || oesOrientation == 270)
        val uprightW = if (isRotated) oesBufferHeight.toFloat() else oesBufferWidth.toFloat()
        val uprightH = if (isRotated) oesBufferWidth.toFloat() else oesBufferHeight.toFloat()
        val uprightAspect = (uprightW / uprightH.coerceAtLeast(1f)).coerceAtLeast(0.1f)
        val viewAspect = (viewWidth.toFloat() / viewHeight.toFloat().coerceAtLeast(1f)).coerceAtLeast(0.1f)

        val cropScaleX: Float
        val cropScaleY: Float
        if (uprightAspect > viewAspect) {
            cropScaleX = viewAspect / uprightAspect
            cropScaleY = 1f
        } else {
            cropScaleX = 1f
            cropScaleY = uprightAspect / viewAspect
        }

        val p = params
        GLES30.glUseProgram(oesProgram)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTexId)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uCameraTex"), 0)

        val hasLut = if (lutTexId != 0 && lutSize >= 2) 1 else 0
        if (hasLut == 1) {
            GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_3D, lutTexId)
            GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uLutTex"), 1)
        }

        GLES30.glUniformMatrix4fv(GLES30.glGetUniformLocation(oesProgram, "uStMatrix"), 1, false, stMatrix, 0)
        GLES30.glUniform2f(GLES30.glGetUniformLocation(oesProgram, "uCropScale"), cropScaleX, cropScaleY)
        GLES30.glUniform2f(GLES30.glGetUniformLocation(oesProgram, "uViewAspect"), viewAspect, 1f)

        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uBypassFilter"), if (bypassFilter) 1 else 0)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uHasLut"), hasLut)
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uLutSize"), lutSize.toFloat())
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uExposureEv"), p.exposureEv)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uDrMode"), p.dynamicRange.code)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uWbMode"), p.wbMode.code)
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uWbKelvin"), p.wbKelvin.toFloat())
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uWbRed"), p.wbShiftRed.toFloat())
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uWbBlue"), p.wbShiftBlue.toFloat())
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uHighlightTone"), p.highlightTone)
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uShadowTone"), p.shadowTone)
        GLES30.glUniform1f(GLES30.glGetUniformLocation(oesProgram, "uColor"), p.color)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uColorChrome"), p.colorChromeEffect.code)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uColorChromeBlue"), p.colorChromeBlue.code)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uGrainMode"), p.grain.code)
        GLES30.glUniform1i(GLES30.glGetUniformLocation(oesProgram, "uGrainSize"), p.grainSize.code)

        oesQuadBuffer.position(0)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 16, oesQuadBuffer)

        oesQuadBuffer.position(2)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 2, GLES30.GL_FLOAT, false, 16, oesQuadBuffer)

        GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)

        GLES30.glDisableVertexAttribArray(0)
        GLES30.glDisableVertexAttribArray(1)
    }

    companion object {
        private const val OES_VERTEX_SHADER = """#version 300 es
            layout(location = 0) in vec2 aPosition;
            layout(location = 1) in vec2 aTexCoord;
            uniform mat4 uStMatrix;
            uniform vec2 uCropScale;
            out vec2 vTexCoord;
            out vec2 vScreenUv;
            void main() {
                gl_Position = vec4(aPosition, 0.0, 1.0);
                vec2 cropped = (aTexCoord - 0.5) * uCropScale + 0.5;
                vTexCoord = (uStMatrix * vec4(cropped, 0.0, 1.0)).xy;
                vScreenUv = aTexCoord;
            }
        """

        private const val OES_FRAGMENT_SHADER = """#version 300 es
            #extension GL_OES_EGL_image_external_essl3 : require
            precision highp float;
            precision highp sampler3D;

            in vec2 vTexCoord;
            in vec2 vScreenUv;
            out vec4 fragColor;

            uniform samplerExternalOES uCameraTex;
            uniform sampler3D uLutTex;
            uniform vec2 uViewAspect;

            uniform int uBypassFilter;
            uniform int uHasLut;
            uniform float uLutSize;
            uniform float uExposureEv;
            uniform int uDrMode;
            uniform int uWbMode;
            uniform float uWbKelvin;
            uniform float uWbRed;
            uniform float uWbBlue;
            uniform float uHighlightTone;
            uniform float uShadowTone;
            uniform float uColor;
            uniform int uColorChrome;
            uniform int uColorChromeBlue;
            uniform int uGrainMode;
            uniform int uGrainSize;

            const vec3 LUMA_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);

            float getLuma(vec3 c) { return dot(c, LUMA_WEIGHTS); }

            vec3 linearToSrgb(vec3 c) {
                vec3 safe = max(c, vec3(0.0));
                vec3 lo = safe * 12.92;
                vec3 hi = 1.055 * pow(max(safe, vec3(0.0001)), vec3(1.0 / 2.4)) - 0.055;
                return mix(lo, hi, step(vec3(0.0031308), safe));
            }

            vec3 srgbToLinear(vec3 c) {
                vec3 safe = max(c, vec3(0.0));
                vec3 lo = safe / 12.92;
                vec3 hi = pow(max((safe + 0.055) / 1.055, vec3(0.0001)), vec3(2.4));
                return mix(lo, hi, step(vec3(0.04045), safe));
            }

            vec3 kelvinToLinearRgb(float kelvin) {
                float t = clamp(kelvin, 1500.0, 15000.0) / 100.0;
                float r;
                float g;
                float b;
                if (t <= 66.0) {
                    r = 1.0;
                    g = clamp((99.4708025861 * log(max(t, 1.0)) - 161.1195681661) / 255.0, 0.0, 1.0);
                    b = (t <= 19.0) ? 0.0 : clamp((138.5177312231 * log(max(t - 10.0, 1.0)) - 305.0447927307) / 255.0, 0.0, 1.0);
                } else {
                    r = clamp((329.698727446 * pow(max(t - 60.0, 0.01), -0.1332047592)) / 255.0, 0.0, 1.0);
                    g = clamp((288.1221695283 * pow(max(t - 60.0, 0.01), -0.0755148492)) / 255.0, 0.0, 1.0);
                    b = 1.0;
                }
                return max(srgbToLinear(vec3(r, g, b)), vec3(0.01));
            }

            float rgbToHue(vec3 c) {
                float cMax = max(c.r, max(c.g, c.b));
                float cMin = min(c.r, min(c.g, c.b));
                float d = cMax - cMin;
                if (d < 0.0001) return 0.0;
                float h;
                if (cMax == c.r) {
                    h = mod((c.g - c.b) / d, 6.0);
                } else if (cMax == c.g) {
                    h = ((c.b - c.r) / d) + 2.0;
                } else {
                    h = ((c.r - c.g) / d) + 4.0;
                }
                h /= 6.0;
                return h < 0.0 ? h + 1.0 : h;
            }

            float hash12(vec2 p) {
                vec3 p3 = fract(vec3(p.xyx) * 0.1031);
                p3 += dot(p3, p3.yzx + 33.33);
                return fract((p3.x + p3.y) * p3.z);
            }

            void main() {
                vec3 camSrgb = clamp(texture(uCameraTex, vTexCoord).rgb, 0.0, 1.0);
                if (uBypassFilter == 1) {
                    fragColor = vec4(camSrgb, 1.0);
                    return;
                }

                vec3 lin = srgbToLinear(camSrgb);
                if (abs(uExposureEv) > 0.01) {
                    lin *= exp2(uExposureEv);
                }
                if (uWbMode == 3) {
                    vec3 ref5500 = kelvinToLinearRgb(5500.0);
                    vec3 targetK = kelvinToLinearRgb(uWbKelvin);
                    vec3 kGain = ref5500 / targetK;
                    kGain /= max(getLuma(kGain), 0.001);
                    lin *= mix(vec3(1.0), kGain, 0.78);
                }

                float rGain = exp2(uWbRed * 0.032);
                float bGain = exp2(uWbBlue * 0.032);
                float gGain = exp2(-(uWbRed + uWbBlue) * 0.008);
                vec3 wbVec = vec3(rGain, gGain, bGain);
                wbVec /= max(getLuma(wbVec), 0.001);
                lin = max(lin * wbVec, vec3(0.0));

                vec3 refLin = lin;
                if (uDrMode == 1) {
                    refLin = lin / (1.0 + max(lin - 0.65, vec3(0.0)) * 0.30);
                } else if (uDrMode == 2) {
                    refLin = lin / (1.0 + max(lin - 0.55, vec3(0.0)) * 0.45);
                }
                vec3 refSrgb = clamp(linearToSrgb(refLin), 0.0, 1.0);
                float refLuma = getLuma(refSrgb);

                // Luminance-locked highlight-safe 3D LUT for non-RAW auxiliary lenses
                vec3 srgb;
                if (uHasLut == 1 && uLutSize >= 2.0) {
                    vec3 lutInSrgb = clamp(linearToSrgb(clamp(refLin * 0.36, 0.0, 1.0)), 0.0, 1.0);
                    vec3 lutCoord = (lutInSrgb * (uLutSize - 1.0) + 0.5) / uLutSize;
                    vec3 lutOut = texture(uLutTex, lutCoord).rgb;
                    float lutLuma = getLuma(lutOut);
                    float highlightGuard = 1.0 - smoothstep(0.45, 0.85, refLuma);
                    float targetLuma = min(refLuma + (lutLuma - refLuma) * (0.18 * highlightGuard), refLuma);
                    if (lutLuma > 0.002) {
                        vec3 scaled = lutOut * (targetLuma / lutLuma);
                        float maxC = max(scaled.r, max(scaled.g, scaled.b));
                        if (maxC > 1.0) {
                            float denom = max(maxC - targetLuma, 0.001);
                            scaled = vec3(targetLuma) + (scaled - vec3(targetLuma)) * ((1.0 - targetLuma) / denom);
                        }
                        srgb = clamp(scaled, 0.0, 1.0);
                    } else {
                        srgb = lutOut;
                    }
                } else {
                    srgb = refSrgb;
                }

                float luma = getLuma(srgb);
                float wShadow = smoothstep(0.58, 0.05, luma) * smoothstep(0.0, 0.08, luma);
                float shadowDelta = -uShadowTone * 0.028 * wShadow;
                float wHigh = smoothstep(0.42, 0.95, luma) * (1.0 - smoothstep(0.95, 1.0, luma) * 0.4);
                float highDelta = uHighlightTone * 0.028 * wHigh;
                float newLuma = clamp(luma + shadowDelta + highDelta, 0.0, 1.0);
                float scale = (luma > 0.0001) ? (newLuma / luma) : 1.0;
                vec3 toned = clamp(mix(srgb + (newLuma - luma), srgb * scale, 0.65), 0.0, 1.0);

                if (abs(uColor) > 0.01) {
                    float cMax = max(toned.r, max(toned.g, toned.b));
                    float cMin = min(toned.r, min(toned.g, toned.b));
                    float sat = cMax - cMin;
                    float vibW = (uColor > 0.0) ? (1.0 - sat * 0.55) : 1.0;
                    float satFactor = 1.0 + (uColor * 0.08 * vibW);
                    toned = clamp(mix(vec3(getLuma(toned)), toned, satFactor), 0.0, 1.0);
                }

                if (uColorChrome > 0) {
                    float cMax = max(toned.r, max(toned.g, toned.b));
                    float cMin = min(toned.r, min(toned.g, toned.b));
                    float chroma = cMax - cMin;
                    float tLuma = getLuma(toned);
                    float satMask = smoothstep(0.16, 0.70, chroma);
                    float lumaMask = smoothstep(0.04, 0.20, tLuma) * (1.0 - smoothstep(0.88, 1.0, tLuma) * 0.45);
                    float strength = (uColorChrome == 1) ? 0.24 : 0.45;
                    toned = clamp(pow(max(toned, vec3(0.0001)), vec3(1.0 + strength * satMask * lumaMask)), 0.0, 1.0);
                }

                if (uColorChromeBlue > 0) {
                    float cMax = max(toned.r, max(toned.g, toned.b));
                    float cMin = min(toned.r, min(toned.g, toned.b));
                    float chroma = cMax - cMin;
                    float tLuma = getLuma(toned);
                    float h = rgbToHue(toned);
                    float hueDist = min(abs(h - 0.617), 1.0 - abs(h - 0.617));
                    float mask = (1.0 - smoothstep(0.045, 0.14, hueDist))
                               * smoothstep(0.07, 0.42, chroma)
                               * smoothstep(0.06, 0.28, tLuma);
                    float strength = (uColorChromeBlue == 1) ? 0.26 : 0.50;
                    vec3 blueGamma = vec3(
                        1.0 + strength * mask * 1.15,
                        1.0 + strength * mask * 1.00,
                        1.0 + strength * mask * 0.68
                    );
                    toned = clamp(pow(max(toned, vec3(0.0001)), blueGamma), 0.0, 1.0);
                }

                if (uGrainMode > 0) {
                    float scaleFactor = (uGrainSize == 0) ? 900.0 : 420.0;
                    vec2 p = vec2(vScreenUv.x * uViewAspect.x, vScreenUv.y) * scaleFactor;
                    float n = hash12(floor(p)) - 0.5;
                    float gl = getLuma(toned);
                    float midMask = 4.0 * gl * (1.0 - gl);
                    float strength = (uGrainMode == 1) ? 0.06 : 0.12;
                    toned = clamp(toned + vec3(n * strength * (0.25 + 0.75 * midMask)), 0.0, 1.0);
                }

                fragColor = vec4(toned, 1.0);
            }
        """
    }
}
