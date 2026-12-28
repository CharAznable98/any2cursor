// Linear studio light shared by Direct3D and Metal. See render::Studio.
// Directions include the orthographic camera's atan2(0.29,4) tilt.
float3 unit3(float3 v) {
    return v*rsqrt(max(dot(v,v),1e-20f));
}
float decodeChannel(float s) {
    return s < 0.04045f ? s/12.92f : pow((s+0.055f)/1.055f,2.4f);
}
float3 decoded(float3 s) {
    return float3(decodeChannel(s.r),decodeChannel(s.g),decodeChannel(s.b));
}
float encodeChannel(float s) {
    return s < .0031308f ? 12.92f*s : 1.055f*pow(s,1.0f/2.4f)-.055f;
}
float3 encoded(float3 s) {
    return saturate(float3(encodeChannel(s.r),encodeChannel(s.g),encodeChannel(s.b)));
}

float3 lamp(float3 n,float3 diffuse,float3 f0,float a,float3 direction,float3 radiance) {
    float3 h=unit3(direction+float3(0,0,1));
    float nl=max(dot(n,direction),0.0f), nv=max(n.z,0.0f), nh=max(dot(n,h),0.0f);
    float t=1.0f+nh*nh*(a-1.0f);
    float d=a/max(3.14159265f*t*t,1e-8f);
    float g=.5f/max(nl*sqrt(nv*nv*(1.0f-a)+a)+nv*sqrt(nl*nl*(1.0f-a)+a),1e-6f);
    float3 f=f0+(1.0f-f0)*pow(max(0.0f,1.0f-h.z),5.0f);
    return radiance*nl*(diffuse+f*(d*g));
}

float3 ambient(float3 normal,float ao) {
    float y=.5f+.5f*dot(unit3(normal),float3(0,.9973822f,.0723102f));
    return mix(float3(1.92f,1.4748502f,1.3882658f),float3(1.92f,1.8521976f,1.8022766f),y)*ao;
}

float4 shade(float4 albedo,float3 normal,float4 tangent,float3 bump,
             float4 pbr,float ao,float3 emitted,float alpha) {
    float3 n=unit3(normal),x=unit3(tangent.xyz),y=cross(n,x)*tangent.w;
    n=unit3(n*bump.z+(x*bump.x+y*bump.y)*pbr.z);
    if(dot(n,n)<.01f)n=float3(0,0,1);
    float rough=max(pbr.y,.0525f);
    float a=rough*rough*rough*rough;
    float3 diffuse=albedo.rgb*((1.0f-pbr.x)/3.14159265f);
    float3 f0=mix(float3(.04f,.04f,.04f),albedo.rgb,pbr.x);
    float3 color=diffuse*ambient(n,ao)+emitted;
    color+=lamp(n,diffuse,f0,a,float3(-.4750694f,.5876003f,.6550076f),float3(1.84f,1.6337785f,1.3440478f));
    color+=lamp(n,diffuse,f0,a,float3(.6515488f,.1419501f,.7452076f),float3(.6792373f,.747679f,.85f));
    color+=lamp(n,diffuse,f0,a,float3(.3560094f,.7539182f,-.5521455f),float3(1.85f,1.6892325f,1.324033f));
    return float4(encoded(color)*alpha,alpha);
}
