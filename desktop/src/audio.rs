//! The only playable audio is a short bounded sequence of synthesized notes.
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
    let triangle = sound.text("wave") == "triangle";
    let size = ((end - offset) * 2) as u32;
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
