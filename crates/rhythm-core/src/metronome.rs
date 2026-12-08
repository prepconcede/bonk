pub use shiba_dsp::ClickLevel;
use shiba_dsp::VoiceEngine;

use crate::models::{ClickEvent, ClickTimbre, GapClickMode, Subdivision};

#[derive(Debug, Clone)]
pub struct ScheduledClick {
    pub sample_index: u64,
    pub level: ClickLevel,
    pub is_count_in: bool,
    pub is_audible: bool,
    pub event_index: Option<usize>,
}

/// Returns intermediate subdivision offsets (in ms, excluding 0.0) within one beat.
fn subdivision_offsets_ms(bpm: u16, beat_unit: u8, subdivision: Subdivision) -> Vec<f64> {
    let beat_unit_scale = 4.0 / (if beat_unit == 8 { 8.0 } else { 4.0 });
    let beat_ms = (60_000.0 / (bpm.max(1) as f64)) * beat_unit_scale;
    let sub_ms = subdivision.note_duration_ms(bpm);
    if sub_ms >= beat_ms - 0.5 {
        return Vec::new();
    }
    let count = ((beat_ms - 0.5) / sub_ms).floor() as usize;
    (1..=count).map(|k| (k as f64) * sub_ms).collect()
}

pub struct ClickSynthesizer {
    engine: VoiceEngine,
    schedule: Vec<ScheduledClick>,
    next_event_idx: usize,
    pub current_sample: u64,
    pub total_samples: u64,
}

impl ClickSynthesizer {
    pub fn from_clicks(clicks: &[ClickEvent], total_duration_ms: f64, sample_rate: u32) -> Self {
        Self::from_clicks_with_options(clicks, total_duration_ms, sample_rate, ClickTimbre::Sine, 4, false)
    }

    pub fn from_clicks_with_timbre(
        clicks: &[ClickEvent],
        total_duration_ms: f64,
        sample_rate: u32,
        timbre: ClickTimbre,
    ) -> Self {
        Self::from_clicks_with_options(clicks, total_duration_ms, sample_rate, timbre, 4, false)
    }

    pub fn from_clicks_with_options(
        clicks: &[ClickEvent],
        total_duration_ms: f64,
        sample_rate: u32,
        timbre: ClickTimbre,
        beat_unit: u8,
        click_subdivisions: bool,
    ) -> Self {
        let sr = sample_rate as f64;
        let mut schedule = Vec::with_capacity(clicks.len() * if click_subdivisions { 4 } else { 1 });

        for (i, c) in clicks.iter().enumerate() {
            let level = if c.is_accent {
                ClickLevel::Accent
            } else {
                ClickLevel::Beat
            };
            schedule.push(ScheduledClick {
                sample_index: ((c.time_ms / 1000.0) * sr).round() as u64,
                level,
                is_count_in: c.is_count_in,
                is_audible: c.is_audible,
                event_index: Some(i),
            });

            if click_subdivisions && c.is_audible {
                for off_ms in subdivision_offsets_ms(c.bpm, beat_unit, c.subdivision) {
                    let sub_t_ms = c.time_ms + off_ms;
                    if sub_t_ms < total_duration_ms {
                        schedule.push(ScheduledClick {
                            sample_index: ((sub_t_ms / 1000.0) * sr).round() as u64,
                            level: ClickLevel::Subdivision,
                            is_count_in: c.is_count_in,
                            is_audible: true,
                            event_index: None,
                        });
                    }
                }
            }
        }

        schedule.sort_by_key(|s| s.sample_index);
        let total_samples = ((total_duration_ms / 1000.0) * sr).round() as u64;

        Self {
            engine: VoiceEngine::new(sample_rate, timbre),
            schedule,
            next_event_idx: 0,
            current_sample: 0,
            total_samples,
        }
    }

    /// Generates one mono sample and returns the index of any main beat event triggered on this sample.
    #[inline]
    pub fn next_sample(&mut self) -> (f32, Option<usize>) {
        let mut triggered = None;

        while self.next_event_idx < self.schedule.len()
            && self.schedule[self.next_event_idx].sample_index <= self.current_sample
        {
            let ev = &self.schedule[self.next_event_idx];
            if ev.event_index.is_some() {
                triggered = ev.event_index;
            }

            if ev.is_audible {
                self.engine.trigger(ev.level, ev.is_count_in);
            }
            self.next_event_idx += 1;
        }

        let sample = self.engine.render_sample();
        self.current_sample += 1;
        (sample, triggered)
    }

    pub fn is_finished(&self) -> bool {
        self.current_sample >= self.total_samples && self.engine.is_idle()
    }
}

/// Sample-accurate continuous metronome for Practice & Adaptive modes.
/// Applies BPM changes strictly on bar boundaries (beat 0) so the groove never glitches mid-bar.
pub struct LiveMetronome {
    engine: VoiceEngine,
    sample_rate: u32,
    beats_per_bar: u8,
    beat_unit: u8,
    active_click_beats: Vec<u8>,
    gap_click: GapClickMode,
    subdivision: Subdivision,
    count_in_bars: u8,
    transition_count_in_bars: u8,
    current_bpm: u16,
    pending_bpm: u16,
    block_index: usize,
    is_count_in: bool,
    transition_beats_left: u8,
    bar_index: u32,
    beat_in_bar: u8,
    current_bar_audible: bool,
    rng_state: u32,
    pub current_sample: u64,
    next_click_sample_f64: f64,
    active_elapsed_ms: f64,
    click_subdivisions: bool,
    sub_remaining: u8,
    sub_step_samples_f64: f64,
    next_sub_sample_f64: f64,
    sub_is_count_in: bool,
}

impl LiveMetronome {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        sample_rate: u32,
        start_bpm: u16,
        beats_per_bar: u8,
        active_click_beats: Vec<u8>,
        gap_click: GapClickMode,
        subdivision: Subdivision,
        timbre: ClickTimbre,
        count_in_bars: u8,
    ) -> Self {
        let bpm = start_bpm.clamp(30, 300);
        let bpb = beats_per_bar.max(1);
        let clicks = if active_click_beats.is_empty() {
            (0..bpb).collect()
        } else {
            active_click_beats
        };
        // Tiny 40 ms lead-in so first click isn't clipped by audio buffer startup
        let lead_in = 0.04 * (sample_rate as f64);
        Self {
            engine: VoiceEngine::new(sample_rate, timbre),
            sample_rate,
            beats_per_bar: bpb,
            beat_unit: 4,
            active_click_beats: clicks,
            gap_click,
            subdivision,
            count_in_bars,
            transition_count_in_bars: 1,
            current_bpm: bpm,
            pending_bpm: bpm,
            block_index: 0,
            is_count_in: count_in_bars > 0,
            transition_beats_left: 0,
            bar_index: 1,
            beat_in_bar: 0,
            current_bar_audible: true,
            rng_state: 0x9E37_79B9,
            current_sample: 0,
            next_click_sample_f64: lead_in,
            active_elapsed_ms: 0.0,
            click_subdivisions: false,
            sub_remaining: 0,
            sub_step_samples_f64: 0.0,
            next_sub_sample_f64: 0.0,
            sub_is_count_in: false,
        }
    }

    pub fn with_transition_bars(mut self, bars: u8) -> Self {
        self.transition_count_in_bars = bars;
        self
    }

    pub fn with_beat_unit(mut self, beat_unit: u8) -> Self {
        self.beat_unit = if beat_unit == 8 { 8 } else { 4 };
        self
    }

    pub fn with_click_subdivisions(mut self, enabled: bool) -> Self {
        self.click_subdivisions = enabled;
        self
    }

    #[inline]
    pub fn set_pending_bpm(&mut self, bpm: u16) {
        self.pending_bpm = bpm.clamp(30, 300);
    }

    #[inline]
    pub fn current_bpm(&self) -> u16 {
        self.current_bpm
    }

    #[inline]
    pub fn pending_bpm(&self) -> u16 {
        self.pending_bpm
    }

    #[inline]
    fn next_rand_bool(&mut self, prob_true: f32) -> bool {
        self.rng_state = self
            .rng_state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        let u = ((self.rng_state >> 9) as f32) / ((1u32 << 23) as f32);
        u < prob_true
    }

    fn compute_bar_audible(&mut self, bar_1_based: u32) -> bool {
        match self.gap_click {
            GapClickMode::Off => true,
            GapClickMode::TwoOnTwoOff => ((bar_1_based - 1) % 4) < 2,
            GapClickMode::ThreeOnOneOff => ((bar_1_based - 1) % 4) < 3,
            GapClickMode::Random => bar_1_based == 1 || self.next_rand_bool(0.62),
        }
    }

    /// Generates one sample. Returns `(sample, Some(ClickEvent))` on exact beat samples.
    #[inline]
    pub fn next_sample(&mut self) -> (f32, Option<ClickEvent>) {
        let mut emitted = None;
        let next_idx = self.next_click_sample_f64.round() as u64;

        if self.current_sample >= next_idx {
            // Apply pending BPM strictly at bar start (beat 0) with 1 bar of audible count-in
            // (higher click pitch, not scored) so the player can lock into the new tempo.
            if self.beat_in_bar == 0
                && !self.is_count_in
                && self.transition_beats_left == 0
                && self.pending_bpm != self.current_bpm
            {
                self.current_bpm = self.pending_bpm;
                self.block_index += 1;
                self.transition_beats_left =
                    self.beats_per_bar.saturating_mul(self.transition_count_in_bars);
            }

            let in_transition = self.transition_beats_left > 0;
            let effective_count_in = self.is_count_in || in_transition;

            if self.beat_in_bar == 0 {
                self.current_bar_audible = if effective_count_in {
                    true
                } else {
                    self.compute_bar_audible(self.bar_index)
                };
            }

            let is_accent = self.beat_in_bar == 0;
            let is_audible = if effective_count_in {
                true
            } else {
                self.current_bar_audible && self.active_click_beats.contains(&self.beat_in_bar)
            };

            let time_ms = (self.current_sample as f64) * 1000.0 / (self.sample_rate as f64);
            let beat_ms = (60_000.0 / (self.current_bpm as f64)) * (4.0 / (self.beat_unit as f64));

            let ev = ClickEvent {
                time_ms,
                active_elapsed_ms: self.active_elapsed_ms,
                block_index: self.block_index,
                bar_index: self.bar_index.min(u8::MAX as u32) as u8,
                beat_in_bar: self.beat_in_bar,
                is_count_in: effective_count_in,
                is_accent,
                is_audible,
                is_scored_downbeat: !effective_count_in,
                bpm: self.current_bpm,
                subdivision: self.subdivision,
            };

            if is_audible {
                let level = if is_accent {
                    ClickLevel::Accent
                } else {
                    ClickLevel::Beat
                };
                self.engine.trigger(level, effective_count_in);
            }

            // Schedule intermediate subdivision clicks within this beat (including count-in)
            self.sub_remaining = 0;
            if self.click_subdivisions && is_audible {
                let sub_ms = self.subdivision.note_duration_ms(self.current_bpm);
                if sub_ms < beat_ms - 0.5 {
                    let count = ((beat_ms - 0.5) / sub_ms).floor() as u8;
                    if count > 0 {
                        self.sub_remaining = count;
                        self.sub_step_samples_f64 = (sub_ms / 1000.0) * (self.sample_rate as f64);
                        self.next_sub_sample_f64 =
                            self.next_click_sample_f64 + self.sub_step_samples_f64;
                        self.sub_is_count_in = effective_count_in;
                    }
                }
            }

            if !effective_count_in {
                self.active_elapsed_ms += beat_ms;
            }

            if in_transition {
                self.transition_beats_left -= 1;
            }

            // Advance beat / bar counters
            self.beat_in_bar += 1;
            if self.beat_in_bar >= self.beats_per_bar {
                self.beat_in_bar = 0;
                if self.is_count_in {
                    if self.bar_index >= self.count_in_bars as u32 {
                        self.is_count_in = false;
                        self.bar_index = 1;
                    } else {
                        self.bar_index += 1;
                    }
                } else if !in_transition {
                    self.bar_index = self.bar_index.saturating_add(1);
                }
            }

            // Schedule next beat sample using exact floating-point accumulator
            self.next_click_sample_f64 += (beat_ms / 1000.0) * (self.sample_rate as f64);
            emitted = Some(ev);
        }

        if self.sub_remaining > 0 {
            let next_sub_idx = self.next_sub_sample_f64.round() as u64;
            if self.current_sample >= next_sub_idx {
                self.engine.trigger(ClickLevel::Subdivision, self.sub_is_count_in);
                self.sub_remaining -= 1;
                self.next_sub_sample_f64 += self.sub_step_samples_f64;
            }
        }

        let sample = self.engine.render_sample();
        self.current_sample += 1;
        (sample, emitted)
    }
}
