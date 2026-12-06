package com.nc41lab.engine

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.SurfaceTexture
import android.net.Uri
import android.util.Log
import androidx.core.content.ContextCompat
import com.nc41lab.engine.camera.CameraAspectRatio
import com.nc41lab.engine.camera.CameraPreviewRenderer
import com.nc41lab.engine.camera.ProCameraController
import com.nc41lab.engine.camera.ProExposureSettings
import com.nc41lab.engine.camera.RawDevelopQueue
import com.nc41lab.engine.camera.RawLiveMailbox
import com.nc41lab.engine.gl.CameraRecipeConfig
import com.nc41lab.engine.gl.FilmParams
import com.nc41lab.engine.gl.FilmRenderer
import com.nc41lab.engine.gl.OffscreenExporter
import com.nc41lab.engine.lut.CubeLut
import com.nc41lab.engine.lut.CubeLutParser
import com.nc41lab.engine.lut.FilmStockId
import com.nc41lab.engine.lut.LutEntry
import com.nc41lab.engine.raw.NativeRawDecoder
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt

class Nc41EngineModule : Module() {

    companion object {
        private const val TAG = "Nc41EngineModule"
        // Longest edge allowed for the full-res editor texture (RGBA16F ≈ 8 B/px)
        private const val MAX_EDITOR_FULLRES_EDGE = 6400
    }

    private val context: Context
        get() = requireNotNull(appContext.reactContext) { "React context is not available" }

    private val ioScope: CoroutineScope
        get() = appContext.backgroundCoroutineScope

    // =========================================================================
    // Darkroom Editor State
    // =========================================================================

    private val editorRenderer = FilmRenderer()
    @Volatile private var activeEditorView: Nc41EditorView? = null
    @Volatile private var activeEditorFile: File? = null
    @Volatile private var editorGeneration = 0
    @Volatile private var editorIsFullRes = false
    @Volatile private var editorUpgrading = false
    @Volatile private var editorLongEdge = 0
    @Volatile private var activeEditorLut: CubeLut? = null

    private val lutCache = ConcurrentHashMap<String, CubeLut>()
    @Volatile private var cachedLutEntries: List<LutEntry> = emptyList()

    // =========================================================================
    // Camera2 & Background Develop State
    // =========================================================================

    private val rawMailbox = RawLiveMailbox()
    @Volatile private var activeCameraView: Nc41CameraView? = null
    @Volatile private var currentSurfaceTexture: SurfaceTexture? = null
    @Volatile private var startedSurfaceTexture: SurfaceTexture? = null
    @Volatile private var cameraDesiredActive = false
    @Volatile private var activeAspectRatio = CameraAspectRatio.RATIO_3_4
    @Volatile private var activeCameraRecipe = CameraRecipeConfig()
    @Volatile private var activeCameraLutPath: String? = null

    private val capturePromiseLock = Any()
    private var pendingCapturePromise: Promise? = null

    private val controllerInitLock = Any()
    @Volatile private var _cameraController: ProCameraController? = null
    @Volatile private var _developQueue: RawDevelopQueue? = null

    private val previewRenderer = CameraPreviewRenderer(
        rawMailbox = rawMailbox,
        onSurfaceTextureReady = { st ->
            currentSurfaceTexture = st
            startedSurfaceTexture = null
            if (cameraDesiredActive) {
                startCameraIfReady()
            }
        },
        onFrameAvailableRequestRender = {
            activeCameraView?.requestRender()
        }
    )

    private fun getDevelopQueue(): RawDevelopQueue {
        _developQueue?.let { return it }
        synchronized(controllerInitLock) {
            _developQueue?.let { return it }
            return RawDevelopQueue(
                context = context,
                scope = ioScope,
                onStateChanged = { state ->
                    safeSendEvent("onDevelopQueueState", state.toMap())
                },
                onPhotoDeveloped = { entryMap ->
                    safeSendEvent("onPhotoDeveloped", entryMap)
                }
            ).also { q ->
                if (cachedLutEntries.isNotEmpty()) {
                    q.updateFilmEntries(cachedLutEntries)
                }
                _developQueue = q
            }
        }
    }

    private fun getCameraController(): ProCameraController {
        _cameraController?.let { return it }
        synchronized(controllerInitLock) {
            _cameraController?.let { return it }
            return ProCameraController(
                context = context,
                rawMailbox = rawMailbox,
                onHardwareReady = { info ->
                    previewRenderer.setCameraBufferGeometry(
                        info.previewSize.width,
                        info.previewSize.height,
                        info.sensorOrientation
                    )
                    previewRenderer.zoomRatio = info.activeLens?.hardwareZoomRatio ?: 1.0f
                    safeSendEvent("onLensesDiscovered", info.toMap())
                },
                onRawFramePublished = {
                    previewRenderer.notifyRawFrameReady()
                },
                onExposureTelemetry = { telemetry ->
                    safeSendEvent("onTelemetry", telemetry.toMap())
                },
                onResetPreviewForLensSwitch = {
                    previewRenderer.resetRawLiveState()
                },
                onError = { message ->
                    val promiseToReject = synchronized(capturePromiseLock) {
                        pendingCapturePromise.also { pendingCapturePromise = null }
                    }
                    promiseToReject?.reject("CAPTURE_ERROR", message, null)
                    safeSendEvent("onCameraError", mapOf("message" to message))
                }
            ).also { _cameraController = it }
        }
    }

    private fun safeSendEvent(name: String, body: Map<String, Any?>) {
        runCatching {
            if (appContext.reactContext != null) {
                sendEvent(name, body)
            }
        }.onFailure { err ->
            Log.w(TAG, "Failed to send event $name: ${err.message}")
        }
    }

    private fun hasCameraPermission(): Boolean {
        val ctx = appContext.reactContext ?: return false
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun startCameraIfReady() {
        val st = currentSurfaceTexture ?: return
        if (!cameraDesiredActive || !hasCameraPermission()) return
        synchronized(this) {
            if (startedSurfaceTexture === st) return
            startedSurfaceTexture = st
        }
        getCameraController().start(st)
    }

    internal fun attachEditorView(view: Nc41EditorView) {
        activeEditorView = view
        view.bindRenderer(editorRenderer)
        view.requestRender()
    }

    private fun detachEditorView(view: Nc41EditorView) {
        if (activeEditorView === view) {
            activeEditorView = null
        }
    }

    internal fun attachCameraView(view: Nc41CameraView) {
        activeCameraView = view
        view.bindRenderer(previewRenderer)
        view.requestRender()
    }

    private fun detachCameraView(view: Nc41CameraView) {
        if (activeCameraView === view) {
            activeCameraView = null
            currentSurfaceTexture = null
            startedSurfaceTexture = null
            _cameraController?.stop()
            previewRenderer.resetRawLiveState()
            previewRenderer.releaseSurfaceTexture()
        }
    }

    private fun resolveWritableFileOrNull(pathOrUri: String?): File? {
        val trimmed = pathOrUri?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (trimmed.startsWith("file://")) {
            val parsed = Uri.parse(trimmed).path
            if (!parsed.isNullOrBlank()) return File(parsed)
        }
        return File(trimmed)
    }

    private fun ensureLutEntries(): List<LutEntry> {
        val current = cachedLutEntries
        if (current.isNotEmpty()) return current
        val loaded = CubeLutParser.listOfficialFujifilmLuts(context)
        cachedLutEntries = loaded
        _developQueue?.updateFilmEntries(loaded)
        return loaded
    }

    private fun loadLutCached(assetPath: String?, fallbackStock: FilmStockId? = null): CubeLut? {
        if (!assetPath.isNullOrBlank()) {
            lutCache[assetPath]?.let { return it }
            val parsed = CubeLutParser.loadFromAssetPath(context, assetPath)
            lutCache[assetPath] = parsed
            return parsed
        }
        if (fallbackStock != null) {
            val entry = ensureLutEntries().firstOrNull { it.stockId == fallbackStock } ?: return null
            lutCache[entry.assetPath]?.let { return it }
            val parsed = CubeLutParser.loadFromAsset(context, entry)
            lutCache[entry.assetPath] = parsed
            return parsed
        }
        return null
    }

    override fun definition() = ModuleDefinition {
        Name("Nc41Engine")

        Events(
            "onLensesDiscovered",
            "onTelemetry",
            "onDevelopQueueState",
            "onPhotoDeveloped",
            "onCameraError"
        )

        OnCreate {
            getDevelopQueue()
        }

        OnActivityEntersBackground {
            if (cameraDesiredActive) {
                startedSurfaceTexture = null
                _cameraController?.stop()
                previewRenderer.resetRawLiveState()
            }
            activeCameraView?.onPauseView()
            activeEditorView?.onPauseView()
        }

        OnActivityEntersForeground {
            activeEditorView?.onResumeView()
            activeCameraView?.onResumeView()
            if (cameraDesiredActive) {
                startCameraIfReady()
            }
        }

        OnDestroy {
            cameraDesiredActive = false
            startedSurfaceTexture = null
            currentSurfaceTexture = null
            _cameraController?.stop()
            previewRenderer.resetRawLiveState()
            previewRenderer.releaseSurfaceTexture()
            activeEditorView?.releaseView()
            activeEditorView = null
            activeCameraView?.releaseView()
            activeCameraView = null
        }

        // =====================================================================
        // Darkroom Editor API
        // =====================================================================

        AsyncFunction("listOfficialLuts") { promise: Promise ->
            ioScope.launch {
                runCatching {
                    val entries = ensureLutEntries()
                    entries.map { entry ->
                        mapOf(
                            "stockId" to entry.stockId.name,
                            "displayName" to entry.displayName,
                            "assetPath" to entry.assetPath
                        )
                    }
                }.onSuccess { list ->
                    promise.resolve(list)
                }.onFailure { err ->
                    promise.reject("LUT_LIST_ERROR", err.message ?: "Failed to list LUTs", err)
                }
            }
        }

        AsyncFunction("loadRawIntoEditor") { filePath: String, halfSize: Boolean, promise: Promise ->
            ioScope.launch {
                runCatching {
                    val localFile = NativeRawDecoder.resolveLocalFile(context, filePath)
                    val decoded = NativeRawDecoder.decodeFile(localFile, halfSize)
                    if (!decoded.isSuccess) {
                        val msg = decoded.error.ifEmpty { "Failed to decode RAW file" }
                        decoded.release()
                        error(msg)
                    }

                    val exifSummary = decoded.formattedExif()
                    val isRawExt = localFile.extension.lowercase(Locale.US) !in listOf("jpg", "jpeg", "png", "webp")
                    val estFullW = if (halfSize && isRawExt) decoded.width * 2L else decoded.width.toLong()
                    val estFullH = if (halfSize && isRawExt) decoded.height * 2L else decoded.height.toLong()
                    val mp = ((estFullW * estFullH) / 1_000_000.0).roundToInt().coerceAtLeast(1)

                    val info = mapOf(
                        "handle" to localFile.absolutePath,
                        "width" to decoded.width,
                        "height" to decoded.height,
                        "cameraModel" to decoded.cameraModel,
                        "iso" to decoded.iso.toDouble(),
                        "shutter" to decoded.shutter.toDouble(),
                        "aperture" to decoded.aperture.toDouble(),
                        "focalLength" to decoded.focalLength.toDouble(),
                        "dynamicRange" to decoded.dynamicRange,
                        "wbWhiteR" to decoded.wbWhiteR.toDouble(),
                        "wbWhiteG" to decoded.wbWhiteG.toDouble(),
                        "wbWhiteB" to decoded.wbWhiteB.toDouble(),
                        "wbAmbR" to decoded.wbAmbR.toDouble(),
                        "wbAmbG" to decoded.wbAmbG.toDouble(),
                        "wbAmbB" to decoded.wbAmbB.toDouble(),
                        "exifSummary" to exifSummary,
                        "megapixelsText" to "${mp}MP"
                    )

                    activeEditorFile = localFile
                    editorGeneration += 1
                    editorIsFullRes = !halfSize
                    editorLongEdge = maxOf(decoded.width, decoded.height)
                    editorRenderer.params = editorRenderer.params.copy(
                        wbWhiteR = decoded.wbWhiteR,
                        wbWhiteG = decoded.wbWhiteG,
                        wbWhiteB = decoded.wbWhiteB,
                        wbAmbR = decoded.wbAmbR,
                        wbAmbG = decoded.wbAmbG,
                        wbAmbB = decoded.wbAmbB
                    )
                    editorRenderer.resetViewport()
                    editorRenderer.setImage(decoded)
                    activeEditorView?.requestRender()
                    info
                }.onSuccess { info ->
                    promise.resolve(info)
                }.onFailure { err ->
                    promise.reject("RAW_DECODE_ERROR", err.message ?: "RAW decode failed", err)
                }
            }
        }

        // Progressive detail: swap the half-res editor texture for a full-res
        // decode once the user zooms in. Skipped when the full image would exceed
        // the memory budget. Resolves true only if the texture was upgraded.
        AsyncFunction("upgradeEditorResolution") { promise: Promise ->
            val file = activeEditorFile
            val gen = editorGeneration
            val estLongEdge = editorLongEdge * 2
            if (file == null || editorIsFullRes || editorUpgrading) {
                promise.resolve(false)
            } else if (estLongEdge > MAX_EDITOR_FULLRES_EDGE) {
                editorIsFullRes = true // do not retry for this image
                promise.resolve(false)
            } else {
                editorUpgrading = true
                ioScope.launch {
                    val prevPriority = android.os.Process.getThreadPriority(android.os.Process.myTid())
                    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
                    val result = runCatching {
                        val decoded = NativeRawDecoder.decodeFile(file, false)
                        if (!decoded.isSuccess ||
                            maxOf(decoded.width, decoded.height) > MAX_EDITOR_FULLRES_EDGE ||
                            gen != editorGeneration
                        ) {
                            decoded.release()
                            false
                        } else {
                            editorRenderer.setImage(decoded)
                            editorIsFullRes = true
                            editorLongEdge = maxOf(decoded.width, decoded.height)
                            activeEditorView?.requestRender()
                            true
                        }
                    }
                    editorUpgrading = false
                    android.os.Process.setThreadPriority(prevPriority)
                    promise.resolve(result.getOrDefault(false))
                }
            }
        }

        AsyncFunction("setEditorLut") { assetPath: String?, promise: Promise ->
            ioScope.launch {
                runCatching {
                    if (assetPath.isNullOrBlank()) {
                        activeEditorLut = null
                        editorRenderer.setLut(null)
                        editorRenderer.params = editorRenderer.params.copy(lutExpectsSrgb = true)
                        activeEditorView?.requestRender()
                        null
                    } else {
                        val lut = loadLutCached(assetPath) ?: error("LUT not found: $assetPath")
                        activeEditorLut = lut
                        editorRenderer.setLut(lut)
                        editorRenderer.params = editorRenderer.params.copy(
                            lutExpectsSrgb = !lut.isLinearInputDefault
                        )
                        activeEditorView?.requestRender()
                        mapOf(
                            "name" to lut.name,
                            "size" to lut.size,
                            "domainMin" to lut.domainMin.map { it.toDouble() },
                            "domainMax" to lut.domainMax.map { it.toDouble() },
                            "isLinearInputDefault" to lut.isLinearInputDefault
                        )
                    }
                }.onSuccess { lutInfo ->
                    promise.resolve(lutInfo)
                }.onFailure { err ->
                    promise.reject("LUT_LOAD_ERROR", err.message ?: "Failed to load LUT", err)
                }
            }
        }

        // Synchronous fast-path for 60fps parameter slider scrubbing
        Function("updateEditorParams") { paramsMap: Map<String, Any?> ->
            val current = editorRenderer.params
            val updated = FilmParams.fromMap(paramsMap, current)
            editorRenderer.params = if (!paramsMap.containsKey("lutExpectsSrgb") && activeEditorLut != null) {
                updated.copy(lutExpectsSrgb = !activeEditorLut!!.isLinearInputDefault)
            } else {
                updated
            }
            activeEditorView?.requestRender()
        }

        // Synchronous fast-path for pinch-to-zoom / pan viewport gestures
        Function("setEditorViewport") { zoom: Double, panX: Double, panY: Double ->
            val z = zoom.toFloat().coerceIn(1.0f, 8.0f)
            val (clampedX, clampedY) = editorRenderer.clampPan(z, panX.toFloat(), panY.toFloat())
            editorRenderer.viewportTransform = FilmRenderer.ViewportTransform(z, clampedX, clampedY)
            activeEditorView?.requestRender()
            mapOf(
                "zoom" to z.toDouble(),
                "panX" to clampedX.toDouble(),
                "panY" to clampedY.toDouble()
            )
        }

        AsyncFunction("exportJpeg") { options: Map<String, Any?>, promise: Promise ->
            ioScope.launch {
                runCatching {
                    val requestedPath = (options["filePath"] as? String)?.takeIf { it.isNotBlank() }
                    val file = requestedPath?.let { NativeRawDecoder.resolveLocalFile(context, it) }
                        ?: activeEditorFile
                        ?: error("No RAW image loaded for export")

                    val lutPathProvided = options.containsKey("lutAssetPath")
                    val lutPath = options["lutAssetPath"] as? String
                    val lut = when {
                        lutPathProvided && !lutPath.isNullOrBlank() -> loadLutCached(lutPath)
                        lutPathProvided -> null
                        else -> activeEditorLut
                    }

                    val decoded = NativeRawDecoder.decodeFile(file, halfSize = false)
                    try {
                        if (!decoded.isSuccess) {
                            error(decoded.error.ifEmpty { "Failed to decode full-res RAW for export" })
                        }

                        @Suppress("UNCHECKED_CAST")
                        val rawParamsMap = options["params"] as? Map<String, Any?>
                        val merged = if (rawParamsMap != null) {
                            FilmParams.fromMap(rawParamsMap, editorRenderer.params)
                        } else {
                            editorRenderer.params
                        }
                        val finalParams = merged.copy(
                            wbWhiteR = decoded.wbWhiteR,
                            wbWhiteG = decoded.wbWhiteG,
                            wbWhiteB = decoded.wbWhiteB,
                            wbAmbR = decoded.wbAmbR,
                            wbAmbG = decoded.wbAmbG,
                            wbAmbB = decoded.wbAmbB,
                            lutStrength = 1.0f,
                            lutExpectsSrgb = lut?.let { !it.isLinearInputDefault } ?: true,
                            showOriginal = false
                        )

                        val lutLabel = (options["lutLabel"] as? String)?.takeIf { it.isNotBlank() }
                            ?: lut?.name
                            ?: "NC41"
                        val thumbFile = resolveWritableFileOrNull(options["thumbnailOutPath"] as? String)
                        val thumbMaxEdge = (options["thumbnailMaxEdge"] as? Number)?.toInt() ?: 540
                        val outFileOverride = resolveWritableFileOrNull(options["outPath"] as? String)
                        val cropZoom = (options["cropZoom"] as? Number)?.toFloat() ?: 1.0f
                        val targetAspect = (options["targetAspectRatio"] as? Number)?.toFloat()
                        val quality = (options["quality"] as? Number)?.toInt() ?: 95

                        val saved = OffscreenExporter.renderAndSaveJpegWithUri(
                            context = context,
                            raw = decoded,
                            lut = lut,
                            params = finalParams,
                            lutLabel = lutLabel,
                            thumbnailOutFile = thumbFile,
                            thumbnailMaxEdge = thumbMaxEdge,
                            cropZoom = cropZoom,
                            targetAspectRatio = targetAspect,
                            quality = quality,
                            outFileOverride = outFileOverride
                        )
                        mapOf(
                            "displayPath" to saved.displayPath,
                            "contentUri" to saved.contentUri?.toString()
                        )
                    } finally {
                        decoded.release()
                    }
                }.onSuccess { result ->
                    promise.resolve(result)
                }.onFailure { err ->
                    promise.reject("EXPORT_ERROR", err.message ?: "Export failed", err)
                }
            }
        }

        AsyncFunction("renderThumbnail") { options: Map<String, Any?>, promise: Promise ->
            ioScope.launch {
                runCatching {
                    val requestedPath = (options["filePath"] as? String)?.takeIf { it.isNotBlank() }
                    val file = requestedPath?.let { NativeRawDecoder.resolveLocalFile(context, it) }
                        ?: activeEditorFile
                        ?: error("No source image specified for thumbnail")
                    val outFile = resolveWritableFileOrNull(options["outPath"] as? String)
                        ?: error("outPath is required for renderThumbnail")

                    val lutPathProvided = options.containsKey("lutAssetPath")
                    val lutPath = options["lutAssetPath"] as? String
                    val lut = when {
                        lutPathProvided && !lutPath.isNullOrBlank() -> loadLutCached(lutPath)
                        lutPathProvided -> null
                        else -> activeEditorLut
                    }

                    val halfSize = (options["halfSize"] as? Boolean) ?: true
                    val maxEdge = (options["maxEdge"] as? Number)?.toInt() ?: 540

                    val decoded = NativeRawDecoder.decodeFile(file, halfSize = halfSize)
                    try {
                        if (!decoded.isSuccess) {
                            error(decoded.error.ifEmpty { "Failed to decode source image for thumbnail" })
                        }

                        @Suppress("UNCHECKED_CAST")
                        val rawParamsMap = options["params"] as? Map<String, Any?>
                        val merged = if (rawParamsMap != null) {
                            FilmParams.fromMap(rawParamsMap, editorRenderer.params)
                        } else {
                            editorRenderer.params
                        }
                        val finalParams = merged.copy(
                            wbWhiteR = decoded.wbWhiteR,
                            wbWhiteG = decoded.wbWhiteG,
                            wbWhiteB = decoded.wbWhiteB,
                            wbAmbR = decoded.wbAmbR,
                            wbAmbG = decoded.wbAmbG,
                            wbAmbB = decoded.wbAmbB,
                            lutStrength = 1.0f,
                            lutExpectsSrgb = lut?.let { !it.isLinearInputDefault } ?: true,
                            showOriginal = false
                        )

                        OffscreenExporter.renderThumbnailToFile(
                            raw = decoded,
                            lut = lut,
                            params = finalParams,
                            outFile = outFile,
                            maxEdge = maxEdge,
                            releaseRawAfterUpload = true
                        )
                        Uri.fromFile(outFile).toString()
                    } finally {
                        decoded.release()
                    }
                }.onSuccess { thumbUri ->
                    promise.resolve(thumbUri)
                }.onFailure { err ->
                    promise.reject("THUMBNAIL_ERROR", err.message ?: "Thumbnail render failed", err)
                }
            }
        }

        // =====================================================================
        // Camera2 & Background Develop API
        // =====================================================================

        AsyncFunction("startCamera") { promise: Promise ->
            if (!hasCameraPermission()) {
                promise.reject("CAMERA_PERMISSION_DENIED", "Camera permission is required", null)
                return@AsyncFunction
            }
            cameraDesiredActive = true
            getDevelopQueue()
            appContext.mainQueue.launch {
                activeCameraView?.onResumeView()
            }
            ioScope.launch {
                runCatching {
                    val controller = getCameraController()
                    val lenses = controller.discoverLensesSnapshot()
                    if (controller.hardwareInfo.availableLenses.isEmpty() && lenses.isNotEmpty()) {
                        val initialLens = controller.hardwareInfo.activeLens
                            ?: lenses.firstOrNull { abs(it.displayZoom - 1.0f) < 0.05f }
                            ?: lenses.firstOrNull()
                        safeSendEvent(
                            "onLensesDiscovered",
                            controller.hardwareInfo.copy(
                                availableLenses = lenses,
                                activeLens = initialLens
                            ).toMap()
                        )
                    }
                    startCameraIfReady()
                    true
                }.onSuccess { started ->
                    promise.resolve(started)
                }.onFailure { err ->
                    promise.reject("CAMERA_START_ERROR", err.message ?: "Failed to start camera", err)
                }
            }
        }

        AsyncFunction("stopCamera") { promise: Promise ->
            cameraDesiredActive = false
            startedSurfaceTexture = null
            _cameraController?.stop()
            previewRenderer.resetRawLiveState()
            val pending = synchronized(capturePromiseLock) {
                pendingCapturePromise.also { pendingCapturePromise = null }
            }
            pending?.reject("CAPTURE_CANCELLED", "Camera stopped", null)
            appContext.mainQueue.launch {
                activeCameraView?.onPauseView()
                promise.resolve(null)
            }
        }

        AsyncFunction("selectLens") { lensId: String ->
            val controller = getCameraController()
            val lenses = controller.discoverLensesSnapshot()
            val lens = lenses.firstOrNull { it.id == lensId } ?: return@AsyncFunction false
            previewRenderer.zoomRatio = lens.hardwareZoomRatio
            controller.selectLens(lens)
            activeCameraView?.requestRender()
            true
        }

        Function("setAspectRatio") { ratio: String ->
            activeAspectRatio = CameraAspectRatio.fromAny(ratio)
        }

        Function("setFlashEnabled") { enabled: Boolean ->
            getCameraController().setFlashEnabled(enabled)
        }

        Function("setZoomRatio") { ratio: Double ->
            val r = ratio.toFloat()
            getCameraController().setZoomRatio(r)
            previewRenderer.zoomRatio = r
            activeCameraView?.requestRender()
        }

        Function("focusAt") { x: Double, y: Double ->
            val controller = getCameraController()
            val hwInfo = controller.hardwareInfo
            val nx = x.toFloat().coerceIn(0.05f, 0.95f)
            val ny = y.toFloat().coerceIn(0.05f, 0.95f)

            val orient = ((hwInfo.sensorOrientation % 360) + 360) % 360
            val isRotated = (orient == 90 || orient == 270)
            val uprightW = if (isRotated) hwInfo.previewSize.height.toFloat() else hwInfo.previewSize.width.toFloat()
            val uprightH = if (isRotated) hwInfo.previewSize.width.toFloat() else hwInfo.previewSize.height.toFloat()
            val uprightAspect = (uprightW / uprightH.coerceAtLeast(1f)).coerceAtLeast(0.1f)

            val camView = activeCameraView
            val targetRatio = if (camView != null && camView.width > 0 && camView.height > 0) {
                (camView.width.toFloat() / camView.height.toFloat()).coerceAtLeast(0.1f)
            } else {
                activeAspectRatio.ratioWidthOverHeight
            }
            val z = if (hwInfo.supportsRaw) controller.zoomRatio.coerceIn(1f, 4f) else 1f
            val cropX = (if (uprightAspect > targetRatio) targetRatio / uprightAspect else 1f) / z
            val cropY = (if (uprightAspect > targetRatio) 1f else uprightAspect / targetRatio) / z
            val sensorNx = ((nx - 0.5f) * cropX + 0.5f).coerceIn(0.05f, 0.95f)
            val sensorNy = ((ny - 0.5f) * cropY + 0.5f).coerceIn(0.05f, 0.95f)
            controller.focusAt(sensorNx, sensorNy)
        }

        Function("setProExposure") { settingsMap: Map<String, Any?> ->
            getCameraController().setProExposureSettings(ProExposureSettings.fromMap(settingsMap))
        }

        AsyncFunction("setCameraRecipe") { recipeMap: Map<String, Any?>, lutAssetPath: String?, promise: Promise ->
            ioScope.launch {
                runCatching {
                    val recipe = CameraRecipeConfig.fromMap(recipeMap)
                    val resolvedEntryPath = if (!lutAssetPath.isNullOrBlank()) {
                        lutAssetPath
                    } else {
                        ensureLutEntries().firstOrNull { it.stockId == recipe.filmStock }?.assetPath
                    }
                    val lut = loadLutCached(resolvedEntryPath, recipe.filmStock)

                    activeCameraRecipe = recipe
                    activeCameraLutPath = resolvedEntryPath

                    val baseParams = recipe.toFilmParams(previewRenderer.params)
                    val effectiveEv = if (recipe.includeExposure) recipe.exposureEv else 0.0f
                    previewRenderer.params = baseParams.copy(
                        exposureEv = effectiveEv,
                        lutStrength = 1.0f,
                        lutExpectsSrgb = lut?.let { !it.isLinearInputDefault } ?: true,
                        showOriginal = false
                    )
                    previewRenderer.setLut(lut)
                    activeCameraView?.requestRender()
                    true
                }.onSuccess { ok ->
                    promise.resolve(ok)
                }.onFailure { err ->
                    promise.reject("CAMERA_RECIPE_ERROR", err.message ?: "Failed to apply camera recipe", err)
                }
            }
        }

        Function("setCameraBypassFilter") { bypass: Boolean ->
            previewRenderer.bypassFilter = bypass
            activeCameraView?.requestRender()
        }

        AsyncFunction("capturePhoto") { promise: Promise ->
            val alreadyBusy = synchronized(capturePromiseLock) {
                if (pendingCapturePromise != null) {
                    true
                } else {
                    pendingCapturePromise = promise
                    false
                }
            }
            if (alreadyBusy) {
                promise.reject("CAPTURE_BUSY", "A photo capture is already in progress", null)
                return@AsyncFunction
            }

            val queue = getDevelopQueue()
            getCameraController().capturePhoto { payload ->
                queue.enqueue(
                    payload = payload,
                    recipe = activeCameraRecipe,
                    lutAssetPath = activeCameraLutPath,
                    aspectRatio = activeAspectRatio
                )
                val toResolve = synchronized(capturePromiseLock) {
                    pendingCapturePromise.also { pendingCapturePromise = null }
                }
                toResolve?.resolve(
                    mapOf(
                        "filePath" to Uri.fromFile(payload.tempFile).toString(),
                        "isRawDng" to payload.isRawDng,
                        "zoomRatio" to payload.zoomRatio.toDouble()
                    )
                )
            }
        }

        // =====================================================================
        // Native GL Views
        // =====================================================================

        View(Nc41EditorView::class) {
            Name("Nc41EditorView")

            Prop("paused") { view: Nc41EditorView, paused: Boolean? ->
                if (paused == true) view.onPauseView() else view.onResumeView()
            }

            OnViewDestroys { view ->
                detachEditorView(view)
                view.releaseView()
            }
        }

        View(Nc41CameraView::class) {
            Name("Nc41CameraView")

            Prop("paused") { view: Nc41CameraView, paused: Boolean? ->
                if (paused == true) view.onPauseView() else view.onResumeView()
            }

            Prop("bypassFilter") { _: Nc41CameraView, bypass: Boolean? ->
                if (bypass != null) {
                    previewRenderer.bypassFilter = bypass
                    activeCameraView?.requestRender()
                }
            }

            Prop("aspectRatio") { _: Nc41CameraView, ratio: String? ->
                if (!ratio.isNullOrBlank()) {
                    activeAspectRatio = CameraAspectRatio.fromAny(ratio)
                }
            }

            OnViewDestroys { view ->
                detachCameraView(view)
                view.releaseView()
            }
        }
    }
}
