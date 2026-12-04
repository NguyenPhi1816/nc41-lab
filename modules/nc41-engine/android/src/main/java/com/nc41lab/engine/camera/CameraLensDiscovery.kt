package com.nc41lab.engine.camera

import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Build
import android.util.Log
import java.util.Locale
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Represents a selectable back-facing lens / focal step discovered dynamically from
 * Camera2 hardware capabilities (works across OPPO, Samsung, Xiaomi, Pixel, Vivo, etc.).
 */
data class CameraLensOption(
    val id: String,
    val cameraId: String,
    val displayZoom: Float,
    val hardwareZoomRatio: Float,
    val supportsRaw: Boolean,
    val useRawLivePipeline: Boolean,
    val focalLength35mm: Float,
    val isDigitalCrop: Boolean,
    val isHiddenProbed: Boolean = false
) {
    fun formatLabel(isSelected: Boolean): String {
        val num = if (abs(displayZoom - displayZoom.roundToInt()) < 0.05f) {
            displayZoom.roundToInt().toString()
        } else {
            String.format(Locale.US, "%.1f", displayZoom)
        }
        return if (isSelected) "${num}x" else num
    }

    fun toMap(): Map<String, Any> = mapOf(
        "id" to id,
        "cameraId" to cameraId,
        "displayZoom" to displayZoom.toDouble(),
        "hardwareZoomRatio" to hardwareZoomRatio.toDouble(),
        "supportsRaw" to supportsRaw,
        "useRawLivePipeline" to useRawLivePipeline,
        "focalLength35mm" to focalLength35mm.toDouble(),
        "isDigitalCrop" to isDigitalCrop,
        "isHiddenProbed" to isHiddenProbed
    )
}

object CameraLensDiscovery {
    private const val TAG = "LensDiscovery"
    private const val FULL_FRAME_DIAGONAL_MM = 43.266615f // sqrt(36^2 + 24^2)
    private const val MIN_USABLE_MP = 3_500_000L          // Filters 2MP macro / depth / bokeh lenses

    private data class BackCameraCandidate(
        val cameraId: String,
        val inCameraIdList: Boolean,
        val supportsRaw: Boolean,
        val isLogicalMultiCam: Boolean,
        val focalMm: Float,
        val eq35mm: Float,
        val maxPixels: Long,
        val minZoom: Float,
        val maxZoom: Float,
        val physicalIds: Set<String>
    )

    /**
     * Discovers all usable back-facing lenses on the current device and orders them
     * cleanly from widest to longest (e.g. 0.6 · 1x · 2 or 0.5 · 1x · 2 · 3 · 5).
     */
    fun discoverBackLenses(cameraManager: CameraManager): List<CameraLensOption> {
        val listedIds = runCatching { cameraManager.cameraIdList.toList() }.getOrDefault(emptyList())
        val listedSet = listedIds.toSet()
        Log.i(TAG, "cameraIdList=$listedIds (SDK=${Build.VERSION.SDK_INT})")

        // Probe additional numeric IDs (0..9) + physical IDs because some OEMs (OPPO/Xiaomi/Vivo)
        // omit auxiliary ultrawide/tele sensors from cameraIdList while still exposing them via getCameraCharacteristics
        val candidatesMap = LinkedHashMap<String, BackCameraCandidate>()

        fun inspectCameraId(id: String, inList: Boolean): BackCameraCandidate? {
            if (candidatesMap.containsKey(id)) return candidatesMap[id]
            val chars = runCatching { cameraManager.getCameraCharacteristics(id) }.getOrNull() ?: return null
            val facing = chars.get(CameraCharacteristics.LENS_FACING)
            if (facing != CameraCharacteristics.LENS_FACING_BACK) {
                if (inList) {
                    Log.i(TAG, "  id=$id skipped (facing=$facing)")
                }
                return null
            }

            val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: IntArray(0)
            val isBackwardCompat = caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE)
            val isMono = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MONOCHROME)

            val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
            val previewSizes = map?.getOutputSizes(SurfaceTexture::class.java)
            val rawSizes = map?.getOutputSizes(ImageFormat.RAW_SENSOR)
            val jpegSizes = map?.getOutputSizes(ImageFormat.JPEG)

            val supportsRaw = caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_RAW) &&
                !rawSizes.isNullOrEmpty()
            val maxRawPx = rawSizes?.maxOfOrNull { it.width.toLong() * it.height.toLong() } ?: 0L
            val maxJpegPx = jpegSizes?.maxOfOrNull { it.width.toLong() * it.height.toLong() } ?: 0L
            val maxPx = maxOf(maxRawPx, maxJpegPx)

            val isLogical = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                caps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)
            val physIds = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && isLogical) {
                runCatching { chars.physicalCameraIds }.getOrDefault(emptySet())
            } else {
                emptySet()
            }

            val focalList = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
            val focalMm = focalList?.firstOrNull() ?: 0f
            val sensorSize = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
            val eq35 = computeEquivalent35mm(chars)
            val (minZ, maxZ) = queryZoomRange(chars)

            Log.i(
                TAG,
                "  BACK id=$id [${if (inList) "listed" else "hidden"}] raw=$supportsRaw logical=$isLogical " +
                    "phys=$physIds focal=${focalList?.joinToString(",") ?: "?"}mm " +
                    "sensor=${sensorSize?.width}x${sensorSize?.height}mm eq35=${eq35.roundToInt()}mm " +
                    "zoom=${String.format(Locale.US, "%.2f..%.1f", minZ, maxZ)} " +
                    "maxMP=${String.format(Locale.US, "%.1f", maxPx / 1_000_000f)} mono=$isMono compat=$isBackwardCompat"
            )

            if (!isBackwardCompat || isMono || previewSizes.isNullOrEmpty() || maxPx == 0L) {
                return null
            }

            val cand = BackCameraCandidate(
                cameraId = id,
                inCameraIdList = inList,
                supportsRaw = supportsRaw,
                isLogicalMultiCam = isLogical,
                focalMm = focalMm,
                eq35mm = eq35,
                maxPixels = maxPx,
                minZoom = minZ,
                maxZoom = maxZ,
                physicalIds = physIds
            )
            candidatesMap[id] = cand
            return cand
        }

        // Pass 1: Inspect all official cameraIdList entries
        for (id in listedIds) {
            inspectCameraId(id, inList = true)
        }

        // Pass 2: Inspect any physicalCameraIds referenced by logical cameras
        val physToInspect = candidatesMap.values.flatMap { it.physicalIds }.toSet()
        for (pid in physToInspect) {
            if (!candidatesMap.containsKey(pid)) {
                inspectCameraId(pid, inList = pid in listedSet)
            }
        }

        // Pass 3: Probe hidden numeric IDs "2".."9" (safe read-only getCameraCharacteristics)
        for (probeIdx in 2..9) {
            val pid = probeIdx.toString()
            if (pid !in listedSet && !candidatesMap.containsKey(pid)) {
                inspectCameraId(pid, inList = false)
            }
        }

        val allBack = candidatesMap.values.toList()
        if (allBack.isEmpty()) {
            val fallbackId = listedIds.firstOrNull() ?: "0"
            return listOf(
                CameraLensOption(
                    id = "main_$fallbackId",
                    cameraId = fallbackId,
                    displayZoom = 1.0f,
                    hardwareZoomRatio = 1.0f,
                    supportsRaw = false,
                    useRawLivePipeline = false,
                    focalLength35mm = 26f,
                    isDigitalCrop = false
                )
            )
        }

        // Filter out <= 2MP macro / bokeh helper sensors ONLY if at least one full-res sensor exists
        val hasHighRes = allBack.any { it.maxPixels >= MIN_USABLE_MP }
        val usableBack = if (hasHighRes) {
            allBack.filter { it.maxPixels >= MIN_USABLE_MP }
        } else {
            allBack
        }

        // Select the primary 1x main camera (prefers listed + RAW + standard 20..34mm + id "0" + highest MP)
        val mainCam = usableBack.sortedWith(
            compareByDescending<BackCameraCandidate> { it.inCameraIdList }
                .thenByDescending { it.supportsRaw }
                .thenByDescending { it.eq35mm in 20f..34f }
                .thenByDescending { it.cameraId == "0" }
                .thenByDescending { it.maxPixels }
        ).first()

        val mainEq35 = mainCam.eq35mm.takeIf { it > 5f } ?: 26f
        val buckets = LinkedHashMap<Int, CameraLensOption>() // key = round(displayZoom * 10)

        fun putLens(option: CameraLensOption) {
            val key = (option.displayZoom * 10f).roundToInt()
            val existing = buckets[key]
            if (existing == null) {
                buckets[key] = option
                return
            }
            // Priority: optical > digital crop; officially listed > hidden probed; RAW > non-RAW; mainCam > other
            val preferNew = when {
                existing.isDigitalCrop && !option.isDigitalCrop -> true
                !existing.isDigitalCrop && option.isDigitalCrop -> false
                existing.isHiddenProbed && !option.isHiddenProbed -> true
                !existing.isHiddenProbed && option.isHiddenProbed -> false
                !existing.supportsRaw && option.supportsRaw -> true
                existing.supportsRaw && !option.supportsRaw -> false
                option.cameraId == mainCam.cameraId && existing.cameraId != mainCam.cameraId -> true
                else -> false
            }
            if (preferNew) {
                buckets[key] = option
            }
        }

        // Step A: Always add primary 1x lens
        putLens(
            CameraLensOption(
                id = "cam_${mainCam.cameraId}_1.0",
                cameraId = mainCam.cameraId,
                displayZoom = 1.0f,
                hardwareZoomRatio = 1.0f,
                supportsRaw = mainCam.supportsRaw,
                useRawLivePipeline = mainCam.supportsRaw,
                focalLength35mm = mainEq35,
                isDigitalCrop = false,
                isHiddenProbed = !mainCam.inCameraIdList
            )
        )

        // Step B: Inspect ALL listed back cameras for:
        //   (1) Logical multi-cam ultrawide zoom (minZoom < 0.85f on ANY listed back camera, not only mainCam!)
        //   (2) Standalone optical ultrawide / tele cameras (e.g. 0.5x, 0.6x, 2x, 3x, 5x)
        for (cam in usableBack) {
            // B1. Logical zoom < 1.0x (standard Android 11+ ultrawide switching via CONTROL_ZOOM_RATIO)
            if (cam.inCameraIdList && cam.minZoom < 0.85f) {
                val uwZoom = quantizeZoomStep(cam.minZoom).coerceIn(0.5f, 0.8f)
                putLens(
                    CameraLensOption(
                        id = "logical_${cam.cameraId}_$uwZoom",
                        cameraId = cam.cameraId,
                        displayZoom = uwZoom,
                        hardwareZoomRatio = cam.minZoom,
                        supportsRaw = false,
                        useRawLivePipeline = false,
                        focalLength35mm = mainEq35 * uwZoom,
                        isDigitalCrop = false,
                        isHiddenProbed = false
                    )
                )
            }

            // B2. Standalone physical camera (listed OR hidden-probed)
            if (cam.cameraId == mainCam.cameraId) continue
            // Skip logical multi-cams as standalone focal lenses (their sub-lenses are handled via zoom / physicalIds)
            if (cam.isLogicalMultiCam && cam.minZoom < 0.85f) continue

            val rawRatio = computeFocalRatio(cam, mainCam, mainEq35)
            val snapped = quantizeZoomStep(rawRatio)
            if (abs(snapped - 1.0f) < 0.05f) continue
            if (snapped < 0.45f || snapped > 10.0f) continue

            putLens(
                CameraLensOption(
                    id = "cam_${cam.cameraId}_$snapped",
                    cameraId = cam.cameraId,
                    displayZoom = snapped,
                    hardwareZoomRatio = 1.0f,
                    supportsRaw = cam.supportsRaw,
                    useRawLivePipeline = cam.supportsRaw,
                    focalLength35mm = cam.eq35mm,
                    isDigitalCrop = false,
                    isHiddenProbed = !cam.inCameraIdList
                )
            )
        }

        // Step C: Inspect physicalIds of ALL logical back cameras for BOTH ultrawide (< 0.85x) AND tele (>= 1.8x)
        for (logicalCam in usableBack) {
            if (!logicalCam.inCameraIdList || !logicalCam.isLogicalMultiCam || logicalCam.physicalIds.isEmpty()) continue
            for (physId in logicalCam.physicalIds) {
                val pChars = runCatching { cameraManager.getCameraCharacteristics(physId) }.getOrNull() ?: continue
                val pCaps = pChars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: IntArray(0)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
                    pCaps.contains(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MONOCHROME)
                ) {
                    continue
                }
                val pEq35 = computeEquivalent35mm(pChars)
                if (pEq35 <= 5f) continue
                val rawRatio = pEq35 / mainEq35
                val snapped = quantizeZoomStep(rawRatio)

                // Ultrawide physical sensor inside logical camera
                if (snapped in 0.45f..0.85f && logicalCam.minZoom <= snapped + 0.1f) {
                    val targetHwZoom = logicalCam.minZoom.coerceIn(0.45f, 0.85f)
                    putLens(
                        CameraLensOption(
                            id = "logical_${logicalCam.cameraId}_$snapped",
                            cameraId = logicalCam.cameraId,
                            displayZoom = snapped,
                            hardwareZoomRatio = targetHwZoom,
                            supportsRaw = false,
                            useRawLivePipeline = false,
                            focalLength35mm = pEq35,
                            isDigitalCrop = false,
                            isHiddenProbed = false
                        )
                    )
                }

                // Optical tele physical sensor inside logical camera (e.g. 2x, 3x, 5x)
                if (snapped >= 1.8f && snapped <= logicalCam.maxZoom && snapped <= 10.0f) {
                    putLens(
                        CameraLensOption(
                            id = "logical_${logicalCam.cameraId}_$snapped",
                            cameraId = logicalCam.cameraId,
                            displayZoom = snapped,
                            hardwareZoomRatio = snapped,
                            supportsRaw = false,
                            useRawLivePipeline = false,
                            focalLength35mm = pEq35,
                            isDigitalCrop = false,
                            isHiddenProbed = false
                        )
                    )
                }
            }
        }

        // Step D: Add clean 2x RAW sensor-crop on main 1x lens if no optical lens exists near 2x
        val hasNear2x = buckets.values.any { it.displayZoom in 1.7f..2.4f }
        if (!hasNear2x && mainCam.maxZoom >= 1.9f) {
            putLens(
                CameraLensOption(
                    id = "crop_${mainCam.cameraId}_2.0",
                    cameraId = mainCam.cameraId,
                    displayZoom = 2.0f,
                    hardwareZoomRatio = 2.0f,
                    supportsRaw = mainCam.supportsRaw,
                    useRawLivePipeline = mainCam.supportsRaw,
                    focalLength35mm = mainEq35 * 2f,
                    isDigitalCrop = true,
                    isHiddenProbed = false
                )
            )
        }

        val sorted = buckets.values.sortedBy { it.displayZoom }
        val finalLenses = if (sorted.size <= 5) {
            sorted
        } else {
            val picked = mutableListOf<CameraLensOption>()
            sorted.firstOrNull { it.displayZoom < 0.9f }?.let { picked += it }
            sorted.firstOrNull { abs(it.displayZoom - 1.0f) < 0.05f }?.let { picked += it }
            sorted.filter { it.displayZoom > 1.1f }.take(3).forEach { picked += it }
            picked.sortedBy { it.displayZoom }
        }

        Log.i(
            TAG,
            "Discovered ${finalLenses.size} back lenses: " +
                finalLenses.joinToString(" | ") {
                    "${it.formatLabel(true)}[cam=${it.cameraId}, hwZoom=${it.hardwareZoomRatio}, raw=${it.useRawLivePipeline}, crop=${it.isDigitalCrop}, hidden=${it.isHiddenProbed}, ${it.focalLength35mm.roundToInt()}mm]"
                }
        )
        return finalLenses
    }

    private fun computeFocalRatio(cam: BackCameraCandidate, mainCam: BackCameraCandidate, mainEq35: Float): Float {
        if (cam.eq35mm > 5f && mainEq35 > 5f) {
            return cam.eq35mm / mainEq35
        }
        if (cam.focalMm > 0.5f && mainCam.focalMm > 0.5f) {
            return cam.focalMm / mainCam.focalMm
        }
        return 1.0f
    }

    private fun computeEquivalent35mm(chars: CameraCharacteristics): Float {
        val focalLengths = chars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
        val sensorSize = chars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
        val focal = focalLengths?.firstOrNull() ?: return 26f
        if (sensorSize == null || sensorSize.width <= 0.1f || sensorSize.height <= 0.1f) return 26f
        val diag = hypot(sensorSize.width.toDouble(), sensorSize.height.toDouble()).toFloat()
        if (diag <= 0.1f) return 26f
        return (focal / diag) * FULL_FRAME_DIAGONAL_MM
    }

    private fun queryZoomRange(chars: CameraCharacteristics): Pair<Float, Float> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val range = chars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE)
            Pair(
                (range?.lower ?: 1.0f).coerceIn(0.4f, 1.0f),
                (range?.upper ?: 1.0f).coerceAtLeast(1.0f)
            )
        } else {
            val maxZ = (chars.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM) ?: 1.0f)
                .coerceAtLeast(1.0f)
            Pair(1.0f, maxZ)
        }
    }

    private fun quantizeZoomStep(ratio: Float): Float {
        return when {
            ratio < 0.85f -> ((ratio * 10f).roundToInt() / 10f).coerceIn(0.5f, 0.8f)
            ratio <= 1.25f -> 1.0f
            ratio < 2.4f -> ((ratio * 2f).roundToInt() / 2f).coerceIn(1.5f, 2.0f)
            else -> ratio.roundToInt().toFloat().coerceAtMost(10.0f)
        }
    }
}
