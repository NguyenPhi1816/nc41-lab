cmake_minimum_required(VERSION 3.22.1)
project("nc41lab")

set(CPP_SHARED_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../cpp")
set(LIBRAW_DIR "${CPP_SHARED_DIR}/libraw")

if(NOT EXISTS "${LIBRAW_DIR}/libraw/libraw.h")
    message(FATAL_ERROR
        "LibRaw source not found at ${LIBRAW_DIR}! "
        "Please run scripts/setup_deps.ps1 (Windows) or scripts/setup_deps.sh (macOS/Linux) "
        "to download LibRaw automatically."
    )
endif()

# Parse official source list from LibRaw's Makefile.am when present to avoid compiling
# unwanted sample/glue files or hitting duplicate symbols.
set(LIBRAW_SRCS "")
if(EXISTS "${LIBRAW_DIR}/Makefile.am")
    file(READ "${LIBRAW_DIR}/Makefile.am" MAKEFILE_CONTENT)
    string(REGEX MATCHALL "src/[a-zA-Z0-9_/-]+\\.cpp" RAW_MATCHES "${MAKEFILE_CONTENT}")
    list(REMOVE_DUPLICATES RAW_MATCHES)
    foreach(REL_SRC ${RAW_MATCHES})
        if(EXISTS "${LIBRAW_DIR}/${REL_SRC}")
            list(APPEND LIBRAW_SRCS "${LIBRAW_DIR}/${REL_SRC}")
        endif()
    endforeach()
endif()

if(NOT LIBRAW_SRCS)
    file(GLOB_RECURSE LIBRAW_SRCS "${LIBRAW_DIR}/src/*.cpp")
endif()

# Remove optional third-party glue files if present without their SDKs
list(FILTER LIBRAW_SRCS EXCLUDE REGEX ".*dngsdk_glue\\.cpp$")
list(FILTER LIBRAW_SRCS EXCLUDE REGEX ".*rawspeed_glue\\.cpp$")
list(FILTER LIBRAW_SRCS EXCLUDE REGEX ".*rawspeed3_glue\\.cpp$")
list(FILTER LIBRAW_SRCS EXCLUDE REGEX ".*libraw_c_api\\.cpp$")

add_library(libraw_static STATIC ${LIBRAW_SRCS})
target_include_directories(libraw_static PUBLIC
    "${LIBRAW_DIR}"
    "${LIBRAW_DIR}/libraw"
)
target_compile_definitions(libraw_static PRIVATE
    LIBRAW_NODLL
    LIBRAW_NOTHREADS
    NO_JASPER
    NO_LCMS
)
target_compile_features(libraw_static PRIVATE cxx_std_17)
target_compile_options(libraw_static PRIVATE
    -O3
    -Wno-deprecated-declarations
    -Wno-narrowing
    -Wno-format-security
)

add_library(nc41lab SHARED
    "${CPP_SHARED_DIR}/raw_core.cpp"
    jni_bridge.cpp
)
target_include_directories(nc41lab PRIVATE
    "${CPP_SHARED_DIR}"
    "${LIBRAW_DIR}"
    "${LIBRAW_DIR}/libraw"
)
target_compile_features(nc41lab PRIVATE cxx_std_17)
target_compile_options(nc41lab PRIVATE
    -O3
    -fexceptions
    -frtti
    -Wno-deprecated-declarations
)
target_link_libraries(nc41lab
    libraw_static
    log
    android
    m
)
