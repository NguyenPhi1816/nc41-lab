package com.nc41lab.engine.camera

import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.camera2.params.ColorSpaceTransform
import android.util.Rational
import kotlin.math.abs
import kotlin.math.ln

/**
 * Standard DNG 1.4 / Camera2 color science helper (zero OEM hard-coding).
 * Computes exact per-frame BlackLevel, WhiteLevel, LibRaw-equivalent normalized
 * White Balance multipliers (cam_mul / dmax), and dual-illuminant interpolated
 * Camera->Linear sRGB 3x3 matrix directly from Android Camera2 metadata.
 */
class RawColorPipeline(chars: CameraCharacteristics) {

    val cfaPattern: Int = chars.get(CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT)
        ?: CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_RGGB

    val staticBlackLevel: FloatArray = FloatArray(4).also { arr ->
        val pattern = chars.get(CameraCharacteristics.SENSOR_BLACK_LEVEL_PATTERN)
        if (pattern != null) {
            arr[0] = pattern.getOffsetForIndex(0, 0).toFloat()
            arr[1] = pattern.getOffsetForIndex(1, 0).toFloat()
            arr[2] = pattern.getOffsetForIndex(0, 1).toFloat()
            arr[3] = pattern.getOffsetForIndex(1, 1).toFloat()
        }
    }

    val staticWhiteLevel: Float = (chars.get(CameraCharacteristics.SENSOR_INFO_WHITE_LEVEL) ?: 1023)
        .toFloat()
        .coerceAtLeast(255f)

    private val cm1: FloatArray? = chars.get(CameraCharacteristics.SENSOR_COLOR_TRANSFORM1)?.toMatrix3x3()
    private val cm2: FloatArray? = chars.get(CameraCharacteristics.SENSOR_COLOR_TRANSFORM2)?.toMatrix3x3()
    private val cal1: FloatArray = chars.get(CameraCharacteristics.SENSOR_CALIBRATION_TRANSFORM1)?.toMatrix3x3() ?: IDENTITY_3X3
    private val cal2: FloatArray = chars.get(CameraCharacteristics.SENSOR_CALIBRATION_TRANSFORM2)?.toMatrix3x3() ?: IDENTITY_3X3
    private val fm1: FloatArray? = chars.get(CameraCharacteristics.SENSOR_FORWARD_MATRIX1)?.toMatrix3x3()
    private val fm2: FloatArray? = chars.get(CameraCharacteristics.SENSOR_FORWARD_MATRIX2)?.toMatrix3x3()

    private val illum1: Int = chars.get(CameraCharacteristics.SENSOR_REFERENCE_ILLUMINANT1)
        ?: CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_STANDARD_A
    private val illum2: Int = chars.get(CameraCharacteristics.SENSOR_REFERENCE_ILLUMINANT2)?.toInt()
        ?: CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_D65

    // Precomputed reference R/B neutral ratios under Illuminant 1 and Illuminant 2 for smooth CCT interpolation
    private val refLogRb1: Float
    private val refLogRb2: Float
    private val hasDualIlluminant: Boolean

    init {
        val xyzToCam1 = cm1?.let { mul3x3(cal1, it) }
        val xyzToCam2 = cm2?.let { mul3x3(cal2, it) }
        if (xyzToCam1 != null && xyzToCam2 != null) {
            val w1 = illuminantWhiteXyz(illum1)
            val w2 = illuminantWhiteXyz(illum2)
            val n1 = mul3x3Vec(xyzToCam1, w1)
            val n2 = mul3x3Vec(xyzToCam2, w2)
            val rb1 = (n1[0] / n1[2].coerceAtLeast(1e-4f)).coerceAtLeast(1e-4f)
            val rb2 = (n2[0] / n2[2].coerceAtLeast(1e-4f)).coerceAtLeast(1e-4f)
            refLogRb1 = ln(rb1.toDouble()).toFloat()
            refLogRb2 = ln(rb2.toDouble()).toFloat()
            hasDualIlluminant = abs(refLogRb2 - refLogRb1) > 0.02f
        } else {
            refLogRb1 = 0f
            refLogRb2 = 0f
            hasDualIlluminant = false
        }
    }

    fun extractBlackLevels(result: TotalCaptureResult?, outBlack: FloatArray) {
        val dyn = result?.get(CaptureResult.SENSOR_DYNAMIC_BLACK_LEVEL)
        if (dyn != null && dyn.size >= 4) {
            outBlack[0] = dyn[0]
            outBlack[1] = dyn[1]
            outBlack[2] = dyn[2]
            outBlack[3] = dyn[3]
        } else {
            outBlack[0] = staticBlackLevel[0]
            outBlack[1] = staticBlackLevel[1]
            outBlack[2] = staticBlackLevel[2]
            outBlack[3] = staticBlackLevel[3]
        }
    }

    fun extractWhiteLevel(result: TotalCaptureResult?): Float {
        val dyn = result?.get(CaptureResult.SENSOR_DYNAMIC_WHITE_LEVEL)
        return if (dyn != null && dyn > 0) dyn.toFloat() else staticWhiteLevel
    }

    /**
     * Computes:
     * - outWbMul[3]: LibRaw-identical normalized white balance multipliers (cam_mul / max(cam_mul))
     * - outCamToSrgb[9]: Interpolated 3x3 Camera_WB -> Linear sRGB matrix (row-normalized to preserve neutral white)
     */
    fun computeFrameColor(
        result: TotalCaptureResult?,
        outWbMul: FloatArray,
        outCamToSrgb: FloatArray
    ) {
        // 1. Read per-frame neutral color point (AsShotNeutral) or fallback to RggbChannelVector
        var nR = 0.55f
        var nG = 1.0f
        var nB = 0.65f
        val neutral: Array<Rational>? = result?.get(CaptureResult.SENSOR_NEUTRAL_COLOR_POINT)
        if (neutral != null && neutral.size >= 3) {
            val r = neutral[0].toFloat()
            val g = neutral[1].toFloat()
            val b = neutral[2].toFloat()
            if (r > 1e-4f && g > 1e-4f && b > 1e-4f) {
                nR = r
                nG = g
                nB = b
            }
        } else {
            val gains = result?.get(CaptureResult.COLOR_CORRECTION_GAINS)
            if (gains != null && gains.red > 1e-4f && gains.blue > 1e-4f) {
                val gAvg = 0.5f * (gains.greenEven + gains.greenOdd).coerceAtLeast(1e-4f)
                nR = gAvg / gains.red
                nG = 1.0f
                nB = gAvg / gains.blue
            }
        }

        // Exact LibRaw::scale_colors() normalization (highlight=2 -> divide by dmax so max(wbMul) == 1.0)
        val rawMulR = 1.0f / nR
        val rawMulG = 1.0f / nG
        val rawMulB = 1.0f / nB
        val dmax = maxOf(rawMulR, rawMulG, rawMulB).coerceAtLeast(1e-4f)
        outWbMul[0] = rawMulR / dmax
        outWbMul[1] = rawMulG / dmax
        outWbMul[2] = rawMulB / dmax

        // 2. Dual-illuminant interpolation weight alpha in [0, 1]
        val alpha = if (hasDualIlluminant) {
            val curLogRb = ln((nR / nB.coerceAtLeast(1e-4f)).coerceAtLeast(1e-4f).toDouble()).toFloat()
            ((curLogRb - refLogRb1) / (refLogRb2 - refLogRb1)).coerceIn(0f, 1f)
        } else {
            1.0f
        }

        // 3. Build Camera_WB -> Linear sRGB matrix (prefer ForwardMatrix if present, else ColorTransform)
        val matrix = when {
            fm1 != null && fm2 != null -> {
                val fm = lerp3x3(fm1, fm2, alpha)
                rowNormalizeToWhite(mul3x3(XYZ_D50_TO_SRGB, fm))
            }
            fm2 != null -> rowNormalizeToWhite(mul3x3(XYZ_D50_TO_SRGB, fm2))
            fm1 != null -> rowNormalizeToWhite(mul3x3(XYZ_D50_TO_SRGB, fm1))
            cm1 != null && cm2 != null -> {
                val cm = lerp3x3(cm1, cm2, alpha)
                val cal = lerp3x3(cal1, cal2, alpha)
                buildCamToSrgbFromColorMatrix(mul3x3(cal, cm))
            }
            cm2 != null -> buildCamToSrgbFromColorMatrix(mul3x3(cal2, cm2))
            cm1 != null -> buildCamToSrgbFromColorMatrix(mul3x3(cal1, cm1))
            else -> IDENTITY_3X3
        }

        System.arraycopy(matrix, 0, outCamToSrgb, 0, 9)
    }

    private fun buildCamToSrgbFromColorMatrix(xyzToCam: FloatArray): FloatArray {
        // Identical to LibRaw::cam_xyz_coeff():
        // sRGB_to_Cam = XYZ_to_Cam * sRGB_to_XYZ_D50 -> normalize rows to sum=1 -> invert
        val srgbToCam = mul3x3(xyzToCam, SRGB_TO_XYZ_D50)
        val normed = rowNormalizeToWhite(srgbToCam)
        return invert3x3(normed) ?: IDENTITY_3X3
    }

    companion object {
        private val IDENTITY_3X3 = floatArrayOf(
            1f, 0f, 0f,
            0f, 1f, 0f,
            0f, 0f, 1f
        )

        // Bradford-adapted sRGB -> XYZ_D50 (identical to LibRaw_constants::xyzd50_srgb)
        private val SRGB_TO_XYZ_D50 = floatArrayOf(
            0.436083f, 0.385083f, 0.143055f,
            0.222507f, 0.716888f, 0.060608f,
            0.013930f, 0.097097f, 0.714022f
        )

        // Exact inverse of SRGB_TO_XYZ_D50 (XYZ_D50 -> Linear sRGB)
        private val XYZ_D50_TO_SRGB = floatArrayOf(
             3.133856f, -1.616867f, -0.490615f,
            -0.978768f,  1.916142f,  0.033454f,
             0.071945f, -0.228991f,  1.405243f
        )

        private fun ColorSpaceTransform.toMatrix3x3(): FloatArray {
            val m = FloatArray(9)
            for (r in 0 until 3) {
                for (c in 0 until 3) {
                    val rat = getElement(c, r)
                    m[r * 3 + c] = if (rat.denominator != 0) rat.toFloat() else 0f
                }
            }
            return m
        }

        private fun illuminantWhiteXyz(illuminant: Int): FloatArray = when (illuminant) {
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_STANDARD_A,
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_TUNGSTEN -> floatArrayOf(1.09850f, 1.0f, 0.35585f)
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_D50 -> floatArrayOf(0.96422f, 1.0f, 0.82521f)
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_D55 -> floatArrayOf(0.95682f, 1.0f, 0.92149f)
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_D75 -> floatArrayOf(0.94972f, 1.0f, 1.22638f)
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_COOL_WHITE_FLUORESCENT,
            CameraMetadata.SENSOR_REFERENCE_ILLUMINANT1_WHITE_FLUORESCENT -> floatArrayOf(0.99187f, 1.0f, 0.67395f)
            else -> floatArrayOf(0.95047f, 1.0f, 1.08883f) // D65 default
        }

        private fun mul3x3(a: FloatArray, b: FloatArray): FloatArray {
            val o = FloatArray(9)
            for (r in 0 until 3) {
                for (c in 0 until 3) {
                    o[r * 3 + c] =
                        a[r * 3 + 0] * b[0 * 3 + c] +
                        a[r * 3 + 1] * b[1 * 3 + c] +
                        a[r * 3 + 2] * b[2 * 3 + c]
                }
            }
            return o
        }

        private fun mul3x3Vec(m: FloatArray, v: FloatArray): FloatArray = floatArrayOf(
            m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
        )

        private fun lerp3x3(a: FloatArray, b: FloatArray, t: Float): FloatArray {
            val o = FloatArray(9)
            val inv = 1f - t
            for (i in 0 until 9) o[i] = a[i] * inv + b[i] * t
            return o
        }

        private fun rowNormalizeToWhite(m: FloatArray): FloatArray {
            val o = FloatArray(9)
            for (r in 0 until 3) {
                val sum = m[r * 3 + 0] + m[r * 3 + 1] + m[r * 3 + 2]
                val inv = if (abs(sum) > 1e-5f) 1f / sum else 1f
                o[r * 3 + 0] = m[r * 3 + 0] * inv
                o[r * 3 + 1] = m[r * 3 + 1] * inv
                o[r * 3 + 2] = m[r * 3 + 2] * inv
            }
            return o
        }

        private fun invert3x3(m: FloatArray): FloatArray? {
            val c00 = m[4] * m[8] - m[5] * m[7]
            val c01 = -(m[3] * m[8] - m[5] * m[6])
            val c02 = m[3] * m[7] - m[4] * m[6]
            val det = m[0] * c00 + m[1] * c01 + m[2] * c02
            if (abs(det) < 1e-6f) return null
            val invDet = 1f / det
            return floatArrayOf(
                c00 * invDet,
                -(m[1] * m[8] - m[2] * m[7]) * invDet,
                (m[1] * m[5] - m[2] * m[4]) * invDet,
                c01 * invDet,
                (m[0] * m[8] - m[2] * m[6]) * invDet,
                -(m[0] * m[5] - m[2] * m[3]) * invDet,
                c02 * invDet,
                -(m[0] * m[7] - m[1] * m[6]) * invDet,
                (m[0] * m[4] - m[1] * m[3]) * invDet
            )
        }
    }
}
