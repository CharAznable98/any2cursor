// Zig cross builds only. Values and method signatures are from the public
// 64-bit macOS Metal and QuartzCore interfaces, not an implementation.
#pragma once
#import "appkit-abi.h"
typedef struct {NSUInteger x,y,z;} MTLOrigin;
typedef struct {NSUInteger width,height,depth;} MTLSize;
typedef struct {MTLOrigin origin;MTLSize size;} MTLRegion;
typedef struct {double red,green,blue,alpha;} MTLClearColor;
typedef NSUInteger MTLSamplerAddressMode;
typedef NSUInteger MTLPrimitiveType;
typedef NSUInteger MTLPixelFormat;
static inline MTLRegion MTLRegionMake2D(NSUInteger x,NSUInteger y,NSUInteger w,NSUInteger h){
    return (MTLRegion){{x,y,0},{w,h,1}};
}
static inline MTLClearColor MTLClearColorMake(double r,double g,double b,double a){
    return (MTLClearColor){r,g,b,a};
}
enum {
    MTLPixelFormatRGBA8Unorm=70, MTLPixelFormatBGRA8Unorm=80, MTLPixelFormatDepth32Float=252,
    MTLLoadActionClear=2, MTLStoreActionDontCare=0, MTLStoreActionStore=1, MTLStoreActionMultisampleResolve=2,
    MTLTextureType2DMultisample=4, MTLTextureUsageRenderTarget=4, MTLTextureUsageShaderRead=1, MTLStorageModePrivate=2,
    MTLBlendFactorOne=1, MTLBlendFactorOneMinusSourceAlpha=5, MTLCompareFunctionLessEqual=3,
    MTLResourceStorageModeShared=0, MTLSamplerMinMagFilterNearest=0, MTLSamplerMinMagFilterLinear=1,
    MTLSamplerMipFilterNotMipmapped=0, MTLSamplerMipFilterNearest=1, MTLSamplerMipFilterLinear=2,
    MTLSamplerAddressModeClampToEdge=0, MTLSamplerAddressModeRepeat=2, MTLSamplerAddressModeMirrorRepeat=3,
    MTLCullModeNone=0, MTLCullModeBack=2, MTLWindingClockwise=0, MTLWindingCounterClockwise=1,
    MTLPrimitiveTypePoint=0, MTLPrimitiveTypeLine=1, MTLPrimitiveTypeTriangle=3, MTLIndexTypeUInt32=1
};
extern id MTLCreateSystemDefaultDevice(void);
@interface CAMetalLayer : NSObject
+ (id)layer;
- (void)setDevice:(id)v;
- (void)setPixelFormat:(NSUInteger)v;
- (void)setOpaque:(BOOL)v;
- (void)setDrawableSize:(NSSize)v;
- (void)setAllowsNextDrawableTimeout:(BOOL)v;
- (id)nextDrawable;
@end
@interface MTLRenderPipelineDescriptor:NSObject
- (void)setVertexFunction:(id)v;
- (void)setFragmentFunction:(id)v;
- (void)setRasterSampleCount:(NSUInteger)v;
- (void)setDepthAttachmentPixelFormat:(NSUInteger)v;
- (id)colorAttachments;
@end
@interface MTLTextureDescriptor:NSObject
+ (id)texture2DDescriptorWithPixelFormat:(NSUInteger)fmt width:(NSUInteger)w height:(NSUInteger)h mipmapped:(BOOL)m;
- (void)setTextureType:(NSUInteger)v;
- (void)setStorageMode:(NSUInteger)v;
- (void)setSampleCount:(NSUInteger)v;
- (void)setUsage:(NSUInteger)v;
@end
@interface MTLDepthStencilDescriptor:NSObject
- (void)setDepthCompareFunction:(NSUInteger)v;
- (void)setDepthWriteEnabled:(BOOL)v;
@end
@interface MTLSamplerDescriptor:NSObject
- (void)setSAddressMode:(NSUInteger)v;
- (void)setTAddressMode:(NSUInteger)v;
- (void)setMinFilter:(NSUInteger)v;
- (void)setMagFilter:(NSUInteger)v;
- (void)setMipFilter:(NSUInteger)v;
@end
@interface MTLRenderPassDescriptor:NSObject
+ (id)renderPassDescriptor;
- (id)colorAttachments;
- (id)depthAttachment;
@end
@interface NSObject (Metal)
- (id)newCommandQueue;
- (id)newLibraryWithSource:(NSString *)src options:(id)options error:(id *)error;
- (BOOL)supportsTextureSampleCount:(NSUInteger)c;
- (id)newFunctionWithName:(NSString *)name;
- (id)newRenderPipelineStateWithDescriptor:(id)descriptor error:(id *)error;
- (id)newDepthStencilStateWithDescriptor:(id)descriptor;
- (id)newTextureWithDescriptor:(id)descriptor;
- (id)newSamplerStateWithDescriptor:(id)descriptor;
- (id)newBufferWithBytes:(const void *)bytes length:(NSUInteger)n options:(NSUInteger)opt;
- (id)objectAtIndexedSubscript:(NSUInteger)i;
- (void)setPixelFormat:(NSUInteger)v;
- (void)setBlendingEnabled:(BOOL)v;
- (void)setSourceRGBBlendFactor:(NSUInteger)v;
- (void)setDestinationRGBBlendFactor:(NSUInteger)v;
- (void)setSourceAlphaBlendFactor:(NSUInteger)v;
- (void)setDestinationAlphaBlendFactor:(NSUInteger)v;
- (void)setLoadAction:(NSUInteger)v;
- (void)setStoreAction:(NSUInteger)v;
- (void)setClearDepth:(double)v;
- (void)setClearColor:(MTLClearColor)v;
- (void)setTexture:(id)v;
- (void)setResolveTexture:(id)v;
- (id)texture;
- (void)replaceRegion:(MTLRegion)region mipmapLevel:(NSUInteger)i withBytes:(const void *)bytes bytesPerRow:(NSUInteger)b;
- (id)commandBuffer;
- (id)renderCommandEncoderWithDescriptor:(id)d;
- (void)setRenderPipelineState:(id)state;
- (void)setDepthStencilState:(id)state;
- (void)setFrontFacingWinding:(NSUInteger)v;
- (void)setCullMode:(NSUInteger)v;
- (void)setVertexBuffer:(id)b offset:(NSUInteger)o atIndex:(NSUInteger)i;
- (void)setVertexBytes:(const void *)bytes length:(NSUInteger)n atIndex:(NSUInteger)i;
- (void)setFragmentBytes:(const void *)bytes length:(NSUInteger)n atIndex:(NSUInteger)i;
- (void)setFragmentTexture:(id)t atIndex:(NSUInteger)i;
- (void)setFragmentSamplerState:(id)t atIndex:(NSUInteger)i;
- (void)drawIndexedPrimitives:(NSUInteger)t indexCount:(NSUInteger)n indexType:(NSUInteger)type indexBuffer:(id)b indexBufferOffset:(NSUInteger)o;
- (void)endEncoding;
- (void)presentDrawable:(id)d;
- (void)commit;
@end
@interface NSView (Layer)
- (void)setLayer:(id)layer;
- (void)setWantsLayer:(BOOL)v;
@end
@interface NSWindow (Opacity)
- (void)setAlphaValue:(double)v;
@end
