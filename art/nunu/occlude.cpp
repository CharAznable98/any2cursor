// Short-range ambient occlusion at stitched corners for the realtime model.
// Build with c++ -std=c++17 -O3 -fopenmp occlude.cpp -o build/occlude
// Input from pack.py: int n, m, positions[n], normals[n], triangles[m].
// Output: n little-endian floats. Only the static cloth casts occlusion.
#include <algorithm>
#include <vector>
#include <cstdio>
#include <cmath>
#include <cstdint>
#include <cassert>
using namespace std;
struct V {
    float x,y,z;
    V operator+(V b)const{return{x+b.x,y+b.y,z+b.z};}
    V operator-(V b)const{return{x-b.x,y-b.y,z-b.z};}
    V operator*(float f)const{return{x*f,y*f,z*f};}
    V operator/(V b)const{return{x/b.x,y/b.y,z/b.z};}
    V cross(V b)const{return{y*b.z-z*b.y,z*b.x-x*b.z,x*b.y-y*b.x};}
    float dot(V b)const{return x*b.x+y*b.y+z*b.z;}
    float at(int a)const{return a==0?x:a==1?y:z;}
    V unit() const {return (*this)*(1.0f/sqrtf(dot(*this)));}
};
V minv(V a,V b){return{min(a.x,b.x),min(a.y,b.y),min(a.z,b.z)};}
V maxv(V a,V b){return{max(a.x,b.x),max(a.y,b.y),max(a.z,b.z)};}
struct Hit {
    V o,r,inv;
    float best;
};
struct Box{
    V lo={1e9f,1e9f,1e9f},hi={-1e9f,-1e9f,-1e9f};
    void add(V x){lo=minv(lo,x);hi=maxv(hi,x);}
    bool hit(const Hit& h)const{
        V a=lo-h.o,b=hi-h.o;
        V p={a.x*h.inv.x,a.y*h.inv.y,a.z*h.inv.z},q={b.x*h.inv.x,b.y*h.inv.y,b.z*h.inv.z};
        V u=minv(p,q),v=maxv(p,q);
        return max(max(.0005f,u.x),max(u.y,u.z))<=min(min(v.x,h.best),min(v.y,v.z));
    }
};
struct Tri{
    V a,b,c,center;
    inline void hit(Hit &h) const {
        V p=h.r.cross(c);float det=b.dot(p);
        if(fabsf(det)<1e-10f)return;
        V q=h.o-a;float u=q.dot(p)/det;
        if(u<0||u>1)return;
        V r=q.cross(b);float v=h.r.dot(r)/det;
        if(v<0||u+v>1)return;
        float t=c.dot(r)/det;
        if(t>.012f&&t<h.best)h.best=t;
    }
};
struct Node{
    Box box;
    int lo=0,hi=0,axis=-1,left=0,right=0;
};
vector<Tri> triangles;
vector<Node> nodes;
int build(int l,int r){
    Node k;Box centers;
    int id=nodes.size();
    nodes.push_back(k);
    for(int i=l;i<r;i++){
        auto &t=triangles[i];
        k.box.add(t.a);k.box.add(t.a+t.b);k.box.add(t.a+t.c);centers.add(t.center);
    }
    k.lo=l;k.hi=r;
    if(r-l>6){
        int center=(l+r)>>1;
        V dimensions=centers.hi-centers.lo;
        int a=k.axis=dimensions.x>dimensions.y?(dimensions.x>dimensions.z?0:2):(dimensions.y>dimensions.z?1:2);
        nth_element(triangles.begin()+l,triangles.begin()+center,triangles.begin()+r,
                    [a](const Tri &t,const Tri&u){return t.center.at(a)<u.center.at(a);});
        k.left=build(l,center);
        k.right=build(center,r);
    }
    nodes[id]=k;return id;
}
void trace(Hit& h,int id){
    const Node &k=nodes[id];
    if(!k.box.hit(h))return;
    if(k.axis==-1){
        for(int j=k.lo;j<k.hi;j++)triangles[j].hit(h);
    }else if(h.r.at(k.axis)>0){
        trace(h,k.left);trace(h,k.right);
    }else{
        trace(h,k.right);trace(h,k.left);
    }
}
int main(int argc,char**argv){
    int steps=argc>1?atoi(argv[1]):80,n,m;
    if(fread(&n,4,1,stdin)!=1||fread(&m,4,1,stdin)!=1||n<=0||m<=0||steps<1)return 1;
    vector<V> pos(n),norm(n);
    vector<int> tri(m*3);
    if(fread(pos.data(),12,n,stdin)!=size_t(n)||fread(norm.data(),12,n,stdin)!=size_t(n)
       ||fread(tri.data(),12,m,stdin)!=size_t(m))return 2;
    for(int j=0;j<m;j++){
        V a=pos[tri[3*j]],b=pos[tri[3*j+1]],c=pos[tri[3*j+2]];
        triangles.push_back({a,b-a,c-a,(a+b+c)*(1.0f/3)});
    }
    build(0,m);
    vector<float> amount(n);
    const float range=34;
    #pragma omp parallel for schedule(dynamic,128)
    for(int i=0;i<n;i++){
        V w=norm[i];
        V u=w.cross(fabsf(w.y)>.95?V{1,0,0}:V{0,1,0}).unit(),v=w.cross(u);
        float sum=0;
        for(int j=0;j<steps;j++){
            float t=(j+.5f)/steps,phi=j*2.3999632297f+(i%97)*.064775f;
            V direction=w*sqrtf(1-t)+u*(sqrtf(t)*cosf(phi))+v*(sqrtf(t)*sinf(phi));
            Hit h{pos[i]+w*.25f,direction,V{1,1,1}/direction,range};
            trace(h,0);
            float falloff=1-h.best/range;
            sum+=falloff*falloff;
        }
        amount[i]=sum/steps;
    }
    return fwrite(amount.data(),sizeof(float),n,stdout)==size_t(n)?0:3;
}
