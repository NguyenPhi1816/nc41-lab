package com.nc41lab.engine.lut

import android.content.Context
import java.io.BufferedReader
import java.io.InputStream
import java.io.InputStreamReader
import java.util.Locale

data class CubeLut(
    val name: String,
    val size: Int,
    val rgbaData: FloatArray,
    val domainMin: FloatArray = floatArrayOf(0f, 0f, 0f),
    val domainMax: FloatArray = floatArrayOf(1f, 1f, 1f),
    val isLinearInputDefault: Boolean = false
)

enum class FilmStockId(
    val displayName: String,
    val canisterTitle: String,
    val canisterCode: String,
    val sortOrder: Int
) {
    PROVIA("Provia", "PROVIA", "100F", 0),
    VELVIA("Velvia", "VELVIA", "RVP 50", 1),
    ASTIA("Astia", "ASTIA", "100F", 2),
    CLASSIC_CHROME("Classic Chrome", "CHROME", "CC 400", 3),
    CLASSIC_NEG("Classic Neg.", "C.NEG", "135-36", 4),
    NOSTALGIC_NEG("Nostalgic Neg.", "N.NEG", "160S", 5),
    REALA_ACE("Reala Ace", "REALA", "ACE", 6),
    ETERNA("Eterna", "ETERNA", "250D", 7),
    PRO_NEG_HI("Pro Neg. Hi", "PRO HI", "160H", 8),
    PRO_NEG_STD("Pro Neg. Std", "PRO STD", "160NS", 9),
    BLEACH_BYPASS("Bleach Bypass", "BLEACH", "ET-BB", 10);

    companion object {
        fun fromKey(raw: String?): FilmStockId {
            if (raw.isNullOrBlank()) return CLASSIC_NEG
            return entries.firstOrNull { it.name.equals(raw, ignoreCase = true) } ?: CLASSIC_NEG
        }
    }
}

data class LutEntry(
    val stockId: FilmStockId,
    val displayName: String,
    val assetPath: String
)

object CubeLutParser {

    private val WHITESPACE_REGEX = Regex("\\s+")

    /**
     * Scans assets/luts and returns ONLY clean, official Fujifilm sRGB Film Simulations
     * mapped to proper Fujifilm names (automatically excluding Starter, P3, and provia_ conversion LUTs).
     */
    fun listOfficialFujifilmLuts(context: Context): List<LutEntry> {
        val candidates = mutableListOf<String>()

        fun scanDir(dirPath: String) {
            val children = context.assets.list(dirPath) ?: return
            for (child in children) {
                val full = if (dirPath.isEmpty()) child else "$dirPath/$child"
                val sub = context.assets.list(full)
                if (!sub.isNullOrEmpty()) {
                    scanDir(full)
                } else if (child.lowercase(Locale.US).endsWith(".cube")) {
                    candidates.add(full)
                }
            }
        }
        scanDir("luts")

        // Filter out starter fallback, provia JPEG conversion LUTs, and DisplayP3 variants
        val cleanSrgbFiles = candidates.filter { path ->
            val name = path.substringAfterLast('/').lowercase(Locale.US)
            !name.contains("starter") &&
                !name.contains("provia_") &&
                !name.contains("displayp3") &&
                !name.contains("p3")
        }

        // Deduplicate by FilmStockId, preferring non-linear sRGB .cube files
        val mapped = LinkedHashMap<FilmStockId, LutEntry>()
        val sortedCandidates = cleanSrgbFiles.sortedBy { path ->
            val lower = path.lowercase(Locale.US)
            when {
                lower.contains("srgb") && !lower.contains("linear") -> 0
                !lower.contains("linear") -> 1
                else -> 2
            }
        }

        for (path in sortedCandidates) {
            val fileName = path.substringAfterLast('/')
            val stock = matchFilmStock(fileName) ?: continue
            if (!mapped.containsKey(stock)) {
                mapped[stock] = LutEntry(
                    stockId = stock,
                    displayName = stock.displayName,
                    assetPath = path
                )
            }
        }

        return mapped.values.sortedBy { it.stockId.sortOrder }
    }

    private fun matchFilmStock(fileName: String): FilmStockId? {
        val normalized = fileName
            .lowercase(Locale.US)
            .removeSuffix(".cube")
            .replace(Regex("[^a-z0-9]+"), " ")
            .trim()

        return when {
            normalized.contains("bleach") -> FilmStockId.BLEACH_BYPASS
            normalized.contains("classic neg") || normalized.contains("classicneg") -> FilmStockId.CLASSIC_NEG
            normalized.contains("nostalgic") -> FilmStockId.NOSTALGIC_NEG
            normalized.contains("classic chrome") || normalized.contains("classicchrome") -> FilmStockId.CLASSIC_CHROME
            normalized.contains("reala") -> FilmStockId.REALA_ACE
            normalized.contains("eterna") -> FilmStockId.ETERNA
            normalized.contains("pro neg hi") || normalized.contains("proneghi") -> FilmStockId.PRO_NEG_HI
            normalized.contains("pro neg std") || normalized.contains("pronegstd") -> FilmStockId.PRO_NEG_STD
            normalized.contains("velvia") -> FilmStockId.VELVIA
            normalized.contains("astia") -> FilmStockId.ASTIA
            normalized.contains("provia") -> FilmStockId.PROVIA
            else -> null
        }
    }

    fun loadFromAsset(context: Context, entry: LutEntry): CubeLut {
        return loadFromAssetPath(context, entry.assetPath, entry.displayName)
    }

    fun loadFromAssetPath(
        context: Context,
        assetPath: String,
        fallbackName: String = assetPath.substringAfterLast('/')
    ): CubeLut {
        val expectsLinear = assetPath.contains("linear", ignoreCase = true)
        context.assets.open(assetPath).use { stream ->
            return parse(stream, fallbackName, expectsLinear)
        }
    }

    fun parse(inputStream: InputStream, fallbackName: String, expectsLinear: Boolean = false): CubeLut {
        val reader = BufferedReader(InputStreamReader(inputStream))
        var title = fallbackName
        var size = 0
        var domainMin = floatArrayOf(0f, 0f, 0f)
        var domainMax = floatArrayOf(1f, 1f, 1f)
        var data: FloatArray? = null
        var writeIdx = 0

        reader.forEachLine { rawLine ->
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) return@forEachLine

            when {
                line.startsWith("TITLE", ignoreCase = true) -> {
                    val extracted = line.substringAfter("TITLE").trim().trim('"')
                    if (extracted.isNotEmpty()) title = extracted
                }
                line.startsWith("LUT_3D_SIZE", ignoreCase = true) -> {
                    size = line.split(WHITESPACE_REGEX).getOrNull(1)?.toIntOrNull() ?: 0
                    if (size > 1) {
                        data = FloatArray(size * size * size * 4)
                    }
                }
                line.startsWith("DOMAIN_MIN", ignoreCase = true) -> {
                    val parts = line.split(WHITESPACE_REGEX)
                    if (parts.size >= 4) {
                        domainMin = floatArrayOf(parts[1].toFloat(), parts[2].toFloat(), parts[3].toFloat())
                    }
                }
                line.startsWith("DOMAIN_MAX", ignoreCase = true) -> {
                    val parts = line.split(WHITESPACE_REGEX)
                    if (parts.size >= 4) {
                        domainMax = floatArrayOf(parts[1].toFloat(), parts[2].toFloat(), parts[3].toFloat())
                    }
                }
                line[0].isDigit() || line[0] == '-' || line[0] == '.' -> {
                    val arr = data ?: return@forEachLine
                    if (writeIdx + 3 < arr.size) {
                        val parts = line.split(WHITESPACE_REGEX)
                        if (parts.size >= 3) {
                            arr[writeIdx++] = parts[0].toFloat()
                            arr[writeIdx++] = parts[1].toFloat()
                            arr[writeIdx++] = parts[2].toFloat()
                            arr[writeIdx++] = 1.0f
                        }
                    }
                }
            }
        }

        val finalData = data ?: error("Invalid .cube file: missing LUT_3D_SIZE")
        require(size >= 2 && writeIdx == size * size * size * 4) {
            "Incomplete .cube LUT data (expected ${size * size * size} triples, got ${writeIdx / 4})"
        }

        return CubeLut(
            name = title,
            size = size,
            rgbaData = finalData,
            domainMin = domainMin,
            domainMax = domainMax,
            isLinearInputDefault = expectsLinear
        )
    }
}
