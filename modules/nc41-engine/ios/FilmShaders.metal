#include <metal_stdlib>
using namespace metal;

struct FilmVertexIn {
    float2 position [[attribute(0)]];
    float2 texCoord [[attribute(1)]];
};

struct FilmVertexOut {
    float4 position [[position]];
    float2 texCoord;
};

struct FilmUniforms {
    float scaleX;
    float scaleY;
    float offsetX;
    float offsetY;
    int flipY;

    float texelSizeX;
    float texelSizeY;
    int hasLut;
    float lutSize;
    float lutStrength;
    int lutExpectsSrgb;
    int showOriginal;
    int livePreviewMode;
    int inputIsSrgb;

    float exposureEv;
    int wbMode;             // 0 = Auto, 1 = White Priority, 2 = Ambiance Priority, 3 = Kelvin
    float wbKelvin;         // 2500.0 .. 10000.0
    float wbWhiteR;
    float wbWhiteG;
    float wbWhiteB;
    float wbAmbR;
    float wbAmbG;
    float wbAmbB;
    float wbRed;            // -9 .. +9
    float wbBlue;           // -9 .. +9
    int drMode;             // 0 = DR100, 1 = DR200, 2 = DR400
    float highlightTone;    // -2.0 .. +4.0 (0.5 step)
    float shadowTone;       // -2.0 .. +4.0 (0.5 step)
    float color;            // -4 .. +4
    int colorChrome;        // 0 = Off, 1 = Weak, 2 = Strong
    int colorChromeBlue;    // 0 = Off, 1 = Weak, 2 = Strong
    float clarity;          // -5 .. +5
    float sharpness;        // -4 .. +4
    float noiseReduction;   // -4 .. +4
    int grainMode;          // 0 = Off, 1 = Weak, 2 = Strong
    int grainSize;          // 0 = Small, 1 = Large
};

constant float3 LUMA_WEIGHTS = float3(0.2126f, 0.7152f, 0.0722f);

inline float getLuma(float3 c) {
    return dot(c, LUMA_WEIGHTS);
}

inline float glMod(float x, float y) {
    return x - y * floor(x / y);
}

// Metal's native smoothstep requires edge0 < edge1; this mirrors GLSL behavior for descending edges too.
inline float smoothstepSafe(float edge0, float edge1, float x) {
    if (edge0 < edge1) {
        return smoothstep(edge0, edge1, x);
    }
    float t = clamp((x - edge0) / min(edge1 - edge0, -1e-6f), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

inline float3 linearToSrgb(float3 c) {
    float3 clamped = max(c, float3(0.0f));
    float3 lo = clamped * 12.92f;
    float3 hi = 1.055f * pow(max(clamped, float3(1e-6f)), float3(1.0f / 2.4f)) - 0.055f;
    return mix(lo, hi, step(float3(0.0031308f), clamped));
}

inline float3 srgbToLinear(float3 c) {
    float3 clamped = max(c, float3(0.0f));
    float3 lo = clamped / 12.92f;
    float3 hi = pow(max((clamped + 0.055f) / 1.055f, float3(1e-6f)), float3(2.4f));
    return mix(lo, hi, step(float3(0.04045f), clamped));
}

// Planckian locus blackbody approximation (Tanner Helland) -> Linear RGB
inline float3 kelvinToLinearRgb(float kelvin) {
    float t = clamp(kelvin, 1500.0f, 15000.0f) / 100.0f;
    float r;
    float g;
    float b;

    if (t <= 66.0f) {
        r = 1.0f;
        g = clamp((99.4708025861f * log(max(t, 1.0f)) - 161.1195681661f) / 255.0f, 0.0f, 1.0f);
        if (t <= 19.0f) {
            b = 0.0f;
        } else {
            b = clamp((138.5177312231f * log(max(t - 10.0f, 1.0f)) - 305.0447927307f) / 255.0f, 0.0f, 1.0f);
        }
    } else {
        r = clamp((329.698727446f * pow(max(t - 60.0f, 0.01f), -0.1332047592f)) / 255.0f, 0.0f, 1.0f);
        g = clamp((288.1221695283f * pow(max(t - 60.0f, 0.01f), -0.0755148492f)) / 255.0f, 0.0f, 1.0f);
        b = 1.0f;
    }
    return max(srgbToLinear(float3(r, g, b)), float3(0.01f));
}

inline float rgbToHue(float3 c) {
    float cMax = max(c.r, max(c.g, c.b));
    float cMin = min(c.r, min(c.g, c.b));
    float d = cMax - cMin;
    if (d < 0.0001f) return 0.0f;
    float h;
    if (cMax == c.r) {
        h = glMod((c.g - c.b) / d, 6.0f);
    } else if (cMax == c.g) {
        h = ((c.b - c.r) / d) + 2.0f;
    } else {
        h = ((c.r - c.g) / d) + 4.0f;
    }
    h /= 6.0f;
    return h < 0.0f ? h + 1.0f : h;
}

inline float3 sampleLinearBase(texture2d<float> img, sampler s, float2 uv, constant FilmUniforms& u) {
    float3 px = img.sample(s, uv).rgb;
    return (u.inputIsSrgb != 0) ? srgbToLinear(clamp(px, 0.0f, 1.0f)) : px;
}

// Step 1: Linear Exposure + WB Mode (Auto / White / Ambiance / Kelvin) + Fuji WB Shift (R/B)
inline float3 applyExposureAndWb(float3 lin, constant FilmUniforms& u) {
    float totalEv = (u.inputIsSrgb != 0) ? u.exposureEv : (u.exposureEv + 1.0f);
    float3 c = lin * exp2(totalEv);

    if (u.inputIsSrgb == 0) {
        if (u.wbMode == 1) {
            c *= float3(u.wbWhiteR, u.wbWhiteG, u.wbWhiteB);
        } else if (u.wbMode == 2) {
            c *= float3(u.wbAmbR, u.wbAmbG, u.wbAmbB);
        } else if (u.wbMode == 3) {
            float3 ref5500 = kelvinToLinearRgb(5500.0f);
            float3 targetK = kelvinToLinearRgb(u.wbKelvin);
            float3 kGain = ref5500 / targetK;
            float norm = max(dot(kGain, LUMA_WEIGHTS), 0.001f);
            kGain /= norm;
            c *= mix(float3(1.0f), kGain, 0.78f);
        }
    } else if (u.wbMode == 3) {
        float3 ref5500 = kelvinToLinearRgb(5500.0f);
        float3 targetK = kelvinToLinearRgb(u.wbKelvin);
        float3 kGain = ref5500 / targetK;
        float norm = max(dot(kGain, LUMA_WEIGHTS), 0.001f);
        kGain /= norm;
        c *= mix(float3(1.0f), kGain, 0.78f);
    }

    // Fuji WB Shift R (-9..+9) & B (-9..+9)
    float rGain = exp2(u.wbRed * 0.032f);
    float bGain = exp2(u.wbBlue * 0.032f);
    float gGain = exp2(-(u.wbRed + u.wbBlue) * 0.008f);
    float3 wbVec = float3(rGain, gGain, bGain);
    if (u.inputIsSrgb != 0) {
        wbVec /= max(getLuma(wbVec), 0.001f);
    }
    c *= wbVec;
    return max(c, float3(0.0f));
}

// Step 2: Fujifilm DR100 / DR200 / DR400 Filmic Highlight Rolloff
inline float3 applyDynamicRange(float3 lin, constant FilmUniforms& u) {
    if (u.inputIsSrgb != 0) {
        if (u.drMode == 1) {
            return lin / (1.0f + max(lin - 0.65f, float3(0.0f)) * 0.30f);
        } else if (u.drMode == 2) {
            return lin / (1.0f + max(lin - 0.55f, float3(0.0f)) * 0.45f);
        }
        return lin;
    }

    if (u.drMode == 0) {
        return lin / (1.0f + max(lin - 0.85f, float3(0.0f)) * 0.35f);
    }
    float drBoost = (u.drMode == 1) ? 1.45f : 2.05f;
    float knee = (u.drMode == 1) ? 0.55f : 0.42f;
    float3 lifted = lin * drBoost;
    float3 excess = max(lifted - knee, float3(0.0f));
    float3 compressed = knee + (1.0f - knee) * (excess / (excess + (1.0f - knee) * 1.15f));
    return mix(lifted, compressed, step(float3(knee), lifted));
}

// Step 3: Edge-Preserving Bilateral Luma Noise Reduction (in Linear space)
inline float3 sampleLinearWithNr(texture2d<float> img, sampler s, float2 uv, constant FilmUniforms& u) {
    float3 center = applyDynamicRange(applyExposureAndWb(sampleLinearBase(img, s, uv, u), u), u);
    if (u.livePreviewMode != 0 || u.noiseReduction <= -3.5f) {
        return center;
    }
    float strength = clamp((u.noiseReduction + 4.0f) / 8.0f, 0.0f, 1.0f);
    if (strength < 0.05f) return center;

    float sigmaRange = mix(0.015f, 0.10f, strength);
    float centerLuma = getLuma(center);
    float3 accum = center;
    float wSum = 1.0f;

    float2 texel = float2(u.texelSizeX, u.texelSizeY);
    const float2 offsets[8] = {
        float2(-1.0f, -1.0f), float2(0.0f, -1.0f), float2(1.0f, -1.0f),
        float2(-1.0f,  0.0f),                      float2(1.0f,  0.0f),
        float2(-1.0f,  1.0f), float2(0.0f,  1.0f), float2(1.0f,  1.0f)
    };

    for (int i = 0; i < 8; i++) {
        float3 neighbor = applyDynamicRange(
            applyExposureAndWb(sampleLinearBase(img, s, uv + offsets[i] * texel, u), u),
            u
        );
        float diff = abs(getLuma(neighbor) - centerLuma);
        float rangeW = exp(-(diff * diff) / (2.0f * sigmaRange * sigmaRange));
        float spatialW = (abs(offsets[i].x) + abs(offsets[i].y) > 1.5f) ? 0.5f : 0.85f;
        float w = rangeW * spatialW * strength;
        accum += neighbor * w;
        wSum += w;
    }
    return accum / wSum;
}

// Step 4: 3D LUT Lookup with exact half-texel alignment
inline float3 apply3DLut(texture3d<float> lutTex, sampler s, float3 color, constant FilmUniforms& u) {
    if (u.hasLut == 0 || u.lutSize < 2.0f) return color;
    float3 clamped = clamp(color, 0.0f, 1.0f);
    float3 lutCoord = (clamped * (u.lutSize - 1.0f) + 0.5f) / u.lutSize;
    float3 graded = lutTex.sample(s, lutCoord).rgb;
    return mix(color, graded, u.lutStrength);
}

// Step 5: Fuji Highlight Tone, Shadow Tone, Color (Vibrance), Color Chrome & FX Blue
inline float3 applyToneAndColor(float3 srgb, constant FilmUniforms& u) {
    float luma = getLuma(srgb);

    // Shadow curve (-2.0 .. +4.0): Fuji '+' deepens shadows, '-' lifts shadows
    float wShadow = smoothstepSafe(0.58f, 0.05f, luma) * smoothstepSafe(0.0f, 0.08f, luma);
    float shadowDelta = -u.shadowTone * 0.042f * wShadow;

    // Highlight curve (-2.0 .. +4.0): Fuji '+' pushes highlights harder, '-' softens them
    float wHigh = smoothstepSafe(0.42f, 0.95f, luma) * (1.0f - smoothstepSafe(0.95f, 1.0f, luma) * 0.4f);
    float highDelta = u.highlightTone * 0.042f * wHigh;

    float newLuma = clamp(luma + shadowDelta + highDelta, 0.0f, 1.0f);
    float scale = (luma > 0.0001f) ? (newLuma / luma) : 1.0f;
    float3 toned = mix(srgb + (newLuma - luma), srgb * scale, 0.65f);
    toned = clamp(toned, 0.0f, 1.0f);

    // Fuji Color (-4 .. +4): Vibrance-weighted saturation
    if (abs(u.color) > 0.01f) {
        float cMax = max(toned.r, max(toned.g, toned.b));
        float cMin = min(toned.r, min(toned.g, toned.b));
        float sat = cMax - cMin;
        float vibranceWeight = (u.color > 0.0f) ? (1.0f - sat * 0.55f) : 1.0f;
        float satFactor = 1.0f + (u.color * 0.115f * vibranceWeight);
        float tLuma = getLuma(toned);
        toned = clamp(mix(float3(tLuma), toned, satFactor), 0.0f, 1.0f);
    }

    // Color Chrome Effect (Off / Weak / Strong): Deepens luminance & contrast in highly saturated hues
    if (u.colorChrome > 0) {
        float cMax = max(toned.r, max(toned.g, toned.b));
        float cMin = min(toned.r, min(toned.g, toned.b));
        float chroma = cMax - cMin;
        float tLuma = getLuma(toned);

        float satMask = smoothstepSafe(0.16f, 0.70f, chroma);
        float lumaMask = smoothstepSafe(0.04f, 0.20f, tLuma) * (1.0f - smoothstepSafe(0.88f, 1.0f, tLuma) * 0.45f);
        float strength = (u.colorChrome == 1) ? 0.26f : 0.50f;
        float gammaBoost = 1.0f + strength * satMask * lumaMask;

        toned = pow(max(toned, float3(0.0001f)), float3(gammaBoost));
        toned = clamp(toned, 0.0f, 1.0f);
    }

    // Color Chrome FX Blue (Off / Weak / Strong): Deepens sky & cobalt blues without shifting hue
    if (u.colorChromeBlue > 0) {
        float cMax = max(toned.r, max(toned.g, toned.b));
        float cMin = min(toned.r, min(toned.g, toned.b));
        float chroma = cMax - cMin;
        float tLuma = getLuma(toned);
        float h = rgbToHue(toned);

        float hueDist = min(abs(h - 0.617f), 1.0f - abs(h - 0.617f));
        float blueHueMask = 1.0f - smoothstepSafe(0.045f, 0.14f, hueDist);
        float blueSatMask = smoothstepSafe(0.07f, 0.42f, chroma);
        float lumaMask = smoothstepSafe(0.06f, 0.28f, tLuma);
        float mask = blueHueMask * blueSatMask * lumaMask;

        float strength = (u.colorChromeBlue == 1) ? 0.28f : 0.55f;
        float3 blueGamma = float3(
            1.0f + strength * mask * 1.15f,
            1.0f + strength * mask * 1.00f,
            1.0f + strength * mask * 0.68f
        );
        toned = pow(max(toned, float3(0.0001f)), blueGamma);
        toned = clamp(toned, 0.0f, 1.0f);
    }

    return toned;
}

// Step 6: Fujifilm Clarity (-5 .. +5) - Resolution-independent wide local contrast / mist bloom
inline float3 applyClarity(texture2d<float> img, sampler s, float3 baseColor, float2 uv, constant FilmUniforms& u) {
    if (u.livePreviewMode != 0 || abs(u.clarity) < 0.05f) return baseColor;

    float aspect = u.texelSizeY / max(u.texelSizeX, 1e-6f);
    float2 rInner = float2(0.0045f, 0.0045f * aspect);
    float2 rOuter = float2(0.0110f, 0.0110f * aspect);

    const float2 dirs[8] = {
        float2( 1.0f,  0.0f), float2(-1.0f,  0.0f),
        float2( 0.0f,  1.0f), float2( 0.0f, -1.0f),
        float2( 0.707f,  0.707f), float2(-0.707f,  0.707f),
        float2( 0.707f, -0.707f), float2(-0.707f, -0.707f)
    };

    float3 centerSrgb = linearToSrgb(applyDynamicRange(applyExposureAndWb(sampleLinearBase(img, s, uv, u), u), u));
    float centerL = getLuma(centerSrgb);

    float3 blurAccum = float3(0.0f);
    float wSum = 0.0f;
    for (int i = 0; i < 8; i++) {
        float3 s1 = linearToSrgb(applyDynamicRange(applyExposureAndWb(sampleLinearBase(img, s, uv + dirs[i] * rInner, u), u), u));
        float3 s2 = linearToSrgb(applyDynamicRange(applyExposureAndWb(sampleLinearBase(img, s, uv + dirs[i] * rOuter, u), u), u));
        blurAccum += s1 * 1.0f + s2 * 0.65f;
        wSum += 1.65f;
    }
    float3 wideBlur = blurAccum / wSum;
    float blurL = getLuma(wideBlur);

    float luma = getLuma(baseColor);
    float midtoneMask = smoothstepSafe(0.03f, 0.25f, luma) * (1.0f - smoothstepSafe(0.75f, 0.98f, luma));

    if (u.clarity > 0.0f) {
        float detail = centerL - blurL;
        float amount = (u.clarity / 5.0f) * 0.55f;
        return clamp(baseColor + float3(detail * amount * (0.35f + 0.65f * midtoneMask)), 0.0f, 1.0f);
    } else {
        float negAmt = (-u.clarity / 5.0f);
        float detail = centerL - blurL;
        float3 softened = baseColor - float3(detail * negAmt * 0.42f);
        float bloomMask = smoothstepSafe(0.45f, 0.95f, blurL);
        float3 bloomed = mix(softened, max(softened, wideBlur * 1.04f), bloomMask * negAmt * 0.35f);
        return clamp(bloomed, 0.0f, 1.0f);
    }
}

// Step 7: Luminance Unsharp Mask (-4 .. +4)
inline float3 applySharpness(texture2d<float> img, sampler s, float3 baseColor, float2 uv, constant FilmUniforms& u) {
    if (u.livePreviewMode != 0 || abs(u.sharpness) < 0.05f) return baseColor;

    float2 texel = float2(u.texelSizeX, u.texelSizeY);
    float cL = getLuma(linearToSrgb(applyExposureAndWb(sampleLinearBase(img, s, uv, u), u)));
    float nL = getLuma(linearToSrgb(applyExposureAndWb(sampleLinearBase(img, s, uv + float2(0.0f, -texel.y), u), u)));
    float sL = getLuma(linearToSrgb(applyExposureAndWb(sampleLinearBase(img, s, uv + float2(0.0f,  texel.y), u), u)));
    float eL = getLuma(linearToSrgb(applyExposureAndWb(sampleLinearBase(img, s, uv + float2( texel.x, 0.0f), u), u)));
    float wL = getLuma(linearToSrgb(applyExposureAndWb(sampleLinearBase(img, s, uv + float2(-texel.x, 0.0f), u), u)));

    float blurL = (nL + sL + eL + wL) * 0.25f;
    float detail = cL - blurL;

    float threshold = 0.012f;
    float maskedDetail = sign(detail) * max(abs(detail) - threshold, 0.0f);

    float amount = u.sharpness * 0.35f;
    return clamp(baseColor + float3(maskedDetail * amount), 0.0f, 1.0f);
}

// Step 8: Resolution-Independent Organic Film Grain (Roughness: Weak/Strong + Size: Small/Large)
inline float hash12(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031f);
    p3 += dot(p3, p3.yzx + 33.33f);
    return fract((p3.x + p3.y) * p3.z);
}

inline float smoothNoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0f - 2.0f * f);
    float a = hash12(i);
    float b = hash12(i + float2(1.0f, 0.0f));
    float c = hash12(i + float2(0.0f, 1.0f));
    float d = hash12(i + float2(1.0f, 1.0f));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

inline float3 applyFilmGrain(float3 color, float2 uv, constant FilmUniforms& u) {
    if (u.grainMode == 0) return color;

    float aspect = u.texelSizeX / max(u.texelSizeY, 1e-6f);
    float2 aspectUv = float2(uv.x * aspect, uv.y);

    float organicNoise;
    if (u.grainSize == 0) {
        float2 p = aspectUv * 1250.0f;
        float n1 = smoothNoise(p);
        float n2 = hash12(floor(p * 1.4f) + float2(17.1f, 31.7f));
        organicNoise = ((n1 * 0.6f + n2 * 0.4f) - 0.5f);
    } else {
        float2 p = aspectUv * 560.0f;
        float nCoarse = smoothNoise(p);
        float nFine = smoothNoise(p * 2.15f + float2(19.3f, 41.7f));
        organicNoise = ((nCoarse * 0.72f + nFine * 0.28f) - 0.5f) * 1.25f;
    }

    float luma = getLuma(color);
    float midtoneMask = 4.0f * luma * (1.0f - luma);
    float strength = (u.grainMode == 1) ? 0.085f : 0.175f;
    return clamp(color + float3(organicNoise * strength * (0.25f + 0.75f * midtoneMask)), 0.0f, 1.0f);
}

vertex FilmVertexOut filmVertexShader(
    FilmVertexIn in [[stage_in]],
    constant FilmUniforms& u [[buffer(1)]]
) {
    FilmVertexOut out;
    out.position = float4(in.position * float2(u.scaleX, u.scaleY) + float2(u.offsetX, u.offsetY), 0.0f, 1.0f);
    out.texCoord = float2(in.texCoord.x, (u.flipY == 1) ? (1.0f - in.texCoord.y) : in.texCoord.y);
    return out;
}

fragment float4 filmFragmentShader(
    FilmVertexOut in [[stage_in]],
    texture2d<float> uImage [[texture(0)]],
    texture3d<float> uLutTex [[texture(1)]],
    constant FilmUniforms& u [[buffer(1)]]
) {
    constexpr sampler linearSampler(coord::normalized, address::clamp_to_edge, filter::linear);

    if (u.showOriginal == 1) {
        if (u.inputIsSrgb != 0) {
            return float4(clamp(uImage.sample(linearSampler, in.texCoord).rgb, 0.0f, 1.0f), 1.0f);
        }
        float3 origLin = uImage.sample(linearSampler, in.texCoord).rgb * exp2(1.0f);
        return float4(linearToSrgb(origLin), 1.0f);
    }

    // Steps 1 -> 3: Linear Exposure + Kelvin/Shift WB + DR + Bilateral NR
    float3 linearImg = sampleLinearWithNr(uImage, linearSampler, in.texCoord, u);

    // Step 4: 3D LUT
    float3 graded;
    float3 srgbBase = linearToSrgb(linearImg);
    if (u.hasLut == 0 || u.lutSize < 2.0f) {
        graded = srgbBase;
    } else if (u.inputIsSrgb != 0) {
        // Luminance-locked highlight-safe 3D LUT when streaming ISP-exposed sRGB frames in Live Preview
        float refLuma = getLuma(srgbBase);
        float3 lutInSrgb = clamp(linearToSrgb(clamp(linearImg * 0.36f, 0.0f, 1.0f)), 0.0f, 1.0f);
        float3 lutCoord = (lutInSrgb * (u.lutSize - 1.0f) + 0.5f) / u.lutSize;
        float3 lutOut = uLutTex.sample(linearSampler, lutCoord).rgb;
        float lutLuma = getLuma(lutOut);
        float highlightGuard = 1.0f - smoothstepSafe(0.45f, 0.85f, refLuma);
        float targetLuma = min(refLuma + (lutLuma - refLuma) * (0.18f * highlightGuard), refLuma);
        if (lutLuma > 0.002f) {
            float3 scaled = lutOut * (targetLuma / lutLuma);
            float maxC = max(scaled.r, max(scaled.g, scaled.b));
            if (maxC > 1.0f) {
                float denom = max(maxC - targetLuma, 0.001f);
                scaled = float3(targetLuma) + (scaled - float3(targetLuma)) * ((1.0f - targetLuma) / denom);
            }
            graded = mix(srgbBase, clamp(scaled, 0.0f, 1.0f), u.lutStrength);
        } else {
            graded = mix(srgbBase, lutOut, u.lutStrength);
        }
    } else if (u.lutExpectsSrgb == 1) {
        graded = apply3DLut(uLutTex, linearSampler, srgbBase, u);
    } else {
        float3 clampedLin = clamp(linearImg, 0.0f, 1.0f);
        float3 lutCoord = (clampedLin * (u.lutSize - 1.0f) + 0.5f) / u.lutSize;
        float3 lutOutSrgb = uLutTex.sample(linearSampler, lutCoord).rgb;
        graded = mix(srgbBase, lutOutSrgb, u.lutStrength);
    }

    // Step 5: Highlight/Shadow Tone + Color + Color Chrome + Color Chrome FX Blue
    float3 toned = applyToneAndColor(graded, u);

    // Step 6: Clarity
    float3 clarified = applyClarity(uImage, linearSampler, toned, in.texCoord, u);

    // Step 7: Luminance Sharpness
    float3 sharpened = applySharpness(uImage, linearSampler, clarified, in.texCoord, u);

    // Step 8: Film Grain (Roughness + Size, always last)
    float3 finalColor = applyFilmGrain(sharpened, in.texCoord, u);

    return float4(finalColor, 1.0f);
}
