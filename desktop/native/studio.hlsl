#define mix lerp
#include "studio.inc"
cbuffer Draw : register(b0) {
    column_major float4x4 view;
    float4 scaleOffset,base,emission,pbr,options;
};
cbuffer Bones : register(b1) { column_major float4x4 bones[128]; };
struct Vertex {
    float4 position:POSITION;
    float4 normal:NORMAL;
    float4 tangent:TANGENT;
    float4 uv:TEXCOORD0;
    float4 aux:TEXCOORD1;
    float4 color:COLOR0;
    float4 joints:BLENDINDICES;
    float4 weights:BLENDWEIGHT;
};
struct Pixel {
    float4 position:SV_POSITION;
    float3 normal:TEXCOORD0;
    float4 tangent:TEXCOORD1;
    float4 uv:TEXCOORD2;
    float4 aux:TEXCOORD3;
    float4 color:COLOR0;
    float2 eu:TEXCOORD4;
};
Pixel vertexMain(Vertex v) {
    uint4 j=uint4(v.joints);
    float4x4 skin=bones[j.x]*v.weights.x+bones[j.y]*v.weights.y+bones[j.z]*v.weights.z+bones[j.w]*v.weights.w;
    float4x4 m=mul(view,skin);
    float3 p=mul(m,float4(v.position.xyz,1)).xyz;
    Pixel o;
    o.position=float4(p.xy*scaleOffset.xy+scaleOffset.zw,.5f-p.z*.05f,1);
    o.normal=unit3(mul(m,float4(v.normal.xyz,0)).xyz);
    o.tangent=float4(unit3(mul(m,float4(v.tangent.xyz,0)).xyz),v.tangent.w);
    o.uv=v.uv;o.aux=v.aux;o.color=v.color;o.eu=float2(v.position.w,v.normal.w);
    return o;
}
Texture2D tex0:register(t0),tex1:register(t1),tex2:register(t2),tex3:register(t3),tex4:register(t4);
SamplerState s0:register(s0),s1:register(s1),s2:register(s2),s3:register(s3),s4:register(s4);
float4 fragmentMain(Pixel v,bool front:SV_IsFrontFace):SV_TARGET {
    float4 t=tex0.Sample(s0,v.uv.xy);
    float4 a=base*v.color*float4(decoded(t.rgb),t.a);
    if(a.a<emission.w)discard;
    float3 bump=tex1.Sample(s1,v.uv.zw).xyz*2.0f-1.0f;
    if((int(options.x)&2)==0)bump=float3(0,0,1);
    float4 mr=pbr;
    mr.xy*=tex2.Sample(s2,v.aux.xy).bg;
    float ao=1.0f+pbr.w*(tex3.Sample(s3,v.aux.zw).r-1.0f);
    float3 e=emission.rgb*decoded(tex4.Sample(s4,v.eu).rgb);
    float alpha=emission.w == -1.0f ? saturate(a.a) : 1.0f;
    float3 n=front?v.normal:-v.normal;
    if(!front)bump.x=-bump.x;
    return shade(a,n,v.tangent,bump,mr,ao,e,alpha);
}
