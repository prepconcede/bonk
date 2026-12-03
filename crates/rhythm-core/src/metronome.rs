use std::f32::consts::TAU;

use crate::models::ClickEvent;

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
    schedule: Vec<ScheduledClick>,
    next_event_idx: usize,
    active_voice: Option<ClickVoice>,
    pub current_sample: u64,
    pub total_samples: u64,
}

struct ClickVoice {
    elapsed: u32,
    duration: u32,
    freq_hz: f32,
    gain: f32,
}

impl ClickSynthesizer {
    pub fn from_clicks(clicks: &[ClickEvent], total_duration_ms: f64, sample_rate: u32) -> Self {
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
            schedule,
            next_event_idx: 0,
            active_voice: None,
            current_sample: 0,
            total_samples,
        }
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
                let (freq_hz, gain, dur_ms) = if ev.is_count_in && ev.is_accent {
                    (1950.0, 0.80, 14.0)
                } else if ev.is_count_in {
                    (1300.0, 0.50, 11.0)
                } else if ev.is_accent {
                    (1550.0, 0.78, 13.0)
                } else {
                    (950.0, 0.45, 10.0)
                };

                self.active_voice = Some(ClickVoice {
                    elapsed: 0,
                    duration: ((dur_ms / 1000.0) * (self.sample_rate as f32)) as u32,
                    freq_hz,
                    gain,
                });
            }
            self.next_event_idx += 1;
        }

        let sample = if let Some(voice) = self.active_voice.as_mut() {
            let t = (voice.elapsed as f32) / (self.sample_rate as f32);
            let env = (-t * 280.0).exp();
            let s = (TAU * voice.freq_hz * t).sin() * env * voice.gain;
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
