package com.nc41lab.engine.raw

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

class RawDecodeResult(
    val width: Int,
    val height: Int,
    val nativePtr: Long,
    pixelBufferRaw: ByteBuffer?,
    val cameraModel: String,
    val iso: Float,
    val shutter: Float,
    val aperture: Float,
    val focalLength: Float,
    val dynamicRange: Int,
    val error: String,
    val wbWhiteR: Float = 1.0f,
    val wbWhiteG: Float = 1.0f,
    val wbWhiteB: Float = 1.0f,
    val wbAmbR: Float = 1.0f,
    val wbAmbG: Float = 1.0f,
    val wbAmbB: Float = 1.0f
) {
    private val released = AtomicBoolean(false)

    // Native-heap RGBA16F (GL_HALF_FLOAT) DirectByteBuffer: 0 bytes on Android Java heap
    var pixelBuffer: ByteBuffer? = pixelBufferRaw?.apply {
        order(ByteOrder.nativeOrder())
        position(0)
    }
        private set

    val isSuccess: Boolean
        get() = error.isEmpty() && pixelBuffer != null && width > 0 && height > 0 && !released.get()

    fun release() {
        if (released.compareAndSet(false, true)) {
            pixelBuffer = null
            if (nativePtr != 0L) {
                NativeRawDecoder.freeNativeBuffer(nativePtr)
            }
        }
    }

    fun formattedExif(): String {
        val parts = mutableListOf<String>()
        val cleanModel = cameraModel
            .replace("FUJIFILM", "", ignoreCase = true)
            .trim()
        if (cleanModel.isNotBlank()) parts += cleanModel
        if (focalLength > 0f) parts += "${focalLength.roundToInt()}mm"
        if (aperture > 0f) parts += "f/${String.format(Locale.US, "%.1f", aperture)}"
        if (shutter > 0f) {
            parts += if (shutter < 1f) {
                "1/${(1f / shutter).roundToInt()}s"
            } else {
                "${String.format(Locale.US, "%.1f", shutter)}s"
            }
        }
        if (iso > 0f) parts += "ISO ${iso.roundToInt()}"
        parts += "DR$dynamicRange"
        return parts.joinToString(" · ")
    }
}

object NativeRawDecoder {
    init {
        System.loadLibrary("nc41lab")
    }

    private external fun decodeRawNative(filePath: String, halfSize: Boolean): RawDecodeResult
    private external fun convertArgbToNativeHalf(argbPixels: IntArray, width: Int, height: Int): RawDecodeResult
    external fun freeNativeBuffer(nativePtr: Long)

    external fun demosaicRawPreviewNative(
        rawBuf: ByteBuffer,
        rawWidth: Int,
        rawHeight: Int,
        rowStrideBytes: Int,
        cfaPattern: Int,
        blackLevels: FloatArray,
        whiteLevel: Float,
        wbMul: FloatArray,
        camToSrgb: FloatArray,
        lscMap: FloatArray?,
        lscCols: Int,
        lscRows: Int,
        quadStep: Int,
        outBuf: ByteBuffer,
        outWidth: Int,
        outHeight: Int,
        outWbStats: FloatArray
    ): Boolean

    fun resolveLocalFile(context: Context, pathOrUri: String): File {
        val trimmed = pathOrUri.trim()
        if (trimmed.startsWith("content://")) {
            val uri = Uri.parse(trimmed)
            val ext = context.contentResolver.getType(uri)?.substringAfterLast('/') ?: "raf"
            return copyUriToCache(context, uri, "active_input_${System.currentTimeMillis()}.$ext")
        }
        if (trimmed.startsWith("file://")) {
            val parsed = Uri.parse(trimmed).path
            if (!parsed.isNullOrBlank()) return File(parsed)
        }
        return File(trimmed)
    }

    fun copyUriToCache(context: Context, uri: Uri, filename: String = "active_input.raf"): File {
        val outFile = File(context.cacheDir, filename)
        context.contentResolver.openInputStream(uri)?.use { input ->
            outFile.outputStream().use { output ->
                input.copyTo(output, bufferSize = 64 * 1024)
            }
        } ?: error("Cannot open input stream for URI: $uri")
        return outFile
    }

    fun decodeFile(file: File, halfSize: Boolean): RawDecodeResult {
        val ext = file.extension.lowercase(Locale.US)
        if (ext in listOf("jpg", "jpeg", "png", "webp")) {
            return decodeStandardBitmapToLinear(file, halfSize)
        }
        return decodeRawNative(file.absolutePath, halfSize)
    }

    private fun decodeStandardBitmapToLinear(file: File, halfSize: Boolean): RawDecodeResult {
        val opts = BitmapFactory.Options().apply {
            inSampleSize = if (halfSize) 2 else 1
        }
        val decodedBmp = BitmapFactory.decodeFile(file.absolutePath, opts)
            ?: return RawDecodeResult(0, 0, 0L, null, "", 0f, 0f, 0f, 0f, 100, "Failed to decode image")

        val bmp = applyExifOrientationIfNeeded(file, decodedBmp)
        val w = bmp.width
        val h = bmp.height
        val pixels = IntArray(w * h)
        bmp.getPixels(pixels, 0, w, 0, 0, w, h)
        bmp.recycle()

        return convertArgbToNativeHalf(pixels, w, h)
    }

    private fun applyExifOrientationIfNeeded(file: File, src: Bitmap): Bitmap {
        val orientation = runCatching {
            ExifInterface(file.absolutePath).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            else -> return src
        }

        val rotated = Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, true)
        if (rotated !== src) src.recycle()
        return rotated
    }
}
