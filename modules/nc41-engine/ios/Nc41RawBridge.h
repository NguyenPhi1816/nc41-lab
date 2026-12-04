#import <Foundation/Foundation.h>
#import <Metal/Metal.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Decoded linear RGBA16F image held on the C++ native heap (zero copy on ObjC/Swift heap).
 * Calling uploadToMetalDevice: transfers pixels straight into an MTLTexture (.rgba16Float)
 * and releaseNativeBuffer frees the C++ malloc buffer immediately via nc41_free_buffer.
 */
@interface Nc41DecodedImage : NSObject

@property (nonatomic, readonly) NSInteger width;
@property (nonatomic, readonly) NSInteger height;
@property (nonatomic, readonly) NSUInteger byteSize;
@property (nonatomic, readonly, copy) NSString *cameraModel;
@property (nonatomic, readonly) float iso;
@property (nonatomic, readonly) float shutter;
@property (nonatomic, readonly) float aperture;
@property (nonatomic, readonly) float focalLength;
@property (nonatomic, readonly) NSInteger dynamicRange;
@property (nonatomic, readonly, copy) NSString *errorMessage;
@property (nonatomic, readonly) float wbWhiteR;
@property (nonatomic, readonly) float wbWhiteG;
@property (nonatomic, readonly) float wbWhiteB;
@property (nonatomic, readonly) float wbAmbR;
@property (nonatomic, readonly) float wbAmbG;
@property (nonatomic, readonly) float wbAmbB;
@property (nonatomic, readonly) BOOL isSuccess;

- (void)releaseNativeBuffer;
- (NSString *)formattedExif;
- (nullable id<MTLTexture>)uploadToMetalDevice:(id<MTLDevice>)device
                               existingTexture:(nullable id<MTLTexture>)existingTexture
    NS_SWIFT_NAME(upload(toMetalDevice:existingTexture:));

@end

/**
 * Pure Objective-C bridge wrapping shared C++17 raw_core.hpp functions for Swift.
 */
@interface Nc41RawBridge : NSObject

+ (Nc41DecodedImage *)decodeFileAtPath:(NSString *)filePath halfSize:(BOOL)halfSize
    NS_SWIFT_NAME(decodeFile(atPath:halfSize:));
+ (nullable NSData *)convertFloatRGBA:(const float *)floatData toHalfWithFloatCount:(NSUInteger)floatCount
    NS_SWIFT_NAME(convertFloatRGBA(_:toHalfWithFloatCount:));

@end

NS_ASSUME_NONNULL_END
