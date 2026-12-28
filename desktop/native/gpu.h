#pragma once
#include <stdint.h>
#include <stdbool.h>
#ifdef __cplusplus
extern "C" {
#endif
// Streams borrowed only for one call. Vertex = 8 float4, constants = mat4
// followed by 5 float4, palette = up to 128 column-major mat4s.
struct MeshDraw {
    const float *vertices;
    const uint32_t *indices;
    const float *constants;
    const float *palette;
    uint32_t index,vertex_count,index_count,bones,topology,morph;
    uint32_t textures[5],samplers[5];
};
bool gpu_begin(uint32_t side,float opacity);
bool gpu_texture(uint32_t id,uint32_t w,uint32_t h,const uint8_t *rgba);
bool gpu_draw(const struct MeshDraw *draw);
bool gpu_end(void);
void gpu_reset(void);
void gpu_close(void);
void surface_pixels(uint32_t side,const uint8_t *rgba);
#ifdef __cplusplus
}
#endif
