# NC41 Lab (React Native + Expo Prebuild)

Fujifilm-inspired monochrome mobile darkroom & manual Pro RAW camera built with **React Native (Expo SDK 58 Prebuild / CNG)** and a custom cross-platform local native module (`modules/nc41-engine`) powered by **LibRaw 0.21.2 (C++17)**, **OpenGL ES 3.0** (Android), and **Metal** (iOS).

## Architecture

- **Expo Router UI (`src/app/`)**: Monochrome Darkroom (`#000000` canvas, `#121212`/`#141414`/`#1A1A1A` surfaces, `Inter` + `JetBrainsMono`) with 6 screens:
  - `src/app/index.tsx`: Darkroom home (Quick Recipes carousel, Recent RAW edits grid, Recipes Library tab, Settings modal, `+` action bottom sheet).
  - `src/app/editor.tsx`: Hardware-accelerated Darkroom Editor (`Nc41EditorView` native surface, pinch/pan/double-tap zoom, long-press Before/After, 11 Fujifilm stocks, all 13 X-Processor 5 controls, Export & Save Recipe bottom sheet).
  - `src/app/camera.tsx`: Pro RAW Camera (`Nc41CameraView` native viewfinder, `3:4`–`16:9` aspect framing, 3x3 grid, flash, long-press bypass, multi-lens selector, `EV`/`ISO`/`SS`/`F` manual controls, live Recipe carousel, ZSL DNG/RAW background develop queue).
  - `src/app/recipe-editor.tsx`: Full Custom Recipe creator & editor (`C1`–`Cn`).
  - `src/app/library.tsx`: Date-grouped photo library (`All` / `Camera` / `Imported`, 2/3-column grid, batch Share / Export / Delete).
  - `src/app/viewer.tsx`: Swipeable zoomable viewer with EXIF & Recipe inspection.
- **Shared C++17 Core (`modules/nc41-engine/cpp/`)**: `raw_core.{hpp,cpp}` handles LibRaw 0.21.2 decoding, half-float LUT lookups (`RGBA16F`), standard image promotion, and Bayer live preview demosaicing with lens shading & per-frame WP/AMB telemetry.
- **Native Android (`modules/nc41-engine/android/`)**: Camera2 3-thread pipeline + OpenGL ES 3.0 `FilmShaders` & `OffscreenExporter` (strip-based FBO export + EXIF).
- **Native iOS (`modules/nc41-engine/ios/`)**: AVFoundation RAW capture + Metal `FilmShaders.metal` + `MetalFilmRenderer` + `MetalOffscreenExporter`.
- **CNG Config Plugin (`plugins/withNc41Lab.js`)**: Automatically applies `android:largeHeap="true"`, OpenGL ES 3.0 requirements, and copies official `.cube` LUTs on `npx expo prebuild`.

---

## Prerequisites

- **Node.js 20+** and **npm**
- **Git** & **curl** / PowerShell (for downloading native dependencies)
- For Android builds: **JDK 17**, Android SDK 34, **NDK 26.3.11579264**, and **CMake 3.22.1**
- For iOS builds (macOS only): **Xcode 15+**, **CocoaPods**

---

## Setup Native Dependencies (LibRaw & Fujifilm LUTs)

Native source archives (`LibRaw 0.21.2`) and `.cube` 3D LUTs (`abpy/FujifilmCameraProfiles`) are downloaded on demand before building:

**macOS / Linux:**
```bash
chmod +x scripts/setup_deps.sh
./scripts/setup_deps.sh
```

**Windows (PowerShell):**
```powershell
.\scripts\setup_deps.ps1
```

Then install JS dependencies:
```bash
npm install
```

> Note: Because `nc41-engine` includes C++17, OpenGL ES 3.0, Camera2, AVFoundation, and Metal native code, Expo Go is not supported. Use a custom development build via Expo Prebuild (`npx expo run:android` / `npx expo run:ios`) or CI.

---

## Building for Android

```bash
# 1. Fetch LibRaw 0.21.2 & Fujifilm .cube LUTs (if not already run)
./scripts/setup_deps.sh

# 2. Generate native android/ project & copy LUT assets via Expo Prebuild
npx expo prebuild --platform android --clean

# 3. Build & install on a connected Android device/emulator
npx expo run:android

# Or build the Debug APK directly via Gradle:
cd android
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Building for iOS (macOS)

```bash
# 1. Fetch LibRaw 0.21.2 & Fujifilm .cube LUTs (if not already run)
./scripts/setup_deps.sh

# 2. Generate native ios/ workspace & copy luts/ bundle assets via Expo Prebuild
npx expo prebuild --platform ios --clean

# 3. Install CocoaPods & build
cd ios
pod install
cd ..
npx expo run:ios
```

### Unsigned Simulator / Device Builds

The GitHub Actions workflow [`.github/workflows/build-ios.yml`](.github/workflows/build-ios.yml) automatically builds:
- `NC41Lab-RN-ios-simulator-app` (`iphonesimulator` `.app`)
- `NC41Lab-RN-ios-unsigned-ipa` (unsigned `iphoneos` `.ipa`)

And [`.github/workflows/build-android.yml`](.github/workflows/build-android.yml) builds:
- `NC41Lab-RN-debug-apk` (`app-debug.apk`)

---

## Checks

```bash
npx tsc --noEmit
npx expo lint
```
# nc41-lab
