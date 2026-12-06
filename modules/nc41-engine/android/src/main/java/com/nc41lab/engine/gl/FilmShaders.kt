package com.nc41lab.engine.gl

object FilmShaders {

    const val VERTEX_SHADER = """#version 300 es
        layout(location = 0) in vec2 aPosition;
        layout(location = 1) in vec2 aTexCoord;

        uniform vec2 uScale;
        uniform vec2 uOffset;
        uniform int uFlipY;
        out vec2 vTexCoord;

        void main() {
            gl_Position = vec4(aPosition * uScale + uOffset, 0.0, 1.0);
            vTexCoord = vec2(aTexCoord.x, uFlipY == 1 ? (1.0 - aTexCoord.y) : aTexCoord.y);
        }
    """

    const val PASSTHROUGH_FRAGMENT_SHADER = """#version 300 es
        precision mediump float;

        in vec2 vTexCoord;
        out vec4 fragColor;

        uniform sampler2D uTexture;

        void main() {
            fragColor = texture(uTexture, vTexCoord);
        }
    """

    const val FRAGMENT_SHADER = """#version 300 es
        precision highp float;
        precision highp sampler3D;

        in vec2 vTexCoord;
        out vec4 fragColor;

        uniform sampler2D uImage;
        uniform sampler3D uLutTex;
        uniform vec2 uTexelSize;

        uniform int uHasLut;
        uniform float uLutSize;
        uniform float uLutStrength;
        uniform int uLutExpectsSrgb;
        uniform int uShowOriginal;

        // X-Processor 5 IQ Uniforms
        uniform float uExposureEv;
        uniform int uWbMode;            // 0 = Auto, 1 = White Priority, 2 = Ambiance Priority, 3 = Kelvin
        uniform float uWbKelvin;        // 2500.0 .. 10000.0
        uniform vec3 uWbWhiteGain;      // Physical White Priority RGB multiplier
        uniform vec3 uWbAmbGain;        // Physical Ambiance Priority RGB multiplier
        uniform float uWbRed;           // -9 .. +9
        uniform float uWbBlue;          // -9 .. +9
        uniform int uDrMode;            // 0 = DR100, 1 = DR200, 2 = DR400
        uniform float uHighlightTone;   // -2.0 .. +4.0 (0.5 step)
        uniform float uShadowTone;      // -2.0 .. +4.0 (0.5 step)
        uniform float uColor;           // -4 .. +4
        uniform int uColorChrome;       // 0 = Off, 1 = Weak, 2 = Strong
        uniform int uColorChromeBlue;   // 0 = Off, 1 = Weak, 2 = Strong
        uniform float uClarity;         // -5 .. +5
        uniform float uSharpness;       // -4 .. +4
        uniform float uNoiseReduction;  // -4 .. +4
        uniform int uGrainMode;         // 0 = Off, 1 = Weak, 2 = Strong
        uniform int uGrainSize;         // 0 = Small, 1 = Large

        const vec3 LUMA_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);

        float getLuma(vec3 c) {
            return dot(c, LUMA_WEIGHTS);
        }

        vec3 linearToSrgb(vec3 c) {
            vec3 clamped = max(c, vec3(0.0));
            vec3 lo = clamped * 12.92;
            vec3 hi = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;
            return mix(lo, hi, step(vec3(0.0031308), clamped));
        }

        vec3 srgbToLinear(vec3 c) {
            vec3 clamped = max(c, vec3(0.0));
            vec3 lo = clamped / 12.92;
            vec3 hi = pow((clamped + 0.055) / 1.055, vec3(2.4));
            return mix(lo, hi, step(vec3(0.04045), clamped));
        }

        // Planckian locus blackbody approximation (Tanner Helland) -> Linear RGB
        vec3 kelvinToLinearRgb(float kelvin) {
            float t = clamp(kelvin, 1500.0, 15000.0) / 100.0;
            float r;
            float g;
            float b;

            if (t <= 66.0) {
                r = 1.0;
                g = clamp((99.4708025861 * log(t) - 161.1195681661) / 255.0, 0.0, 1.0);
                if (t <= 19.0) {
                    b = 0.0;
                } else {
                    b = clamp((138.5177312231 * log(t - 10.0) - 305.0447927307) / 255.0, 0.0, 1.0);
                }
            } else {
                r = clamp((329.698727446 * pow(t - 60.0, -0.1332047592)) / 255.0, 0.0, 1.0);
                g = clamp((288.1221695283 * pow(t - 60.0, -0.0755148492)) / 255.0, 0.0, 1.0);
                b = 1.0;
            }
            return max(srgbToLinear(vec3(r, g, b)), vec3(0.01));
        }

        float rgbToHue(vec3 c) {
            float cMax = max(c.r, max(c.g, c.b));
            float cMin = min(c.r, min(c.g, c.b));
            float d = cMax - cMin;
            if (d < 0.0001) return 0.0;
            float h;
            if (cMax == c.r) {
                h = mod((c.g - c.b) / d, 6.0);
            } else if (cMax == c.g) {
                h = ((c.b - c.r) / d) + 2.0;
            } else {
                h = ((c.r - c.g) / d) + 4.0;
            }
            h /= 6.0;
            return h < 0.0 ? h + 1.0 : h;
        }

        // Step 1: Linear Exposure + WB Mode (Auto / White / Ambiance / Kelvin) + Fuji WB Shift (R/B)
        vec3 applyExposureAndWb(vec3 lin) {
            float totalEv = uExposureEv + 1.0;
            vec3 c = lin * exp2(totalEv);

            if (uWbMode == 1) {
                // Auto White Priority: neutralize warm incandescent cast to clean whites
                c *= uWbWhiteGain;
            } else if (uWbMode == 2) {
                // Auto Ambiance Priority: retain natural warm ambient light of the room
                c *= uWbAmbGain;
            } else if (uWbMode == 3) {
                // Manual Kelvin relative to 5500K neutral reference
                vec3 ref5500 = kelvinToLinearRgb(5500.0);
                vec3 targetK = kelvinToLinearRgb(uWbKelvin);
                vec3 kGain = ref5500 / targetK;
                float norm = max(dot(kGain, LUMA_WEIGHTS), 0.001);
                kGain /= norm;
                c *= mix(vec3(1.0), kGain, 0.78);
            }

            // Fuji WB Shift R (-9..+9) & B (-9..+9)
            float rGain = exp2(uWbRed * 0.032);
            float bGain = exp2(uWbBlue * 0.032);
            float gGain = exp2(-(uWbRed + uWbBlue) * 0.008);
            c *= vec3(rGain, gGain, bGain);
            return max(c, vec3(0.0));
        }

        // Step 2: Fujifilm DR100 / DR200 / DR400 Filmic Highlight Rolloff
        vec3 applyDynamicRange(vec3 lin) {
            if (uDrMode == 0) {
                return lin / (1.0 + max(lin - 0.85, vec3(0.0)) * 0.35);
            }
            float drBoost = (uDrMode == 1) ? 1.45 : 2.05;
            float knee = (uDrMode == 1) ? 0.55 : 0.42;
            vec3 lifted = lin * drBoost;
            vec3 excess = max(lifted - knee, vec3(0.0));
            vec3 compressed = knee + (1.0 - knee) * (excess / (excess + (1.0 - knee) * 1.15));
            return mix(lifted, compressed, step(vec3(knee), lifted));
        }

        // Step 3: Edge-Preserving Bilateral Luma Noise Reduction (in Linear space)
        vec3 sampleLinearWithNr(vec2 uv) {
            vec3 center = applyDynamicRange(applyExposureAndWb(texture(uImage, uv).rgb));
            if (uNoiseReduction <= -3.5) {
                return center;
            }
            float strength = clamp((uNoiseReduction + 4.0) / 8.0, 0.0, 1.0);
            if (strength < 0.05) return center;

            float sigmaRange = mix(0.015, 0.10, strength);
            float centerLuma = getLuma(center);
            vec3 accum = center;
            float wSum = 1.0;

            vec2 offsets[8] = vec2[8](
                vec2(-1.0, -1.0), vec2(0.0, -1.0), vec2(1.0, -1.0),
                vec2(-1.0,  0.0),                  vec2(1.0,  0.0),
                vec2(-1.0,  1.0), vec2(0.0,  1.0), vec2(1.0,  1.0)
            );

            for (int i = 0; i < 8; i++) {
                vec3 s = applyDynamicRange(applyExposureAndWb(texture(uImage, uv + offsets[i] * uTexelSize).rgb));
                float diff = abs(getLuma(s) - centerLuma);
                float rangeW = exp(-(diff * diff) / (2.0 * sigmaRange * sigmaRange));
                float spatialW = (abs(offsets[i].x) + abs(offsets[i].y) > 1.5) ? 0.5 : 0.85;
                float w = rangeW * spatialW * strength;
                accum += s * w;
                wSum += w;
            }
            return accum / wSum;
        }

        // Step 4: 3D LUT Lookup with exact half-texel alignment
        vec3 apply3DLut(vec3 color) {
            if (uHasLut == 0 || uLutSize < 2.0) return color;
            vec3 clamped = clamp(color, 0.0, 1.0);
            vec3 lutCoord = (clamped * (uLutSize - 1.0) + 0.5) / uLutSize;
            vec3 graded = texture(uLutTex, lutCoord).rgb;
            return mix(color, graded, uLutStrength);
        }

        // Step 5: Fuji Highlight Tone, Shadow Tone, Color (Vibrance), Color Chrome & FX Blue
        vec3 applyToneAndColor(vec3 srgb) {
            float luma = getLuma(srgb);

            // Shadow curve (-2.0 .. +4.0): Fuji '+' deepens shadows, '-' lifts shadows
            float wShadow = smoothstep(0.58, 0.05, luma) * smoothstep(0.0, 0.08, luma);
            float shadowDelta = -uShadowTone * 0.042 * wShadow;

            // Highlight curve (-2.0 .. +4.0): Fuji '+' pushes highlights harder, '-' softens them
            float wHigh = smoothstep(0.42, 0.95, luma) * (1.0 - smoothstep(0.95, 1.0, luma) * 0.4);
            float highDelta = uHighlightTone * 0.042 * wHigh;

            float newLuma = clamp(luma + shadowDelta + highDelta, 0.0, 1.0);
            float scale = (luma > 0.0001) ? (newLuma / luma) : 1.0;
            vec3 toned = mix(srgb + (newLuma - luma), srgb * scale, 0.65);
            toned = clamp(toned, 0.0, 1.0);

            // Fuji Color (-4 .. +4): Vibrance-weighted saturation
            if (abs(uColor) > 0.01) {
                float cMax = max(toned.r, max(toned.g, toned.b));
                float cMin = min(toned.r, min(toned.g, toned.b));
                float sat = cMax - cMin;
                float vibranceWeight = (uColor > 0.0) ? (1.0 - sat * 0.55) : 1.0;
                float satFactor = 1.0 + (uColor * 0.115 * vibranceWeight);
                float tLuma = getLuma(toned);
                toned = clamp(mix(vec3(tLuma), toned, satFactor), 0.0, 1.0);
            }

            // Color Chrome Effect (Off / Weak / Strong): Deepens luminance & contrast in highly saturated hues
            if (uColorChrome > 0) {
                float cMax = max(toned.r, max(toned.g, toned.b));
                float cMin = min(toned.r, min(toned.g, toned.b));
                float chroma = cMax - cMin;
                float tLuma = getLuma(toned);

                float satMask = smoothstep(0.16, 0.70, chroma);
                float lumaMask = smoothstep(0.04, 0.20, tLuma) * (1.0 - smoothstep(0.88, 1.0, tLuma) * 0.45);
                float strength = (uColorChrome == 1) ? 0.26 : 0.50;
                float gammaBoost = 1.0 + strength * satMask * lumaMask;

                toned = pow(max(toned, vec3(0.0001)), vec3(gammaBoost));
                toned = clamp(toned, 0.0, 1.0);
            }

            // Color Chrome FX Blue (Off / Weak / Strong): Deepens sky & cobalt blues without shifting hue
            if (uColorChromeBlue > 0) {
                float cMax = max(toned.r, max(toned.g, toned.b));
                float cMin = min(toned.r, min(toned.g, toned.b));
                float chroma = cMax - cMin;
                float tLuma = getLuma(toned);
                float h = rgbToHue(toned);

                // Centered around sky/cobalt blue (~222 deg = 0.617)
                float hueDist = min(abs(h - 0.617), 1.0 - abs(h - 0.617));
                float blueHueMask = 1.0 - smoothstep(0.045, 0.14, hueDist);
                float blueSatMask = smoothstep(0.07, 0.42, chroma);
                float lumaMask = smoothstep(0.06, 0.28, tLuma);
                float mask = blueHueMask * blueSatMask * lumaMask;

                float strength = (uColorChromeBlue == 1) ? 0.28 : 0.55;
                vec3 blueGamma = vec3(
                    1.0 + strength * mask * 1.15,
                    1.0 + strength * mask * 1.00,
                    1.0 + strength * mask * 0.68
                );
                toned = pow(max(toned, vec3(0.0001)), blueGamma);
                toned = clamp(toned, 0.0, 1.0);
            }

            return toned;
        }

        // Step 6: Fujifilm Clarity (-5 .. +5) - Resolution-independent wide local contrast / mist bloom
        vec3 applyClarity(vec3 baseColor, vec2 uv) {
            if (abs(uClarity) < 0.05) return baseColor;

            // Aspect-corrected normalized UV radius so preview & 24MP export match identically
            float aspect = uTexelSize.y / max(uTexelSize.x, 1e-6);
            vec2 rInner = vec2(0.0045, 0.0045 * aspect);
            vec2 rOuter = vec2(0.0110, 0.0110 * aspect);

            vec2 dirs[8] = vec2[8](
                vec2( 1.0,  0.0), vec2(-1.0,  0.0),
                vec2( 0.0,  1.0), vec2( 0.0, -1.0),
                vec2( 0.707,  0.707), vec2(-0.707,  0.707),
                vec2( 0.707, -0.707), vec2(-0.707, -0.707)
            );

            vec3 centerSrgb = linearToSrgb(applyDynamicRange(applyExposureAndWb(texture(uImage, uv).rgb)));
            float centerL = getLuma(centerSrgb);

            vec3 blurAccum = vec3(0.0);
            float wSum = 0.0;
            for (int i = 0; i < 8; i++) {
                vec3 s1 = linearToSrgb(applyDynamicRange(applyExposureAndWb(texture(uImage, uv + dirs[i] * rInner).rgb)));
                vec3 s2 = linearToSrgb(applyDynamicRange(applyExposureAndWb(texture(uImage, uv + dirs[i] * rOuter).rgb)));
                blurAccum += s1 * 1.0 + s2 * 0.65;
                wSum += 1.65;
            }
            vec3 wideBlur = blurAccum / wSum;
            float blurL = getLuma(wideBlur);

            float luma = getLuma(baseColor);
            float midtoneMask = smoothstep(0.03, 0.25, luma) * (1.0 - smoothstep(0.75, 0.98, luma));

            if (uClarity > 0.0) {
                float detail = centerL - blurL;
                float amount = (uClarity / 5.0) * 0.55;
                return clamp(baseColor + vec3(detail * amount * (0.35 + 0.65 * midtoneMask)), 0.0, 1.0);
            } else {
                float negAmt = (-uClarity / 5.0);
                float detail = centerL - blurL;
                vec3 softened = baseColor - vec3(detail * negAmt * 0.42);
                float bloomMask = smoothstep(0.45, 0.95, blurL);
                vec3 bloomed = mix(softened, max(softened, wideBlur * 1.04), bloomMask * negAmt * 0.35);
                return clamp(bloomed, 0.0, 1.0);
            }
        }

        // Step 7: Luminance Unsharp Mask (-4 .. +4)
        vec3 applySharpness(vec3 baseColor, vec2 uv) {
            if (abs(uSharpness) < 0.05) return baseColor;

            float cL = getLuma(linearToSrgb(applyExposureAndWb(texture(uImage, uv).rgb)));
            float nL = getLuma(linearToSrgb(applyExposureAndWb(texture(uImage, uv + vec2(0.0, -uTexelSize.y)).rgb)));
            float sL = getLuma(linearToSrgb(applyExposureAndWb(texture(uImage, uv + vec2(0.0,  uTexelSize.y)).rgb)));
            float eL = getLuma(linearToSrgb(applyExposureAndWb(texture(uImage, uv + vec2( uTexelSize.x, 0.0)).rgb)));
            float wL = getLuma(linearToSrgb(applyExposureAndWb(texture(uImage, uv + vec2(-uTexelSize.x, 0.0)).rgb)));

            float blurL = (nL + sL + eL + wL) * 0.25;
            float detail = cL - blurL;

            float threshold = 0.012;
            float maskedDetail = sign(detail) * max(abs(detail) - threshold, 0.0);

            float amount = uSharpness * 0.35;
            return clamp(baseColor + vec3(maskedDetail * amount), 0.0, 1.0);
        }

        // Step 8: Resolution-Independent Organic Film Grain (Roughness: Weak/Strong + Size: Small/Large)
        float hash12(vec2 p) {
            vec3 p3 = fract(vec3(p.xyx) * 0.1031);
            p3 += dot(p3, p3.yzx + 33.33);
            return fract((p3.x + p3.y) * p3.z);
        }

        float smoothNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            float a = hash12(i);
            float b = hash12(i + vec2(1.0, 0.0));
            float c = hash12(i + vec2(0.0, 1.0));
            float d = hash12(i + vec2(1.0, 1.0));
            return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        vec3 applyFilmGrain(vec3 color, vec2 uv) {
            if (uGrainMode == 0) return color;

            float aspect = uTexelSize.x / max(uTexelSize.y, 1e-6);
            vec2 aspectUv = vec2(uv.x * aspect, uv.y);

            float organicNoise;
            if (uGrainSize == 0) {
                vec2 p = aspectUv * 1250.0;
                float n1 = smoothNoise(p);
                float n2 = hash12(floor(p * 1.4) + vec2(17.1, 31.7));
                organicNoise = ((n1 * 0.6 + n2 * 0.4) - 0.5);
            } else {
                vec2 p = aspectUv * 560.0;
                float nCoarse = smoothNoise(p);
                float nFine = smoothNoise(p * 2.15 + vec2(19.3, 41.7));
                organicNoise = ((nCoarse * 0.72 + nFine * 0.28) - 0.5) * 1.25;
            }

            float luma = getLuma(color);
            float midtoneMask = 4.0 * luma * (1.0 - luma);
            float strength = (uGrainMode == 1) ? 0.085 : 0.175;
            return clamp(color + vec3(organicNoise * strength * (0.25 + 0.75 * midtoneMask)), 0.0, 1.0);
        }

        void main() {
            if (uShowOriginal == 1) {
                vec3 origLin = texture(uImage, vTexCoord).rgb * exp2(1.0);
                fragColor = vec4(linearToSrgb(origLin), 1.0);
                return;
            }

            // Steps 1 -> 3: Linear Exposure + Kelvin/Shift WB + DR + Bilateral NR
            vec3 linearImg = sampleLinearWithNr(vTexCoord);

            // Step 4: 3D LUT
            vec3 graded;
            vec3 srgbBase = linearToSrgb(linearImg);
            if (uHasLut == 0 || uLutSize < 2.0) {
                graded = srgbBase;
            } else if (uLutExpectsSrgb == 1) {
                graded = apply3DLut(srgbBase);
            } else {
                vec3 clampedLin = clamp(linearImg, 0.0, 1.0);
                vec3 lutCoord = (clampedLin * (uLutSize - 1.0) + 0.5) / uLutSize;
                vec3 lutOutSrgb = texture(uLutTex, lutCoord).rgb;
                graded = mix(srgbBase, lutOutSrgb, uLutStrength);
            }

            // Step 5: Highlight/Shadow Tone + Color + Color Chrome + Color Chrome FX Blue
            vec3 toned = applyToneAndColor(graded);

            // Step 6: Clarity
            vec3 clarified = applyClarity(toned, vTexCoord);

            // Step 7: Luminance Sharpness
            vec3 sharpened = applySharpness(clarified, vTexCoord);

            // Step 8: Film Grain (Roughness + Size, always last)
            vec3 finalColor = applyFilmGrain(sharpened, vTexCoord);

            fragColor = vec4(finalColor, 1.0);
        }
    """
}
