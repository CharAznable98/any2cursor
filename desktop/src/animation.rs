//! Local TRS / morph evaluation, gesture masks and a single palette per skin.
use crate::{
    model::{xyz, Channel, Interpolation, Mesh, Model, Property, Trs, Vertex},
    player::{Pose, Track},
};
use glam::{Mat4, Quat, Vec3};

#[derive(Clone)]
struct Local {
    trs: Vec<Trs>,
    shapes: Vec<Vec<f32>>,
}
impl Local {
    fn rest(m: &Model) -> Self {
        Self {
            trs: m.nodes.iter().map(|n| n.rest).collect(),
            shapes: m.nodes.iter().map(|n| n.weights.clone()).collect(),
        }
    }
    fn mix(&mut self, to: &Self, w: f32, mask: Option<&[bool]>) {
        if w <= 0. {
            return;
        }
        for i in 0..self.trs.len() {
            if mask.is_some_and(|m| !m[i]) {
                continue;
            }
            self.trs[i] = self.trs[i].blend(to.trs[i], w);
            for (a, b) in self.shapes[i].iter_mut().zip(&to.shapes[i]) {
                *a += (*b - *a) * w;
            }
        }
    }
    fn read(&mut self, c: &Channel, time: f32) {
        let k = c.times.partition_point(|t| *t <= time);
        let n = c.times.len();
        let left = k.saturating_sub(1);
        let right = k.min(n - 1);
        let dt = c.times[right] - c.times[left];
        let w = if left == right || c.method == Interpolation::Step {
            0.
        } else {
            (time - c.times[left]) / dt
        };
        let stride = if c.method == Interpolation::Cubic {
            3
        } else {
            1
        };
        let at = |index: usize| index * c.width * stride + if stride == 3 { c.width } else { 0 };
        let (a, b) = (at(left), at(right));
        let data = &c.data;
        let value = |j: usize| {
            if w == 0. {
                return data[a + j];
            }
            if stride == 1 {
                return data[a + j] + w * (data[b + j] - data[a + j]);
            }
            let x = w * w;
            let y = x * w;
            (2. * y - 3. * x + 1.) * data[a + j]
                + (y - 2. * x + w) * dt * data[a + j + c.width]
                + (-2. * y + 3. * x) * data[b + j]
                + (y - x) * dt * data[b + j - c.width]
        };
        let vec3 = || Vec3::new(value(0), value(1), value(2));
        let local = &mut self.trs[c.node];
        match c.property {
            Property::Translation => local.t = vec3(),
            Property::Scale => local.s = vec3(),
            Property::Rotation => {
                let q = if stride == 1 {
                    Quat::from_slice(&data[a..]).slerp(Quat::from_slice(&data[b..]), w)
                } else {
                    Quat::from_xyzw(value(0), value(1), value(2), value(3))
                };
                if q.length_squared() > 1e-12 && q.is_finite() {
                    local.q = q.normalize();
                }
            }
            Property::Weights => {
                for (j, weight) in self.shapes[c.node].iter_mut().enumerate() {
                    *weight = value(j);
                }
            }
        }
    }
    fn sample(
        &mut self,
        model: &Model,
        clip: usize,
        ms: f64,
        looping: bool,
        mask: Option<&[bool]>,
    ) {
        let clip = &model.clips[clip];
        let t = (if looping {
            ms.rem_euclid(clip.duration)
        } else {
            ms.clamp(0., clip.duration)
        } * 0.001) as f32;
        for ch in &clip.channels {
            if let Some(m) = mask {
                if !m[ch.node] {
                    continue;
                }
            }
            self.read(ch, t);
        }
    }
}
fn smooth(t: f64, span: f64) -> f32 {
    if span <= 0. {
        return 1.;
    }
    let a = (t / span).clamp(0., 1.);
    (a * a * (3. - 2. * a)) as f32
}

#[derive(Default)]
struct Layer {
    last: Option<Track>,
    removed: Option<usize>,
    at: f64,
    span: f64,
    from: Option<Local>,
    previous: Option<Local>,
}

pub struct Animator {
    rig: Option<crate::rig::Rig>,
    rest: Local,
    base: Local,
    other: Local,
    from: Local,
    visible: Local,
    fades: [Layer; 5],
    // Last outgoing accessory branch, independent of subsequent base blends.
    exit: Option<(usize, f64, Local)>,
    last: Option<Track>,
    change: f64,
    span: f64,
    pub world: Vec<Mat4>,
    palettes: Vec<Vec<Mat4>>,
    deformed: Vec<Vec<Vertex>>,
}
impl Animator {
    pub fn new(m: &Model) -> Self {
        let rest = Local::rest(m);
        let mut out = Self {
            rig: None,
            rest: rest.clone(),
            base: rest.clone(),
            other: rest.clone(),
            from: rest.clone(),
            visible: rest,
            fades: Default::default(),
            exit: None,
            last: None,
            change: 0.,
            span: 0.,
            world: vec![Mat4::IDENTITY; m.nodes.len()],
            palettes: m
                .skins
                .iter()
                .map(|s| vec![Mat4::IDENTITY; s.joints.len()])
                .collect(),
            deformed: m
                .meshes
                .iter()
                .map(|m| {
                    if m.morphs.is_empty() {
                        vec![]
                    } else {
                        m.vertices.clone()
                    }
                })
                .collect(),
        };
        out.resolve(m);
        out
    }
    pub(crate) fn configured(m: &Model, plan: &std::sync::Arc<crate::rig::Plan>) -> Self {
        let mut a = Self::new(m);
        a.rig = Some(crate::rig::Rig::new(plan.clone()));
        a
    }
    pub fn clear(&mut self) {
        if let Some(rig) = &mut self.rig {
            rig.clear();
        }
        self.last = None;
        self.fades = Default::default();
        self.exit = None;
        self.span = 0.;
    }
    pub fn animate(&mut self, m: &Model, layers: &[Vec<bool>], pose: Pose, now: f64) {
        let play = pose.base;
        if pose.motion.reset {
            self.clear();
        }
        if let (Some(rig), Some(previous)) = (&self.rig, self.last.filter(|p| p.clip != play.clip))
        {
            if rig.plan.shrink[previous.clip].is_some() {
                self.exit = Some((previous.clip, now, self.base.clone()));
            }
        }
        if self.last.is_some_and(|p| {
            let synced = p.rule == play.rule && p.phase.is_some() && play.phase.is_some();
            !synced
                && (p.clip != play.clip || p.looping != play.looping || p.started != play.started)
        }) {
            self.from.clone_from(&self.base);
            self.change = now;
            self.span = (if self.last.unwrap().clip == play.clip {
                65f64
            } else {
                110f64
            })
            .min(m.durations[play.clip] * 0.5);
            if let Some(ms) = self.rig.as_ref().and_then(|r| {
                r.plan.blend[play.clip].or(if self.last.unwrap().clip == play.clip {
                    r.plan.restart
                } else {
                    r.plan.change
                })
            }) {
                self.span = ms;
            }
        }
        self.last = Some(play);
        self.base.clone_from(&self.rest);
        self.base
            .sample(m, play.clip, play.elapsed, play.looping, None);
        // Only the selected local channels share the gait clock. The rest
        // (e.g. a grab, turn or facial expression) keeps its own timeline.
        if let Some(sync) = self
            .rig
            .as_ref()
            .and_then(|r| r.plan.sync[play.clip].as_ref())
        {
            let elapsed = if play.looping {
                play.elapsed.rem_euclid(m.durations[play.clip])
            } else {
                play.elapsed
            };
            if elapsed < sync.until {
                self.base.sample(
                    m,
                    play.clip,
                    pose.motion.phase * sync.period,
                    false,
                    Some(&sync.nodes),
                );
            }
        }
        // Reflect only the selected local transforms. Keep mesh winding
        // and screen-space effects such as lettering unchanged.
        let reflect = |local: &mut Local, clip: usize| {
            if let Some(op) = self
                .rig
                .as_ref()
                .and_then(|r| r.plan.reflect[clip].as_ref())
                .filter(|op| op.right == (pose.yaw > 0.))
            {
                for &id in &op.nodes {
                    let t = &mut local.trs[id];
                    t.t.x = -t.t.x;
                    t.q.y = -t.q.y;
                    t.q.z = -t.q.z;
                }
            }
        };
        reflect(&mut self.base, play.clip);
        if let Some((id, mix)) = play.partner.filter(|(_, v)| *v > 0.) {
            self.other.clone_from(&self.rest);
            self.other.sample(
                m,
                id,
                play.phase.unwrap_or(0.) * m.durations[id],
                true,
                None,
            );
            reflect(&mut self.other, id);
            self.base.mix(&self.other, mix as f32, None);
        }
        if self.span > 0. && now < self.change + self.span {
            self.base
                .mix(&self.from, 1. - smooth(now - self.change, self.span), None);
        }
        // Each slot remembers only its own composition. A high layer cannot
        // leak into the fade of another one, even with overlapping masks.
        self.visible.clone_from(&self.base);
        if let (Some(rig), Some((clip, start, snapshot))) = (&self.rig, &self.exit) {
            if let Some(effect) = &rig.plan.shrink[*clip] {
                let scale = (-(now - start).max(0.) * effect.response * 0.001).exp() as f32;
                if play.clip == *clip || scale < 0.004 {
                    self.exit = None;
                } else {
                    // Freeze only the named outgoing branches. Descendants
                    // inherit the changing scale once from their parent.
                    self.visible.mix(snapshot, 1., Some(&effect.branch));
                    for &node in &effect.roots {
                        self.visible.trs[node].s *= scale;
                    }
                }
            }
        }
        let tracks = std::iter::once(pose.overlay).chain(pose.layers);
        for (layer, track) in self.fades.iter_mut().zip(tracks) {
            if track.is_none() && layer.last.is_none() && layer.removed.is_none() {
                continue;
            }
            if layer.last.map(|p| (p.clip, p.started)) != track.map(|p| (p.clip, p.started)) {
                layer.removed = layer.last.map(|p| p.clip);
                let i = track.map(|p| p.clip).or(layer.removed).unwrap();
                layer.span = self.rig.as_ref().map_or(100., |r| r.plan.overlay[i]);
                std::mem::swap(&mut layer.from, &mut layer.previous);
                layer.at = track.map_or(now, |p| p.started);
                layer.last = track;
            }
            let weight = smooth(now - layer.at, layer.span);
            if let Some(play) = track {
                if let Some(mask) = layers.get(play.clip).filter(|m| !m.is_empty()) {
                    self.other.clone_from(&self.visible);
                    self.other
                        .sample(m, play.clip, play.elapsed, false, Some(mask));
                    if let Some(sync) = self
                        .rig
                        .as_ref()
                        .and_then(|r| r.plan.sync[play.clip].as_ref())
                    {
                        if play.elapsed < sync.until {
                            self.other.sample(
                                m,
                                play.clip,
                                pose.motion.phase * sync.period,
                                false,
                                Some(&sync.nodes),
                            );
                        }
                    }
                    reflect(&mut self.other, play.clip);
                    self.visible.mix(&self.other, weight, Some(mask));
                }
            }
            if let Some(i) = layer.removed {
                if weight >= 1. {
                    layer.removed = None
                } else if let (Some(from), Some(mask)) =
                    (&layer.from, layers.get(i).filter(|m| !m.is_empty()))
                {
                    self.visible.mix(from, 1. - weight, Some(mask));
                }
            }
            if track.is_some() {
                if let Some(old) = &mut layer.previous {
                    old.clone_from(&self.visible)
                } else {
                    layer.previous = Some(self.visible.clone())
                }
            }
        }
        if let Some(rig) = &mut self.rig {
            rig.apply(pose, &self.visible.trs, layers, now);
        }
        self.resolve(m);
    }
    /// Last rendered node origins in work-relative screen space (Y down).
    /// Hit testing uses the identical view, mirror, tilt and animated hierarchy.
    pub fn project(&self, model: &Model, pose: Pose, nodes: &[usize], dest: &mut [glam::DVec2]) {
        if nodes.is_empty() {
            return;
        }
        let view = crate::render::View::new(1, 1).transform(model, pose);
        for (&node, point) in nodes.iter().zip(dest) {
            let pos = (view * self.world[node]).w_axis;
            *point = glam::DVec2::new(f64::from(pos.x), -f64::from(pos.y));
        }
    }
    fn resolve(&mut self, m: &Model) {
        let resolved = self
            .rig
            .as_ref()
            .filter(|r| !r.local.is_empty())
            .map_or(&self.visible.trs, |r| &r.local);
        for &i in &m.order {
            let local = resolved[i].matrix();
            self.world[i] = m.nodes[i].parent.map_or(local, |j| self.world[j] * local);
        }
        for (s, p) in m.skins.iter().zip(&mut self.palettes) {
            for (i, &j) in s.joints.iter().enumerate() {
                p[i] = self.world[j] * s.inverse[i];
            }
        }
        for (mesh, vertices) in m.meshes.iter().zip(&mut self.deformed) {
            if mesh.morphs.is_empty() {
                continue;
            }
            vertices.copy_from_slice(&mesh.vertices);
            for (morph, &weight) in mesh.morphs.iter().zip(&self.visible.shapes[mesh.node]) {
                if weight == 0. {
                    continue;
                }
                for (i, v) in vertices.iter_mut().enumerate() {
                    for (part, delta) in [
                        (&mut v.p, &morph.p),
                        (&mut v.n, &morph.n),
                        (&mut v.t, &morph.t),
                    ] {
                        if let Some(x) = delta.get(i) {
                            *part = (xyz(*part) + *x * weight).extend(part[3]).into();
                        }
                    }
                }
            }
        }
    }
    pub fn vertices<'a>(&'a self, index: usize, mesh: &'a Mesh) -> &'a [Vertex] {
        if mesh.morphs.is_empty() {
            &mesh.vertices
        } else {
            &self.deformed[index]
        }
    }
    pub fn palette(&self, mesh: &Mesh) -> &[Mat4] {
        match mesh.skin {
            Some(i) => &self.palettes[i],
            None => std::slice::from_ref(&self.world[mesh.node]),
        }
    }
    pub fn skin(&self, mesh: &Mesh, v: &Vertex) -> Mat4 {
        let Some(i) = mesh.skin else {
            return self.world[mesh.node];
        };
        let p = &self.palettes[i];
        let mut mat = p[v.joints[0] as usize] * v.weights[0];
        for j in 1..4 {
            if v.weights[j] != 0. {
                mat += p[v.joints[j] as usize] * v.weights[j];
            }
        }
        mat
    }
}
