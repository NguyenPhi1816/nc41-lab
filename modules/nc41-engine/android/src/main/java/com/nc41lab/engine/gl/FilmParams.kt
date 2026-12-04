package com.nc41lab.engine.gl

import com.nc41lab.engine.lut.FilmStockId
import java.util.UUID

enum class DynamicRangeMode(val label: String, val code: Int) {
    DR100("DR100", 0),
    DR200("DR200", 1),
    DR400("DR400", 2);

    companion object {
        fun fromAny(value: Any?, fallback: DynamicRangeMode = DR100): DynamicRangeMode = when (value) {
            is Number -> entries.firstOrNull { it.code == value.toInt() } ?: fallback
            is String -> entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) || it.label.equals(value, ignoreCase = true)
            } ?: fallback
            else -> fallback
        }
    }
}

enum class EffectStrength(val label: String, val code: Int) {
    OFF("Off", 0),
    WEAK("Weak", 1),
    STRONG("Strong", 2);

    companion object {
        fun fromAny(value: Any?, fallback: EffectStrength = OFF): EffectStrength = when (value) {
            is Number -> entries.firstOrNull { it.code == value.toInt() } ?: fallback
            is String -> entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) || it.label.equals(value, ignoreCase = true)
            } ?: fallback
            else -> fallback
        }
    }
}

enum class GrainMode(val label: String, val code: Int) {
    OFF("Off", 0),
    WEAK("Weak", 1),
    STRONG("Strong", 2);

    companion object {
        fun fromAny(value: Any?, fallback: GrainMode = OFF): GrainMode = when (value) {
            is Number -> entries.firstOrNull { it.code == value.toInt() } ?: fallback
            is String -> entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) || it.label.equals(value, ignoreCase = true)
            } ?: fallback
            else -> fallback
        }
    }
}

enum class GrainSizeMode(val label: String, val code: Int) {
    SMALL("Small", 0),
    LARGE("Large", 1);

    companion object {
        fun fromAny(value: Any?, fallback: GrainSizeMode = SMALL): GrainSizeMode = when (value) {
            is Number -> entries.firstOrNull { it.code == value.toInt() } ?: fallback
            is String -> entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) || it.label.equals(value, ignoreCase = true)
            } ?: fallback
            else -> fallback
        }
    }
}

enum class WhiteBalanceMode(val shortLabel: String, val fullLabel: String, val code: Int) {
    AUTO("Auto", "Auto", 0),
    WHITE_PRIORITY("White", "White Priority", 1),
    AMBIANCE_PRIORITY("Amb.", "Ambiance Priority", 2),
    KELVIN("Kelvin", "Kelvin", 3);

    companion object {
        fun fromAny(value: Any?, fallback: WhiteBalanceMode = AUTO): WhiteBalanceMode = when (value) {
            is Number -> entries.firstOrNull { it.code == value.toInt() } ?: fallback
            is String -> entries.firstOrNull {
                it.name.equals(value, ignoreCase = true) ||
                    it.shortLabel.equals(value, ignoreCase = true) ||
                    it.fullLabel.equals(value, ignoreCase = true)
            } ?: fallback
            else -> fallback
        }
    }
}

data class FilmParams(
    val exposureEv: Float = 0.0f,                       // -3.0 .. +3.0 EV (1/3 EV detents)
    val dynamicRange: DynamicRangeMode = DynamicRangeMode.DR100,
    val highlightTone: Float = 0.0f,                    // -2.0 .. +4.0 (0.5 step, Fuji polarity)
    val shadowTone: Float = 0.0f,                       // -2.0 .. +4.0 (0.5 step, Fuji polarity)
    val color: Float = 0.0f,                            // -4 .. +4 (Vibrance / Fuji Color)
    val colorChromeEffect: EffectStrength = EffectStrength.OFF,
    val colorChromeBlue: EffectStrength = EffectStrength.OFF,
    val wbMode: WhiteBalanceMode = WhiteBalanceMode.AUTO,
    val wbKelvin: Int = 5500,                           // 2500K .. 10000K (100K step)
    val wbShiftRed: Int = 0,                            // -9 .. +9
    val wbShiftBlue: Int = 0,                           // -9 .. +9
    val wbWhiteR: Float = 1.0f,                         // Per-image physical White Priority RGB gain
    val wbWhiteG: Float = 1.0f,
    val wbWhiteB: Float = 1.0f,
    val wbAmbR: Float = 1.0f,                           // Per-image physical Ambiance Priority RGB gain
    val wbAmbG: Float = 1.0f,
    val wbAmbB: Float = 1.0f,
    val clarity: Float = 0.0f,                          // -5 .. +5
    val sharpness: Float = 0.0f,                        // -4 .. +4
    val noiseReduction: Float = 0.0f,                   // -4 .. +4
    val grain: GrainMode = GrainMode.OFF,
    val grainSize: GrainSizeMode = GrainSizeMode.SMALL,
    val lutStrength: Float = 1.0f,                      // Fixed 1.0 for official Fujifilm LUTs
    val lutExpectsSrgb: Boolean = true,
    val showOriginal: Boolean = false
) {
    fun toMap(): Map<String, Any> = mapOf(
        "exposureEv" to exposureEv.toDouble(),
        "dynamicRange" to dynamicRange.name,
        "highlightTone" to highlightTone.toDouble(),
        "shadowTone" to shadowTone.toDouble(),
        "color" to color.toDouble(),
        "colorChromeEffect" to colorChromeEffect.name,
        "colorChromeBlue" to colorChromeBlue.name,
        "wbMode" to wbMode.name,
        "wbKelvin" to wbKelvin,
        "wbShiftRed" to wbShiftRed,
        "wbShiftBlue" to wbShiftBlue,
        "wbWhiteR" to wbWhiteR.toDouble(),
        "wbWhiteG" to wbWhiteG.toDouble(),
        "wbWhiteB" to wbWhiteB.toDouble(),
        "wbAmbR" to wbAmbR.toDouble(),
        "wbAmbG" to wbAmbG.toDouble(),
        "wbAmbB" to wbAmbB.toDouble(),
        "clarity" to clarity.toDouble(),
        "sharpness" to sharpness.toDouble(),
        "noiseReduction" to noiseReduction.toDouble(),
        "grain" to grain.name,
        "grainSize" to grainSize.name,
        "lutStrength" to lutStrength.toDouble(),
        "lutExpectsSrgb" to lutExpectsSrgb,
        "showOriginal" to showOriginal
    )

    companion object {
        fun fromMap(map: Map<String, Any?>, base: FilmParams = FilmParams()): FilmParams {
            fun f(key: String, def: Float): Float = (map[key] as? Number)?.toFloat() ?: def
            fun i(key: String, def: Int): Int = (map[key] as? Number)?.toInt() ?: def
            fun b(key: String, def: Boolean): Boolean = (map[key] as? Boolean) ?: def

            return base.copy(
                exposureEv = f("exposureEv", base.exposureEv),
                dynamicRange = DynamicRangeMode.fromAny(map["dynamicRange"], base.dynamicRange),
                highlightTone = f("highlightTone", base.highlightTone),
                shadowTone = f("shadowTone", base.shadowTone),
                color = f("color", base.color),
                colorChromeEffect = EffectStrength.fromAny(map["colorChromeEffect"], base.colorChromeEffect),
                colorChromeBlue = EffectStrength.fromAny(map["colorChromeBlue"], base.colorChromeBlue),
                wbMode = WhiteBalanceMode.fromAny(map["wbMode"], base.wbMode),
                wbKelvin = i("wbKelvin", base.wbKelvin),
                wbShiftRed = i("wbShiftRed", base.wbShiftRed),
                wbShiftBlue = i("wbShiftBlue", base.wbShiftBlue),
                wbWhiteR = f("wbWhiteR", base.wbWhiteR),
                wbWhiteG = f("wbWhiteG", base.wbWhiteG),
                wbWhiteB = f("wbWhiteB", base.wbWhiteB),
                wbAmbR = f("wbAmbR", base.wbAmbR),
                wbAmbG = f("wbAmbG", base.wbAmbG),
                wbAmbB = f("wbAmbB", base.wbAmbB),
                clarity = f("clarity", base.clarity),
                sharpness = f("sharpness", base.sharpness),
                noiseReduction = f("noiseReduction", base.noiseReduction),
                grain = GrainMode.fromAny(map["grain"], base.grain),
                grainSize = GrainSizeMode.fromAny(map["grainSize"], base.grainSize),
                lutStrength = f("lutStrength", base.lutStrength),
                lutExpectsSrgb = b("lutExpectsSrgb", base.lutExpectsSrgb),
                showOriginal = b("showOriginal", base.showOriginal)
            )
        }
    }
}

/**
 * Lightweight native representation of CustomRecipe passed from JS to Camera/DevelopQueue.
 */
data class CameraRecipeConfig(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "Classic Neg.",
    val filmStock: FilmStockId = FilmStockId.CLASSIC_NEG,
    val includeExposure: Boolean = false,
    val exposureEv: Float = 0.0f,
    val dynamicRange: DynamicRangeMode = DynamicRangeMode.DR100,
    val highlightTone: Float = 0.0f,
    val shadowTone: Float = 0.0f,
    val color: Float = 0.0f,
    val colorChromeEffect: EffectStrength = EffectStrength.OFF,
    val colorChromeBlue: EffectStrength = EffectStrength.OFF,
    val wbMode: WhiteBalanceMode = WhiteBalanceMode.AUTO,
    val wbKelvin: Int = 5500,
    val wbShiftRed: Int = 0,
    val wbShiftBlue: Int = 0,
    val clarity: Float = 0.0f,
    val sharpness: Float = 0.0f,
    val noiseReduction: Float = 0.0f,
    val grain: GrainMode = GrainMode.OFF,
    val grainSize: GrainSizeMode = GrainSizeMode.SMALL
) {
    fun toFilmParams(current: FilmParams): FilmParams = current.copy(
        exposureEv = if (includeExposure) exposureEv else current.exposureEv,
        dynamicRange = dynamicRange,
        highlightTone = highlightTone,
        shadowTone = shadowTone,
        color = color,
        colorChromeEffect = colorChromeEffect,
        colorChromeBlue = colorChromeBlue,
        wbMode = wbMode,
        wbKelvin = wbKelvin,
        wbShiftRed = wbShiftRed,
        wbShiftBlue = wbShiftBlue,
        clarity = clarity,
        sharpness = sharpness,
        noiseReduction = noiseReduction,
        grain = grain,
        grainSize = grainSize,
        showOriginal = false
    )

    companion object {
        fun fromMap(map: Map<String, Any?>): CameraRecipeConfig {
            fun f(key: String, def: Float): Float = (map[key] as? Number)?.toFloat() ?: def
            fun i(key: String, def: Int): Int = (map[key] as? Number)?.toInt() ?: def
            fun b(key: String, def: Boolean): Boolean = (map[key] as? Boolean) ?: def
            fun s(key: String, def: String): String = (map[key] as? String)?.takeIf { it.isNotBlank() } ?: def

            return CameraRecipeConfig(
                id = s("id", UUID.randomUUID().toString()),
                name = s("name", "Classic Neg."),
                filmStock = FilmStockId.fromKey(map["filmStock"] as? String),
                includeExposure = b("includeExposure", false),
                exposureEv = f("exposureEv", 0.0f),
                dynamicRange = DynamicRangeMode.fromAny(map["dynamicRange"], DynamicRangeMode.DR100),
                highlightTone = f("highlightTone", 0.0f),
                shadowTone = f("shadowTone", 0.0f),
                color = f("color", 0.0f),
                colorChromeEffect = EffectStrength.fromAny(map["colorChromeEffect"], EffectStrength.OFF),
                colorChromeBlue = EffectStrength.fromAny(map["colorChromeBlue"], EffectStrength.OFF),
                wbMode = WhiteBalanceMode.fromAny(map["wbMode"], WhiteBalanceMode.AUTO),
                wbKelvin = i("wbKelvin", 5500),
                wbShiftRed = i("wbShiftRed", 0),
                wbShiftBlue = i("wbShiftBlue", 0),
                clarity = f("clarity", 0.0f),
                sharpness = f("sharpness", 0.0f),
                noiseReduction = f("noiseReduction", 0.0f),
                grain = GrainMode.fromAny(map["grain"], GrainMode.OFF),
                grainSize = GrainSizeMode.fromAny(map["grainSize"], GrainSizeMode.SMALL)
            )
        }
    }
}
