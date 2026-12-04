#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#ifdef __cplusplus
extern "C" {
#endif

// Precomputed 128 KB LUTs for ultra-fast u16/u8 -> linear FP16 conversion
extern uint16_t gU16ToHalf[65536];
extern uint16_t gU8LinearToHalf[256];
extern uint16_t gU8SrgbToLinearHalf[256];
extern float gU8SrgbToLinearFloat[256];

static constexpr uint16_t NC41_HALF_ONE = 0x3C00u; // 1.0 in IEEE-754 half-float

void nc41_init_half_luts();
uint16_t nc41_float_to_half(float f);
void nc41_free_buffer(void* ptr);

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
);

#ifdef __cplusplus
}
#endif

struct Nc41RawDecodeResult {
    int width = 0;
    int height = 0;
    uint16_t* halfBuffer = nullptr;
    size_t byteSize = 0;
    std::string cameraModel;
    float iso = 0.0f;
    float shutter = 0.0f;
    float aperture = 0.0f;
    float focalLength = 0.0f;
    int dynamicRange = 100;
    std::string error;
    float wbWhiteR = 1.0f;
    float wbWhiteG = 1.0f;
    float wbWhiteB = 1.0f;
    float wbAmbR = 1.0f;
    float wbAmbG = 1.0f;
    float wbAmbB = 1.0f;

    bool ok() const {
        return error.empty() && halfBuffer != nullptr && width > 0 && height > 0;
    }
};

Nc41RawDecodeResult nc41_decode_raw_file(const char* path, bool halfSize);
Nc41RawDecodeResult nc41_convert_rgba8_to_half(const uint8_t* rgbaPixels, int width, int height);
Nc41RawDecodeResult nc41_convert_argb_to_half(const uint32_t* argbPixels, int width, int height);
