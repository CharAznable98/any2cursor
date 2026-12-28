//! The panel must not starve the desktop timer while drawing a dense model.
//! One worker, at most one queued pose and one completed image. Each draft
//! owns a distinct scene identity, so a late result can never replace a
//! newer work or a freshly reset interaction.
use crate::{
    animation::Animator,
    library::Asset,
    model::Model,
    player::Pose,
    render::{Raster, View},
};
use std::{
    sync::{
        mpsc::{self, Receiver, SyncSender},
        Arc, Weak,
    },
    thread,
};

#[derive(Clone)]
pub(crate) struct Scene {
    model: Arc<Model>,
    rig: Arc<crate::rig::Plan>,
    layers: Vec<Vec<bool>>,
}
impl Scene {
    pub fn new(asset: &Asset) -> Arc<Self> {
        Arc::new(Self {
            model: asset.model.clone(),
            rig: asset.rig.clone(),
            layers: asset.layers.clone(),
        })
    }
}

#[derive(Default)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}
// One small, shared 2x illustration. Labels stay native and scale with the display.
#[cfg(any(test, all(feature = "native", any(windows, target_os = "macos"))))]
pub(crate) fn import_art() -> &'static Picture {
    use std::{io::Cursor, sync::OnceLock};
    static ART: OnceLock<Picture> = OnceLock::new();
    ART.get_or_init(|| {
        let bytes = include_bytes!("../assets/import.png");
        let mut reader = png::Decoder::new(Cursor::new(bytes))
            .read_info()
            .expect("import.png");
        let mut pixels = vec![0; reader.output_buffer_size().expect("import.png size")];
        let image = reader.next_frame(&mut pixels).expect("import.png pixels");
        assert_eq!(image.color_type, png::ColorType::Rgba);
        Picture {
            width: image.width,
            height: image.height,
            pixels,
        }
    })
}

#[test]
fn import_art_is_retina_rgba() {
    let picture = import_art();
    assert_eq!((picture.width, picture.height), (416, 288));
    assert_eq!(picture.pixels.len(), 416 * 288 * 4);
}

struct Request {
    scene: Arc<Scene>,
    pose: Pose,
    view: View,
    time: f64,
    spare: Vec<u8>,
}
struct Output {
    scene: Weak<Scene>,
    picture: Picture,
}

#[derive(Default)]
struct Painter {
    scene: Weak<Scene>,
    animator: Option<Animator>,
    raster: Raster,
}
impl Painter {
    fn render(&mut self, request: Request) -> Output {
        let Request {
            scene,
            pose,
            view,
            time,
            spare,
        } = request;
        let id = Arc::downgrade(&scene);
        if !self.scene.ptr_eq(&id) {
            self.animator = None;
            self.scene = id.clone();
        }
        let animator = self
            .animator
            .get_or_insert_with(|| Animator::configured(&scene.model, &scene.rig));
        animator.animate(&scene.model, &scene.layers, pose, time);
        self.raster.pixels = spare;
        self.raster.draw(&scene.model, animator, pose, view);
        Output {
            scene: id,
            picture: Picture {
                width: view.width,
                height: view.height,
                pixels: std::mem::take(&mut self.raster.pixels),
            },
        }
    }
}

struct Background {
    input: SyncSender<Request>,
    output: Receiver<Output>,
}
impl Background {
    fn new() -> Option<Self> {
        let (input, requests) = mpsc::sync_channel::<Request>(1);
        let (frames, output) = mpsc::sync_channel::<Output>(1);
        thread::Builder::new()
            .name("panel-preview".into())
            .spawn(move || {
                let mut painter = Painter::default();
                while let Ok(request) = requests.recv() {
                    // A slider, undo, or file switch may have invalidated it.
                    if Arc::strong_count(&request.scene) == 1 {
                        continue;
                    }
                    if frames.send(painter.render(request)).is_err() {
                        break;
                    }
                }
            })
            .ok()?;
        Some(Self { input, output })
    }
}
#[derive(PartialEq)]
pub(crate) enum Submission {
    Queued,
    Rendered,
    Busy,
}

pub(crate) struct Queue {
    worker: Option<Background>,
    fallback: Option<Box<Painter>>,
    spare: Vec<u8>,
}
impl Default for Queue {
    fn default() -> Self {
        Self {
            worker: Background::new(),
            fallback: None,
            spare: Vec::new(),
        }
    }
}
impl Queue {
    /// Never block on a previous frame. If the previous pose is still
    /// queued, retry with the current pose on the next GUI poll.
    pub fn submit(
        &mut self,
        scene: &Arc<Scene>,
        pose: Pose,
        view: View,
        time: f64,
        picture: &mut Picture,
    ) -> Submission {
        let request = Request {
            scene: scene.clone(),
            pose,
            view,
            time,
            spare: std::mem::take(&mut self.spare),
        };
        let request = if let Some(worker) = &self.worker {
            match worker.input.try_send(request) {
                Ok(()) => return Submission::Queued,
                Err(mpsc::TrySendError::Full(old)) => {
                    self.spare = old.spare;
                    return Submission::Busy;
                }
                Err(mpsc::TrySendError::Disconnected(old)) => {
                    self.worker = None;
                    old
                }
            }
        } else {
            request
        };
        // Native thread creation can fail under OS resource pressure.
        let output = self
            .fallback
            .get_or_insert_with(Default::default)
            .render(request);
        self.spare = std::mem::replace(picture, output.picture).pixels;
        Submission::Rendered
    }
    pub fn collect(&mut self, scene: &Arc<Scene>, picture: &mut Picture) -> bool {
        let Some(worker) = &self.worker else {
            return false;
        };
        let mut changed = false;
        while let Ok(frame) = worker.output.try_recv() {
            if frame.scene.ptr_eq(&Arc::downgrade(scene)) {
                self.spare = std::mem::replace(picture, frame.picture).pixels;
                changed = true;
            } else {
                self.spare = frame.picture.pixels;
            }
        }
        changed
    }
}
