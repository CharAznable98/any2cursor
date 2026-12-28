//! Borrow the Rust model's compact streams during rendering. The device
//! caches immutable buffers by mesh index until the work is unloaded.
use crate::{
    animation::Animator,
    model::{Model, Vertex},
    player::Pose,
    render::{Constants, Raster, View},
};
#[repr(C)]
struct MeshDraw {
    vertices: *const Vertex,
    indices: *const u32,
    constants: *const Constants,
    palette: *const f32,
    index: u32,
    vertex_count: u32,
    index_count: u32,
    bones: u32,
    topology: u32,
    morph: u32,
    textures: [u32; 5],
    samplers: [u32; 5],
}
const _: () = assert!(
    size_of::<Vertex>() == 128 && size_of::<Constants>() == 144 && size_of::<glam::Mat4>() == 64
);
extern "C" {
    fn gpu_begin(side: u32, opacity: f32) -> bool;
    fn gpu_texture(id: u32, w: u32, h: u32, levels: u32, rgba: *const *const u8) -> bool;
    fn gpu_draw(draw: *const MeshDraw) -> bool;
    fn gpu_end() -> bool;
    fn gpu_close();
    fn gpu_reset();
    fn surface_pixels(side: u32, rgba: *const u8);
}
fn wrap(v: u32) -> u32 {
    match v {
        33071 => 1,
        33648 => 2,
        _ => 0,
    }
}
#[derive(Default)]
pub struct Renderer {
    fallback: bool,
    raster: Raster,
}
impl Renderer {
    pub fn reset(&mut self) {
        // SAFETY: all renderer operations occur on the platform's UI thread.
        unsafe { gpu_reset() };
        self.raster = Raster::default();
    }
    pub fn draw(&mut self, m: &Model, a: &Animator, pose: Pose, view: View) -> bool {
        if !(1..=4096).contains(&view.width) || view.width != view.height {
            return false;
        }
        if !self.fallback {
            if hardware(m, a, pose, view) {
                return true;
            }
            unsafe { gpu_close() };
            self.fallback = true;
        }
        self.raster.draw(m, a, pose, view);
        unsafe { surface_pixels(view.width, self.raster.pixels.as_ptr()) }
        false
    }
}
fn hardware(m: &Model, a: &Animator, pose: Pose, view: View) -> bool {
    // SAFETY: The driver copies uploads before returning, including morphs.
    // The loader validates palette indices and caps allocation counts.
    if m.meshes.len() > 512 || m.images.len() > 8 || !unsafe { gpu_begin(view.width, view.opacity) }
    {
        return false;
    }
    for (i, img) in m.images.iter().enumerate() {
        // From 4096 x 4096 down to 1 x 1. The adapter borrows the pointers
        // synchronously and uploads each image once per resource lifetime.
        let mut data = [std::ptr::null(); 13];
        if img.levels() > data.len() {
            return false;
        }
        for (j, p) in data.iter_mut().enumerate().take(img.levels()) {
            *p = img.level(j).2.as_ptr();
        }
        if !unsafe {
            gpu_texture(
                1 + i as u32,
                img.width,
                img.height,
                img.levels() as u32,
                data.as_ptr(),
            )
        } {
            return false;
        }
    }
    for (i, mesh) in m.meshes.iter().enumerate() {
        let vertices = a.vertices(i, mesh);
        let bones = a.palette(mesh);
        let constants = Constants::from(view, m, pose, &mesh.material);
        let mut draw = MeshDraw {
            vertices: vertices.as_ptr(),
            indices: mesh.indices.as_ptr(),
            constants: &constants,
            palette: bones.as_ptr().cast(),
            index: i as u32,
            vertex_count: vertices.len() as u32,
            index_count: mesh.indices.len() as u32,
            bones: bones.len() as u32,
            topology: mesh.topology,
            morph: u32::from(!mesh.morphs.is_empty()),
            textures: [0; 5],
            samplers: [0; 5],
        };
        for (j, t) in mesh.material.maps.iter().enumerate() {
            if let Some(t) = t {
                draw.textures[j] = 1 + t.image as u32;
                // See gpu.h. 9 address pairs x 4 min/mag pairs x 3 mip modes.
                let filter =
                    u32::from(t.mag_nearest) + 2 * u32::from(t.min_nearest) + 4 * t.mip as u32;
                draw.samplers[j] = wrap(t.wrap[0]) + 3 * wrap(t.wrap[1]) + 9 * filter;
            }
        }
        if !unsafe { gpu_draw(&draw) } {
            return false;
        }
    }
    unsafe { gpu_end() }
}
