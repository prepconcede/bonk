use std::f32::consts::TAU;

use crate::models::{ClickEvent, ClickTimbre};

#[derive(Debug, Clone)]
pub struct ScheduledClick {
    pub sample_index: u64,
    pub is_accent: bool,
    pub is_count_in: bool,
    pub is_audible: bool,
    pub event_index: usize,
}

pub struct ClickSynthesizer {
    sample_rate: u32,
    timbre: ClickTimbre,
    schedule: Vec<ScheduledClick>,
    next_event_idx: usize,
    active_voice: Option<ClickVoice>,
    noise_state: u32,
    prev_noise: f32,
    pub current_sample: u64,
    pub total_samples: u64,
}

struct ClickVoice {
    elapsed: u32,
    duration: u32,
    freq_hz: f32,
    gain: f32,
    is_accent: bool,
    is_count_in: bool,
}

impl ClickSynthesizer {
    pub fn from_clicks(clicks: &[ClickEvent], total_duration_ms: f64, sample_rate: u32) -> Self {
        Self::from_clicks_with_timbre(clicks, total_duration_ms, sample_rate, ClickTimbre::Sine)
    }

    pub fn from_clicks_with_timbre(
        clicks: &[ClickEvent],
        total_duration_ms: f64,
        sample_rate: u32,
        timbre: ClickTimbre,
    ) -> Self {
        let schedule = clicks
            .iter()
            .enumerate()
            .map(|(i, c)| ScheduledClick {
                sample_index: ((c.time_ms / 1000.0) * (sample_rate as f64)).round() as u64,
                is_accent: c.is_accent,
                is_count_in: c.is_count_in,
                is_audible: c.is_audible,
                event_index: i,
            })
            .collect();

        let total_samples = ((total_duration_ms / 1000.0) * (sample_rate as f64)).round() as u64;

        Self {
            sample_rate,
            timbre,
            schedule,
            next_event_idx: 0,
            active_voice: None,
            noise_state: 0x1234_5678,
            prev_noise: 0.0,
            current_sample: 0,
            total_samples,
        }
    }

    #[inline]
    fn next_noise(&mut self) -> f32 {
        // Fast deterministic LCG white noise [-1..1] suitable for RT audio callback
        self.noise_state = self
            .noise_state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        let u = ((self.noise_state >> 9) as f32) / ((1u32 << 23) as f32);
        u * 2.0 - 1.0
    }

    /// Generates one mono sample and returns the index of any click event triggered on this sample.
    #[inline]
    pub fn next_sample(&mut self) -> (f32, Option<usize>) {
        let mut triggered = None;

        while self.next_event_idx < self.schedule.len()
            && self.schedule[self.next_event_idx].sample_index <= self.current_sample
        {
            let ev = &self.schedule[self.next_event_idx];
            triggered = Some(ev.event_index);

            if ev.is_audible {
                let (freq_hz, gain, dur_ms) = match self.timbre {
                    ClickTimbre::Sine => {
                        if ev.is_count_in && ev.is_accent {
                            (1950.0, 0.80, 14.0)
                        } else if ev.is_count_in {
                            (1300.0, 0.50, 11.0)
                        } else if ev.is_accent {
                            (1550.0, 0.78, 13.0)
                        } else {
                            (950.0, 0.45, 10.0)
                        }
                    }
                    ClickTimbre::Woodblock => {
                        if ev.is_count_in && ev.is_accent {
                            (1180.0, 0.85, 30.0)
                        } else if ev.is_count_in {
                            (920.0, 0.58, 24.0)
                        } else if ev.is_accent {
                            (1040.0, 0.82, 28.0)
                        } else {
                            (780.0, 0.55, 22.0)
                        }
                    }
                    ClickTimbre::Rimshot => {
                        if ev.is_count_in && ev.is_accent {
                            (1800.0, 0.85, 24.0)
                        } else if ev.is_count_in {
                            (1350.0, 0.55, 18.0)
                        } else if ev.is_accent {
                            (1650.0, 0.82, 24.0)
                        } else {
                            (1150.0, 0.52, 18.0)
                        }
                    }
                    ClickTimbre::HiHat => {
                        if ev.is_count_in && ev.is_accent {
                            (4400.0, 0.78, 36.0)
                        } else if ev.is_count_in {
                            (3900.0, 0.48, 20.0)
                        } else if ev.is_accent {
                            (4100.0, 0.72, 34.0)
                        } else {
                            (3600.0, 0.44, 18.0)
                        }
                    }
                };

                self.active_voice = Some(ClickVoice {
                    elapsed: 0,
                    duration: ((dur_ms / 1000.0) * (self.sample_rate as f32)) as u32,
                    freq_hz,
                    gain,
                    is_accent: ev.is_accent,
                    is_count_in: ev.is_count_in,
                });
            }
            self.next_event_idx += 1;
        }

        let sample = if self.active_voice.is_some() {
            let white = self.next_noise();
            let hp_noise = (white - self.prev_noise) * 0.5;
            self.prev_noise = white;

            let voice = self.active_voice.as_mut().unwrap();
            let t = (voice.elapsed as f32) / (self.sample_rate as f32);
            let s = match self.timbre {
                ClickTimbre::Sine => {
                    let env = (-t * 280.0).exp();
                    (TAU * voice.freq_hz * t).sin() * env * voice.gain
                }
                ClickTimbre::Woodblock => {
                    // Resonant hollow wood body (two modes) + crisp mallet transient
                    let body_env = (-t * 145.0).exp();
                    let body = (TAU * voice.freq_hz * t).sin() * 0.72
                        + (TAU * (voice.freq_hz * 1.47) * t).sin() * 0.28;
                    let click_env = (-t * 950.0).exp();
                    let transient = hp_noise * click_env * 0.35;
                    (body * body_env + transient) * voice.gain
                }
                ClickTimbre::Rimshot => {
                    // Fast pitch-drop stick crack + dry snare rim snap
                    let pitch = voice.freq_hz * (0.32 + 0.68 * (-t * 320.0).exp());
                    let body = (TAU * pitch * t).sin() * (-t * 220.0).exp();
                    let snap = hp_noise * (-t * 360.0).exp() * 0.65;
                    let boost = if voice.is_accent { 1.05 } else { 0.9 };
                    ((body * 0.55 + snap * 0.65) * voice.gain * boost).clamp(-0.98, 0.98)
                }
                ClickTimbre::HiHat => {
                    // Metallic inharmonic partials + high-passed noise chick
                    let decay = if voice.is_accent || voice.is_count_in {
                        115.0
                    } else {
                        210.0
                    };
                    let env = (-t * decay).exp();
                    let metal = (TAU * voice.freq_hz * t).sin() * 0.3
                        + (TAU * (voice.freq_hz * 1.37) * t).sin() * 0.25
                        + (TAU * (voice.freq_hz * 1.79) * t).sin() * 0.2;
                    ((hp_noise * 0.78 + metal * 0.32) * env * voice.gain).clamp(-0.98, 0.98)
                }
            };

            voice.elapsed += 1;
            if voice.elapsed >= voice.duration {
                self.active_voice = None;
            }
            s
        } else {
            0.0
        };

        self.current_sample += 1;
        (sample, triggered)
    }

    pub fn is_finished(&self) -> bool {
        self.current_sample >= self.total_samples && self.active_voice.is_none()
    }
}
