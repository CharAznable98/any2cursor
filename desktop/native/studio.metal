#include <metal_stdlib>
using namespace metal;
#include "studio.inc"
struct Draw { float4x4 view; float4 scaleOffset,base,emission,pbr,options; };
struct Vertex { float4 position,normal,tangent,uv,aux,color,joints,weights; };
struct Pixel {
    float4 position [[position]];
    float3 normal;
    float4 tangent,uv,aux,color;
    float2 eu;
};
vertex Pixel vertexMain(uint id [[vertex_id]],device const Vertex *data [[buffer(0)]],
                     constant Draw &c [[buffer(1)]],constant float4x4 *bones [[buffer(2)]]) {
    Vertex v=data[id];
    uint4 j=uint4(v.joints);
    float4x4 skin=bones[j.x]*v.weights.x+bones[j.y]*v.weights.y+bones[j.z]*v.weights.z+bones[j.w]*v.weights.w;
    float4x4 m=c.view*skin;
    float3 p=(m*float4(v.position.xyz,1)).xyz;
    Pixel o;
    o.position=float4(p.xy*c.scaleOffset.xy+c.scaleOffset.zw,.5f-p.z*.05f,1);
    o.normal=unit3((m*float4(v.normal.xyz,0)).xyz);
    o.tangent=float4(unit3((m*float4(v.tangent.xyz,0)).xyz),v.tangent.w);
    o.uv=v.uv;o.aux=v.aux;o.color=v.color;o.eu=float2(v.position.w,v.normal.w);
    return o;
}
fragment float4 fragmentMain(Pixel v [[stage_in]],bool front [[front_facing]],
                constant Draw &c [[buffer(1)]],
                texture2d<float> t0 [[texture(0)]],texture2d<float> t1 [[texture(1)]],
                texture2d<float> t2 [[texture(2)]],texture2d<float> t3 [[texture(3)]],
                texture2d<float> t4 [[texture(4)]],sampler s0 [[sampler(0)]],
                sampler s1 [[sampler(1)]],sampler s2 [[sampler(2)]],
                sampler s3 [[sampler(3)]],sampler s4 [[sampler(4)]]) {
    float4 t=t0.sample(s0,v.uv.xy);
    float4 a=c.base*v.color*float4(decoded(t.rgb),t.a);
    if(a.a<c.emission.w)discard_fragment();
    float3 bump=t1.sample(s1,v.uv.zw).xyz*2.0f-1.0f;
    if((int(c.options.x)&2)==0)bump=float3(0,0,1);
    float4 mr=c.pbr;
    mr.xy*=t2.sample(s2,v.aux.xy).bg;
    float ao=1.0f+c.pbr.w*(t3.sample(s3,v.aux.zw).r-1.0f);
    float3 e=c.emission.rgb*decoded(t4.sample(s4,v.eu).rgb);
    float alpha=c.emission.w == -1.0f ? saturate(a.a) : 1.0f;
    float3 n=front?v.normal:-v.normal;
    if(!front)bump.x=-bump.x;
    return shade(a,n,v.tangent,bump,mr,ao,e,alpha);
}
