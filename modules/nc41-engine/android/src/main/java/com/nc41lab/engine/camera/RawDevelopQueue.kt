package com.nc41lab.engine.camera

import android.content.Context
import android.net.Uri
import android.util.Log
import com.nc41lab.engine.gl.CameraRecipeConfig
import com.nc41lab.engine.gl.DynamicRangeMode
import com.nc41lab.engine.gl.FilmParams
import com.nc41lab.engine.gl.OffscreenExporter
import com.nc41lab.engine.lut.CubeLut
import com.nc41lab.engine.lut.CubeLutParser
import com.nc41lab.engine.lut.FilmStockId
import com.nc41lab.engine.lut.LutEntry
import com.nc41lab.engine.raw.NativeRawDecoder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

data class DevelopQueueState(
    val pendingCount: Int = 0,
    val progress: Float = 0f,
    val lastThumbPath: String? = null,
    val lastThumbVersion: Long = 0L,
    val lastSavedUri: Uri? = null,
    val lastSavedPath: String? = null,
    val lastPhotoId: String? = null,
    val lastError: String? = null
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "pendingCount" to pendingCount,
        "progress" to progress.toDouble(),
        "lastThumbPath" to lastThumbPath,
        "lastThumbVersion" to lastThumbVersion.toDouble(),
        "lastSavedUri" to lastSavedUri?.toString(),
        "lastSavedPath" to lastSavedPath,
        "lastPhotoId" to lastPhotoId,
        "lastError" to lastError
    )
}

private data class DevelopJob(
    val payload: CapturedSensorPayload,
    val recipe: CameraRecipeConfig,
    val lutAssetPath: String?,
    val aspectRatio: CameraAspectRatio
)

/**
 * Single-worker sequential background RAW -> Film Recipe -> Gallery JPEG pipeline.
 * Ensures only 1 full-res RAW is decoded at a time (zero OOM) and immediately deletes
 * the temporary .dng/.jpg sensor file once the finished JPEG is saved to Gallery.
 */
class RawDevelopQueue(
    private val context: Context,
    scope: CoroutineScope,
    private val onStateChanged: (DevelopQueueState) -> Unit = {},
    private val onPhotoDeveloped: (Map<String, Any?>) -> Unit = {}
) {
    companion object {
        private const val TAG = "RawDevelopQueue"
    }

    private val queue = Channel<DevelopJob>(Channel.UNLIMITED)
    private val lutCacheByPath = ConcurrentHashMap<String, CubeLut>()
    private val lutCacheByStock = ConcurrentHashMap<FilmStockId, CubeLut>()
    @Volatile private var cachedEntries: List<LutEntry> = emptyList()
    private val lastThumbFile = File(context.cacheDir, "camera_last_thumb.jpg")

    private val _state = MutableStateFlow(
        DevelopQueueState(
            lastThumbPath = if (lastThumbFile.exists()) Uri.fromFile(lastThumbFile).toString() else null,
            lastThumbVersion = if (lastThumbFile.exists()) lastThumbFile.lastModified() else 0L
        )
    )
    val state: StateFlow<DevelopQueueState> = _state.asStateFlow()

    init {
        scope.launch(Dispatchers.IO) {
            for (job in queue) {
                processJob(job)
            }
        }
    }

    fun updateFilmEntries(entries: List<LutEntry>) {
        if (entries.isNotEmpty()) {
            cachedEntries = entries
        }
    }

    fun enqueue(
        payload: CapturedSensorPayload,
        recipe: CameraRecipeConfig,
        lutAssetPath: String? = null,
        aspectRatio: CameraAspectRatio = CameraAspectRatio.RATIO_3_4
    ) {
        updateState { s ->
            s.copy(
                pendingCount = s.pendingCount + 1,
                progress = if (s.pendingCount == 0) 0.14f else s.progress,
                lastError = null
            )
        }
        queue.trySend(DevelopJob(payload, recipe, lutAssetPath, aspectRatio))
    }

    fun clearError() {
        updateState { it.copy(lastError = null) }
    }

    private inline fun updateState(transform: (DevelopQueueState) -> DevelopQueueState) {
        var nextState: DevelopQueueState? = null
        _state.update { cur ->
            transform(cur).also { nextState = it }
        }
        nextState?.let(onStateChanged)
    }

    private fun ensureEntries(): List<LutEntry> {
        val current = cachedEntries
        if (current.isNotEmpty()) return current
        val loaded = runCatching { CubeLutParser.listOfficialFujifilmLuts(context) }.getOrDefault(emptyList())
        if (loaded.isNotEmpty()) cachedEntries = loaded
        return loaded
    }

    private fun loadLutCached(stock: FilmStockId, explicitAssetPath: String?): CubeLut? {
        if (!explicitAssetPath.isNullOrBlank()) {
            lutCacheByPath[explicitAssetPath]?.let { return it }
            runCatching {
                CubeLutParser.loadFromAssetPath(context, explicitAssetPath, stock.displayName)
            }.getOrNull()?.let { lut ->
                lutCacheByPath[explicitAssetPath] = lut
                lutCacheByStock[stock] = lut
                return lut
            }
        }
        lutCacheByStock[stock]?.let { return it }
        val entry = ensureEntries().firstOrNull { it.stockId == stock } ?: return null
        return runCatching {
            CubeLutParser.loadFromAsset(context, entry).also { lut ->
                lutCacheByStock[stock] = lut
                lutCacheByPath[entry.assetPath] = lut
            }
        }.getOrNull()
    }

    private fun copyToRecentRaw(src: File, photoId: String, ext: String): File {
        val rawsDir = File(context.filesDir, "recent_raws").apply { if (!exists()) mkdirs() }
        val dst = File(rawsDir, "$photoId.$ext")
        FileInputStream(src).use { input ->
            FileOutputStream(dst).use { output ->
                input.copyTo(output, bufferSize = 64 * 1024)
            }
        }
        return dst
    }

    private fun thumbnailFileFor(photoId: String): File {
        val thumbsDir = File(context.filesDir, "recent_thumbs").apply { if (!exists()) mkdirs() }
        return File(thumbsDir, "$photoId.jpg")
    }

    private fun processJob(job: DevelopJob) {
        val tempFile = job.payload.tempFile
        try {
            updateState { it.copy(progress = 0.28f) }

            val lut = loadLutCached(job.recipe.filmStock, job.lutAssetPath)
            val decoded = NativeRawDecoder.decodeFile(tempFile, halfSize = false)
            try {
                if (!decoded.isSuccess) {
                    error(decoded.error.ifEmpty { "Failed to decode captured RAW" })
                }

                updateState { it.copy(progress = 0.62f) }

                // Phone sensors do not hardware-underexpose for Fuji DR200/DR400 like X-T20 RAFs,
                // so compensate FilmShaders' drBoost (1.45x / 2.05x) to keep highlight rolloff without overexposing.
                val drCompEv = when (job.recipe.dynamicRange) {
                    DynamicRangeMode.DR100 -> 0.0f
                    DynamicRangeMode.DR200 -> -0.54f
                    DynamicRangeMode.DR400 -> -1.04f
                }
                val hasLut = lut != null
                // Compensate FilmShaders' +1.0 EV RAW lift & abpy LUT's ~+1.0 EV built-in film lift:
                // - Phone DNG (linear sensor data): ~-0.65 EV base + DR comp
                // - Fallback JPEG (already bright sRGB): -1.0 EV shader lift + (-1.0 EV if LUT applied) + DR comp
                val baseExposureEv = if (job.payload.isRawDng) {
                    -0.65f + drCompEv
                } else {
                    (if (hasLut) -2.0f else -1.0f) + drCompEv
                }
                val recipeEvOffset = if (job.recipe.includeExposure) job.recipe.exposureEv else 0.0f

                val baseParams = FilmParams(
                    exposureEv = baseExposureEv,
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

                val finalParams = job.recipe.toFilmParams(baseParams).copy(
                    exposureEv = (baseExposureEv + recipeEvOffset).coerceIn(-3.0f, 3.0f)
                )

                updateState { it.copy(progress = 0.85f) }

                val exifSummary = decoded.formattedExif()
                val mp = ((decoded.width.toLong() * decoded.height.toLong()) / 1_000_000.0)
                    .roundToInt()
                    .coerceAtLeast(1)
                val mpText = "${mp}MP"

                val photoId = UUID.randomUUID().toString()
                val rawExt = if (job.payload.isRawDng) "dng" else "jpg"
                val persistedRawFile = copyToRecentRaw(tempFile, photoId, rawExt)
                val photoThumbFile = thumbnailFileFor(photoId)

                val label = "${job.recipe.name}_${job.recipe.filmStock.displayName}"
                val saved = OffscreenExporter.renderAndSaveJpegWithUri(
                    context = context,
                    raw = decoded,
                    lut = lut,
                    params = finalParams,
                    lutLabel = label,
                    thumbnailOutFile = photoThumbFile,
                    thumbnailMaxEdge = 540,
                    cropZoom = if (job.payload.isRawDng) job.payload.zoomRatio else 1.0f,
                    targetAspectRatio = job.aspectRatio.ratioWidthOverHeight
                )

                if (photoThumbFile.exists()) {
                    runCatching { photoThumbFile.copyTo(lastThumbFile, overwrite = true) }
                }

                val now = System.currentTimeMillis()
                val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date(now))
                val entryMap: Map<String, Any?> = mapOf(
                    "id" to photoId,
                    "rawFilePath" to Uri.fromFile(persistedRawFile).toString(),
                    "thumbnailPath" to Uri.fromFile(photoThumbFile).toString(),
                    "displayName" to "CAM_${stamp}.${rawExt.uppercase(Locale.US)}",
                    "exifSummary" to exifSummary,
                    "megapixelsText" to mpText,
                    "filmStock" to job.recipe.filmStock.name,
                    "params" to finalParams.copy(showOriginal = false).toMap(),
                    "activeRecipeId" to job.recipe.id,
                    "source" to "CAMERA",
                    "exportedUri" to saved.contentUri?.toString(),
                    "createdAt" to now.toDouble(),
                    "updatedAt" to now.toDouble()
                )
                onPhotoDeveloped(entryMap)

                Log.i(TAG, "Developed & persisted Mode B photo: ${saved.displayPath}")

                val thumbUri = if (lastThumbFile.exists()) Uri.fromFile(lastThumbFile).toString() else null
                updateState { s ->
                    val remaining = (s.pendingCount - 1).coerceAtLeast(0)
                    s.copy(
                        pendingCount = remaining,
                        progress = if (remaining > 0) 0.14f else 1.0f,
                        lastThumbPath = thumbUri,
                        lastThumbVersion = System.currentTimeMillis(),
                        lastSavedUri = saved.contentUri,
                        lastSavedPath = saved.displayPath,
                        lastPhotoId = photoId,
                        lastError = null
                    )
                }
            } finally {
                decoded.release()
            }
        } catch (e: Exception) {
            Log.e(TAG, "Background develop failed", e)
            updateState { s ->
                val remaining = (s.pendingCount - 1).coerceAtLeast(0)
                s.copy(
                    pendingCount = remaining,
                    progress = if (remaining > 0) 0.14f else 0f,
                    lastError = e.message ?: "Develop failed"
                )
            }
        } finally {
            // Strictly delete temporary sensor RAW / JPEG immediately after developing
            runCatching { if (tempFile.exists()) tempFile.delete() }
        }
    }
}
