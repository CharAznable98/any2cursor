//! Pure Rust work loader, animation player and desktop application state.
//! Platform code owns the OS window, input monitor and graphics device only.
pub mod animation;
pub mod app;
pub mod archive;
pub mod audio;
#[cfg(all(feature = "native", any(windows, target_os = "macos")))]
mod bridge;
mod expression;
#[cfg(all(feature = "native", any(windows, target_os = "macos")))]
pub mod gpu;
pub mod host;
pub mod library;
pub mod manifest;
pub mod media;
pub mod model;
pub mod motion;
pub mod panel;
pub mod player;
pub mod preview;
pub mod prop;
pub mod render;
mod rig;
pub mod rules;
mod schedule;
mod texture;

pub type Result<T> = std::result::Result<T, String>;
pub(crate) trait Fields {
    fn num(&self, key: &str, fallback: f64) -> f64;
    fn text(&self, key: &str) -> &str;
    fn flag(&self, key: &str) -> bool;
    fn items(&self, key: &str) -> &[serde_json::Value];
}
impl Fields for serde_json::Value {
    fn num(&self, key: &str, fallback: f64) -> f64 {
        self[key].as_f64().unwrap_or(fallback)
    }
    fn text(&self, key: &str) -> &str {
        self[key].as_str().unwrap_or("")
    }
    fn flag(&self, key: &str) -> bool {
        self[key].as_bool() == Some(true)
    }
    fn items(&self, key: &str) -> &[Self] {
        self[key].as_array().map_or(&[], |a| a.as_slice())
    }
}
