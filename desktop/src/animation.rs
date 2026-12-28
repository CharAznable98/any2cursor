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
                if !m[ch.node] || ch.property == Property::Weights {
                    continue;
                }
            }
            self.read(ch, t);
        }
    }
}
fn smooth(t: f64, span: f64) -> f32 {
    let a = (t / span).clamp(0., 1.);
    (a * a * (3. - 2. * a)) as f32
}

pub struct Animator {
    rig: Option<crate::rig::Rig>,
    rest: Local,
    base: Local,
    other: Local,
    from: Local,
    visible: Local,
    layer_from: Local,
    last: Option<Track>,
    change: f64,
    span: f64,
    layer: Option<Track>,
    removed: Option<usize>,
    layer_at: f64,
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
            visible: rest.clone(),
            layer_from: rest,
            last: None,
            change: 0.,
            span: 0.,
            layer: None,
            removed: None,
            layer_at: 0.,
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
        self.layer = None;
        self.removed = None;
        self.span = 0.;
    }
    pub fn animate(&mut self, m: &Model, layers: &[Vec<bool>], pose: Pose, now: f64) {
        let play = pose.base;
        if pose.motion.reset {
            self.clear();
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
            if let Some(ms) = self.rig.as_ref().and_then(|r| r.plan.blend[play.clip]) {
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
        if let Some((id, mix)) = play.partner.filter(|(_, v)| *v > 0.) {
            self.other.clone_from(&self.rest);
            self.other.sample(
                m,
                id,
                play.phase.unwrap_or(0.) * m.durations[id],
                true,
                None,
            );
            self.base.mix(&self.other, mix as f32, None);
        }
        if self.span > 0. && now < self.change + self.span {
            self.base
                .mix(&self.from, 1. - smooth(now - self.change, self.span), None);
        }
        // Fade only the outgoing joint subtree. Feet stay bound to their distance clock.
        if self.layer.map(|p| (p.clip, p.started)) != pose.overlay.map(|p| (p.clip, p.started)) {
            self.removed = self.layer.map(|p| p.clip);
            self.layer_from.clone_from(&self.visible);
            self.layer_at = pose.overlay.map_or(now, |p| p.started);
            self.layer = pose.overlay;
        }
        self.visible.clone_from(&self.base);
        let weight = smooth(now - self.layer_at, 100.);
        if let Some(overlay) = pose.overlay {
            if let Some(mask) = layers.get(overlay.clip).filter(|m| !m.is_empty()) {
                self.other.clone_from(&self.base);
                self.other
                    .sample(m, overlay.clip, overlay.elapsed, false, Some(mask));
                self.visible.mix(&self.other, weight, Some(mask));
            }
        }
        if let Some(i) = self.removed {
            if weight >= 1. {
                self.removed = None;
            } else if let Some(mask) = layers.get(i).filter(|m| !m.is_empty()) {
                self.visible.mix(&self.layer_from, 1. - weight, Some(mask));
            }
        }
        if let Some(rig) = &mut self.rig {
            rig.apply(pose, &self.visible.trs, now);
        }
        self.resolve(m);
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
