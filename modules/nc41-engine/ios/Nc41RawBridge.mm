#import "Nc41RawBridge.h"

#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <atomic>
#import <cmath>
#import <cstdlib>
#import <cstring>

#include "raw_core.hpp"

namespace {

NSString *resolveLocalFilesystemPath(NSString *pathOrUri) {
    NSString *trimmed = [pathOrUri stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return @"";
    }
    if ([trimmed hasPrefix:@"file://"]) {
        NSURL *url = [NSURL URLWithString:trimmed];
        if (url != nil && url.path.length > 0) {
            return url.path;
        }
        return [trimmed substringFromIndex:7];
    }
    return trimmed;
}

bool isStandardSrgbImageExtension(NSString *extLower) {
    return [extLower isEqualToString:@"jpg"] ||
           [extLower isEqualToString:@"jpeg"] ||
           [extLower isEqualToString:@"png"] ||
           [extLower isEqualToString:@"webp"] ||
           [extLower isEqualToString:@"heic"] ||
           [extLower isEqualToString:@"heif"];
}

Nc41RawDecodeResult decodeStandardImageViaImageIO(NSString *path, BOOL halfSize) {
    Nc41RawDecodeResult result;
    NSURL *fileUrl = [NSURL fileURLWithPath:path];
    if (!fileUrl) {
        result.error = "Invalid image file URL";
        return result;
    }

    NSDictionary *sourceOpts = @{ (__bridge NSString *)kCGImageSourceShouldCache : @NO };
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)fileUrl, (__bridge CFDictionaryRef)sourceOpts);
    if (!src) {
        result.error = "Failed to open image file with ImageIO";
        return result;
    }

    int exifOrientation = 1;
    CFDictionaryRef props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil);
    if (props) {
        CFNumberRef orientNum = (CFNumberRef)CFDictionaryGetValue(props, kCGImagePropertyOrientation);
        if (orientNum) {
            CFNumberGetValue(orientNum, kCFNumberIntType, &exifOrientation);
        }
        CFRelease(props);
    }

    CGImageRef cgImg = CGImageSourceCreateImageAtIndex(src, 0, (__bridge CFDictionaryRef)sourceOpts);
    CFRelease(src);
    if (!cgImg) {
        result.error = "Failed to decode standard image";
        return result;
    }

    const size_t rawW = CGImageGetWidth(cgImg);
    const size_t rawH = CGImageGetHeight(cgImg);
    if (rawW == 0 || rawH == 0) {
        CGImageRelease(cgImg);
        result.error = "Decoded image has zero dimensions";
        return result;
    }

    const bool swapsAxes = (exifOrientation == 5 || exifOrientation == 6 || exifOrientation == 7 || exifOrientation == 8);
    const size_t uprightW = swapsAxes ? rawH : rawW;
    const size_t uprightH = swapsAxes ? rawW : rawH;
    const size_t outW = halfSize ? std::max<size_t>(1, uprightW / 2) : uprightW;
    const size_t outH = halfSize ? std::max<size_t>(1, uprightH / 2) : uprightH;

    const size_t rgbaByteCount = outW * outH * 4;
    uint8_t *rgbaBytes = static_cast<uint8_t *>(std::malloc(rgbaByteCount));
    if (!rgbaBytes) {
        CGImageRelease(cgImg);
        result.error = "Out of memory allocating bitmap buffer";
        return result;
    }

    CGColorSpaceRef srgbSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (!srgbSpace) {
        srgbSpace = CGColorSpaceCreateDeviceRGB();
    }

    const CGBitmapInfo bitmapInfo = static_cast<CGBitmapInfo>(kCGImageAlphaNoneSkipLast) |
                                    static_cast<CGBitmapInfo>(kCGBitmapByteOrder32Big);
    CGContextRef ctx = CGBitmapContextCreate(rgbaBytes, outW, outH, 8, outW * 4, srgbSpace, bitmapInfo);
    CGColorSpaceRelease(srgbSpace);

    if (!ctx) {
        std::free(rgbaBytes);
        CGImageRelease(cgImg);
        result.error = "Failed to create CoreGraphics RGBA context";
        return result;
    }

    CGContextSetInterpolationQuality(ctx, halfSize ? kCGInterpolationMedium : kCGInterpolationHigh);

    const CGFloat W = static_cast<CGFloat>(outW);
    const CGFloat H = static_cast<CGFloat>(outH);
    CGAffineTransform tx = CGAffineTransformIdentity;

    // Normalize all 8 EXIF orientation states into upright coordinates
    switch (exifOrientation) {
        case 2: // upMirrored
            tx = CGAffineTransformTranslate(tx, W, 0);
            tx = CGAffineTransformScale(tx, -1, 1);
            break;
        case 3: // down
            tx = CGAffineTransformTranslate(tx, W, H);
            tx = CGAffineTransformRotate(tx, M_PI);
            break;
        case 4: // downMirrored
            tx = CGAffineTransformTranslate(tx, 0, H);
            tx = CGAffineTransformScale(tx, 1, -1);
            break;
        case 5: // leftMirrored (90 CW + flip X)
            tx = CGAffineTransformTranslate(tx, W, 0);
            tx = CGAffineTransformRotate(tx, M_PI_2);
            tx = CGAffineTransformScale(tx, -1, 1);
            tx = CGAffineTransformTranslate(tx, -H, 0);
            break;
        case 6: // right (90 CW)
            tx = CGAffineTransformTranslate(tx, 0, H);
            tx = CGAffineTransformRotate(tx, -M_PI_2);
            break;
        case 7: // rightMirrored (90 CCW + flip X)
            tx = CGAffineTransformRotate(tx, M_PI_2);
            tx = CGAffineTransformScale(tx, 1, -1);
            break;
        case 8: // left (90 CCW)
            tx = CGAffineTransformTranslate(tx, W, 0);
            tx = CGAffineTransformRotate(tx, M_PI_2);
            break;
        default: // 1 (up)
            break;
    }

    CGContextConcatCTM(ctx, tx);
    const CGRect drawRect = swapsAxes ? CGRectMake(0, 0, H, W) : CGRectMake(0, 0, W, H);
    CGContextDrawImage(ctx, drawRect, cgImg);
    CGContextRelease(ctx);
    CGImageRelease(cgImg);

    Nc41RawDecodeResult converted = nc41_convert_rgba8_to_half(rgbaBytes, static_cast<int>(outW), static_cast<int>(outH));
    std::free(rgbaBytes);
    return converted;
}

} // namespace

@interface Nc41DecodedImage () {
    std::atomic<uint16_t *> _nativeHalfPtr;
}
@end

@implementation Nc41DecodedImage

- (instancetype)initWithWidth:(NSInteger)width
                       height:(NSInteger)height
                   halfBuffer:(uint16_t *)halfBuffer
                     byteSize:(NSUInteger)byteSize
                  cameraModel:(NSString *)cameraModel
                          iso:(float)iso
                      shutter:(float)shutter
                     aperture:(float)aperture
                  focalLength:(float)focalLength
                 dynamicRange:(NSInteger)dynamicRange
                 errorMessage:(NSString *)errorMessage
                     wbWhiteR:(float)wbWhiteR
                     wbWhiteG:(float)wbWhiteG
                     wbWhiteB:(float)wbWhiteB
                       wbAmbR:(float)wbAmbR
                       wbAmbG:(float)wbAmbG
                       wbAmbB:(float)wbAmbB {
    self = [super init];
    if (self) {
        _width = width;
        _height = height;
        _nativeHalfPtr.store(halfBuffer, std::memory_order_release);
        _byteSize = byteSize;
        _cameraModel = [cameraModel copy] ?: @"";
        _iso = iso;
        _shutter = shutter;
        _aperture = aperture;
        _focalLength = focalLength;
        _dynamicRange = dynamicRange;
        _errorMessage = [errorMessage copy] ?: @"";
        _wbWhiteR = wbWhiteR;
        _wbWhiteG = wbWhiteG;
        _wbWhiteB = wbWhiteB;
        _wbAmbR = wbAmbR;
        _wbAmbG = wbAmbG;
        _wbAmbB = wbAmbB;
    }
    return self;
}

- (void)dealloc {
    [self releaseNativeBuffer];
}

- (BOOL)isSuccess {
    return _errorMessage.length == 0 &&
           _width > 0 &&
           _height > 0 &&
           _nativeHalfPtr.load(std::memory_order_acquire) != nullptr;
}

- (void)releaseNativeBuffer {
    uint16_t *ptr = _nativeHalfPtr.exchange(nullptr, std::memory_order_acq_rel);
    if (ptr != nullptr) {
        nc41_free_buffer(ptr);
    }
}

- (NSString *)formattedExif {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    NSString *cleanModel = [_cameraModel stringByReplacingOccurrencesOfString:@"FUJIFILM"
                                                                   withString:@""
                                                                      options:NSCaseInsensitiveSearch
                                                                        range:NSMakeRange(0, _cameraModel.length)];
    cleanModel = [cleanModel stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (cleanModel.length > 0) {
        [parts addObject:cleanModel];
    }
    if (_focalLength > 0.0f) {
        [parts addObject:[NSString stringWithFormat:@"%.0fmm", std::round(_focalLength)]];
    }
    if (_aperture > 0.0f) {
        [parts addObject:[NSString stringWithFormat:@"f/%.1f", _aperture]];
    }
    if (_shutter > 0.0f) {
        if (_shutter < 1.0f) {
            long denom = std::max(1L, static_cast<long>(std::lround(1.0f / _shutter)));
            [parts addObject:[NSString stringWithFormat:@"1/%lds", denom]];
        } else {
            [parts addObject:[NSString stringWithFormat:@"%.1fs", _shutter]];
        }
    }
    if (_iso > 0.0f) {
        [parts addObject:[NSString stringWithFormat:@"ISO %.0f", std::round(_iso)]];
    }
    [parts addObject:[NSString stringWithFormat:@"DR%ld", (long)_dynamicRange]];
    return [parts componentsJoinedByString:@" · "];
}

- (nullable id<MTLTexture>)uploadToMetalDevice:(id<MTLDevice>)device
                               existingTexture:(nullable id<MTLTexture>)existingTexture {
    uint16_t *ptr = _nativeHalfPtr.load(std::memory_order_acquire);
    if (!ptr || _width <= 0 || _height <= 0 || !device) {
        return nil;
    }

    const NSUInteger w = static_cast<NSUInteger>(_width);
    const NSUInteger h = static_cast<NSUInteger>(_height);

    id<MTLTexture> target = existingTexture;
    if (!target ||
        target.width != w ||
        target.height != h ||
        target.pixelFormat != MTLPixelFormatRGBA16Float) {
        MTLTextureDescriptor *desc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA16Float
                                                                                        width:w
                                                                                       height:h
                                                                                    mipmapped:NO];
        desc.usage = MTLTextureUsageShaderRead;
        desc.storageMode = MTLStorageModeShared;
        target = [device newTextureWithDescriptor:desc];
        if (!target) {
            return nil;
        }
    }

    // Zero intermediate heap copy: Metal uploads directly from C++ native RGBA16F pointer
    MTLRegion region = MTLRegionMake2D(0, 0, w, h);
    [target replaceRegion:region mipmapLevel:0 withBytes:ptr bytesPerRow:(w * 8)];
    return target;
}

@end

@implementation Nc41RawBridge

+ (Nc41DecodedImage *)decodeFileAtPath:(NSString *)filePath halfSize:(BOOL)halfSize {
    NSString *localPath = resolveLocalFilesystemPath(filePath);
    if (localPath.length == 0) {
        return [[Nc41DecodedImage alloc] initWithWidth:0
                                               height:0
                                           halfBuffer:nullptr
                                             byteSize:0
                                          cameraModel:@""
                                                  iso:0
                                              shutter:0
                                             aperture:0
                                          focalLength:0
                                         dynamicRange:100
                                         errorMessage:@"Invalid file path"
                                             wbWhiteR:1
                                             wbWhiteG:1
                                             wbWhiteB:1
                                               wbAmbR:1
                                               wbAmbG:1
                                               wbAmbB:1];
    }

    NSString *extLower = localPath.pathExtension.lowercaseString;
    Nc41RawDecodeResult res = isStandardSrgbImageExtension(extLower)
        ? decodeStandardImageViaImageIO(localPath, halfSize)
        : nc41_decode_raw_file(localPath.UTF8String, halfSize == YES);

    if (!res.ok()) {
        if (res.halfBuffer != nullptr) {
            nc41_free_buffer(res.halfBuffer);
        }
        NSString *err = res.error.empty()
            ? @"RAW decode failed"
            : [NSString stringWithUTF8String:res.error.c_str()];
        return [[Nc41DecodedImage alloc] initWithWidth:0
                                               height:0
                                           halfBuffer:nullptr
                                             byteSize:0
                                          cameraModel:@""
                                                  iso:res.iso
                                              shutter:res.shutter
                                             aperture:res.aperture
                                          focalLength:res.focalLength
                                         dynamicRange:res.dynamicRange
                                         errorMessage:err
                                             wbWhiteR:1
                                             wbWhiteG:1
                                             wbWhiteB:1
                                               wbAmbR:1
                                               wbAmbG:1
                                               wbAmbB:1];
    }

    NSString *model = [NSString stringWithUTF8String:res.cameraModel.c_str()] ?: @"";
    return [[Nc41DecodedImage alloc] initWithWidth:res.width
                                           height:res.height
                                       halfBuffer:res.halfBuffer
                                         byteSize:res.byteSize
                                      cameraModel:model
                                              iso:res.iso
                                          shutter:res.shutter
                                         aperture:res.aperture
                                      focalLength:res.focalLength
                                     dynamicRange:res.dynamicRange
                                     errorMessage:@""
                                         wbWhiteR:res.wbWhiteR
                                         wbWhiteG:res.wbWhiteG
                                         wbWhiteB:res.wbWhiteB
                                           wbAmbR:res.wbAmbR
                                           wbAmbG:res.wbAmbG
                                           wbAmbB:res.wbAmbB];
}

+ (nullable NSData *)convertFloatRGBA:(const float *)floatData toHalfWithFloatCount:(NSUInteger)floatCount {
    if (!floatData || floatCount == 0) {
        return nil;
    }
    nc41_init_half_luts();
    const NSUInteger outBytes = floatCount * sizeof(uint16_t);
    NSMutableData *data = [NSMutableData dataWithLength:outBytes];
    if (!data) {
        return nil;
    }
    uint16_t *dst = static_cast<uint16_t *>(data.mutableBytes);
    for (NSUInteger i = 0; i < floatCount; ++i) {
        dst[i] = nc41_float_to_half(floatData[i]);
    }
    return data;
}

@end
