package com.nc41lab.engine.camera

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.SurfaceTexture
import android.hardware.camera2.*
import android.hardware.camera2.params.MeteringRectangle
import android.media.Image
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Surface
import androidx.exifinterface.media.ExifInterface
import com.nc41lab.engine.raw.NativeRawDecoder
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.roundToLong

data class CapturedSensorPayload(
    val tempFile: File,
    val isRawDng: Boolean,
    val zoomRatio: Float = 1.0f
)

data class CameraHardwareInfo(
    val supportsRaw: Boolean = false,
    val supportsManualSensor: Boolean = false,
    val hasFlash: Boolean = false,
    val minZoom: Float = 1.0f,
    val maxZoom: Float = 1.0f,
    val minEv: Float = -2.0f,
    val maxEv: Float = 2.0f,
    val isoSteps: List<Int> = emptyList(),
    val shutterSteps: List<Long> = emptyList(),
    val availableApertures: List<Float> = emptyList(),
    val sensorOrientation: Int = 90,
    val previewSize: Size = Size(960, 720),
    val availableLenses: List<CameraLensOption> = emptyList(),
    val activeLens: CameraLensOption? = null
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "supportsRaw" to supportsRaw,
        "supportsManualSensor" to supportsManualSensor,
        "hasFlash" to hasFlash,
        "minZoom" to minZoom.toDouble(),
        "maxZoom" to maxZoom.toDouble(),
        "minEv" to minEv.toDouble(),
        "maxEv" to maxEv.toDouble(),
        "isoSteps" to isoSteps,
        "shutterSteps" to shutterSteps.map { it.toDouble() },
        "availableApertures" to availableApertures.map { it.toDouble() },
        "sensorOrientation" to sensorOrientation,
        "previewWidth" to previewSize.width,
        "previewHeight" to previewSize.height,
        "availableLenses" to availableLenses.map { it.toMap() },
        "activeLens" to activeLens?.toMap()
    )
}

/**
 * Pure Camera2 API controller supporting:
 * - Automatic cross-device multi-lens discovery (ultrawide / main / 2x / tele).
 * - 100% Real-Time RAW_SENSOR Live View (Zero-ISP) on RAW-capable lenses with
 *   Triple-Buffer Mailbox & Zero-Shutter-Lag DNG capture.
 * - Automatic smooth fallback to Luminance-Locked Film LUT OES Preview + JPEG capture
 *   on non-RAW auxiliary lenses (e.g. ultrawide) or emulators.
 */
class ProCameraController(
    private val context: Context,
    private val rawMailbox: RawLiveMailbox,
    private val onHardwareReady: (CameraHardwareInfo) -> Unit,
    private val onRawFramePublished: () -> Unit,
    private val onExposureTelemetry: (CameraExposureTelemetry) -> Unit = {},
    private val onResetPreviewForLensSwitch: () -> Unit = {},
    private val onError: (String) -> Unit
) {
    companion object {
        private const val TAG = "ProCamera2"
        private const val RESULT_RING_SIZE = 8
        private val DNG_IO_EXECUTOR = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "DngIoThread").apply { isDaemon = true }
        }
    }

    private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private var backgroundThread: HandlerThread? = null
    private var backgroundHandler: Handler? = null
    private var demosaicThread: HandlerThread? = null
    private var demosaicHandler: Handler? = null
    private val rawReaderLock = Any()

    // Coalesced runnable so rapid EV/ISO/SS slider drags never pile up repeating requests
    private val updateRepeatingRunnable = Runnable {
        updateRepeatingPreviewInternal()
    }

    private var boundSurfaceTexture: SurfaceTexture? = null
    private var discoveredLenses: List<CameraLensOption> = emptyList()
    @Volatile private var currentLens: CameraLensOption? = null

    private var cameraId: String? = null
    private var characteristics: CameraCharacteristics? = null
    private var colorPipeline: RawColorPipeline? = null
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var previewSurface: Surface? = null
    private var previewRequestBuilder: CaptureRequest.Builder? = null

    private var rawImageReader: ImageReader? = null
    private var jpegImageReader: ImageReader? = null

    @Volatile var hardwareInfo: CameraHardwareInfo = CameraHardwareInfo()
        private set
    @Volatile private var flashEnabled = false
    @Volatile private var proSettings = ProExposureSettings()
    @Volatile var zoomRatio: Float = 1.0f
        private set
    @Volatile private var rawLiveStreaming = false

    private var minHardwareZoom: Float = 1.0f
    private var maxHardwareZoom: Float = 1.0f
    private var aeCompRange: Range<Int> = Range(0, 0)
    private var aeStepEv: Float = 1f / 3f
    private var isoHardwareRange: Range<Int>? = null
    private var shutterHardwareRange: Range<Long>? = null
    private var availableApertures: List<Float> = emptyList()
    private var activeArraySize: Rect? = null

    // Continuously tracked auto-metered exposure product (ISO * shutterNs at 0 EV) for Fujifilm-style
    // ISO-priority / Shutter-priority auto-compensation and live light meter readout in Full Manual.
    @Volatile private var meteredBaseExposureProduct: Double = 100.0 * 16_666_667.0
    @Volatile private var lastObservedIso: Int = 100
    @Volatile private var lastObservedShutterNs: Long = 16_666_667L
    @Volatile private var lastObservedAperture: Float = 1.8f
    private var lastTelemetryEmitMs: Long = 0L

    // Triple-buffer mailbox geometry (exclusive write/ready/read ownership -> zero tearing)
    private var rawQuadStep = 2
    private var rawOutW = 0
    private var rawOutH = 0
    private val demosaicBusy = AtomicBoolean(false)
    private val liveRawFrameCount = AtomicInteger(0)
    private val sessionToken = AtomicInteger(0)

    // Reusable scratch arrays for zero-GC per-frame metadata extraction
    private val tmpBlack = FloatArray(4)
    private val tmpWbMul = FloatArray(3)
    private val tmpCamToSrgb = FloatArray(9)
    private val tmpWbStats = FloatArray(6)
    private var tmpLscArray: FloatArray? = null

    // Ring buffer of recent TotalCaptureResults for exact timestamp pairing with RAW_SENSOR Images
    private val resultLock = Any()
    private val resultRing = arrayOfNulls<TotalCaptureResult>(RESULT_RING_SIZE)
    private var resultRingHead = 0
    private var latestPreviewResult: TotalCaptureResult? = null

    // Capture synchronization (supports both ZSL from live RAW stream and Flash/JPEG still capture)
    private val captureLock = Any()
    private val isCapturing = AtomicBoolean(false)
    @Volatile private var zslCaptureRequested = false
    private var pendingCaptureCallback: ((CapturedSensorPayload) -> Unit)? = null
    private var pendingCaptureZoom = 1.0f
    private var pendingStillRawImage: Image? = null
    private var pendingStillResult: TotalCaptureResult? = null
    private var pendingStillIsRaw = false

    private val tempCaptureDir: File
        get() = File(context.cacheDir, "camera_raw_tmp").apply { if (!exists()) mkdirs() }

    private val previewResultCallback = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(
            session: CameraCaptureSession,
            request: CaptureRequest,
            result: TotalCaptureResult
        ) {
            synchronized(resultLock) {
                resultRing[resultRingHead] = result
                resultRingHead = (resultRingHead + 1) % RESULT_RING_SIZE
                latestPreviewResult = result
            }

            val iso = result.get(CaptureResult.SENSOR_SENSITIVITY)
            val expNs = result.get(CaptureResult.SENSOR_EXPOSURE_TIME)
            val ap = result.get(CaptureResult.LENS_APERTURE)

            if (iso != null && iso > 0) lastObservedIso = iso
            if (expNs != null && expNs > 0L) lastObservedShutterNs = expNs
            if (ap != null && ap > 0.1f) lastObservedAperture = ap

            val curPro = proSettings
            val aeMode = result.get(CaptureResult.CONTROL_AE_MODE)
            val isManualAe = (aeMode == CaptureRequest.CONTROL_AE_MODE_OFF)

            // Anchor 0-EV scene brightness whenever hardware AE is actively metering
            if (!isManualAe && !curPro.isAnyManualExposure && iso != null && iso > 0 && expNs != null && expNs > 0L) {
                val evDiv = 2.0.pow(curPro.exposureEv.toDouble()).coerceAtLeast(0.05)
                val instantBase = (iso.toDouble() * expNs.toDouble()) / evDiv
                meteredBaseExposureProduct = if (meteredBaseExposureProduct <= 1.0) {
                    instantBase
                } else {
                    meteredBaseExposureProduct * 0.72 + instantBase * 0.28
                }
            }

            val now = android.os.SystemClock.uptimeMillis()
            if (now - lastTelemetryEmitMs >= 160L) {
                lastTelemetryEmitMs = now
                val currentProduct = lastObservedIso.toDouble() * lastObservedShutterNs.toDouble()
                val meterEv = if (meteredBaseExposureProduct > 1.0 && currentProduct > 1.0) {
                    (ln(currentProduct / meteredBaseExposureProduct) / ln(2.0)).toFloat().coerceIn(-3.0f, 3.0f)
                } else {
                    0.0f
                }
                onExposureTelemetry(
                    CameraExposureTelemetry(
                        iso = lastObservedIso,
                        shutterNs = lastObservedShutterNs,
                        aperture = lastObservedAperture,
                        meteredEvDiff = meterEv,
                        isManualAe = isManualAe
                    )
                )
            }
        }
    }

    fun discoverLensesSnapshot(): List<CameraLensOption> {
        if (discoveredLenses.isEmpty()) {
            discoveredLenses = CameraLensDiscovery.discoverBackLenses(cameraManager)
        }
        return discoveredLenses
    }

    fun start(surfaceTexture: SurfaceTexture) {
        stop()
        boundSurfaceTexture = surfaceTexture
        startBackgroundThread()

        val handler = backgroundHandler ?: return
        handler.post {
            try {
                if (discoveredLenses.isEmpty()) {
                    discoveredLenses = CameraLensDiscovery.discoverBackLenses(cameraManager)
                }
                val initialLens = currentLens?.takeIf { prev ->
                    discoveredLenses.any { it.id == prev.id }
                } ?: discoveredLenses.firstOrNull { abs(it.displayZoom - 1.0f) < 0.05f }
                    ?: discoveredLenses.firstOrNull()

                if (initialLens == null) {
                    onError("No back camera found on this device")
                    return@post
                }

                openLensInternal(initialLens, surfaceTexture, handler)
            } catch (e: Exception) {
                Log.e(TAG, "Camera start failed", e)
                onError("Camera error: ${e.message}")
            }
        }
    }

    fun selectLensById(lensId: String): CameraLensOption? {
        val lens = discoveredLenses.firstOrNull { it.id == lensId }
            ?: hardwareInfo.availableLenses.firstOrNull { it.id == lensId }
            ?: return null
        selectLens(lens)
        return lens
    }

    /**
     * Switches cleanly between discovered lenses:
     * - Same cameraId & same pipeline (e.g. 1x <-> 2x sensor crop): instant hot-switch (0ms).
     * - Different physical cameraId or RAW <-> OES transition (e.g. 1x <-> 0.6x ultrawide):
     *   cleanly rebinds session on the same background thread & SurfaceTexture.
     */
    fun selectLens(lens: CameraLensOption) {
        val handler = backgroundHandler ?: run {
            currentLens = lens
            return
        }
        handler.post {
            val prev = currentLens
            if (prev != null && prev.id == lens.id && cameraDevice != null) return@post

            val sameDeviceAndPipeline = (prev != null &&
                prev.cameraId == lens.cameraId &&
                prev.useRawLivePipeline == lens.useRawLivePipeline &&
                cameraDevice != null &&
                captureSession != null)

            if (sameDeviceAndPipeline) {
                currentLens = lens
                zoomRatio = lens.hardwareZoomRatio.coerceIn(minHardwareZoom, maxHardwareZoom)
                val updatedInfo = hardwareInfo.copy(activeLens = lens)
                hardwareInfo = updatedInfo
                onHardwareReady(updatedInfo)
                updateRepeatingPreviewInternal()
                Log.i(TAG, "Hot-switched lens -> ${lens.formatLabel(true)} (hwZoom=$zoomRatio)")
                return@post
            }

            val st = boundSurfaceTexture ?: run {
                currentLens = lens
                return@post
            }
            Log.i(TAG, "Switching physical lens -> ${lens.formatLabel(true)} (cam=${lens.cameraId}, raw=${lens.useRawLivePipeline})")
            closeCameraSessionOnly()
            onResetPreviewForLensSwitch()
            openLensInternal(lens, st, handler)
        }
    }

    private fun openLensInternal(
        lens: CameraLensOption,
        surfaceTexture: SurfaceTexture,
        handler: Handler
    ) {
        val token = sessionToken.incrementAndGet()
        try {
            currentLens = lens
            cameraId = lens.cameraId
            val chars = cameraManager.getCameraCharacteristics(lens.cameraId)
            characteristics = chars
            colorPipeline = RawColorPipeline(chars)

            val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: IntArray(0)
            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            if (map == null) {
                onError("Camera stream configuration unavailable")
                return
            }

            val rawSizes = map.getOutputSizes(ImageFormat.RAW_SENSOR)
            val hwSupportsRaw = caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_RAW) &&
                !rawSizes.isNullOrEmpty()
            val useRaw = hwSupportsRaw && lens.useRawLivePipeline

            val previewSizes = map.getOutputSizes(SurfaceTexture::class.java) ?: emptyArray()
            val chosenPreview = chooseOptimal4x3Size(previewSizes, maxLongEdge = if (useRaw) 960 else 1600)
            surfaceTexture.setDefaultBufferSize(chosenPreview.width, chosenPreview.height)
            previewSurface = Surface(surfaceTexture)

            val sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            activeArraySize = chars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE)

            val compRange = chars.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE)
            val compStep = chars.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP)
            if (compRange != null && compStep != null && compStep.toFloat() > 0f) {
                aeCompRange = compRange
                aeStepEv = compStep.toFloat()
            } else {
                aeCompRange = Range(0, 0)
                aeStepEv = 1f / 3f
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val zRange = chars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE)
                minHardwareZoom = (zRange?.lower ?: 1.0f).coerceIn(0.4f, 1.0f)
                maxHardwareZoom = (zRange?.upper ?: 1.0f).coerceAtLeast(1.0f)
            } else {
                minHardwareZoom = 1.0f
                maxHardwareZoom = (chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM) ?: 1.0f)
                    .coerceAtLeast(1.0f)
            }
            zoomRatio = lens.hardwareZoomRatio.coerceIn(minHardwareZoom, maxHardwareZoom)

            val hwIsoRange = chars.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)
            val hwShutterRange = chars.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)
            val hwApertures = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES)
                ?.filter { it > 0.1f }
                ?.distinct()
                ?.sorted()
                ?: emptyList()
            val supportsManualSensor = caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR) &&
                hwIsoRange != null && hwShutterRange != null &&
                hwIsoRange.upper > hwIsoRange.lower && hwShutterRange.upper > hwShutterRange.lower

            isoHardwareRange = hwIsoRange
            shutterHardwareRange = hwShutterRange
            availableApertures = hwApertures
            if (hwApertures.isNotEmpty()) {
                lastObservedAperture = hwApertures.first()
            }

            // Clamp active Pro manual values cleanly to the newly opened lens's hardware capabilities
            if (!supportsManualSensor) {
                proSettings = proSettings.copy(manualIso = null, manualShutterNs = null)
            } else {
                proSettings = proSettings.copy(
                    manualIso = proSettings.manualIso?.coerceIn(hwIsoRange!!.lower, hwIsoRange.upper),
                    manualShutterNs = proSettings.manualShutterNs?.coerceIn(hwShutterRange!!.lower, hwShutterRange.upper)
                )
            }
            if (hwApertures.size <= 1) {
                proSettings = proSettings.copy(manualAperture = null)
            } else if (proSettings.manualAperture != null && proSettings.manualAperture !in hwApertures) {
                proSettings = proSettings.copy(manualAperture = hwApertures.first())
            }

            val isoSteps = if (supportsManualSensor) CameraProStops.buildIsoSteps(hwIsoRange) else emptyList()
            val shutterSteps = if (supportsManualSensor) CameraProStops.buildShutterSteps(hwShutterRange) else emptyList()

            val info = CameraHardwareInfo(
                supportsRaw = useRaw,
                supportsManualSensor = supportsManualSensor,
                hasFlash = hasFlash,
                minZoom = minHardwareZoom,
                maxZoom = maxHardwareZoom,
                minEv = (aeCompRange.lower * aeStepEv).coerceAtLeast(-2.0f),
                maxEv = (aeCompRange.upper * aeStepEv).coerceAtMost(2.0f),
                isoSteps = isoSteps,
                shutterSteps = shutterSteps,
                availableApertures = hwApertures,
                sensorOrientation = sensorOrientation,
                previewSize = chosenPreview,
                availableLenses = discoveredLenses,
                activeLens = lens
            )
            hardwareInfo = info
            liveRawFrameCount.set(0)
            rawLiveStreaming = useRaw

            if (useRaw && rawSizes != null) {
                val largestRaw = rawSizes.maxByOrNull { it.width.toLong() * it.height.toLong() }!!
                // Target ~960-1150px long edge for crisp Live View with 4x lower CPU/GPU upload bandwidth
                // (e.g. 4000x3000 -> quadStep=2 -> 1000x750 = 6 MB vs 24 MB/frame)
                val halfMax = maxOf(largestRaw.width, largestRaw.height) / 2f
                rawQuadStep = (halfMax / 960f).roundToInt().coerceAtLeast(1)
                rawOutW = ((largestRaw.width / 2) / rawQuadStep).coerceAtLeast(64)
                rawOutH = ((largestRaw.height / 2) / rawQuadStep).coerceAtLeast(64)
                rawMailbox.configure(rawOutW, rawOutH)

                val rawCallbackHandler = demosaicHandler ?: handler
                rawImageReader = ImageReader.newInstance(
                    largestRaw.width,
                    largestRaw.height,
                    ImageFormat.RAW_SENSOR,
                    4
                ).apply {
                    setOnImageAvailableListener({ reader ->
                        synchronized(rawReaderLock) {
                            val image = runCatching { reader.acquireLatestImage() }.getOrNull()
                                ?: return@setOnImageAvailableListener
                            if (sessionToken.get() != token) {
                                image.close()
                                return@setOnImageAvailableListener
                            }
                            onRawImageReceivedLocked(image, token)
                        }
                    }, rawCallbackHandler)
                }
                Log.i(
                    TAG,
                    "Lens ${lens.formatLabel(true)} [cam=${lens.cameraId}] RAW Live View: " +
                        "sensor=${largestRaw.width}x${largestRaw.height} -> live=${rawOutW}x${rawOutH} orient=$sensorOrientation"
                )
            } else {
                val jpegSizes = map.getOutputSizes(ImageFormat.JPEG) ?: emptyArray()
                val largestJpeg = chooseOptimal4x3Size(jpegSizes, maxLongEdge = 4600)
                jpegImageReader = ImageReader.newInstance(
                    largestJpeg.width,
                    largestJpeg.height,
                    ImageFormat.JPEG,
                    3
                ).apply {
                    setOnImageAvailableListener({ reader ->
                        val image = runCatching { reader.acquireNextImage() }.getOrNull()
                            ?: return@setOnImageAvailableListener
                        if (sessionToken.get() != token) {
                            image.close()
                            return@setOnImageAvailableListener
                        }
                        onJpegImageReceived(image)
                    }, handler)
                }
                Log.i(
                    TAG,
                    "Lens ${lens.formatLabel(true)} [cam=${lens.cameraId}] OES Film LUT + JPEG (${largestJpeg.width}x${largestJpeg.height}, hwZoom=$zoomRatio)"
                )
            }

            onHardwareReady(info)
            openCameraDevice(lens, token, handler)
        } catch (e: Exception) {
            Log.e(TAG, "openLensInternal failed for ${lens.cameraId}", e)
            recoverFromBlockedLensOrReport(lens, handler, "Lens error: ${e.message}")
        }
    }

    private fun recoverFromBlockedLensOrReport(
        failedLens: CameraLensOption,
        handler: Handler,
        fallbackError: String
    ) {
        val mainFallback = discoveredLenses.firstOrNull {
            it.id != failedLens.id && abs(it.displayZoom - 1.0f) < 0.05f
        } ?: discoveredLenses.firstOrNull { it.id != failedLens.id }

        if (mainFallback != null && (failedLens.isHiddenProbed || abs(failedLens.displayZoom - 1.0f) >= 0.05f)) {
            Log.w(TAG, "Auxiliary lens ${failedLens.formatLabel(true)} [cam=${failedLens.cameraId}] blocked by HAL -> removing & returning to 1x")
            discoveredLenses = discoveredLenses.filterNot { it.id == failedLens.id }
            val st = boundSurfaceTexture
            if (st != null) {
                closeCameraSessionOnly()
                onResetPreviewForLensSwitch()
                openLensInternal(mainFallback, st, handler)
                onError("Lens ${failedLens.formatLabel(true)} restricted by system")
                return
            }
        }
        onError(fallbackError)
    }

    @SuppressLint("MissingPermission")
    private fun openCameraDevice(lens: CameraLensOption, token: Int, handler: Handler) {
        try {
            cameraManager.openCamera(lens.cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    if (sessionToken.get() != token) {
                        camera.close()
                        return
                    }
                    cameraDevice = camera
                    createPreviewSession(camera, token, handler)
                }

                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    if (cameraDevice === camera) cameraDevice = null
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    if (cameraDevice === camera) cameraDevice = null
                    if (sessionToken.get() == token) {
                        recoverFromBlockedLensOrReport(lens, handler, "Camera device error ($error)")
                    }
                }
            }, handler)
        } catch (e: Exception) {
            Log.e(TAG, "openCamera(${lens.cameraId}) threw exception", e)
            recoverFromBlockedLensOrReport(lens, handler, "Camera open failed: ${e.message}")
        }
    }

    private fun createPreviewSession(camera: CameraDevice, token: Int, handler: Handler) {
        val pSurface = previewSurface ?: return
        if (sessionToken.get() != token || !pSurface.isValid) {
            Log.w(TAG, "Skipping createPreviewSession: stale token or abandoned surface")
            return
        }
        val outputs = mutableListOf(pSurface)
        rawImageReader?.surface?.takeIf { it.isValid }?.let { outputs += it }
        jpegImageReader?.surface?.takeIf { it.isValid }?.let { outputs += it }

        try {
            val builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(pSurface)
                if (rawLiveStreaming) {
                    rawImageReader?.surface?.let { addTarget(it) }
                }
                applyCommonControls(this, isStillCapture = false)
            }
            previewRequestBuilder = builder

            @Suppress("DEPRECATION")
            camera.createCaptureSession(outputs, object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (cameraDevice == null || sessionToken.get() != token) {
                        session.close()
                        return
                    }
                    captureSession = session
                    startRepeatingWithWatchdog(token, handler)
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    if (sessionToken.get() == token) {
                        onError("Failed to configure camera session")
                    }
                }
            }, handler)
        } catch (e: Exception) {
            Log.e(TAG, "createPreviewSession failed", e)
            if (sessionToken.get() == token && pSurface.isValid) {
                onError("Preview session failed: ${e.message}")
            }
        }
    }

    private fun startRepeatingWithWatchdog(token: Int, handler: Handler) {
        val ok = updateRepeatingPreviewInternal()
        if (!ok && rawLiveStreaming) {
            Log.w(TAG, "Repeating RAW_SENSOR rejected by HAL -> falling back to OES preview")
            fallbackDisableRawRepeating()
            return
        }

        if (rawLiveStreaming) {
            handler.postDelayed({
                if (sessionToken.get() == token &&
                    cameraDevice != null &&
                    rawLiveStreaming &&
                    liveRawFrameCount.get() == 0
                ) {
                    Log.w(TAG, "No repeating RAW frames received in 2.5s -> falling back to OES preview")
                    fallbackDisableRawRepeating()
                }
            }, 2500L)
        }
    }

    private fun fallbackDisableRawRepeating() {
        rawLiveStreaming = false
        val camera = cameraDevice ?: return
        val pSurface = previewSurface ?: return
        runCatching {
            val builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(pSurface)
                applyCommonControls(this, isStillCapture = false)
            }
            previewRequestBuilder = builder
            updateRepeatingPreviewInternal()
        }
    }

    private fun scheduleRepeatingUpdate() {
        val handler = backgroundHandler ?: return
        handler.removeCallbacks(updateRepeatingRunnable)
        handler.post(updateRepeatingRunnable)
    }

    fun setFlashEnabled(enabled: Boolean) {
        flashEnabled = enabled
        scheduleRepeatingUpdate()
    }

    fun setExposureEv(ev: Float) {
        setProExposureSettings(proSettings.copy(exposureEv = ev))
    }

    fun setProExposureSettings(settings: ProExposureSettings) {
        proSettings = settings
        scheduleRepeatingUpdate()
    }

    fun setZoomRatio(ratio: Float) {
        zoomRatio = ratio.coerceIn(minHardwareZoom, maxHardwareZoom)
        scheduleRepeatingUpdate()
    }

    fun focusAt(normalizedX: Float, normalizedY: Float) {
        val handler = backgroundHandler ?: return
        handler.post {
            val session = captureSession ?: return@post
            val builder = previewRequestBuilder ?: return@post
            val sensorRect = activeArraySize ?: return@post
            val chars = characteristics ?: return@post

            val maxAf = chars.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AF) ?: 0
            val maxAe = chars.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AE) ?: 0
            if (maxAf <= 0 && maxAe <= 0) return@post

            val nx = normalizedX.coerceIn(0.05f, 0.95f)
            val ny = normalizedY.coerceIn(0.05f, 0.95f)
            val sensorX: Int
            val sensorY: Int
            when (hardwareInfo.sensorOrientation) {
                90 -> {
                    sensorX = (ny * sensorRect.width()).roundToInt()
                    sensorY = ((1f - nx) * sensorRect.height()).roundToInt()
                }
                270 -> {
                    sensorX = ((1f - ny) * sensorRect.width()).roundToInt()
                    sensorY = (nx * sensorRect.height()).roundToInt()
                }
                180 -> {
                    sensorX = ((1f - nx) * sensorRect.width()).roundToInt()
                    sensorY = ((1f - ny) * sensorRect.height()).roundToInt()
                }
                else -> {
                    sensorX = (nx * sensorRect.width()).roundToInt()
                    sensorY = (ny * sensorRect.height()).roundToInt()
                }
            }

            val halfW = (sensorRect.width() * 0.08f).roundToInt().coerceAtLeast(60)
            val halfH = (sensorRect.height() * 0.08f).roundToInt().coerceAtLeast(60)
            val rect = Rect(
                (sensorX - halfW).coerceIn(0, sensorRect.width() - 1),
                (sensorY - halfH).coerceIn(0, sensorRect.height() - 1),
                (sensorX + halfW).coerceIn(1, sensorRect.width()),
                (sensorY + halfH).coerceIn(1, sensorRect.height())
            )
            val region = MeteringRectangle(rect, MeteringRectangle.METERING_WEIGHT_MAX - 1)

            runCatching {
                if (maxAf > 0) {
                    builder.set(CaptureRequest.CONTROL_AF_REGIONS, arrayOf(region))
                    builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO)
                    builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_START)
                }
                if (maxAe > 0) {
                    builder.set(CaptureRequest.CONTROL_AE_REGIONS, arrayOf(region))
                }
                session.capture(builder.build(), null, handler)

                builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_IDLE)
                builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                session.setRepeatingRequest(builder.build(), previewResultCallback, handler)
            }
        }
    }

    fun capturePhoto(onCaptured: (CapturedSensorPayload) -> Unit) {
        val handler = backgroundHandler ?: run {
            onError("Camera not started")
            return
        }
        if (!isCapturing.compareAndSet(false, true)) return

        val snapZoom = zoomRatio.coerceAtLeast(1.0f)
        handler.post {
            val camera = cameraDevice
            val session = captureSession
            val rawReader = rawImageReader
            val jpegReader = jpegImageReader

            if (camera == null || session == null) {
                isCapturing.set(false)
                onError("Camera not ready")
                return@post
            }

            val slowManualShutter = (proSettings.manualShutterNs ?: 0L) > 66_666_667L
            if (rawLiveStreaming && liveRawFrameCount.get() > 0 && !flashEnabled && !slowManualShutter && rawReader != null) {
                synchronized(captureLock) {
                    pendingCaptureCallback = onCaptured
                    pendingCaptureZoom = snapZoom
                    zslCaptureRequested = true
                }
                return@post
            }

            val useRaw = hardwareInfo.supportsRaw && rawReader != null
            val targetSurface = if (useRaw) rawReader!!.surface else jpegReader?.surface
            if (targetSurface == null) {
                isCapturing.set(false)
                onError("Capture surface unavailable")
                return@post
            }

            synchronized(captureLock) {
                pendingStillRawImage?.close()
                pendingStillRawImage = null
                pendingStillResult = null
                pendingCaptureCallback = onCaptured
                pendingCaptureZoom = snapZoom
                pendingStillIsRaw = useRaw
                zslCaptureRequested = false
            }

            try {
                val captureBuilder = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                    addTarget(targetSurface)
                    applyCommonControls(this, isStillCapture = true)
                    if (!useRaw) {
                        set(CaptureRequest.JPEG_ORIENTATION, hardwareInfo.sensorOrientation)
                        set(CaptureRequest.JPEG_QUALITY, 98.toByte())
                    }
                    if (useRaw) {
                        set(CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE, CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE_ON)
                    }
                }

                session.capture(
                    captureBuilder.build(),
                    object : CameraCaptureSession.CaptureCallback() {
                        override fun onCaptureCompleted(
                            session: CameraCaptureSession,
                            request: CaptureRequest,
                            result: TotalCaptureResult
                        ) {
                            if (useRaw) {
                                synchronized(captureLock) {
                                    pendingStillResult = result
                                }
                                tryFinalizeStillRawDng()
                            }
                        }

                        override fun onCaptureFailed(
                            session: CameraCaptureSession,
                            request: CaptureRequest,
                            failure: CaptureFailure
                        ) {
                            clearPendingCapture()
                            onError("Capture failed (reason=${failure.reason})")
                        }
                    },
                    handler
                )
            } catch (e: Exception) {
                clearPendingCapture()
                Log.e(TAG, "capturePhoto failed", e)
                onError("Capture error: ${e.message}")
            }
        }
    }

    // Must be called while holding rawReaderLock
    private fun onRawImageReceivedLocked(image: Image, token: Int) {
        if (zslCaptureRequested) {
            val cb: ((CapturedSensorPayload) -> Unit)?
            val snapZoom: Float
            synchronized(captureLock) {
                if (zslCaptureRequested && pendingCaptureCallback != null) {
                    cb = pendingCaptureCallback
                    snapZoom = pendingCaptureZoom
                    pendingCaptureCallback = null
                    zslCaptureRequested = false
                    isCapturing.set(false)
                } else {
                    cb = null
                    snapZoom = 1.0f
                }
            }
            if (cb != null) {
                val matchedResult = findCaptureResultForTimestamp(image.timestamp)
                if (matchedResult != null) {
                    dispatchAsyncDngWriteLocked(image, matchedResult, snapZoom, cb)
                    return
                }
            }
        }

        val handleAsStill = synchronized(captureLock) {
            if (!zslCaptureRequested && pendingStillIsRaw && pendingCaptureCallback != null) {
                pendingStillRawImage?.close()
                pendingStillRawImage = image
                true
            } else {
                false
            }
        }
        if (handleAsStill) {
            tryFinalizeStillRawDngLocked()
            return
        }

        if (!rawLiveStreaming || sessionToken.get() != token) {
            image.close()
            return
        }

        if (!demosaicBusy.compareAndSet(false, true)) {
            image.close()
            return
        }

        var lease: WriteSlotLease? = null
        var published = false
        try {
            val pipeline = colorPipeline ?: return
            lease = rawMailbox.acquireWriteSlot() ?: return
            val result = findCaptureResultForTimestamp(image.timestamp)

            pipeline.extractBlackLevels(result, tmpBlack)
            val whiteLevel = pipeline.extractWhiteLevel(result)
            pipeline.computeFrameColor(result, tmpWbMul, tmpCamToSrgb)

            var lscCols = 0
            var lscRows = 0
            var lscArr: FloatArray? = null
            val lscMap = result?.get(CaptureResult.STATISTICS_LENS_SHADING_CORRECTION_MAP)
            if (lscMap != null && lscMap.columnCount >= 2 && lscMap.rowCount >= 2) {
                lscCols = lscMap.columnCount
                lscRows = lscMap.rowCount
                val count = lscMap.gainFactorCount
                val arr = tmpLscArray?.takeIf { it.size == count } ?: FloatArray(count).also { tmpLscArray = it }
                lscMap.copyGainFactors(arr, 0)
                lscArr = arr
            }

            val plane = image.planes[0]
            val ok = NativeRawDecoder.demosaicRawPreviewNative(
                rawBuf = plane.buffer,
                rawWidth = image.width,
                rawHeight = image.height,
                rowStrideBytes = plane.rowStride,
                cfaPattern = pipeline.cfaPattern,
                blackLevels = tmpBlack,
                whiteLevel = whiteLevel,
                wbMul = tmpWbMul,
                camToSrgb = tmpCamToSrgb,
                lscMap = lscArr,
                lscCols = lscCols,
                lscRows = lscRows,
                quadStep = rawQuadStep,
                outBuf = lease.buffer,
                outWidth = rawOutW,
                outHeight = rawOutH,
                outWbStats = tmpWbStats
            )

            if (ok) {
                published = rawMailbox.publishWriteSlot(
                    lease = lease,
                    sensorOrientation = hardwareInfo.sensorOrientation,
                    wbWhiteR = tmpWbStats[0],
                    wbWhiteG = tmpWbStats[1],
                    wbWhiteB = tmpWbStats[2],
                    wbAmbR = tmpWbStats[3],
                    wbAmbG = tmpWbStats[4],
                    wbAmbB = tmpWbStats[5]
                )
                if (published) {
                    val frameNum = liveRawFrameCount.incrementAndGet()
                    if (frameNum == 1) {
                        Log.i(
                            TAG,
                            "First Live RAW frame rendered (Triple-Buffer Fast-Pass)! ${image.width}x${image.height} -> ${rawOutW}x${rawOutH}, " +
                                "lsc=${lscCols}x${lscRows}, wb=(${tmpWbMul[0]},${tmpWbMul[1]},${tmpWbMul[2]})"
                        )
                    }
                    onRawFramePublished()
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Live RAW demosaic error", e)
        } finally {
            if (lease != null && !published) {
                rawMailbox.abortWriteSlot(lease)
            }
            image.close()
            demosaicBusy.set(false)
        }
    }

    private fun findCaptureResultForTimestamp(timestamp: Long): TotalCaptureResult? {
        synchronized(resultLock) {
            var best: TotalCaptureResult? = null
            var bestDiff = Long.MAX_VALUE
            for (r in resultRing) {
                if (r == null) continue
                val ts = r.get(CaptureResult.SENSOR_TIMESTAMP) ?: continue
                val diff = abs(ts - timestamp)
                if (diff == 0L) return r
                if (diff < bestDiff) {
                    bestDiff = diff
                    best = r
                }
            }
            return best ?: latestPreviewResult
        }
    }

    private fun tryFinalizeStillRawDng() {
        synchronized(rawReaderLock) {
            tryFinalizeStillRawDngLocked()
        }
    }

    private fun tryFinalizeStillRawDngLocked() {
        val image: Image
        val result: TotalCaptureResult
        val callback: (CapturedSensorPayload) -> Unit
        val snapZoom: Float

        synchronized(captureLock) {
            val img = pendingStillRawImage ?: return
            val res = pendingStillResult ?: return
            val cb = pendingCaptureCallback ?: run {
                img.close()
                pendingStillRawImage = null
                pendingStillResult = null
                return
            }
            image = img
            result = res
            callback = cb
            snapZoom = pendingCaptureZoom
            pendingStillRawImage = null
            pendingStillResult = null
            pendingCaptureCallback = null
            pendingStillIsRaw = false
            isCapturing.set(false)
        }

        dispatchAsyncDngWriteLocked(image, result, snapZoom, callback)
    }

    /**
     * Copies the raw sensor plane into a tightly-packed native DirectByteBuffer (~4ms),
     * closes the ImageReader buffer immediately so Live View NEVER freezes, and performs
     * DngCreator.writeByteBuffer() asynchronously on DNG_IO_EXECUTOR.
     */
    private fun dispatchAsyncDngWriteLocked(
        image: Image,
        result: TotalCaptureResult,
        snapZoom: Float,
        callback: (CapturedSensorPayload) -> Unit
    ) {
        val chars = characteristics
        val orient = hardwareInfo.sensorOrientation
        val outDir = tempCaptureDir
        val width = image.width
        val height = image.height

        val packedBuf: ByteBuffer? = try {
            val plane = image.planes[0]
            val rowBytes = width * 2
            val totalBytes = rowBytes * height
            val dst = ByteBuffer.allocateDirect(totalBytes).order(ByteOrder.nativeOrder())
            val src = plane.buffer.duplicate()
            if (plane.rowStride == rowBytes) {
                src.position(0)
                src.limit(totalBytes.coerceAtMost(src.capacity()))
                dst.put(src)
            } else {
                val rowTmp = ByteArray(rowBytes)
                for (y in 0 until height) {
                    src.position(y * plane.rowStride)
                    src.get(rowTmp, 0, rowBytes)
                    dst.put(rowTmp)
                }
            }
            dst.position(0)
            dst
        } catch (e: Exception) {
            Log.e(TAG, "RAW buffer copy failed", e)
            onError("RAW capture copy failed: ${e.message}")
            null
        } finally {
            // Release ImageReader buffer in ~4ms so Live View & lens switching never stall
            image.close()
        }

        if (packedBuf == null) return

        DNG_IO_EXECUTOR.execute {
            val tempDng = File(outDir, "cap_${UUID.randomUUID()}.dng")
            try {
                if (chars == null) error("CameraCharacteristics missing")
                DngCreator(chars, result).use { dngCreator ->
                    dngCreator.setOrientation(sensorDegreesToExifOrientation(orient))
                    FileOutputStream(tempDng).use { out ->
                        dngCreator.writeByteBuffer(out, Size(width, height), packedBuf, 0L)
                    }
                }
                Log.i(TAG, "Captured RAW DNG (async IO): ${tempDng.name} (${tempDng.length() / 1024} KB)")
                callback(CapturedSensorPayload(tempFile = tempDng, isRawDng = true, zoomRatio = snapZoom))
            } catch (e: Exception) {
                tempDng.delete()
                Log.e(TAG, "DngCreator async write failed", e)
                onError("RAW write failed: ${e.message}")
            }
        }
    }

    private fun onJpegImageReceived(image: Image) {
        val callback: ((CapturedSensorPayload) -> Unit)?
        val snapZoom: Float
        synchronized(captureLock) {
            callback = pendingCaptureCallback
            snapZoom = pendingCaptureZoom
            pendingCaptureCallback = null
            isCapturing.set(false)
        }

        val outDir = tempCaptureDir
        val bytes: ByteArray? = try {
            if (callback == null) null
            else {
                val buf = image.planes[0].buffer
                ByteArray(buf.remaining()).also { buf.get(it) }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Fallback JPEG read failed", e)
            onError("Capture read failed: ${e.message}")
            null
        } finally {
            image.close()
        }

        if (bytes == null || callback == null) return

        DNG_IO_EXECUTOR.execute {
            val tempJpg = File(outDir, "cap_${UUID.randomUUID()}.jpg")
            try {
                FileOutputStream(tempJpg).use { it.write(bytes) }
                callback(CapturedSensorPayload(tempFile = tempJpg, isRawDng = false, zoomRatio = snapZoom))
            } catch (e: Exception) {
                tempJpg.delete()
                Log.e(TAG, "Fallback JPEG write failed", e)
                onError("Capture write failed: ${e.message}")
            }
        }
    }

    private fun clearPendingCapture() {
        synchronized(captureLock) {
            pendingStillRawImage?.close()
            pendingStillRawImage = null
            pendingStillResult = null
            pendingCaptureCallback = null
            pendingStillIsRaw = false
            zslCaptureRequested = false
            isCapturing.set(false)
        }
    }

    private fun updateRepeatingPreviewInternal(): Boolean {
        val session = captureSession ?: return false
        val builder = previewRequestBuilder ?: return false
        val handler = backgroundHandler ?: return false
        return runCatching {
            applyCommonControls(builder, isStillCapture = false)
            session.setRepeatingRequest(builder.build(), previewResultCallback, handler)
            true
        }.onFailure { e ->
            Log.e(TAG, "setRepeatingRequest failed", e)
        }.getOrDefault(false)
    }

    private fun applyCommonControls(builder: CaptureRequest.Builder, isStillCapture: Boolean) {
        builder.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO)
        builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
        builder.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO)
        builder.set(CaptureRequest.CONTROL_AE_ANTIBANDING_MODE, CaptureRequest.CONTROL_AE_ANTIBANDING_MODE_AUTO)

        if (hardwareInfo.supportsRaw) {
            builder.set(
                CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE,
                CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE_ON
            )
        }

        val pro = proSettings
        val isoRange = isoHardwareRange
        val ssRange = shutterHardwareRange
        val useManualAe = hardwareInfo.supportsManualSensor &&
            pro.isAnyManualExposure &&
            isoRange != null && ssRange != null

        if (useManualAe) {
            // Fujifilm-style Manual / Priority Exposure via Camera2 CONTROL_AE_MODE_OFF
            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF)

            val targetProduct = meteredBaseExposureProduct * 2.0.pow(pro.exposureEv.toDouble())
            val finalIso: Int
            val finalShutterNs: Long

            when {
                pro.manualIso != null && pro.manualShutterNs != null -> {
                    // Full Manual (M)
                    finalIso = pro.manualIso.coerceIn(isoRange!!.lower, isoRange.upper)
                    finalShutterNs = pro.manualShutterNs.coerceIn(ssRange!!.lower, ssRange.upper)
                }
                pro.manualIso != null -> {
                    // ISO Priority: lock ISO, auto-compensate Shutter Speed around metered brightness + EV bias
                    finalIso = pro.manualIso.coerceIn(isoRange!!.lower, isoRange.upper)
                    val computedNs = (targetProduct / finalIso.toDouble()).roundToLong()
                    // Cap live preview auto-shutter at 1/10s for responsiveness, full range on still capture
                    val maxAutoNs = if (isStillCapture) ssRange!!.upper.coerceAtMost(4_000_000_000L) else ssRange!!.upper.coerceAtMost(100_000_000L)
                    finalShutterNs = computedNs.coerceIn(ssRange.lower, maxAutoNs.coerceAtLeast(ssRange.lower))
                }
                else -> {
                    // Shutter Priority (S): lock Shutter Speed, auto-compensate ISO around metered brightness + EV bias
                    finalShutterNs = pro.manualShutterNs!!.coerceIn(ssRange!!.lower, ssRange.upper)
                    val computedIso = (targetProduct / finalShutterNs.toDouble()).roundToInt()
                    finalIso = computedIso.coerceIn(isoRange!!.lower, isoRange.upper)
                }
            }

            builder.set(CaptureRequest.SENSOR_SENSITIVITY, finalIso)
            builder.set(CaptureRequest.SENSOR_EXPOSURE_TIME, finalShutterNs)
            if (finalShutterNs > 33_333_333L) {
                builder.set(CaptureRequest.SENSOR_FRAME_DURATION, finalShutterNs + 4_000_000L)
            }

            // Flash in Manual AE mode fires single pulse on still capture
            if (hardwareInfo.hasFlash && flashEnabled && isStillCapture) {
                builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_SINGLE)
            } else {
                builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF)
            }
        } else {
            // Standard Auto Exposure + Hardware EV Compensation (-2.0 .. +2.0 EV)
            if (aeStepEv > 0f && aeCompRange.upper > aeCompRange.lower) {
                val steps = (pro.exposureEv / aeStepEv).roundToInt().coerceIn(aeCompRange.lower, aeCompRange.upper)
                builder.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, steps)
            }

            if (hardwareInfo.hasFlash && flashEnabled) {
                builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_ALWAYS_FLASH)
                if (isStillCapture) {
                    builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_SINGLE)
                }
            } else {
                builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF)
            }
        }

        // Physical Variable Aperture (only on devices exposing >1 physical aperture stop)
        if (availableApertures.size > 1 && pro.manualAperture != null) {
            builder.set(CaptureRequest.LENS_APERTURE, pro.manualAperture)
        }

        // Zoom control (supports logical <1.0f ultrawide on API 30+ as well as >=1.0f zoom)
        val clampedZoom = zoomRatio.coerceIn(minHardwareZoom, maxHardwareZoom)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.set(CaptureRequest.CONTROL_ZOOM_RATIO, clampedZoom)
        } else {
            val active = activeArraySize
            if (active != null && clampedZoom > 1.01f) {
                val cropW = (active.width() / clampedZoom).roundToInt()
                val cropH = (active.height() / clampedZoom).roundToInt()
                val dx = (active.width() - cropW) / 2
                val dy = (active.height() - cropH) / 2
                builder.set(CaptureRequest.SCALER_CROP_REGION, Rect(dx, dy, dx + cropW, dy + cropH))
            } else if (active != null) {
                builder.set(CaptureRequest.SCALER_CROP_REGION, active)
            }
        }
    }

    private fun chooseOptimal4x3Size(sizes: Array<Size>, maxLongEdge: Int): Size {
        if (sizes.isEmpty()) return Size(960, 720)
        val filtered = sizes.filter { maxOf(it.width, it.height) <= maxLongEdge }.ifEmpty { sizes.toList() }
        val targetAspect = 4f / 3f
        return filtered
            .sortedWith(
                compareBy<Size> { abs((it.width.toFloat() / it.height.toFloat().coerceAtLeast(1f)) - targetAspect) > 0.08f }
                    .thenByDescending { it.width.toLong() * it.height.toLong() }
            )
            .first()
    }

    private fun sensorDegreesToExifOrientation(degrees: Int): Int = when ((degrees % 360 + 360) % 360) {
        90 -> ExifInterface.ORIENTATION_ROTATE_90
        180 -> ExifInterface.ORIENTATION_ROTATE_180
        270 -> ExifInterface.ORIENTATION_ROTATE_270
        else -> ExifInterface.ORIENTATION_NORMAL
    }

    private fun closeCameraSessionOnly() {
        sessionToken.incrementAndGet()
        rawLiveStreaming = false
        backgroundHandler?.removeCallbacks(updateRepeatingRunnable)
        synchronized(resultLock) {
            for (i in resultRing.indices) resultRing[i] = null
            latestPreviewResult = null
        }
        runCatching { captureSession?.close() }
        captureSession = null
        runCatching { cameraDevice?.close() }
        cameraDevice = null
        synchronized(rawReaderLock) {
            clearPendingCapture()
            runCatching { rawImageReader?.close() }
            rawImageReader = null
        }
        runCatching { jpegImageReader?.close() }
        jpegImageReader = null
        runCatching { previewSurface?.release() }
        previewSurface = null
        previewRequestBuilder = null
    }

    fun stop() {
        closeCameraSessionOnly()
        boundSurfaceTexture = null
        stopBackgroundThread()
    }

    private fun startBackgroundThread() {
        val ctrlThread = HandlerThread("Camera2ControlThread").apply { start() }
        backgroundThread = ctrlThread
        backgroundHandler = Handler(ctrlThread.looper)

        val rawThread = HandlerThread("RawDemosaicThread").apply { start() }
        demosaicThread = rawThread
        demosaicHandler = Handler(rawThread.looper)
    }

    private fun stopBackgroundThread() {
        val rawThread = demosaicThread
        demosaicThread = null
        demosaicHandler = null
        if (rawThread != null) {
            rawThread.quitSafely()
            runCatching { rawThread.join(500) }
        }

        val thread = backgroundThread
        backgroundThread = null
        backgroundHandler = null
        if (thread != null) {
            thread.quitSafely()
            runCatching { thread.join(500) }
        }
    }
}
