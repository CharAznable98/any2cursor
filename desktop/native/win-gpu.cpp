// D3D11 + DirectComposition. The normal path never reads the GPU back.
// On systems without direct composition, let the Rust rasterizer write
// directly to a layered window instead of blocking on GPU readback.
#define UNICODE
#include "win-view.h"
#include "gpu.h"
#include "studio.h"
#include <d3d11.h>
#include <d3dcompiler.h>
#include <dxgi1_2.h>
#include <dcomp.h>
#include <stdio.h>
#include <string.h>

namespace {
template<typename T> void drop(T *&item){if(item)item->Release();item=nullptr;}
struct Geometry{ID3D11Buffer *vertices,*indices;};
static Geometry meshes[512];
static ID3D11Device *dev;
static ID3D11DeviceContext *ctx;
static ID3D11Texture2D *color,*resolve;
static ID3D11DepthStencilView *depth;
static ID3D11RenderTargetView *target;
static ID3D11VertexShader *vs;
static ID3D11PixelShader *ps;
static ID3D11InputLayout *attributes;
static ID3D11Buffer *params,*bones;
static ID3D11SamplerState *sampler[SAMPLER_COUNT];
static ID3D11ShaderResourceView *textures[9];
static ID3D11RasterizerState *raster[4];
static ID3D11DepthStencilState *ztest[2];
static ID3D11BlendState *blend;
static IDCompositionDevice *desktop;
static IDCompositionTarget *window;
static IDCompositionVisual *root;
static IDCompositionEffectGroup *effect;
static IDXGISwapChain1 *swap;
static unsigned size,samples;
static float opacity;
static constexpr DXGI_FORMAT format=DXGI_FORMAT_B8G8R8A8_UNORM;

void clear_targets(){
    if(ctx)ctx->OMSetRenderTargets(0,nullptr,nullptr);
    drop(target);drop(depth);drop(color);drop(resolve);
    size=0;
}
void clear_composition(){
    if(root){root->SetContent(nullptr);desktop->Commit();}
    drop(swap);drop(effect);drop(root);drop(window);drop(desktop);
}
void layered(){
    LONG_PTR style=GetWindowLongPtrW(actor,GWL_EXSTYLE);
    if(style&WS_EX_NOREDIRECTIONBITMAP){
        SetWindowLongPtrW(actor,GWL_EXSTYLE,style&~(WS_EX_NOREDIRECTIONBITMAP|WS_EX_LAYERED));
        SetWindowLongPtrW(actor,GWL_EXSTYLE,style&~WS_EX_NOREDIRECTIONBITMAP);
    }
}
void transfer(uint32_t side,const unsigned char *data){
    layered();
    BITMAPINFO info={};
    info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth=(LONG)side;
    info.bmiHeader.biHeight=-(LONG)side;
    info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;
    HDC dc=CreateCompatibleDC(nullptr);
    void *pixels=nullptr;
    HBITMAP bitmap=CreateDIBSection(dc,&info,DIB_RGB_COLORS,&pixels,nullptr,0);
    if(bitmap&&pixels){
        HGDIOBJ prev=SelectObject(dc,bitmap);
        for(unsigned y=0;y<side;y++){
            auto from=data+side*4*y;
            auto to=(unsigned char*)pixels+side*y*4;
            for(unsigned x=0;x<side;x++,from+=4,to+=4){
                to[0]=(BYTE)((from[2]*from[3]+127)/255);to[1]=(BYTE)((from[1]*from[3]+127)/255);
                to[2]=(BYTE)((from[0]*from[3]+127)/255);to[3]=from[3];
            }
        }
        SIZE extent={(LONG)side,(LONG)side};
        POINT origin={0,0};
        BLENDFUNCTION mode={AC_SRC_OVER,0,255,AC_SRC_ALPHA};
        UpdateLayeredWindow(actor,nullptr,nullptr,&extent,dc,&origin,0,&mode,ULW_ALPHA);
        SelectObject(dc,prev);
    }
    if(bitmap)DeleteObject(bitmap);
    DeleteDC(dc);
}
bool compose(unsigned side);
bool pipeline(unsigned side){
    D3D_FEATURE_LEVEL level;
    if(FAILED(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,&dev,&level,&ctx))||level<D3D_FEATURE_LEVEL_11_0)return false;
    if(!compose(side))return false;
    ID3DBlob *code=nullptr,*err=nullptr;
    for(unsigned i=0;i<2;i++){
        HRESULT status=D3DCompile(studio,sizeof studio-1,nullptr,nullptr,nullptr,
            i?"fragmentMain":"vertexMain",i?"ps_5_0":"vs_5_0",D3DCOMPILE_OPTIMIZATION_LEVEL3,0,&code,&err);
        if(err){OutputDebugStringA((const char*)err->GetBufferPointer());drop(err);}
        if(FAILED(status))return false;
        const auto ptr=code->GetBufferPointer();const auto bytes=code->GetBufferSize();
        if(!i){
            status=dev->CreateVertexShader(ptr,bytes,nullptr,&vs);
            D3D11_INPUT_ELEMENT_DESC attributesDesc[8]={};
            const char *names[]={"POSITION","NORMAL","TANGENT","TEXCOORD","TEXCOORD","COLOR","BLENDINDICES","BLENDWEIGHT"};
            for(unsigned k=0;k<8;k++){
                auto &d=attributesDesc[k];d.SemanticName=names[k];d.SemanticIndex=k==4;
                d.Format=DXGI_FORMAT_R32G32B32A32_FLOAT;d.AlignedByteOffset=k*16;
            }
            if(SUCCEEDED(status))status=dev->CreateInputLayout(attributesDesc,8,ptr,bytes,&attributes);
        }else status=dev->CreatePixelShader(ptr,bytes,nullptr,&ps);
        drop(code);if(FAILED(status))return false;
    }
    D3D11_BUFFER_DESC cb={};cb.Usage=D3D11_USAGE_DYNAMIC;
    cb.BindFlags=D3D11_BIND_CONSTANT_BUFFER;cb.CPUAccessFlags=D3D11_CPU_ACCESS_WRITE;
    cb.ByteWidth=144;
    if(FAILED(dev->CreateBuffer(&cb,nullptr,&params)))return false;
    cb.ByteWidth=128*64;
    if(FAILED(dev->CreateBuffer(&cb,nullptr,&bones)))return false;
    for(unsigned i=0;i<4;i++){
        D3D11_RASTERIZER_DESC desc={};
        desc.CullMode=i&2?D3D11_CULL_NONE:D3D11_CULL_BACK;
        desc.FillMode=D3D11_FILL_SOLID;desc.FrontCounterClockwise=!(i&1);
        desc.DepthClipEnable=TRUE;desc.MultisampleEnable=TRUE;
        if(FAILED(dev->CreateRasterizerState(&desc,&raster[i])))return false;
    }
    for(unsigned i=0;i<2;i++){
        D3D11_DEPTH_STENCIL_DESC desc={};
        desc.DepthEnable=TRUE;desc.DepthFunc=D3D11_COMPARISON_LESS_EQUAL;
        desc.DepthWriteMask=i?D3D11_DEPTH_WRITE_MASK_ZERO:D3D11_DEPTH_WRITE_MASK_ALL;
        if(FAILED(dev->CreateDepthStencilState(&desc,&ztest[i])))return false;
    }
    D3D11_BLEND_DESC desc={};
    auto &rt=desc.RenderTarget[0];
    rt.BlendEnable=TRUE;rt.SrcBlend=rt.SrcBlendAlpha=D3D11_BLEND_ONE;
    rt.DestBlend=rt.DestBlendAlpha=D3D11_BLEND_INV_SRC_ALPHA;
    rt.BlendOp=rt.BlendOpAlpha=D3D11_BLEND_OP_ADD;rt.RenderTargetWriteMask=D3D11_COLOR_WRITE_ENABLE_ALL;
    if(FAILED(dev->CreateBlendState(&desc,&blend)))return false;
    const BYTE white[]={255,255,255,255};
    const BYTE *pixel=white;
    if(!gpu_texture(0,1,1,1,&pixel))return false;
    unsigned count=0,zcount=0;
    samples=SUCCEEDED(dev->CheckMultisampleQualityLevels(format,4,&count))&&count&&
        SUCCEEDED(dev->CheckMultisampleQualityLevels(DXGI_FORMAT_D32_FLOAT,4,&zcount))&&zcount?4:1;
    return true;
}
bool compose(unsigned side){
    IDXGIDevice *device=nullptr;
    IDXGIAdapter *adapter=nullptr;
    IDXGIFactory2 *factory=nullptr;
    DXGI_SWAP_CHAIN_DESC1 desc={};
    desc.Width=desc.Height=side;desc.Format=format;desc.SampleDesc.Count=1;
    desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
    desc.BufferCount=2;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
    desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;desc.Scaling=DXGI_SCALING_STRETCH;
    bool ok=SUCCEEDED(dev->QueryInterface(IID_PPV_ARGS(&device)))&&
        SUCCEEDED(device->GetAdapter(&adapter))&&SUCCEEDED(adapter->GetParent(IID_PPV_ARGS(&factory)))&&
        SUCCEEDED(factory->CreateSwapChainForComposition(dev,&desc,nullptr,&swap))&&
        SUCCEEDED(DCompositionCreateDevice(device,IID_PPV_ARGS(&desktop)))&&
        SUCCEEDED(desktop->CreateTargetForHwnd(actor,TRUE,&window))&&SUCCEEDED(desktop->CreateVisual(&root))&&
        SUCCEEDED(desktop->CreateEffectGroup(&effect))&&SUCCEEDED(root->SetEffect(effect))&&
        SUCCEEDED(window->SetRoot(root))&&SUCCEEDED(root->SetContent(swap))&&SUCCEEDED(desktop->Commit());
    drop(factory);drop(adapter);drop(device);
    if(!ok)clear_composition();
    return ok;
}
bool resize(unsigned side){
    clear_targets();
    if(FAILED(swap->ResizeBuffers(2,side,side,format,0)))return false;
    D3D11_TEXTURE2D_DESC d={};
    d.Width=d.Height=side;d.MipLevels=d.ArraySize=1;d.SampleDesc.Count=1;d.Format=format;
    d.BindFlags=D3D11_BIND_RENDER_TARGET;
    if(FAILED(swap->GetBuffer(0,IID_PPV_ARGS(&resolve))))return false;
    d.SampleDesc.Count=samples;
    if(samples>1){
        if(FAILED(dev->CreateTexture2D(&d,nullptr,&color)))return false;
    }else{color=resolve;color->AddRef();}
    if(FAILED(dev->CreateRenderTargetView(color,nullptr,&target)))return false;
    d.Format=DXGI_FORMAT_D32_FLOAT;d.BindFlags=D3D11_BIND_DEPTH_STENCIL;
    ID3D11Texture2D *z=nullptr;
    if(FAILED(dev->CreateTexture2D(&d,nullptr,&z)))return false;
    HRESULT result=dev->CreateDepthStencilView(z,nullptr,&depth);
    drop(z);if(FAILED(result))return false;
    size=side;opacity=-1;
    return true;
}
bool update(ID3D11Buffer *buffer,const void *bytes,unsigned n){
    D3D11_MAPPED_SUBRESOURCE map;
    if(FAILED(ctx->Map(buffer,0,D3D11_MAP_WRITE_DISCARD,0,&map)))return false;
    memcpy(map.pData,bytes,n);ctx->Unmap(buffer,0);return true;
}
bool geometry(Geometry &g,const MeshDraw &d){
    if(g.vertices)return !d.morph||update(g.vertices,d.vertices,d.vertex_count*128);
    D3D11_BUFFER_DESC desc={};desc.BindFlags=D3D11_BIND_INDEX_BUFFER;
    desc.Usage=D3D11_USAGE_IMMUTABLE;desc.ByteWidth=d.index_count*4;
    D3D11_SUBRESOURCE_DATA data={d.indices,0,0};
    if(FAILED(dev->CreateBuffer(&desc,&data,&g.indices)))return false;
    desc.ByteWidth=d.vertex_count*128;desc.BindFlags=D3D11_BIND_VERTEX_BUFFER;data.pSysMem=d.vertices;
    if(d.morph){desc.Usage=D3D11_USAGE_DYNAMIC;desc.CPUAccessFlags=D3D11_CPU_ACCESS_WRITE;}
    return SUCCEEDED(dev->CreateBuffer(&desc,&data,&g.vertices));
}
bool sampling(unsigned i){
    if(i>=SAMPLER_COUNT)return false;
    if(sampler[i])return true;
    const D3D11_TEXTURE_ADDRESS_MODE modes[]={D3D11_TEXTURE_ADDRESS_WRAP,D3D11_TEXTURE_ADDRESS_CLAMP,D3D11_TEXTURE_ADDRESS_MIRROR};
    D3D11_SAMPLER_DESC desc={};
    const unsigned filter=i/9,mip=filter/4;
    desc.Filter=D3D11_ENCODE_BASIC_FILTER((filter&2)?D3D11_FILTER_TYPE_POINT:D3D11_FILTER_TYPE_LINEAR,
        (filter&1)?D3D11_FILTER_TYPE_POINT:D3D11_FILTER_TYPE_LINEAR,
        mip==2?D3D11_FILTER_TYPE_LINEAR:D3D11_FILTER_TYPE_POINT,FALSE);
    desc.AddressU=modes[i%3];desc.AddressV=modes[i/3%3];desc.AddressW=modes[0];
    desc.ComparisonFunc=D3D11_COMPARISON_NEVER;desc.MaxAnisotropy=1;desc.MaxLOD=mip?D3D11_FLOAT32_MAX:0;
    return SUCCEEDED(dev->CreateSamplerState(&desc,&sampler[i]));
}
}

bool gpu_begin(uint32_t side,float alpha){
    if(!dev&&!pipeline(side))return false;
    if(size!=side&&!resize(side))return false;
    if(opacity!=alpha){
        if(effect&&(FAILED(effect->SetOpacity(alpha))||FAILED(desktop->Commit())))return false;
        opacity=alpha;
    }
    const float clear[4]={};
    ctx->OMSetRenderTargets(1,&target,depth);
    ctx->ClearRenderTargetView(target,clear);
    ctx->ClearDepthStencilView(depth,D3D11_CLEAR_DEPTH,1,0);
    const D3D11_VIEWPORT viewport={0,0,(float)side,(float)side,0,1};
    ctx->RSSetViewports(1,&viewport);
    ctx->IASetInputLayout(attributes);ctx->VSSetShader(vs,nullptr,0);ctx->PSSetShader(ps,nullptr,0);
    ctx->VSSetConstantBuffers(0,1,&params);ctx->VSSetConstantBuffers(1,1,&bones);
    ctx->PSSetConstantBuffers(0,1,&params);
    ctx->OMSetBlendState(blend,nullptr,0xffffffff);
    return true;
}
bool gpu_texture(uint32_t id,uint32_t w,uint32_t h,uint32_t levels,const uint8_t *const *rgba){
    if(!levels||levels>MAX_LEVELS)return false;
    if(textures[id])return true;
    D3D11_TEXTURE2D_DESC d={};
    d.Width=w;d.Height=h;d.ArraySize=d.SampleDesc.Count=1;d.MipLevels=levels;
    d.Format=DXGI_FORMAT_R8G8B8A8_UNORM;d.Usage=D3D11_USAGE_IMMUTABLE;d.BindFlags=D3D11_BIND_SHADER_RESOURCE;
    D3D11_SUBRESOURCE_DATA data[MAX_LEVELS]={};
    for(unsigned j=0;j<levels;j++){
        data[j].pSysMem=rgba[j];
        data[j].SysMemPitch=w*4;
        if(w>1)w/=2;
    }
    ID3D11Texture2D *tex=nullptr;
    if(FAILED(dev->CreateTexture2D(&d,data,&tex)))return false;
    HRESULT status=dev->CreateShaderResourceView(tex,nullptr,&textures[id]);
    drop(tex);return SUCCEEDED(status);
}
bool gpu_draw(const MeshDraw *d){
    auto &g=meshes[d->index];
    if(!geometry(g,*d)||!update(params,d->constants,144)||!update(bones,d->palette,d->bones*64))return false;
    ID3D11ShaderResourceView *images[5];
    ID3D11SamplerState *filters[5];
    for(int i=0;i<5;i++){
        if(!sampling(d->samplers[i]))return false;
        images[i]=textures[d->textures[i]];filters[i]=sampler[d->samplers[i]];
    }
    ctx->PSSetShaderResources(0,5,images);
    ctx->PSSetSamplers(0,5,filters);
    const unsigned stride=128,offset=0;
    ctx->IASetVertexBuffers(0,1,&g.vertices,&stride,&offset);
    ctx->IASetIndexBuffer(g.indices,DXGI_FORMAT_R32_UINT,0);
    const D3D11_PRIMITIVE_TOPOLOGY types[]={D3D11_PRIMITIVE_TOPOLOGY_POINTLIST,D3D11_PRIMITIVE_TOPOLOGY_LINELIST,D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST};
    ctx->IASetPrimitiveTopology(types[d->topology]);
    ctx->RSSetState(raster[2*(d->constants[34]>0)+(d->constants[35]<0)]);
    ctx->OMSetDepthStencilState(ztest[d->constants[27]==-1],0);
    ctx->DrawIndexed(d->index_count,0,0);
    return true;
}
bool gpu_end(){
    ctx->OMSetRenderTargets(0,nullptr,nullptr);
    if(samples>1)ctx->ResolveSubresource(resolve,0,color,0,format);
    return SUCCEEDED(swap->Present(0,0));
}
void gpu_reset(){
    if(ctx)ctx->ClearState();
    for(auto &g:meshes){drop(g.vertices);drop(g.indices);}
    for(unsigned i=1;i<9;i++)drop(textures[i]);
}
void gpu_close(){
    gpu_reset();clear_targets();clear_composition();drop(textures[0]);
    for(auto &s:sampler)drop(s);
    for(auto &s:raster)drop(s);
    for(auto &s:ztest)drop(s);
    drop(blend);drop(attributes);drop(vs);drop(ps);drop(params);drop(bones);drop(ctx);drop(dev);
}
void surface_pixels(uint32_t side,const uint8_t *rgba){transfer(side,rgba);}
