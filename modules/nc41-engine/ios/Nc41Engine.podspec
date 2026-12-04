Pod::Spec.new do |s|
  s.name           = 'Nc41Engine'
  s.version        = '1.0.0'
  s.summary        = 'NC41 Lab native RAW, 3D LUT, Metal shader, and Pro Camera engine'
  s.description    = 'Local Expo Module for NC41 Lab RAW decoding (LibRaw 0.21.2), Fujifilm 3D LUT processing (Metal), and manual AVFoundation camera capture.'
  s.author         = 'NC41 Lab'
  s.homepage       = 'https://github.com/nc41lab/app'
  s.platforms      = {
    :ios => '15.1'
  }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = [
    '*.{h,m,mm,swift,metal}',
    '**/*.{h,m,mm,swift,metal}',
    '../cpp/raw_core.{hpp,cpp}',
    '../cpp/libraw/src/**/*.cpp',
  ]
  s.exclude_files = [
    '../cpp/libraw/src/**/dngsdk_glue.cpp',
    '../cpp/libraw/src/**/rawspeed_glue.cpp',
    '../cpp/libraw/src/**/rawspeed3_glue.cpp',
    '../cpp/libraw/src/**/libraw_c_api.cpp',
  ]
  s.public_header_files = 'Nc41RawBridge.h'
  s.private_header_files = '../cpp/raw_core.hpp'

  s.frameworks = [
    'Metal',
    'MetalKit',
    'AVFoundation',
    'CoreImage',
    'CoreMedia',
    'CoreVideo',
    'ImageIO',
    'Photos',
    'Accelerate',
  ]
  s.libraries = 'c++'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'CLANG_CXX_LIBRARY' => 'libc++',
    'GCC_ENABLE_CPP_EXCEPTIONS' => 'YES',
    'GCC_ENABLE_CPP_RTTI' => 'YES',
    'HEADER_SEARCH_PATHS' => '"$(inherited)" "${PODS_TARGET_SRCROOT}/../cpp" "${PODS_TARGET_SRCROOT}/../cpp/libraw" "${PODS_TARGET_SRCROOT}/../cpp/libraw/libraw"',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) LIBRAW_NODLL=1 LIBRAW_NOTHREADS=1 NO_JASPER=1 NO_LCMS=1',
    'OTHER_CPLUSPLUSFLAGS' => '$(inherited) -O3 -fexceptions -frtti -Wno-deprecated-declarations -Wno-narrowing -Wno-comma',
  }
end
