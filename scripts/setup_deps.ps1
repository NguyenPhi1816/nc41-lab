# NC41 Lab Dependency Setup Script (Windows PowerShell)
# Automatically downloads LibRaw 0.21.2 and abpy/FujifilmCameraProfiles .cube LUTs

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot

try {
    Write-Host "=== 1/2 Downloading LibRaw 0.21.2 ===" -ForegroundColor Cyan
    $cppRoot = Join-Path $projectRoot "modules/nc41-engine/cpp"
    $librawTarget = Join-Path $cppRoot "libraw"
    if (-not (Test-Path (Join-Path $librawTarget "libraw/libraw.h"))) {
        New-Item -ItemType Directory -Force -Path $cppRoot | Out-Null
        $zipPath = Join-Path $projectRoot "libraw.zip"
        Invoke-WebRequest -Uri "https://github.com/LibRaw/LibRaw/archive/refs/tags/0.21.2.zip" -OutFile $zipPath
        Expand-Archive -Path $zipPath -DestinationPath $cppRoot -Force
        if (Test-Path $librawTarget) { Remove-Item -Recurse -Force $librawTarget }
        Move-Item -Path (Join-Path $cppRoot "LibRaw-0.21.2") -Destination $librawTarget
        Remove-Item $zipPath -Force
        Write-Host "LibRaw ready at $librawTarget" -ForegroundColor Green
    } else {
        Write-Host "LibRaw already exists, skipping." -ForegroundColor Yellow
    }

    Write-Host "=== 2/2 Downloading LUTs from abpy/FujifilmCameraProfiles ===" -ForegroundColor Cyan
    $lutTarget = Join-Path $projectRoot "modules/nc41-engine/assets/luts/abpy"
    New-Item -ItemType Directory -Force -Path $lutTarget | Out-Null

    $tempRepo = Join-Path $projectRoot "_tmp_abpy_luts"
    if (Test-Path $tempRepo) { Remove-Item -Recurse -Force $tempRepo }
    git clone --depth 1 https://github.com/abpy/FujifilmCameraProfiles.git $tempRepo

    $tempRepoPrefix = (Resolve-Path $tempRepo).Path
    Get-ChildItem -Path $tempRepo -Recurse -Filter "*.cube" | ForEach-Object {
        $relName = $_.Name
        $relPath = $_.FullName.Substring($tempRepoPrefix.Length)
        # Keep sRGB & Provia LUTs clean; tag linear LUTs so the app auto-switches LUT input space
        if ($relPath -match "linear") {
            $destName = "linear_" + $relName
        } elseif ($relPath -match "provia") {
            $destName = "provia_" + $relName
        } else {
            $destName = $relName
        }
        Copy-Item -Path $_.FullName -Destination (Join-Path $lutTarget $destName) -Force
    }

    Remove-Item -Recurse -Force $tempRepo
    $count = (Get-ChildItem -Path $lutTarget -Filter "*.cube").Count
    Write-Host "Copied $count .cube LUT files into $lutTarget" -ForegroundColor Green
    Write-Host "Done! Run 'npx expo prebuild --clean' to bundle LUTs into Android/iOS native projects." -ForegroundColor Cyan
} finally {
    Pop-Location
}
