//! All sound sources become bounded, mono PCM16 at 24 kHz before reaching platform audio.
use crate::Fields;
use serde_json::Value;
const RATE: u32 = 24000;

/// Mono signed PCM16 WAV for PlaySound and NSSound. Include delayed starts,
/// skipping already elapsed samples rather than rescheduling a late effect.
pub fn chime(sound: &Value, volume: u8, elapsed_ms: f64) -> Vec<u8> {
    let notes = sound.items("notes");
    if volume == 0 || notes.is_empty() || notes.len() > 16 {
        return Vec::new();
    }
    let n = (sound.num("noteMs", 0.) * 24.).round().clamp(0., 24000.) as usize;
    let offset = ((elapsed_ms - sound.num("delayMs", 0.)).max(-5000.) * 24.).round() as i64;
    let end = (n * notes.len()) as i64;
    if n == 0 || offset >= end {
        return Vec::new();
    }
    let gain = sound.num("gain", 0.4) * 0.55 * f64::from(volume) / 100.;
    if gain <= 0. {
        return Vec::new();
    }
    let triangle = sound.text("wave") == "triangle";
    let size = ((end - offset) * 2) as u32;
    let mut wav = header(size);
    wav.resize(44 + (-offset).max(0) as usize * 2, 0);
    for (i, note) in notes.iter().enumerate() {
        let freq = note.as_f64().unwrap_or_default() / f64::from(RATE);
        for j in (offset.max(0) as usize).saturating_sub(i * n)..n {
            let phase = (j as f64 * freq).fract();
            let wave = if triangle {
                1. - 4. * (phase - 0.5).abs()
            } else {
                (std::f64::consts::TAU * phase).sin()
            };
            let envelope = (j as f64 / 96.).min(1.) * (1. - j as f64 / n as f64).powf(1.4);
            wav.extend(((wave * gain * envelope * 32767.) as i16).to_le_bytes());
        }
    }
    wav
}
#[test]
fn timing() {
    let sound = serde_json::json!({"notes":[440,880],"noteMs":50,"delayMs":20});
    assert!(chime(&sound, 0, 0.).is_empty());
    assert!(chime(&sound, 100, 120.).is_empty());
    let all = chime(&sound, 100, 0.);
    assert_eq!(all.len(), 44 + 120 * 48);
    assert!(all[44..44 + 20 * 48].iter().all(|b| *b == 0));
    assert_eq!(&all[44 + 76 * 48..], &chime(&sound, 100, 76.)[44..]);
}

fn header(size: u32) -> Vec<u8> {
    let mut wav = Vec::with_capacity(44 + size as usize);
    wav.extend(b"RIFF");
    wav.extend((size + 36).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend([1, 0, 1, 0]);
    wav.extend(RATE.to_le_bytes());
    wav.extend((RATE * 2).to_le_bytes());
    wav.extend([2, 0, 16, 0]);
    wav.extend(b"data");
    wav.extend(size.to_le_bytes());
    wav
}

pub struct Sample(Vec<i16>);
impl Sample {
    pub fn read(data: &[u8]) -> Result<Self, &'static str> {
        const BAD: &str = "需要 8–96 kHz、至多 8 秒的单声道或双声道 PCM16 WAV";
        let u32at = |b: &[u8]| u32::from_le_bytes(b[..4].try_into().unwrap()) as usize;
        if data.len() < 44
            || &data[..4] != b"RIFF"
            || &data[8..12] != b"WAVE"
            || u32at(&data[4..]) + 8 != data.len()
        {
            return Err(BAD);
        }
        let mut pos = 12;
        let (mut fmt, mut pcm) = (None, None);
        while pos < data.len() {
            let header = data.get(pos..pos + 8).ok_or(BAD)?;
            let n = u32at(&header[4..]);
            pos += 8;
            let block = data.get(pos..pos + n).ok_or(BAD)?;
            match &header[..4] {
                b"fmt " if fmt.is_none() && n >= 16 => fmt = Some(block),
                b"data" if pcm.is_none() => pcm = Some(block),
                b"fmt " | b"data" => return Err(BAD),
                _ => (),
            }
            pos += n + (n & 1);
        }
        let (f, pcm) = (fmt.ok_or(BAD)?, pcm.ok_or(BAD)?);
        let rate = u32at(&f[4..]);
        let channels = f[2] as usize;
        let stride = channels * 2;
        if pos != data.len()
            || !matches!(channels, 1 | 2)
            || f[..2] != [1, 0]
            || f[3] != 0
            || f[14..16] != [16, 0]
            || !(8000..=96000).contains(&rate)
            || u32at(&f[8..]) != rate * stride
            || f[12..14] != [stride as u8, 0]
            || pcm.is_empty()
            || pcm.len() % stride != 0
            || pcm.len() > rate * 8 * stride
        {
            return Err(BAD);
        }
        let count = pcm.len() / stride;
        let at = |i: usize| {
            let row = &pcm[i * stride..];
            let left = i16::from_le_bytes([row[0], row[1]]) as i64;
            if channels == 2 {
                (left + i16::from_le_bytes([row[2], row[3]]) as i64) / 2
            } else {
                left
            }
        };
        let hz = RATE as usize;
        let frames = (count * hz).div_ceil(rate);
        let mut samples = Vec::with_capacity(frames);
        for j in 0..frames {
            let (i, frac) = (j * rate / hz, j * rate % hz);
            samples.push(
                ((at(i) * (hz - frac) as i64 + at((i + 1).min(count - 1)) * frac as i64)
                    / hz as i64) as i16,
            );
        }
        Ok(Self(samples))
    }
    pub fn play(&self, options: &Value, volume: u8, ms: f64) -> Vec<u8> {
        let gain = options.num("gain", 1.) * volume as f64 / 100.;
        let start = ((ms - options.num("delayMs", 0.)).max(-2000.) * 24.).round() as i64;
        if gain <= 0. || start >= self.0.len() as i64 {
            return vec![];
        }
        let mut data = header(((self.0.len() as i64 - start) * 2) as u32);
        data.resize(44 + (-start).max(0) as usize * 2, 0);
        for x in &self.0[start.max(0) as usize..] {
            data.extend(((*x as f64 * gain) as i16).to_le_bytes())
        }
        data
    }
}

/// Both native backends play a single buffer. Preserve the remaining tails
/// of other animation layers. A new cue may also opt into overlapping an
/// earlier cue on the same layer. Bound the work to six simultaneous voices.
struct Voice {
    lane: usize,
    clip: usize,
    started: f64,
}
#[derive(Default)]
pub(crate) struct Cues {
    seen: [Option<(usize, f64)>; 6],
    sounding: Vec<Voice>,
    last: Vec<f64>,
}
impl Cues {
    pub fn clear(&mut self) {
        self.seen.fill(None);
        self.sounding.clear();
        self.last.fill(f64::NEG_INFINITY);
    }
    pub fn observe(
        &mut self,
        a: &crate::library::Asset,
        pose: crate::player::Pose,
        now: f64,
        volume: u8,
    ) -> (bool, Option<Vec<u8>>) {
        let mut tracks = [Some(pose.base), pose.overlay, None, None, None, None];
        tracks[2..].copy_from_slice(&pose.layers);
        let mut changed = false;
        let mut parts = Vec::new();
        if volume == 0 {
            self.sounding.clear();
        }
        for (i, track) in tracks.iter().enumerate() {
            let key = track.map(|t| (t.clip, t.started));
            if key == self.seen[i] {
                continue;
            }
            changed = true;
            self.seen[i] = key;
            let Some((clip, start)) = key.filter(|_| volume > 0) else {
                continue;
            };
            let Some(opts) = a.work()["clipOptions"][&a.model.names[clip]].get("sound") else {
                continue;
            };
            self.last.resize(a.model.names.len(), f64::NEG_INFINITY);
            if now - self.last[clip] < opts.num("cooldownMs", 0.) {
                continue;
            }
            let samples = a.sound(clip, volume, now - start);
            if samples.is_empty() {
                continue;
            }
            if !opts.flag("overlap") {
                self.sounding.retain(|v| v.lane != i);
            }
            parts.push((
                Voice {
                    lane: i,
                    clip,
                    started: start,
                },
                samples,
            ));
            self.last[clip] = now;
        }
        if parts.is_empty() {
            return (changed, None);
        }
        let mut current = Vec::new();
        // Take newest live voices first so a burst cannot exhaust the mixer.
        let room = 6 - parts.len();
        let mut tails = Vec::new();
        for voice in self.sounding.drain(..).rev() {
            if tails.len() == room {
                break;
            }
            let data = a.sound(voice.clip, volume, now - voice.started);
            if !data.is_empty() {
                tails.push((voice, data));
            }
        }
        for (voice, data) in tails.into_iter().rev().chain(parts) {
            self.sounding.push(voice);
            current.push(data);
        }
        let wav = if current.len() == 1 {
            current.pop()
        } else {
            Some(mix(&current))
        };
        (changed, wav)
    }
}

fn mix(parts: &[Vec<u8>]) -> Vec<u8> {
    let frames = parts.iter().map(|p| (p.len() - 44) / 2).max().unwrap_or(0);
    let mut sums = vec![0i32; frames];
    for part in parts {
        for (sum, pair) in sums.iter_mut().zip(part[44..].chunks_exact(2)) {
            *sum += i32::from(i16::from_le_bytes([pair[0], pair[1]]));
        }
    }
    let mut out = header((frames * 2) as u32);
    for value in sums {
        out.extend((value.clamp(-32768, 32767) as i16).to_le_bytes());
    }
    out
}
