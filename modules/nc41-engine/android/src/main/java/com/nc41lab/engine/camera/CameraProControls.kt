package com.nc41lab.engine.camera

import android.util.Range
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.roundToInt

enum class ProControlTab(val shortLabel: String) {
    EV("EV"),
    ISO("ISO"),
    SS("SS"),
    APERTURE("F")
}

data class CameraExposureTelemetry(
    val iso: Int = 100,
    val shutterNs: Long = 16_666_667L, // 1/60s default
    val aperture: Float = 1.8f,
    val meteredEvDiff: Float = 0.0f,
    val isManualAe: Boolean = false
) {
    fun toMap(): Map<String, Any> = mapOf(
        "iso" to iso,
        "shutterNs" to shutterNs.toDouble(),
        "aperture" to aperture.toDouble(),
        "meteredEvDiff" to meteredEvDiff.toDouble(),
        "isManualAe" to isManualAe
    )
}

data class ProExposureSettings(
    val exposureEv: Float = 0.0f,
    val manualIso: Int? = null,
    val manualShutterNs: Long? = null,
    val manualAperture: Float? = null
) {
    val isAnyManualExposure: Boolean
        get() = manualIso != null || manualShutterNs != null

    val isFullManual: Boolean
        get() = manualIso != null && manualShutterNs != null

    val hasNonDefaultSetting: Boolean
        get() = abs(exposureEv) >= 0.05f || manualIso != null || manualShutterNs != null || manualAperture != null

    companion object {
        fun fromMap(map: Map<String, Any?>?): ProExposureSettings {
            if (map == null) return ProExposureSettings()
            return ProExposureSettings(
                exposureEv = (map["exposureEv"] as? Number)?.toFloat()?.coerceIn(-3.0f, 3.0f) ?: 0.0f,
                manualIso = (map["manualIso"] as? Number)?.toInt(),
                manualShutterNs = (map["manualShutterNs"] as? Number)?.toLong(),
                manualAperture = (map["manualAperture"] as? Number)?.toFloat()
            )
        }
    }
}

object CameraProStops {
    // Standard Fujifilm 1/3-stop ISO ladder
    private val STANDARD_ISOS = intArrayOf(
        50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640,
        800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400, 8000, 10000, 12800
    )

    // Standard camera shutter speeds in nanoseconds (fastest -> slowest, capped at 8s for handheld/tripod usability)
    private val STANDARD_SHUTTERS_NS = longArrayOf(
        125_000L,          // 1/8000
        156_250L,          // 1/6400
        250_000L,          // 1/4000
        312_500L,          // 1/3200
        500_000L,          // 1/2000
        625_000L,          // 1/1600
        1_000_000L,        // 1/1000
        1_250_000L,        // 1/800
        2_000_000L,        // 1/500
        2_500_000L,        // 1/400
        4_000_000L,        // 1/250
        5_000_000L,        // 1/200
        8_000_000L,        // 1/125
        10_000_000L,       // 1/100
        16_666_667L,       // 1/60
        20_000_000L,       // 1/50
        33_333_333L,       // 1/30
        40_000_000L,       // 1/25
        66_666_667L,       // 1/15
        100_000_000L,      // 1/10
        125_000_000L,      // 1/8
        250_000_000L,      // 1/4
        500_000_000L,      // 1/2
        1_000_000_000L,    // 1s
        2_000_000_000L,    // 2s
        4_000_000_000L,    // 4s
        8_000_000_000L     // 8s
    )

    fun buildIsoSteps(range: Range<Int>?): List<Int> {
        if (range == null || range.upper <= range.lower) {
            return listOf(100, 200, 400, 800, 1600, 3200)
        }
        val lo = range.lower.coerceAtLeast(25)
        val hi = range.upper.coerceAtMost(25600)
        val filtered = STANDARD_ISOS.filter { it in lo..hi }.toMutableList()
        if (filtered.isEmpty() || filtered.first() > lo + 25) {
            filtered.add(0, lo)
        }
        if (filtered.last() < hi - 200 && hi <= 12800) {
            filtered.add(hi)
        }
        return filtered.distinct().sorted()
    }

    fun buildShutterSteps(range: Range<Long>?): List<Long> {
        if (range == null || range.upper <= range.lower) {
            return listOf(
                250_000L, 500_000L, 1_000_000L, 2_000_000L, 4_000_000L,
                8_000_000L, 16_666_667L, 33_333_333L, 66_666_667L, 125_000_000L, 250_000_000L, 1_000_000_000L
            )
        }
        val lo = range.lower.coerceAtLeast(50_000L)
        val hi = range.upper.coerceAtMost(8_000_000_000L)
        val filtered = STANDARD_SHUTTERS_NS.filter { it in lo..hi }.toMutableList()
        if (filtered.isEmpty()) {
            filtered.add(lo)
            if (hi > lo) filtered.add(hi)
        }
        return filtered.distinct().sorted()
    }

    fun nearestIsoIndex(steps: List<Int>, targetIso: Int): Int {
        if (steps.isEmpty()) return 0
        val logT = ln(targetIso.coerceAtLeast(1).toDouble())
        var bestIdx = 0
        var bestDiff = Double.MAX_VALUE
        for (i in steps.indices) {
            val d = abs(ln(steps[i].coerceAtLeast(1).toDouble()) - logT)
            if (d < bestDiff) {
                bestDiff = d
                bestIdx = i
            }
        }
        return bestIdx
    }

    fun nearestShutterIndex(steps: List<Long>, targetNs: Long): Int {
        if (steps.isEmpty()) return 0
        val logT = ln(targetNs.coerceAtLeast(1L).toDouble())
        var bestIdx = 0
        var bestDiff = Double.MAX_VALUE
        for (i in steps.indices) {
            val d = abs(ln(steps[i].coerceAtLeast(1L).toDouble()) - logT)
            if (d < bestDiff) {
                bestDiff = d
                bestIdx = i
            }
        }
        return bestIdx
    }

    fun formatEv(ev: Float): String {
        val rounded = (ev * 10f).roundToInt() / 10f
        val clean = if (abs(rounded) < 0.05f) 0.0f else rounded
        return String.format(Locale.US, "%+.1f", clean)
    }

    fun formatShutter(ns: Long): String {
        if (ns <= 0L) return "AUTO"
        val sec = ns / 1_000_000_000.0
        return when {
            sec >= 0.95 -> {
                val r = sec.roundToInt()
                if (abs(sec - r) < 0.08) "${r}s" else String.format(Locale.US, "%.1fs", sec)
            }
            sec >= 0.35 -> String.format(Locale.US, "%.1fs", sec)
            else -> {
                val denom = (1.0 / sec).roundToInt().coerceAtLeast(2)
                "1/$denom"
            }
        }
    }

    fun formatAperture(fStop: Float): String {
        if (fStop <= 0.1f) return "f/--"
        return String.format(Locale.US, "f/%.1f", fStop)
    }
}
