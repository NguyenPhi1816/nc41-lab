#include <jni.h>
#include <android/log.h>
#include <cstdint>
#include <string>

#include "raw_core.hpp"

#define LOG_TAG "RawDecodeJNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

static jobject createDecodeResult(
    JNIEnv* env,
    int width,
    int height,
    jlong nativePtr,
    jobject pixelBuffer,
    const std::string& cameraModel,
    float iso,
    float shutter,
    float aperture,
    float focalLength,
    int dynamicRange,
    const std::string& errorMessage,
    float wbWhiteR = 1.0f,
    float wbWhiteG = 1.0f,
    float wbWhiteB = 1.0f,
    float wbAmbR = 1.0f,
    float wbAmbG = 1.0f,
    float wbAmbB = 1.0f
) {
    jclass cls = env->FindClass("com/nc41lab/engine/raw/RawDecodeResult");
    jmethodID ctor = env->GetMethodID(
        cls,
        "<init>",
        "(IIJLjava/nio/ByteBuffer;Ljava/lang/String;FFFFILjava/lang/String;FFFFFF)V"
    );

    jstring jModel = env->NewStringUTF(cameraModel.c_str());
    jstring jErr = env->NewStringUTF(errorMessage.c_str());

    jobject obj = env->NewObject(
        cls,
        ctor,
        width,
        height,
        nativePtr,
        pixelBuffer,
        jModel,
        iso,
        shutter,
        aperture,
        focalLength,
        dynamicRange,
        jErr,
        wbWhiteR,
        wbWhiteG,
        wbWhiteB,
        wbAmbR,
        wbAmbG,
        wbAmbB
    );

    env->DeleteLocalRef(jModel);
    env->DeleteLocalRef(jErr);
    return obj;
}

extern "C" JNIEXPORT void JNICALL
Java_com_nc41lab_engine_raw_NativeRawDecoder_freeNativeBuffer(
    JNIEnv* /* env */,
    jobject /* thiz */,
    jlong nativePtr
) {
    if (nativePtr != 0L) {
        void* ptr = reinterpret_cast<void*>(static_cast<uintptr_t>(nativePtr));
        nc41_free_buffer(ptr);
    }
}

extern "C" JNIEXPORT jobject JNICALL
Java_com_nc41lab_engine_raw_NativeRawDecoder_convertArgbToNativeHalf(
    JNIEnv* env,
    jobject /* thiz */,
    jintArray jArgbPixels,
    jint width,
    jint height
) {
    if (!jArgbPixels || width <= 0 || height <= 0) {
        return createDecodeResult(env, 0, 0, 0L, nullptr, "", 0, 0, 0, 0, 100, "Invalid bitmap data");
    }

    jint* pixels = env->GetIntArrayElements(jArgbPixels, nullptr);
    if (!pixels) {
        return createDecodeResult(env, 0, 0, 0L, nullptr, "", 0, 0, 0, 0, 100, "Failed to access bitmap pixels");
    }

    Nc41RawDecodeResult res = nc41_convert_argb_to_half(
        reinterpret_cast<const uint32_t*>(pixels),
        static_cast<int>(width),
        static_cast<int>(height)
    );
    env->ReleaseIntArrayElements(jArgbPixels, pixels, JNI_ABORT);

    if (!res.ok()) {
        return createDecodeResult(env, 0, 0, 0L, nullptr, "", 0, 0, 0, 0, 100, res.error);
    }

    jobject directBuf = env->NewDirectByteBuffer(res.halfBuffer, static_cast<jlong>(res.byteSize));
    if (!directBuf) {
        nc41_free_buffer(res.halfBuffer);
        return createDecodeResult(env, 0, 0, 0L, nullptr, "", 0, 0, 0, 0, 100, "Failed to wrap native buffer");
    }

    jlong nativePtr = static_cast<jlong>(reinterpret_cast<uintptr_t>(res.halfBuffer));
    return createDecodeResult(
        env,
        res.width,
        res.height,
        nativePtr,
        directBuf,
        res.cameraModel,
        res.iso,
        res.shutter,
        res.aperture,
        res.focalLength,
        res.dynamicRange,
        "",
        res.wbWhiteR,
        res.wbWhiteG,
        res.wbWhiteB,
        res.wbAmbR,
        res.wbAmbG,
        res.wbAmbB
    );
}

extern "C" JNIEXPORT jobject JNICALL
Java_com_nc41lab_engine_raw_NativeRawDecoder_decodeRawNative(
    JNIEnv* env,
    jobject /* thiz */,
    jstring jFilePath,
    jboolean halfSize
) {
    const char* filePath = env->GetStringUTFChars(jFilePath, nullptr);
    if (!filePath) {
        return createDecodeResult(env, 0, 0, 0L, nullptr, "", 0, 0, 0, 0, 100, "Invalid file path");
    }

    Nc41RawDecodeResult res = nc41_decode_raw_file(filePath, halfSize == JNI_TRUE);
    env->ReleaseStringUTFChars(jFilePath, filePath);

    if (!res.ok()) {
        LOGE("%s", res.error.c_str());
        return createDecodeResult(
            env, 0, 0, 0L, nullptr,
            res.cameraModel, res.iso, res.shutter, res.aperture, res.focalLength, res.dynamicRange,
            res.error
        );
    }

    jobject directBuf = env->NewDirectByteBuffer(res.halfBuffer, static_cast<jlong>(res.byteSize));
    if (!directBuf) {
        nc41_free_buffer(res.halfBuffer);
        return createDecodeResult(
            env, 0, 0, 0L, nullptr,
            res.cameraModel, res.iso, res.shutter, res.aperture, res.focalLength, res.dynamicRange,
            "Failed to wrap native RGBA16F buffer"
        );
    }

    jlong nativePtr = static_cast<jlong>(reinterpret_cast<uintptr_t>(res.halfBuffer));
    LOGI("Decoded RAW %s (%dx%d RGBA16F native %.1fMB, DR=%d) | WP=(%.2f,%.2f,%.2f) AMB=(%.2f,%.2f,%.2f)",
         res.cameraModel.c_str(), res.width, res.height, res.byteSize / (1024.0 * 1024.0), res.dynamicRange,
         res.wbWhiteR, res.wbWhiteG, res.wbWhiteB, res.wbAmbR, res.wbAmbG, res.wbAmbB);

    return createDecodeResult(
        env,
        res.width,
        res.height,
        nativePtr,
        directBuf,
        res.cameraModel,
        res.iso,
        res.shutter,
        res.aperture,
        res.focalLength,
        res.dynamicRange,
        "",
        res.wbWhiteR,
        res.wbWhiteG,
        res.wbWhiteB,
        res.wbAmbR,
        res.wbAmbG,
        res.wbAmbB
    );
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nc41lab_engine_raw_NativeRawDecoder_demosaicRawPreviewNative(
    JNIEnv* env,
    jobject /* thiz */,
    jobject jRawBuf,
    jint rawWidth,
    jint rawHeight,
    jint rowStrideBytes,
    jint cfaPattern,
    jfloatArray jBlackLevels,
    jfloat whiteLevel,
    jfloatArray jWbMul,
    jfloatArray jCamToSrgb,
    jfloatArray jLscMap,
    jint lscCols,
    jint lscRows,
    jint quadStep,
    jobject jOutBuf,
    jint outWidth,
    jint outHeight,
    jfloatArray jOutWbStats
) {
    if (!jRawBuf || !jOutBuf || rawWidth < 4 || rawHeight < 4 || outWidth < 2 || outHeight < 2) {
        return JNI_FALSE;
    }

    const uint8_t* rawBase = static_cast<const uint8_t*>(env->GetDirectBufferAddress(jRawBuf));
    const jlong rawCap = env->GetDirectBufferCapacity(jRawBuf);
    uint16_t* outHalf = static_cast<uint16_t*>(env->GetDirectBufferAddress(jOutBuf));
    const jlong outCap = env->GetDirectBufferCapacity(jOutBuf);

    if (!rawBase || !outHalf || rawCap <= 0 || outCap <= 0) {
        return JNI_FALSE;
    }

    float bl[4] = {0.f, 0.f, 0.f, 0.f};
    if (jBlackLevels && env->GetArrayLength(jBlackLevels) >= 4) {
        env->GetFloatArrayRegion(jBlackLevels, 0, 4, bl);
    }

    float wb[3] = {1.f, 1.f, 1.f};
    if (jWbMul && env->GetArrayLength(jWbMul) >= 3) {
        env->GetFloatArrayRegion(jWbMul, 0, 3, wb);
    }

    float m[9] = {1.f, 0.f, 0.f, 0.f, 1.f, 0.f, 0.f, 0.f, 1.f};
    if (jCamToSrgb && env->GetArrayLength(jCamToSrgb) >= 9) {
        env->GetFloatArrayRegion(jCamToSrgb, 0, 9, m);
    }

    const bool useLsc = (jLscMap != nullptr && lscCols >= 2 && lscRows >= 2 &&
                         env->GetArrayLength(jLscMap) >= lscCols * lscRows * 4);
    jfloat* lscPtr = useLsc ? env->GetFloatArrayElements(jLscMap, nullptr) : nullptr;

    float stats[6] = {1.f, 1.f, 1.f, 1.f, 1.f, 1.f};
    const bool ok = nc41_demosaic_bayer_preview(
        rawBase,
        static_cast<size_t>(rawCap),
        static_cast<int>(rawWidth),
        static_cast<int>(rawHeight),
        static_cast<int>(rowStrideBytes),
        static_cast<int>(cfaPattern),
        bl,
        static_cast<float>(whiteLevel),
        wb,
        m,
        lscPtr,
        static_cast<int>(lscCols),
        static_cast<int>(lscRows),
        static_cast<int>(quadStep),
        outHalf,
        static_cast<size_t>(outCap),
        static_cast<int>(outWidth),
        static_cast<int>(outHeight),
        stats
    );

    if (lscPtr) {
        env->ReleaseFloatArrayElements(jLscMap, lscPtr, JNI_ABORT);
    }

    if (ok && jOutWbStats && env->GetArrayLength(jOutWbStats) >= 6) {
        env->SetFloatArrayRegion(jOutWbStats, 0, 6, stats);
    }

    return ok ? JNI_TRUE : JNI_FALSE;
}
