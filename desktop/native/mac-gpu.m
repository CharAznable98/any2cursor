// The actor is an input-transparent NSPanel. A private CAMetalLayer
// composites premultiplied sRGB directly; no CPU readback or display capture.
#ifdef A2C_CROSS
#import "metal-abi.h"
#else
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#endif
#include "gpu.h"
#include <stddef.h>
#include "studio.h"

extern NSPanel *actor;
extern NSView *actorView;
extern void fallback_image(unsigned side,const unsigned char *rgba);
#ifdef A2C_CROSS
#define MTL(T) id
#define DESCRIPTOR(T) id
#else
#define MTL(T) id<MTL##T>
#define DESCRIPTOR(T) MTL##T##Descriptor *
#endif
#define DROP(v) do{[v release];v=nil;}while(0)
static CAMetalLayer *surface;
static MTL(Device) device;
static MTL(CommandQueue) queue;
static MTL(RenderPipelineState) pipeline;
static MTL(DepthStencilState) depthState[2];
static MTL(Texture) depth,color,textures[9];
static MTL(SamplerState) samplers[SAMPLER_COUNT];
static MTL(Buffer) vertices[512],indices[512];
static MTL(CommandBuffer) command;
static MTL(RenderCommandEncoder) encoder;
#ifdef A2C_CROSS
static id drawable;
#else
static id<CAMetalDrawable> drawable;
#endif
static NSUInteger extent,samples;

static bool setup(void){
    device=MTLCreateSystemDefaultDevice();
    if(!device)return false;
    queue=[device newCommandQueue];
    MTL(Library) programs=[device newLibraryWithSource:[NSString stringWithUTF8String:studio] options:nil error:NULL];
    if(!programs||!queue){[programs release];return false;}
    MTL(Function) vs=[programs newFunctionWithName:@"vertexMain"];
    MTL(Function) ps=[programs newFunctionWithName:@"fragmentMain"];
    [programs release];
    if(!vs||!ps){[vs release];[ps release];return false;}
    samples=[device supportsTextureSampleCount:4]?4:1;
    MTLRenderPipelineDescriptor *p=[[MTLRenderPipelineDescriptor alloc] init];
    [p setVertexFunction:vs];[p setFragmentFunction:ps];
    [vs release];[ps release];
    [p setRasterSampleCount:samples];[p setDepthAttachmentPixelFormat:MTLPixelFormatDepth32Float];
    DESCRIPTOR(RenderPipelineColorAttachment) out=[[p colorAttachments] objectAtIndexedSubscript:0];
    [out setPixelFormat:MTLPixelFormatBGRA8Unorm];[out setBlendingEnabled:YES];
    [out setSourceRGBBlendFactor:MTLBlendFactorOne];[out setSourceAlphaBlendFactor:MTLBlendFactorOne];
    [out setDestinationRGBBlendFactor:MTLBlendFactorOneMinusSourceAlpha];
    [out setDestinationAlphaBlendFactor:MTLBlendFactorOneMinusSourceAlpha];
    pipeline=[device newRenderPipelineStateWithDescriptor:p error:NULL];
    [p release];
    if(!pipeline)return false;
    for(unsigned i=0;i<2;i++){
        MTLDepthStencilDescriptor *z=[[MTLDepthStencilDescriptor alloc] init];
        [z setDepthCompareFunction:MTLCompareFunctionLessEqual];[z setDepthWriteEnabled:!i];
        depthState[i]=[device newDepthStencilStateWithDescriptor:z];
        [z release];if(!depthState[i])return false;
    }
    const uint8_t white[]={255,255,255,255};
    const uint8_t *pixel=white;
    if(!gpu_texture(0,1,1,1,&pixel))return false;
    surface=[[CAMetalLayer layer] retain];[surface setDevice:device];
    [surface setPixelFormat:MTLPixelFormatBGRA8Unorm];[surface setOpaque:NO];
    [surface setAllowsNextDrawableTimeout:YES];
    [actorView setLayer:surface];[actorView setWantsLayer:YES];
    return surface!=nil;
}
static MTL(Texture) attachment(MTLPixelFormat format,NSUInteger side){
    MTLTextureDescriptor *d=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:format width:side height:side mipmapped:NO];
    if(samples>1)[d setTextureType:MTLTextureType2DMultisample];
    [d setSampleCount:samples];[d setStorageMode:MTLStorageModePrivate];[d setUsage:MTLTextureUsageRenderTarget];
    return [device newTextureWithDescriptor:d];
}
bool gpu_begin(uint32_t side,float opacity){
    if(!device&&!setup())return false;
    if(side!=extent){
        DROP(color);DROP(depth);
        if(samples>1)color=attachment(MTLPixelFormatBGRA8Unorm,side);
        depth=attachment(MTLPixelFormatDepth32Float,side);
        if(!depth||(samples>1&&!color))return false;
        [surface setDrawableSize:NSMakeSize(side,side)];extent=side;
    }
    [actor setAlphaValue:opacity];
    drawable=[surface nextDrawable];
    if(!drawable)return false;
    MTLRenderPassDescriptor *pass=[MTLRenderPassDescriptor renderPassDescriptor];
    DESCRIPTOR(RenderPassColorAttachment) out=[[pass colorAttachments] objectAtIndexedSubscript:0];
    [out setTexture:color?color:[drawable texture]];
    if(color)[out setResolveTexture:[drawable texture]];
    [out setLoadAction:MTLLoadActionClear];
    [out setStoreAction:color?MTLStoreActionMultisampleResolve:MTLStoreActionStore];
    [out setClearColor:MTLClearColorMake(0,0,0,0)];
    DESCRIPTOR(RenderPassDepthAttachment) z=[pass depthAttachment];
    [z setTexture:depth];[z setLoadAction:MTLLoadActionClear];[z setStoreAction:MTLStoreActionDontCare];[z setClearDepth:1];
    command=[queue commandBuffer];
    encoder=[command renderCommandEncoderWithDescriptor:pass];
    [encoder setRenderPipelineState:pipeline];
    return encoder!=nil;
}
bool gpu_texture(uint32_t index,uint32_t w,uint32_t h,uint32_t levels,const uint8_t *const *rgba){
    if(!levels||levels>MAX_LEVELS)return false;
    if(textures[index])return true;
    MTLTextureDescriptor *d=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm width:w height:h mipmapped:(levels>1)];
    [d setUsage:MTLTextureUsageShaderRead];
    textures[index]=[device newTextureWithDescriptor:d];
    for(unsigned j=0;j<levels;j++){
        [textures[index] replaceRegion:MTLRegionMake2D(0,0,w,h) mipmapLevel:j withBytes:rgba[j] bytesPerRow:w*4];
        if(w>1)w/=2;
        if(h>1)h/=2;
    }
    return textures[index]!=nil;
}
static bool sampling(unsigned i){
    if(i>=SAMPLER_COUNT)return false;
    if(samplers[i])return true;
    const MTLSamplerAddressMode modes[]={MTLSamplerAddressModeRepeat,MTLSamplerAddressModeClampToEdge,MTLSamplerAddressModeMirrorRepeat};
    MTLSamplerDescriptor *s=[[MTLSamplerDescriptor alloc] init];
    [s setSAddressMode:modes[i%3]];[s setTAddressMode:modes[i/3%3]];
    const unsigned filter=i/9,mip=filter/4;
    [s setMinFilter:(filter&2)?MTLSamplerMinMagFilterNearest:MTLSamplerMinMagFilterLinear];
    [s setMagFilter:(filter&1)?MTLSamplerMinMagFilterNearest:MTLSamplerMinMagFilterLinear];
    [s setMipFilter:mip==2?MTLSamplerMipFilterLinear:mip?MTLSamplerMipFilterNearest:MTLSamplerMipFilterNotMipmapped];
    samplers[i]=[device newSamplerStateWithDescriptor:s];[s release];
    return samplers[i]!=nil;
}
bool gpu_draw(const struct MeshDraw *d){
    const unsigned k=d->index;
    if(d->morph)DROP(vertices[k]);
    if(!vertices[k])vertices[k]=[device newBufferWithBytes:d->vertices length:d->vertex_count*128 options:MTLResourceStorageModeShared];
    if(!indices[k])indices[k]=[device newBufferWithBytes:d->indices length:d->index_count*4 options:MTLResourceStorageModeShared];
    if(!vertices[k]||!indices[k])return false;
    [encoder setVertexBuffer:vertices[k] offset:0 atIndex:0];
    [encoder setVertexBytes:d->constants length:144 atIndex:1];
    if(d->bones<64)[encoder setVertexBytes:d->palette length:d->bones*64 atIndex:2];
    else{
        MTL(Buffer) p=[device newBufferWithBytes:d->palette length:d->bones*64 options:MTLResourceStorageModeShared];
        if(!p)return false;
        [encoder setVertexBuffer:p offset:0 atIndex:2];[p release];
    }
    [encoder setFragmentBytes:d->constants length:144 atIndex:1];
    [encoder setDepthStencilState:depthState[d->constants[27]==-1]];
    [encoder setFrontFacingWinding:d->constants[35]<0?MTLWindingClockwise:MTLWindingCounterClockwise];
    [encoder setCullMode:d->constants[34]>0?MTLCullModeNone:MTLCullModeBack];
    for(unsigned i=0;i<5;i++){
        if(!sampling(d->samplers[i]))return false;
        [encoder setFragmentTexture:textures[d->textures[i]] atIndex:i];
        [encoder setFragmentSamplerState:samplers[d->samplers[i]] atIndex:i];
    }
    const MTLPrimitiveType types[]={MTLPrimitiveTypePoint,MTLPrimitiveTypeLine,MTLPrimitiveTypeTriangle};
    [encoder drawIndexedPrimitives:types[d->topology] indexCount:d->index_count indexType:MTLIndexTypeUInt32 indexBuffer:indices[k] indexBufferOffset:0];
    return true;
}
bool gpu_end(void){
    [encoder endEncoding];[command presentDrawable:drawable];[command commit];
    encoder=nil;command=nil;drawable=nil;
    return true;
}
void gpu_reset(void){
    for(int i=1;i<9;i++)DROP(textures[i]);
    for(int i=0;i<512;i++){DROP(vertices[i]);DROP(indices[i]);}
}
void gpu_close(void){
    [encoder endEncoding];encoder=nil;command=nil;drawable=nil;
    gpu_reset();DROP(textures[0]);DROP(depthState[0]);DROP(depthState[1]);DROP(depth);DROP(color);
    for(int i=0;i<SAMPLER_COUNT;i++)DROP(samplers[i]);
    if(surface){[actorView setWantsLayer:NO];[actorView setLayer:nil];DROP(surface);}
    DROP(pipeline);DROP(queue);DROP(device);extent=0;
}
void surface_pixels(uint32_t side,const uint8_t *rgba){
    [actor setAlphaValue:1.0];fallback_image(side,rgba);
}
