//! The panel must not starve the desktop timer while drawing a dense model.
//! One worker, at most one queued pose and one completed image. Each preview
//! owns a distinct scene identity, so a late result can never replace a
//! newer work or a freshly reset interaction.
use crate::{
    animation::Animator,
    library::Asset,
    model::Model,
    player::{Player, Pose, Position, Track},
    render::{Raster, View},
    rules::MOTION,
    Result,
};
use glam::DVec2 as Pt;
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
                    // The preview may have been reset or switched to another work.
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

pub struct Preview {
    pub player: Player,
    pub turn: f64,
    pub(crate) scene: std::sync::Arc<Scene>,
    pub picture: Picture,
    pub area: Pt,
    start: Pt,
    pub manual: Option<Track>,
    pub pose: Pose,
    pub size: f64,
    pub audio: Option<Vec<u8>>,
    previous: Option<(usize, f64)>,
}
impl Preview {
    pub fn new(asset: &Asset, at: f64, area: Pt) -> Result<Self> {
        let size = (area.y * 0.72).min(area.x * 0.70).clamp(70., 210.);
        let pos = Position::from_work(asset.work());
        let start = if matches!(pos, Position::Fixed(_)) {
            pos.initial(area, area / 2., size)
        } else {
            area / 2.
        };
        let mut player = Player::new(
            asset.work(),
            &asset.model.names,
            &asset.model.durations,
            size,
            start,
            at,
        )?;
        let pose = player.frame(at);
        Ok(Self {
            turn: 0.,
            scene: Scene::new(asset),
            picture: Picture::default(),
            player,
            area,
            start,
            manual: None,
            pose,
            size,
            audio: None,
            previous: None,
        })
    }
    pub fn play(&mut self, clip: usize, now: f64) {
        self.manual = Some(Track::manual(clip, now, false));
        self.previous = None;
    }
    pub fn reset_pose(&mut self) {
        self.scene = std::sync::Arc::new((*self.scene).clone());
    }
    pub fn input(&mut self, kind: u64, now: f64, p: Pt, buttons: u8, dy: f64) {
        if self.manual.take().is_some() {
            self.reset_pose();
        }
        self.player.input(kind, now, p, buttons, dy, true)
    }
    pub fn center(&self) -> Pt {
        if self.manual.is_some() {
            self.area / 2.
        } else {
            self.player.center
        }
    }
    pub fn frame(&mut self, a: &Asset, now: f64, volume: u8, interactive: bool) -> View {
        if let Some(mut track) = self.manual {
            track.elapsed = now - track.started;
            if track.elapsed < a.model.durations[track.clip] {
                self.pose = Pose {
                    base: track,
                    overlay: None,
                    yaw: 0.,
                    ..Pose::default()
                };
            } else {
                self.restart(now);
            }
        } else {
            self.pose = self.player.frame(now);
        }
        self.pose.motion.view = a.rig.camera;
        if !interactive {
            self.pose.yaw = self.turn;
        }
        let top = self.pose.top();
        if self.previous != Some((top.clip, top.started)) {
            self.previous = Some((top.clip, top.started));
            if volume > 0 && (interactive || self.manual.is_some()) {
                self.audio = Some(crate::audio::chime(
                    &a.work()["clipOptions"][&a.model.names[top.clip]]["sound"],
                    volume,
                    now - top.started,
                ));
            }
        }
        let mut view = View::new(self.area.x as u32, self.area.y as u32);
        let center = if interactive {
            self.center()
        } else {
            self.area / 2.
        };
        view.offset = (center - self.area / 2.).as_vec2();
        view.extent = (self.area.y / self.size) as f32;
        view
    }
    pub fn restart(&mut self, now: f64) {
        self.turn = 0.;
        self.manual = None;
        self.player.reset(now, false);
        self.player.center = self.start;
        self.pose = self.player.frame(now);
        self.reset_pose();
        self.previous = None;
        self.audio = None;
    }
    pub fn leave(&mut self, now: f64) {
        if self.manual.is_none() {
            self.player
                .input(MOTION, now, self.player.center, 0, 0., true)
        }
    }
}
