#include "raw_core.hpp"

#include <libraw/libraw.h>
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <mutex>

uint16_t gU16ToHalf[65536];
uint16_t gU8LinearToHalf[256];
uint16_t gU8SrgbToLinearHalf[256];
float gU8SrgbToLinearFloat[256];

namespace {

std::once_flag gLutInitOnce;

inline float clampf(float v, float lo, float hi) {
    return std::max(lo, std::min(hi, v));
}

void normalizeLuma(float& r, float& g, float& b) {
    const float luma = 0.2126f * r + 0.7152f * g + 0.0722f * b;
    if (luma > 1e-4f) {
        r /= luma;
        g /= luma;
        b /= luma;
    } else {
        r = g = b = 1.0f;
    }
}

void accumulateNeutralPatchSample(
    float r,
    float g,
    float b,
    double& sumR,
    double& sumG,
    double& sumB,
    double& sumW
) {
    const float cMax = std::max(r, std::max(g, b));
    const float cMin = std::min(r, std::min(g, b));
    const float luma = 0.2126f * r + 0.7152f * g + 0.0722f * b;
    if (luma > 0.05f && cMax < 0.90f) {
        const float chroma = (cMax > 1e-4f) ? ((cMax - cMin) / cMax) : 1.0f;
        if (chroma < 0.38f) {
            const float neut = 1.0f - (chroma / 0.38f);
            const float w = neut * neut * luma;
            sumR += r * w;
            sumG += g * w;
            sumB += b * w;
            sumW += w;
        }
    }
}

void finalizeStandardImageWbGains(
    double sumR,
    double sumG,
    double sumB,
    double sumW,
    float& wpR,
    float& wpG,
    float& wpB,
    float& ambR,
    float& ambG,
    float& ambB
) {
    wpR = 1.0f;
    wpG = 1.0f;
    wpB = 1.0f;
    ambR = 1.0f;
    ambG = 1.0f;
    ambB = 1.0f;

    if (sumW > 1e-4 && sumR > 1e-5 && sumG > 1e-5 && sumB > 1e-5) {
        const float avgR = static_cast<float>(sumR / sumW);
        const float avgG = static_cast<float>(sumG / sumW);
        const float avgB = static_cast<float>(sumB / sumW);
        const float resR = clampf(avgG / avgR, 0.80f, 1.18f);
        const float resB = clampf(avgG / avgB, 0.84f, 1.28f);
        wpR = clampf(0.45f + 0.55f * resR, 0.75f, 1.25f);
        wpB = clampf(0.45f + 0.55f * resB, 0.78f, 1.38f);
        normalizeLuma(wpR, wpG, wpB);

        const float imgWarmth = avgR / avgB;
        const float extra = 0.035f + 0.055f * clampf((imgWarmth - 1.0f) / 0.35f, 0.0f, 1.0f);
        ambR = 1.0f + extra;
        ambB = 1.0f - extra * 0.85f;
        normalizeLuma(ambR, ambG, ambB);
    }
}

} // namespace

uint16_t nc41_float_to_half(float f) {
    uint32_t bits = 0;
    std::memcpy(&bits, &f, sizeof(bits));
    const uint32_t sign = (bits >> 16) & 0x8000u;
    int32_t exp = static_cast<int32_t>((bits >> 23) & 0xFFu) - 127 + 15;
    uint32_t mant = bits & 0x007FFFFFu;

    if (exp <= 0) {
        if (exp < -10) return static_cast<uint16_t>(sign);
        mant = (mant | 0x00800000u) >> (1 - exp);
        if (mant & 0x00001000u) mant += 0x00002000u;
        return static_cast<uint16_t>(sign | (mant >> 13));
    } else if (exp >= 31) {
        return static_cast<uint16_t>(sign | 0x7C00u);
    } else {
        if (mant & 0x00001000u) {
            mant += 0x00002000u;
            if (mant & 0x00800000u) {
                mant = 0;
                exp += 1;
                if (exp >= 31) return static_cast<uint16_t>(sign | 0x7C00u);
            }
        }
        return static_cast<uint16_t>(sign | (static_cast<uint32_t>(exp) << 10) | (mant >> 13));
    }
}

void nc41_init_half_luts() {
    std::call_once(gLutInitOnce, []() {
        for (int i = 0; i < 65536; ++i) {
            gU16ToHalf[i] = nc41_float_to_half(static_cast<float>(i) / 65535.0f);
        }
        for (int i = 0; i < 256; ++i) {
            const float v = static_cast<float>(i) / 255.0f;
            gU8LinearToHalf[i] = nc41_float_to_half(v);
            const float lin = (v <= 0.04045f) ? (v / 12.92f) : std::pow((v + 0.055f) / 1.055f, 2.4f);
            gU8SrgbToLinearFloat[i] = lin;
            gU8SrgbToLinearHalf[i] = nc41_float_to_half(lin);
        }
    });
}

void nc41_free_buffer(void* ptr) {
    if (ptr != nullptr) {
        std::free(ptr);
    }
}

Nc41RawDecodeResult nc41_convert_rgba8_to_half(const uint8_t* rgbaPixels, int width, int height) {
    nc41_init_half_luts();
    Nc41RawDecodeResult result;
    if (!rgbaPixels || width <= 0 || height <= 0) {
        result.error = "Invalid bitmap data";
        return result;
    }

    const size_t pixelCount = static_cast<size_t>(width) * static_cast<size_t>(height);
    const size_t byteSize = pixelCount * 4 * sizeof(uint16_t);
    uint16_t* halfBuf = static_cast<uint16_t*>(std::malloc(byteSize));
    if (!halfBuf) {
        result.error = "Out of native memory allocating RGBA16F bitmap buffer";
        return result;
    }

    double sumR = 0.0, sumG = 0.0, sumB = 0.0, sumW = 0.0;
    for (size_t i = 0; i < pixelCount; ++i) {
        const size_t sIdx = i * 4;
        const uint32_t r8 = rgbaPixels[sIdx + 0];
        const uint32_t g8 = rgbaPixels[sIdx + 1];
        const uint32_t b8 = rgbaPixels[sIdx + 2];

        halfBuf[sIdx + 0] = gU8SrgbToLinearHalf[r8];
        halfBuf[sIdx + 1] = gU8SrgbToLinearHalf[g8];
        halfBuf[sIdx + 2] = gU8SrgbToLinearHalf[b8];
        halfBuf[sIdx + 3] = NC41_HALF_ONE;

        if ((i & 15u) == 0u) {
            accumulateNeutralPatchSample(
                gU8SrgbToLinearFloat[r8],
                gU8SrgbToLinearFloat[g8],
                gU8SrgbToLinearFloat[b8],
                sumR, sumG, sumB, sumW
            );
        }
    }

    result.width = width;
    result.height = height;
    result.halfBuffer = halfBuf;
    result.byteSize = byteSize;
    result.cameraModel = "IMG";
    result.dynamicRange = 100;
    finalizeStandardImageWbGains(
        sumR, sumG, sumB, sumW,
        result.wbWhiteR, result.wbWhiteG, result.wbWhiteB,
        result.wbAmbR, result.wbAmbG, result.wbAmbB
    );
    return result;
}

Nc41RawDecodeResult nc41_convert_argb_to_half(const uint32_t* argbPixels, int width, int height) {
    nc41_init_half_luts();
    Nc41RawDecodeResult result;
    if (!argbPixels || width <= 0 || height <= 0) {
        result.error = "Invalid bitmap data";
        return result;
    }

    const size_t pixelCount = static_cast<size_t>(width) * static_cast<size_t>(height);
    const size_t byteSize = pixelCount * 4 * sizeof(uint16_t);
    uint16_t* halfBuf = static_cast<uint16_t*>(std::malloc(byteSize));
    if (!halfBuf) {
        result.error = "Out of native memory allocating RGBA16F bitmap buffer";
        return result;
    }

    double sumR = 0.0, sumG = 0.0, sumB = 0.0, sumW = 0.0;
    for (size_t i = 0; i < pixelCount; ++i) {
        const uint32_t c = argbPixels[i];
        const uint32_t r8 = (c >> 16) & 0xFFu;
        const uint32_t g8 = (c >> 8) & 0xFFu;
        const uint32_t b8 = c & 0xFFu;

        const size_t dIdx = i * 4;
        halfBuf[dIdx + 0] = gU8SrgbToLinearHalf[r8];
        halfBuf[dIdx + 1] = gU8SrgbToLinearHalf[g8];
        halfBuf[dIdx + 2] = gU8SrgbToLinearHalf[b8];
        halfBuf[dIdx + 3] = NC41_HALF_ONE;

        if ((i & 15u) == 0u) {
            accumulateNeutralPatchSample(
                gU8SrgbToLinearFloat[r8],
                gU8SrgbToLinearFloat[g8],
                gU8SrgbToLinearFloat[b8],
                sumR, sumG, sumB, sumW
            );
        }
    }

    result.width = width;
    result.height = height;
    result.halfBuffer = halfBuf;
    result.byteSize = byteSize;
    result.cameraModel = "IMG";
    result.dynamicRange = 100;
    finalizeStandardImageWbGains(
        sumR, sumG, sumB, sumW,
        result.wbWhiteR, result.wbWhiteG, result.wbWhiteB,
        result.wbAmbR, result.wbAmbG, result.wbAmbB
    );
    return result;
}

Nc41RawDecodeResult nc41_decode_raw_file(const char* path, bool halfSize) {
    nc41_init_half_luts();
    Nc41RawDecodeResult result;
    if (!path || path[0] == '\0') {
        result.error = "Invalid file path";
        return result;
    }

    LibRaw processor;

    // Configure LibRaw for accurate linear output suitable for Fujifilm 3D LUT pipeline
    processor.imgdata.params.use_camera_wb = 1;
    processor.imgdata.params.use_auto_wb = 0;
    processor.imgdata.params.output_color = 1;        // sRGB primaries
    processor.imgdata.params.output_bps = 16;         // 16-bit precision for smooth grading
    processor.imgdata.params.gamm[0] = 1.0;           // Pure linear output (gamma = 1.0)
    processor.imgdata.params.gamm[1] = 1.0;
    processor.imgdata.params.no_auto_bright = 1;      // Preserve highlight headroom for DR/Highlight
    processor.imgdata.params.highlight = 2;           // Blend highlight recovery
    processor.imgdata.params.half_size = halfSize ? 1 : 0;
    processor.imgdata.params.user_qual = halfSize ? 1 : 3;

    int ret = processor.open_file(path);
    if (ret != LIBRAW_SUCCESS) {
        result.error = std::string("LibRaw open_file failed: ") + libraw_strerror(ret);
        return result;
    }

    ret = processor.unpack();
    if (ret != LIBRAW_SUCCESS) {
        result.error = std::string("LibRaw unpack failed: ") + libraw_strerror(ret);
        processor.recycle();
        return result;
    }

    result.cameraModel = std::string(processor.imgdata.idata.make) + " " +
                         std::string(processor.imgdata.idata.model);
    result.iso = processor.imgdata.other.iso_speed;
    result.shutter = processor.imgdata.other.shutter;
    result.aperture = processor.imgdata.other.aperture;
    result.focalLength = processor.imgdata.other.focal_len;

    int dr = 100;
    if (processor.imgdata.makernotes.fuji.DevelopmentDynamicRange > 0) {
        dr = processor.imgdata.makernotes.fuji.DevelopmentDynamicRange;
    } else if (processor.imgdata.makernotes.fuji.AutoDynamicRange > 0) {
        dr = processor.imgdata.makernotes.fuji.AutoDynamicRange;
    }
    result.dynamicRange = dr;

    const float camMulR = processor.imgdata.color.cam_mul[0];
    const float camMulG = processor.imgdata.color.cam_mul[1];
    const float camMulB = processor.imgdata.color.cam_mul[2];
    const float preMulR = processor.imgdata.color.pre_mul[0];
    const float preMulG = processor.imgdata.color.pre_mul[1];
    const float preMulB = processor.imgdata.color.pre_mul[2];

    ret = processor.dcraw_process();
    if (ret != LIBRAW_SUCCESS) {
        result.error = std::string("LibRaw dcraw_process failed: ") + libraw_strerror(ret);
        processor.recycle();
        return result;
    }

    int errCode = 0;
    libraw_processed_image_t* img = processor.dcraw_make_mem_image(&errCode);
    // Free LibRaw internal buffers immediately after mem_image is produced
    processor.recycle();

    if (!img || errCode != LIBRAW_SUCCESS) {
        result.error = std::string("LibRaw make_mem_image failed: ") + libraw_strerror(errCode);
        return result;
    }

    const int width = img->width;
    const int height = img->height;
    const int stride = img->colors;
    const size_t pixelCount = static_cast<size_t>(width) * static_cast<size_t>(height);
    const size_t byteSize = pixelCount * 4 * sizeof(uint16_t); // RGBA16F (8 bytes/pixel)

    // Allocate in C++ native heap (0 bytes on managed heap -> prevents OOM on 24MP/40MP export)
    uint16_t* halfBuf = static_cast<uint16_t*>(std::malloc(byteSize));
    if (!halfBuf) {
        LibRaw::dcraw_clear_mem(img);
        result.error = "Out of native memory allocating RGBA16F buffer";
        return result;
    }

    double sumR = 0.0, sumG = 0.0, sumB = 0.0, sumW = 0.0;

    if (img->bits == 16 && stride >= 3) {
        const uint16_t* src = reinterpret_cast<const uint16_t*>(img->data);
        const float inv65535 = 1.0f / 65535.0f;
        for (int y = 0; y < height; ++y) {
            const size_t rowStart = static_cast<size_t>(y) * static_cast<size_t>(width);
            const bool sampleRow = ((y & 3) == 0);
            for (int x = 0; x < width; ++x) {
                const size_t sIdx = (rowStart + static_cast<size_t>(x)) * static_cast<size_t>(stride);
                const size_t dIdx = (rowStart + static_cast<size_t>(x)) * 4;
                const uint16_t r16 = src[sIdx + 0];
                const uint16_t g16 = src[sIdx + 1];
                const uint16_t b16 = src[sIdx + 2];

                halfBuf[dIdx + 0] = gU16ToHalf[r16];
                halfBuf[dIdx + 1] = gU16ToHalf[g16];
                halfBuf[dIdx + 2] = gU16ToHalf[b16];
                halfBuf[dIdx + 3] = NC41_HALF_ONE;

                if (sampleRow && ((x & 3) == 0)) {
                    accumulateNeutralPatchSample(
                        r16 * inv65535,
                        g16 * inv65535,
                        b16 * inv65535,
                        sumR, sumG, sumB, sumW
                    );
                }
            }
        }
    } else if (img->bits == 8 && stride >= 3) {
        const uint8_t* src = reinterpret_cast<const uint8_t*>(img->data);
        const float inv255 = 1.0f / 255.0f;
        for (int y = 0; y < height; ++y) {
            const size_t rowStart = static_cast<size_t>(y) * static_cast<size_t>(width);
            const bool sampleRow = ((y & 3) == 0);
            for (int x = 0; x < width; ++x) {
                const size_t sIdx = (rowStart + static_cast<size_t>(x)) * static_cast<size_t>(stride);
                const size_t dIdx = (rowStart + static_cast<size_t>(x)) * 4;
                const uint8_t r8 = src[sIdx + 0];
                const uint8_t g8 = src[sIdx + 1];
                const uint8_t b8 = src[sIdx + 2];

                halfBuf[dIdx + 0] = gU8LinearToHalf[r8];
                halfBuf[dIdx + 1] = gU8LinearToHalf[g8];
                halfBuf[dIdx + 2] = gU8LinearToHalf[b8];
                halfBuf[dIdx + 3] = NC41_HALF_ONE;

                if (sampleRow && ((x & 3) == 0)) {
                    accumulateNeutralPatchSample(
                        r8 * inv255,
                        g8 * inv255,
                        b8 * inv255,
                        sumR, sumG, sumB, sumW
                    );
                }
            }
        }
    } else {
        LibRaw::dcraw_clear_mem(img);
        std::free(halfBuf);
        result.error = "Unsupported LibRaw image format";
        return result;
    }

    LibRaw::dcraw_clear_mem(img);

    // Compute physical Fujifilm White Priority & Ambiance Priority linear RGB gains
    float wbWhiteR = 1.0f, wbWhiteG = 1.0f, wbWhiteB = 1.0f;
    float wbAmbR = 1.0f, wbAmbG = 1.0f, wbAmbB = 1.0f;

    const bool hasMeta = (camMulR > 0.0f && camMulG > 0.0f && camMulB > 0.0f &&
                          preMulR > 0.0f && preMulG > 0.0f && preMulB > 0.0f);

    float warmRatio = 1.0f;
    float dayOverCamR = 1.0f;
    float dayOverCamB = 1.0f;
    if (hasMeta) {
        const float camR = camMulR / camMulG;
        const float camB = camMulB / camMulG;
        const float dayR = preMulR / preMulG;
        const float dayB = preMulB / preMulG;
        dayOverCamR = dayR / std::max(camR, 0.05f);
        dayOverCamB = dayB / std::max(camB, 0.05f);
        warmRatio = (camB / std::max(dayB, 0.05f)) / std::max(camR / std::max(dayR, 0.05f), 0.1f);
    }

    float resR = 1.0f, resB = 1.0f, imgWarmth = 1.0f;
    if (sumW > 1e-4 && sumR > 1e-5 && sumG > 1e-5 && sumB > 1e-5) {
        const float avgR = static_cast<float>(sumR / sumW);
        const float avgG = static_cast<float>(sumG / sumW);
        const float avgB = static_cast<float>(sumB / sumW);
        resR = avgG / avgR;
        resB = avgG / avgB;
        imgWarmth = avgR / avgB;
    }

    const float warmFactor = clampf((warmRatio - 1.05f) / 1.35f, 0.0f, 1.0f);
    const float patchR = clampf(resR, 0.80f, 1.18f);
    const float patchB = clampf(resB, 0.84f, 1.28f);
    const float patchW = 0.45f + 0.40f * warmFactor;

    wbWhiteR = clampf((1.0f * (1.0f - patchW) + patchR * patchW) * (1.0f - 0.10f * warmFactor), 0.72f, 1.25f);
    wbWhiteG = 1.0f;
    wbWhiteB = clampf((1.0f * (1.0f - patchW) + patchB * patchW) * (1.0f + 0.14f * warmFactor), 0.78f, 1.42f);
    normalizeLuma(wbWhiteR, wbWhiteG, wbWhiteB);

    if (hasMeta && warmRatio > 1.06f) {
        const float relax = 0.38f * clampf((warmRatio - 1.06f) / 0.90f, 0.0f, 1.0f);
        wbAmbR = clampf(std::pow(dayOverCamR, relax), 0.85f, 1.45f);
        wbAmbG = 1.0f;
        wbAmbB = clampf(std::pow(dayOverCamB, relax), 0.62f, 1.15f);
    } else {
        const float extra = 0.025f * clampf((imgWarmth - 1.0f) / 0.25f, 0.0f, 1.0f);
        wbAmbR = 1.0f + extra;
        wbAmbG = 1.0f;
        wbAmbB = 1.0f - extra * 0.85f;
    }
    normalizeLuma(wbAmbR, wbAmbG, wbAmbB);

    result.width = width;
    result.height = height;
    result.halfBuffer = halfBuf;
    result.byteSize = byteSize;
    result.wbWhiteR = wbWhiteR;
    result.wbWhiteG = wbWhiteG;
    result.wbWhiteB = wbWhiteB;
    result.wbAmbR = wbAmbR;
    result.wbAmbG = wbAmbG;
    result.wbAmbB = wbAmbB;
    return result;
}

bool nc41_demosaic_bayer_preview(
    const uint8_t* rawBase,
    size_t rawCap,
    int rawWidth,
    int rawHeight,
    int rowStrideBytes,
    int cfaPattern,
    const float blackLevels[4],
    float whiteLevel,
    const float wbMul[3],
    const float camToSrgb[9],
    const float* lscMap,
    int lscCols,
    int lscRows,
    int quadStep,
    uint16_t* outHalf,
    size_t outCapBytes,
    int outWidth,
    int outHeight,
    float outWbStats[6]
) {
    nc41_init_half_luts();
    if (!rawBase || !outHalf || rawWidth < 4 || rawHeight < 4 || outWidth < 2 || outHeight < 2) {
        return false;
    }

    const size_t neededOutBytes = static_cast<size_t>(outWidth) * static_cast<size_t>(outHeight) * 4u * sizeof(uint16_t);
    if (outCapBytes < neededOutBytes) {
        return false;
    }

    const float bl0 = blackLevels ? blackLevels[0] : 0.0f;
    const float bl1 = blackLevels ? blackLevels[1] : 0.0f;
    const float bl2 = blackLevels ? blackLevels[2] : 0.0f;
    const float bl3 = blackLevels ? blackLevels[3] : 0.0f;

    const float inv0 = 1.0f / std::max(whiteLevel - bl0, 1.0f);
    const float inv1 = 1.0f / std::max(whiteLevel - bl1, 1.0f);
    const float inv2 = 1.0f / std::max(whiteLevel - bl2, 1.0f);
    const float inv3 = 1.0f / std::max(whiteLevel - bl3, 1.0f);

    const float wbR = wbMul ? wbMul[0] : 1.0f;
    const float wbG = wbMul ? wbMul[1] : 1.0f;
    const float wbB = wbMul ? wbMul[2] : 1.0f;

    const float m0 = camToSrgb ? camToSrgb[0] : 1.0f;
    const float m1 = camToSrgb ? camToSrgb[1] : 0.0f;
    const float m2 = camToSrgb ? camToSrgb[2] : 0.0f;
    const float m3 = camToSrgb ? camToSrgb[3] : 0.0f;
    const float m4 = camToSrgb ? camToSrgb[4] : 1.0f;
    const float m5 = camToSrgb ? camToSrgb[5] : 0.0f;
    const float m6 = camToSrgb ? camToSrgb[6] : 0.0f;
    const float m7 = camToSrgb ? camToSrgb[7] : 0.0f;
    const float m8 = camToSrgb ? camToSrgb[8] : 1.0f;

    const bool useLsc = (lscMap != nullptr && lscCols >= 2 && lscRows >= 2);
    const int safeQuadStep = std::max(1, quadStep);
    const int stepPx = safeQuadStep * 2;
    const int maxSy = rawHeight - 2;
    const int maxSx = rawWidth - 2;
    const float invOutW = (outWidth > 1) ? (1.0f / static_cast<float>(outWidth - 1)) : 0.0f;
    const float invOutH = (outHeight > 1) ? (1.0f / static_cast<float>(outHeight - 1)) : 0.0f;

    double sumR = 0.0, sumG = 0.0, sumB = 0.0, sumW = 0.0;

    for (int oy = 0; oy < outHeight; ++oy) {
        int sy = oy * stepPx;
        if (sy > maxSy) sy = maxSy & ~1;
        const size_t off0 = static_cast<size_t>(sy) * static_cast<size_t>(rowStrideBytes);
        const size_t off1 = static_cast<size_t>(sy + 1) * static_cast<size_t>(rowStrideBytes);
        if (off1 + static_cast<size_t>(rawWidth) * 2u > rawCap) break;

        const uint16_t* row0 = reinterpret_cast<const uint16_t*>(rawBase + off0);
        const uint16_t* row1 = reinterpret_cast<const uint16_t*>(rawBase + off1);
        uint16_t* dstRow = outHalf + static_cast<size_t>(oy) * static_cast<size_t>(outWidth) * 4u;

        int ly0 = 0, ly1 = 0;
        float fy = 0.0f;
        if (useLsc) {
            const float gy = (static_cast<float>(oy) * invOutH) * static_cast<float>(lscRows - 1);
            ly0 = std::min(static_cast<int>(gy), lscRows - 1);
            ly1 = std::min(ly0 + 1, lscRows - 1);
            fy = gy - static_cast<float>(ly0);
        }

        for (int ox = 0; ox < outWidth; ++ox) {
            int sx = ox * stepPx;
            if (sx > maxSx) sx = maxSx & ~1;

            const float v00 = std::max(0.0f, (static_cast<float>(row0[sx])     - bl0) * inv0);
            const float v10 = std::max(0.0f, (static_cast<float>(row0[sx + 1]) - bl1) * inv1);
            const float v01 = std::max(0.0f, (static_cast<float>(row1[sx])     - bl2) * inv2);
            const float v11 = std::max(0.0f, (static_cast<float>(row1[sx + 1]) - bl3) * inv3);

            float r, g1, g2, b;
            switch (cfaPattern) {
                case 0: // RGGB
                    r = v00; g1 = v10; g2 = v01; b = v11;
                    break;
                case 1: // GRBG
                    g1 = v00; r = v10; b = v01; g2 = v11;
                    break;
                case 2: // GBRG
                    g1 = v00; b = v10; r = v01; g2 = v11;
                    break;
                case 3: // BGGR
                default:
                    b = v00; g1 = v10; g2 = v01; r = v11;
                    break;
            }

            if (useLsc) {
                const float gx = (static_cast<float>(ox) * invOutW) * static_cast<float>(lscCols - 1);
                const int lx0 = std::min(static_cast<int>(gx), lscCols - 1);
                const int lx1 = std::min(lx0 + 1, lscCols - 1);
                const float fx = gx - static_cast<float>(lx0);
                const float w00 = (1.0f - fx) * (1.0f - fy);
                const float w10 = fx * (1.0f - fy);
                const float w01 = (1.0f - fx) * fy;
                const float w11 = fx * fy;

                const float* c00 = lscMap + (ly0 * lscCols + lx0) * 4;
                const float* c10 = lscMap + (ly0 * lscCols + lx1) * 4;
                const float* c01 = lscMap + (ly1 * lscCols + lx0) * 4;
                const float* c11 = lscMap + (ly1 * lscCols + lx1) * 4;

                const float gR  = c00[0] * w00 + c10[0] * w10 + c01[0] * w01 + c11[0] * w11;
                const float gGe = c00[1] * w00 + c10[1] * w10 + c01[1] * w01 + c11[1] * w11;
                const float gGo = c00[2] * w00 + c10[2] * w10 + c01[2] * w01 + c11[2] * w11;
                const float gB  = c00[3] * w00 + c10[3] * w10 + c01[3] * w01 + c11[3] * w11;

                r  *= gR;
                g1 *= gGe;
                g2 *= gGo;
                b  *= gB;
            }

            const float cr = clampf(r * wbR, 0.0f, 1.0f);
            const float cg = clampf(0.5f * (g1 + g2) * wbG, 0.0f, 1.0f);
            const float cb = clampf(b * wbB, 0.0f, 1.0f);

            const float sr = clampf(m0 * cr + m1 * cg + m2 * cb, 0.0f, 1.0f);
            const float sg = clampf(m3 * cr + m4 * cg + m5 * cb, 0.0f, 1.0f);
            const float sb = clampf(m6 * cr + m7 * cg + m8 * cb, 0.0f, 1.0f);

            const size_t dIdx = static_cast<size_t>(ox) * 4u;
            dstRow[dIdx + 0] = gU16ToHalf[static_cast<int>(sr * 65535.0f + 0.5f)];
            dstRow[dIdx + 1] = gU16ToHalf[static_cast<int>(sg * 65535.0f + 0.5f)];
            dstRow[dIdx + 2] = gU16ToHalf[static_cast<int>(sb * 65535.0f + 0.5f)];
            dstRow[dIdx + 3] = NC41_HALF_ONE;

            if (((ox | oy) & 7) == 0) {
                const float cMax = std::max(sr, std::max(sg, sb));
                const float cMin = std::min(sr, std::min(sg, sb));
                const float luma = 0.2126f * sr + 0.7152f * sg + 0.0722f * sb;
                if (luma > 0.04f && cMax < 0.90f) {
                    const float chroma = (cMax > 1e-4f) ? ((cMax - cMin) / cMax) : 1.0f;
                    if (chroma < 0.38f) {
                        const float neut = 1.0f - (chroma / 0.38f);
                        const float w = neut * neut * luma;
                        sumR += sr * w;
                        sumG += sg * w;
                        sumB += sb * w;
                        sumW += w;
                    }
                }
            }
        }
    }

    if (outWbStats) {
        float wpR = 1.0f, wpG = 1.0f, wpB = 1.0f;
        float ambR = 1.0f, ambG = 1.0f, ambB = 1.0f;
        if (sumW > 1e-4 && sumR > 1e-5 && sumG > 1e-5 && sumB > 1e-5) {
            const float avgR = static_cast<float>(sumR / sumW);
            const float avgG = static_cast<float>(sumG / sumW);
            const float avgB = static_cast<float>(sumB / sumW);
            const float imgWarmth = avgR / avgB;

            wpR = clampf(1.0f + (avgG / avgR - 1.0f) * 0.65f, 0.76f, 1.24f);
            wpG = 1.0f;
            wpB = clampf(1.0f + (avgG / avgB - 1.0f) * 0.65f, 0.80f, 1.38f);
            normalizeLuma(wpR, wpG, wpB);

            const float extra = 0.055f * clampf((imgWarmth - 1.02f) / 0.35f, 0.0f, 1.0f);
            ambR = 1.0f + extra;
            ambG = 1.0f;
            ambB = 1.0f - extra * 0.85f;
            normalizeLuma(ambR, ambG, ambB);
        }
        outWbStats[0] = wpR;
        outWbStats[1] = wpG;
        outWbStats[2] = wpB;
        outWbStats[3] = ambR;
        outWbStats[4] = ambG;
        outWbStats[5] = ambB;
    }

    return true;
}
