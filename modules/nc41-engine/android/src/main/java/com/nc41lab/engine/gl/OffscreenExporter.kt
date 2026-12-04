package com.nc41lab.engine.gl

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES30
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.nc41lab.engine.lut.CubeLut
import com.nc41lab.engine.raw.RawDecodeResult
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

data class SavedJpegResult(
    val displayPath: String,
    val contentUri: Uri?
)

object OffscreenExporter {

    fun renderAndSaveJpeg(
        context: Context,
        raw: RawDecodeResult,
        lut: CubeLut?,
        params: FilmParams,
        lutLabel: String,
        thumbnailOutFile: File? = null
    ): String {
        return renderAndSaveJpegWithUri(
            context = context,
            raw = raw,
            lut = lut,
            params = params,
            lutLabel = lutLabel,
            thumbnailOutFile = thumbnailOutFile
        ).displayPath
    }

    fun renderAndSaveJpegWithUri(
        context: Context,
        raw: RawDecodeResult,
        lut: CubeLut?,
        params: FilmParams,
        lutLabel: String,
        thumbnailOutFile: File? = null,
        thumbnailMaxEdge: Int = 540,
        cropZoom: Float = 1.0f,
        targetAspectRatio: Float? = null,
        quality: Int = 95,
        outFileOverride: File? = null
    ): SavedJpegResult {
        val bitmap = renderToBitmap(
            raw = raw,
            lut = lut,
            params = params,
            maxEdgeOverride = null,
            releaseRawAfterUpload = true,
            cropZoom = cropZoom,
            targetAspectRatio = targetAspectRatio
        )
        return try {
            if (thumbnailOutFile != null) {
                writeScaledThumbnail(bitmap, thumbnailOutFile, maxEdge = thumbnailMaxEdge)
            }
            if (outFileOverride != null) {
                outFileOverride.parentFile?.let { if (!it.exists()) it.mkdirs() }
                FileOutputStream(outFileOverride).use { out ->
                    require(bitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(50, 100), out)) {
                        "JPEG compression failed"
                    }
                }
                SavedJpegResult(outFileOverride.absolutePath, Uri.fromFile(outFileOverride))
            } else {
                saveBitmapAsJpegWithUri(context, bitmap, lutLabel, quality.coerceIn(50, 100))
            }
        } finally {
            bitmap.recycle()
        }
    }

    /**
     * Fast, ultra-low-memory GPU thumbnail generator for Darkroom Recent grid.
     * When releaseRawAfterUpload = false, leaves raw.pixelBuffer intact for live preview upload.
     */
    fun renderThumbnailToFile(
        raw: RawDecodeResult,
        lut: CubeLut?,
        params: FilmParams,
        outFile: File,
        maxEdge: Int = 540,
        releaseRawAfterUpload: Boolean = false
    ) {
        val bitmap = renderToBitmap(
            raw = raw,
            lut = lut,
            params = params.copy(showOriginal = false),
            maxEdgeOverride = maxEdge,
            releaseRawAfterUpload = releaseRawAfterUpload
        )
        try {
            outFile.parentFile?.let { if (!it.exists()) it.mkdirs() }
            FileOutputStream(outFile).use { out ->
                bitmap.compress(Bitmap.CompressFormat.JPEG, 88, out)
            }
        } finally {
            bitmap.recycle()
        }
    }

    private fun writeScaledThumbnail(fullBitmap: Bitmap, outFile: File, maxEdge: Int) {
        val w = fullBitmap.width
        val h = fullBitmap.height
        val longest = max(w, h)
        val thumb = if (longest > maxEdge) {
            val scale = maxEdge.toFloat() / longest.toFloat()
            Bitmap.createScaledBitmap(
                fullBitmap,
                (w * scale).roundToInt().coerceAtLeast(1),
                (h * scale).roundToInt().coerceAtLeast(1),
                true
            )
        } else {
            fullBitmap
        }
        try {
            outFile.parentFile?.let { if (!it.exists()) it.mkdirs() }
            FileOutputStream(outFile).use { out ->
                thumb.compress(Bitmap.CompressFormat.JPEG, 88, out)
            }
        } finally {
            if (thumb !== fullBitmap) thumb.recycle()
        }
    }

    private fun renderToBitmap(
        raw: RawDecodeResult,
        lut: CubeLut?,
        params: FilmParams,
        maxEdgeOverride: Int?,
        releaseRawAfterUpload: Boolean,
        cropZoom: Float = 1.0f,
        targetAspectRatio: Float? = null
    ): Bitmap {
        val srcWidth = raw.width
        val srcHeight = raw.height
        val pixelBuffer = raw.pixelBuffer
            ?: error("RAW pixel buffer is empty or already released")

        var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
        var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
        var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE

        var program = 0
        var imageTexId = 0
        var lutTexId = 0
        var fboTexId = 0
        var fboId = 0

        try {
            eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            require(eglDisplay != EGL14.EGL_NO_DISPLAY) { "Failed to get EGL display" }

            val version = IntArray(2)
            require(EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) {
                "Failed to initialize EGL"
            }

            val configAttribs = intArrayOf(
                EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
                EGL14.EGL_RENDERABLE_TYPE, 0x00000040, // EGL_OPENGL_ES3_BIT_KHR
                EGL14.EGL_RED_SIZE, 8,
                EGL14.EGL_GREEN_SIZE, 8,
                EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_ALPHA_SIZE, 8,
                EGL14.EGL_NONE
            )
            val configs = arrayOfNulls<EGLConfig>(1)
            val numConfigs = IntArray(1)
            require(
                EGL14.eglChooseConfig(eglDisplay, configAttribs, 0, configs, 0, 1, numConfigs, 0) &&
                    numConfigs[0] > 0 && configs[0] != null
            ) { "No suitable OpenGL ES 3.0 EGLConfig found" }

            val ctxAttribs = intArrayOf(
                EGL14.EGL_CONTEXT_CLIENT_VERSION, 3,
                EGL14.EGL_NONE
            )
            eglContext = EGL14.eglCreateContext(eglDisplay, configs[0], EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
            require(eglContext != EGL14.EGL_NO_CONTEXT) { "Failed to create offscreen EGL context" }

            val pbufferAttribs = intArrayOf(
                EGL14.EGL_WIDTH, 1,
                EGL14.EGL_HEIGHT, 1,
                EGL14.EGL_NONE
            )
            eglSurface = EGL14.eglCreatePbufferSurface(eglDisplay, configs[0], pbufferAttribs, 0)
            require(eglSurface != EGL14.EGL_NO_SURFACE) { "Failed to create offscreen Pbuffer" }

            require(EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) {
                "Failed to bind offscreen EGL context" }

            val maxTexArr = IntArray(1)
            val maxRbArr = IntArray(1)
            GLES30.glGetIntegerv(GLES30.GL_MAX_TEXTURE_SIZE, maxTexArr, 0)
            GLES30.glGetIntegerv(GLES30.GL_MAX_RENDERBUFFER_SIZE, maxRbArr, 0)
            val hwMax = min(maxTexArr[0].coerceAtLeast(2048), maxRbArr[0].coerceAtLeast(2048))
            val targetMax = if (maxEdgeOverride != null) min(hwMax, maxEdgeOverride) else hwMax

            val safeZoom = cropZoom.coerceIn(1f, 4f)
            val srcAspect = srcWidth.toFloat() / srcHeight.toFloat().coerceAtLeast(1f)
            val desiredAspect = targetAspectRatio?.takeIf { it > 0.05f } ?: srcAspect

            val uvSpanX: Float
            val uvSpanY: Float
            val cropBaseW: Float
            val cropBaseH: Float
            if (srcAspect > desiredAspect) {
                uvSpanX = (desiredAspect / srcAspect) / safeZoom
                uvSpanY = 1f / safeZoom
                cropBaseW = srcHeight.toFloat() * desiredAspect
                cropBaseH = srcHeight.toFloat()
            } else {
                uvSpanX = 1f / safeZoom
                uvSpanY = (srcAspect / desiredAspect) / safeZoom
                cropBaseW = srcWidth.toFloat()
                cropBaseH = srcWidth.toFloat() / desiredAspect
            }

            val outWidth: Int
            val outHeight: Int
            if (cropBaseW > targetMax || cropBaseH > targetMax) {
                val scale = targetMax.toFloat() / maxOf(cropBaseW, cropBaseH)
                outWidth = (cropBaseW * scale).roundToInt().coerceAtLeast(1)
                outHeight = (cropBaseH * scale).roundToInt().coerceAtLeast(1)
            } else {
                outWidth = cropBaseW.roundToInt().coerceAtLeast(1)
                outHeight = cropBaseH.roundToInt().coerceAtLeast(1)
            }

            program = GlUtils.createProgram(FilmShaders.VERTEX_SHADER, FilmShaders.FRAGMENT_SHADER)
            imageTexId = GlUtils.uploadHalfFloatImageTexture(0, srcWidth, srcHeight, pixelBuffer)

            if (releaseRawAfterUpload) {
                raw.release()
            } else {
                pixelBuffer.position(0)
            }

            val lutSize = if (lut != null) {
                lutTexId = GlUtils.uploadLut3DTexture(0, lut.size, lut.rgbaData)
                lut.size
            } else 0

            val fboTexIds = IntArray(1)
            GLES30.glGenTextures(1, fboTexIds, 0)
            fboTexId = fboTexIds[0]
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, fboTexId)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexImage2D(
                GLES30.GL_TEXTURE_2D,
                0,
                GLES30.GL_RGBA8,
                outWidth,
                outHeight,
                0,
                GLES30.GL_RGBA,
                GLES30.GL_UNSIGNED_BYTE,
                null
            )

            val fboIds = IntArray(1)
            GLES30.glGenFramebuffers(1, fboIds, 0)
            fboId = fboIds[0]
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fboId)
            GLES30.glFramebufferTexture2D(
                GLES30.GL_FRAMEBUFFER,
                GLES30.GL_COLOR_ATTACHMENT0,
                GLES30.GL_TEXTURE_2D,
                fboTexId,
                0
            )

            val fboStatus = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER)
            require(fboStatus == GLES30.GL_FRAMEBUFFER_COMPLETE) {
                "Offscreen FBO incomplete (status=0x${Integer.toHexString(fboStatus)}) for ${outWidth}x${outHeight}"
            }

            GLES30.glViewport(0, 0, outWidth, outHeight)
            GLES30.glClearColor(0f, 0f, 0f, 1f)
            GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)

            val u0 = (0.5f - uvSpanX * 0.5f).coerceIn(0f, 1f)
            val u1 = (0.5f + uvSpanX * 0.5f).coerceIn(0f, 1f)
            val v0 = (0.5f - uvSpanY * 0.5f).coerceIn(0f, 1f)
            val v1 = (0.5f + uvSpanY * 0.5f).coerceIn(0f, 1f)
            val croppedQuad = floatArrayOf(
                -1f, -1f, u0, v1,
                 1f, -1f, u1, v1,
                -1f,  1f, u0, v0,
                 1f,  1f, u1, v0
            )
            val quadBuf = GlUtils.toFloatBuffer(croppedQuad)
            FilmRenderer.drawQuad(
                program = program,
                quadBuffer = quadBuf,
                imageTexId = imageTexId,
                lutTexId = lutTexId,
                imageWidth = srcWidth,
                imageHeight = srcHeight,
                lutSize = lutSize,
                p = params,
                scaleX = 1f,
                scaleY = 1f,
                flipY = true
            )
            GLES30.glFinish()

            val bitmap = Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888)
            val stripRows = min(256, outHeight)
            val stripByteBuf = ByteBuffer.allocateDirect(outWidth * stripRows * 4)
                .order(ByteOrder.nativeOrder())
            val stripBytes = ByteArray(outWidth * stripRows * 4)
            val stripInts = IntArray(outWidth * stripRows)

            GLES30.glPixelStorei(GLES30.GL_PACK_ALIGNMENT, 4)

            var y = 0
            while (y < outHeight) {
                val rows = min(stripRows, outHeight - y)
                val pixelCount = outWidth * rows
                val byteCount = pixelCount * 4

                stripByteBuf.clear()
                GLES30.glReadPixels(
                    0,
                    y,
                    outWidth,
                    rows,
                    GLES30.GL_RGBA,
                    GLES30.GL_UNSIGNED_BYTE,
                    stripByteBuf
                )
                stripByteBuf.position(0)
                stripByteBuf.get(stripBytes, 0, byteCount)

                var bIdx = 0
                for (i in 0 until pixelCount) {
                    val r = stripBytes[bIdx].toInt() and 0xFF
                    val g = stripBytes[bIdx + 1].toInt() and 0xFF
                    val b = stripBytes[bIdx + 2].toInt() and 0xFF
                    stripInts[i] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
                    bIdx += 4
                }

                bitmap.setPixels(stripInts, 0, outWidth, 0, y, outWidth, rows)
                y += rows
            }

            return bitmap
        } finally {
            if (releaseRawAfterUpload) {
                raw.release()
            }
            if (eglDisplay != EGL14.EGL_NO_DISPLAY && eglContext != EGL14.EGL_NO_CONTEXT) {
                if (fboId != 0) GLES30.glDeleteFramebuffers(1, intArrayOf(fboId), 0)
                if (fboTexId != 0) GLES30.glDeleteTextures(1, intArrayOf(fboTexId), 0)
                if (imageTexId != 0) GLES30.glDeleteTextures(1, intArrayOf(imageTexId), 0)
                if (lutTexId != 0) GLES30.glDeleteTextures(1, intArrayOf(lutTexId), 0)
                if (program != 0) GLES30.glDeleteProgram(program)

                EGL14.eglMakeCurrent(
                    eglDisplay,
                    EGL14.EGL_NO_SURFACE,
                    EGL14.EGL_NO_SURFACE,
                    EGL14.EGL_NO_CONTEXT
                )
                if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(eglDisplay, eglSurface)
                EGL14.eglDestroyContext(eglDisplay, eglContext)
                EGL14.eglTerminate(eglDisplay)
            }
        }
    }

    private fun saveBitmapAsJpegWithUri(
        context: Context,
        bitmap: Bitmap,
        lutLabel: String,
        quality: Int
    ): SavedJpegResult {
        val safeFilm = lutLabel
            .replace(Regex("[^A-Za-z0-9]+"), "_")
            .trim('_')
            .ifEmpty { "Fuji" }
        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date())
        val fileName = "NC41Lab_${safeFilm}_$stamp.jpg"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/NC41Lab")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: error("Failed to create MediaStore entry")

            try {
                resolver.openOutputStream(uri)?.use { out ->
                    require(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)) {
                        "JPEG compression failed"
                    }
                } ?: error("Failed to open output stream for $fileName")

                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } catch (e: Exception) {
                resolver.delete(uri, null, null)
                throw e
            }
            return SavedJpegResult("Pictures/NC41Lab/$fileName", uri)
        } else {
            @Suppress("DEPRECATION")
            val dir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES),
                "NC41Lab"
            )
            if (!dir.exists()) dir.mkdirs()
            val outFile = File(dir, fileName)
            FileOutputStream(outFile).use { out ->
                require(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)) {
                    "JPEG compression failed"
                }
            }
            android.media.MediaScannerConnection.scanFile(
                context,
                arrayOf(outFile.absolutePath),
                arrayOf("image/jpeg"),
                null
            )
            return SavedJpegResult(outFile.absolutePath, Uri.fromFile(outFile))
        }
    }
}
