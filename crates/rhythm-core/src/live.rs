use crate::models::{AdaptiveStrategy, BeatResult, ClickEvent};
use crate::transient::{detect_onsets, TransientDetectorConfig};

/// Evaluates a single beat in real-time by running the deterministic transient detector
/// on a local audio slice around `click.time_ms + latency_offset_ms`.
pub fn score_live_beat(
    samples: &[f32],
    sample_rate: u32,
    click: &ClickEvent,
    beat_unit: u8,
    latency_offset_ms: f64,
    tolerance_ms: f64,
    cfg: TransientDetectorConfig,
) -> BeatResult {
    let tolerance = tolerance_ms.max(1.0);
    let beat_unit_scale = 4.0 / (if beat_unit == 8 { 8.0 } else { 4.0 });
    let beat_ms = (60_000.0 / (click.bpm.max(1) as f64)) * beat_unit_scale;
    let sub_ms = click.subdivision.note_duration_ms(click.bpm).min(beat_ms);
    let search_radius_ms = (0.45 * sub_ms).min(100.0).max(5.0);
    let expected_audio_ms = click.time_ms + latency_offset_ms;

    if sample_rate == 0 || samples.is_empty() {
        return BeatResult {
            block_index: click.block_index,
            bar_index: click.bar_index,
            beat_in_bar: click.beat_in_bar,
            sub_index: 0,
            bpm: click.bpm,
            subdivision: click.subdivision,
            target_ms: click.time_ms,
            detected_ms: None,
            delta_ms: None,
            is_hit: false,
            is_missed: true,
            is_audible: click.is_audible,
        };
    }

    // Extract a local ~600ms window around the beat so the HPF and local median have full context
    let pre_ms = 360.0;
    let post_ms = (search_radius_ms + 140.0).max(240.0);
    let win_start_ms = (expected_audio_ms - pre_ms).max(0.0);
    let win_end_ms = expected_audio_ms + post_ms;

    let sr = sample_rate as f64;
    let s0 = ((win_start_ms / 1000.0) * sr).floor() as usize;
    let s1 = (((win_end_ms / 1000.0) * sr).ceil() as usize).min(samples.len());

    if s0 >= s1 || (s1 - s0) < cfg.window_size * 2 {
        return BeatResult {
            block_index: click.block_index,
            bar_index: click.bar_index,
            beat_in_bar: click.beat_in_bar,
            sub_index: 0,
            bpm: click.bpm,
            subdivision: click.subdivision,
            target_ms: click.time_ms,
            detected_ms: None,
            delta_ms: None,
            is_hit: false,
            is_missed: true,
            is_audible: click.is_audible,
        };
    }

    let actual_win_start_ms = (s0 as f64) * 1000.0 / sr;
    let onsets = detect_onsets(&samples[s0..s1], sample_rate, cfg);

    let mut max_strength = 0.0_f32;
    for onset in &onsets {
        let abs_ms = actual_win_start_ms + onset.time_ms;
        if (abs_ms - expected_audio_ms).abs() <= search_radius_ms && onset.strength > max_strength {
            max_strength = onset.strength;
        }
    }
    let min_candidate_strength = max_strength * 0.25;

    let mut closest_delta: Option<f64> = None;
    let mut closest_detected: Option<f64> = None;
    for onset in &onsets {
        let abs_ms = actual_win_start_ms + onset.time_ms;
        let delta = abs_ms - expected_audio_ms;
        if delta.abs() <= search_radius_ms && onset.strength >= min_candidate_strength {
            let is_better = match closest_delta {
                None => true,
                Some(prev) => delta.abs() < prev.abs(),
            };
            if is_better {
                closest_delta = Some(delta);
                closest_detected = Some(abs_ms - latency_offset_ms);
            }
        }
    }

    let is_missed = closest_delta.is_none();
    let is_hit = closest_delta.map(|d| d.abs() <= tolerance).unwrap_or(false);

    BeatResult {
        block_index: click.block_index,
        bar_index: click.bar_index,
        beat_in_bar: click.beat_in_bar,
        sub_index: 0,
        bpm: click.bpm,
        subdivision: click.subdivision,
        target_ms: click.time_ms,
        detected_ms: closest_detected,
        delta_ms: closest_delta,
        is_hit,
        is_missed,
        is_audible: click.is_audible,
    }
}

/// Evaluates the main beat AND all intermediate subdivisions inside that beat in one local pass.
#[allow(clippy::too_many_arguments)]
pub fn score_live_subdivisions(
    samples: &[f32],
    sample_rate: u32,
    click: &ClickEvent,
    beat_unit: u8,
    latency_offset_ms: f64,
    tolerance_ms: f64,
    cfg: TransientDetectorConfig,
) -> Vec<BeatResult> {
    let tolerance = tolerance_ms.max(1.0);
    let beat_unit_scale = 4.0 / (if beat_unit == 8 { 8.0 } else { 4.0 });
    let beat_ms = (60_000.0 / (click.bpm.max(1) as f64)) * beat_unit_scale;
    let sub_ms = click.subdivision.note_duration_ms(click.bpm).min(beat_ms);
    let sub_count: u8 = if sub_ms < beat_ms - 0.5 {
        (((beat_ms - 0.5) / sub_ms).floor() as u8).saturating_add(1)
    } else {
        1
    };

    if sub_count <= 1 {
        return vec![score_live_beat(
            samples,
            sample_rate,
            click,
            beat_unit,
            latency_offset_ms,
            tolerance_ms,
            cfg,
        )];
    }

    let search_radius_ms = (0.45 * sub_ms).min(100.0).max(5.0);
    let first_audio_ms = click.time_ms + latency_offset_ms;
    let last_audio_ms = click.time_ms + ((sub_count - 1) as f64) * sub_ms + latency_offset_ms;

    let make_missed = |sub_idx: u8| BeatResult {
        block_index: click.block_index,
        bar_index: click.bar_index,
        beat_in_bar: click.beat_in_bar,
        sub_index: sub_idx,
        bpm: click.bpm,
        subdivision: click.subdivision,
        target_ms: click.time_ms + (sub_idx as f64) * sub_ms,
        detected_ms: None,
        delta_ms: None,
        is_hit: false,
        is_missed: true,
        is_audible: click.is_audible,
    };

    if sample_rate == 0 || samples.is_empty() {
        return (0..sub_count).map(make_missed).collect();
    }

    let pre_ms = 320.0;
    let post_ms = (search_radius_ms + 120.0).max(180.0);
    let win_start_ms = (first_audio_ms - pre_ms).max(0.0);
    let win_end_ms = last_audio_ms + post_ms;

    let sr = sample_rate as f64;
    let s0 = ((win_start_ms / 1000.0) * sr).floor() as usize;
    let s1 = (((win_end_ms / 1000.0) * sr).ceil() as usize).min(samples.len());
    if s0 >= s1 || (s1 - s0) < cfg.window_size * 2 {
        return (0..sub_count).map(make_missed).collect();
    }

    let actual_win_start_ms = (s0 as f64) * 1000.0 / sr;
    let onsets = detect_onsets(&samples[s0..s1], sample_rate, cfg);
    let mut used = vec![false; onsets.len()];
    let mut out = Vec::with_capacity(sub_count as usize);

    for sub_idx in 0..sub_count {
        let target_ms = click.time_ms + (sub_idx as f64) * sub_ms;
        let expected_audio_ms = target_ms + latency_offset_ms;

        let mut max_strength = 0.0_f32;
        for (oi, onset) in onsets.iter().enumerate() {
            if used[oi] {
                continue;
            }
            let abs_ms = actual_win_start_ms + onset.time_ms;
            if (abs_ms - expected_audio_ms).abs() <= search_radius_ms && onset.strength > max_strength {
                max_strength = onset.strength;
            }
        }
        let min_candidate_strength = max_strength * 0.25;

        let mut closest_idx: Option<usize> = None;
        let mut closest_delta: Option<f64> = None;
        let mut closest_detected: Option<f64> = None;
        for (oi, onset) in onsets.iter().enumerate() {
            if used[oi] {
                continue;
            }
            let abs_ms = actual_win_start_ms + onset.time_ms;
            let delta = abs_ms - expected_audio_ms;
            if delta.abs() <= search_radius_ms && onset.strength >= min_candidate_strength {
                let is_better = match closest_delta {
                    None => true,
                    Some(prev) => delta.abs() < prev.abs(),
                };
                if is_better {
                    closest_idx = Some(oi);
                    closest_delta = Some(delta);
                    closest_detected = Some(abs_ms - latency_offset_ms);
                }
            }
        }

        if let Some(oi) = closest_idx {
            used[oi] = true;
        }

        let is_missed = closest_delta.is_none();
        let is_hit = closest_delta.map(|d| d.abs() <= tolerance).unwrap_or(false);
        out.push(BeatResult {
            block_index: click.block_index,
            bar_index: click.bar_index,
            beat_in_bar: click.beat_in_bar,
            sub_index: sub_idx,
            bpm: click.bpm,
            subdivision: click.subdivision,
            target_ms,
            detected_ms: closest_detected,
            delta_ms: closest_delta,
            is_hit,
            is_missed,
            is_audible: click.is_audible,
        });
    }

    out
}

#[derive(Debug, Clone, PartialEq)]
pub enum AdaptiveDecision {
    SlowDown {
        from: u16,
        to: u16,
        hit_rate: f64,
    },
    SpeedUp {
        from: u16,
        to: u16,
        hit_rate: f64,
    },
    /// Slowing down actually made accuracy worse (too slow to hold pulse) -> rebound upward.
    ReboundUp {
        from: u16,
        to: u16,
        hit_rate: f64,
        prev_hit_rate: f64,
    },
    Hold {
        bpm: u16,
        hit_rate: f64,
    },
    Paused {
        bpm: u16,
    },
}

/// Two-way adaptive tempo controller with hysteresis, pause protection,
/// and smart rebound when slowing down worsens accuracy.
pub struct AdaptiveTempoController {
    min_bpm: u16,
    max_bpm: u16,
    current_bpm: u16,
    step_bpm: u16,
    window_beats: usize,
    down_threshold: f64,
    up_threshold: f64,
    strategy: AdaptiveStrategy,
    recent_beats: Vec<BeatResult>,
    prev_eval: Option<(u16, f64)>,
    last_step_dir: i8, // -1 slowed down, +1 sped up, 0 held
}

impl AdaptiveTempoController {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        min_bpm: u16,
        max_bpm: u16,
        start_bpm: u16,
        step_bpm: u16,
        eval_bars: u8,
        beats_per_bar: u8,
        down_threshold: f64,
        up_threshold: f64,
        strategy: AdaptiveStrategy,
    ) -> Self {
        let lo = min_bpm.min(max_bpm).clamp(30, 300);
        let hi = min_bpm.max(max_bpm).clamp(30, 300);
        let start = start_bpm.clamp(lo, hi);
        let step = step_bpm.clamp(1, 20);
        let window_beats = (eval_bars.max(1) as usize) * (beats_per_bar.max(1) as usize);
        let down = down_threshold.clamp(20.0, 90.0);
        let up = up_threshold.clamp(down + 5.0, 100.0);

        Self {
            min_bpm: lo,
            max_bpm: hi,
            current_bpm: start,
            step_bpm: step,
            window_beats,
            down_threshold: down,
            up_threshold: up,
            strategy,
            recent_beats: Vec::with_capacity(window_beats),
            prev_eval: None,
            last_step_dir: 0,
        }
    }

    pub fn current_bpm(&self) -> u16 {
        self.current_bpm
    }

    /// Feeds a scored beat. Returns `Some(AdaptiveDecision)` when an evaluation window completes.
    pub fn push_beat(&mut self, beat: BeatResult) -> Option<AdaptiveDecision> {
        // Ignore beats from an older BPM while a tempo change is taking effect
        if beat.bpm != self.current_bpm {
            return None;
        }

        self.recent_beats.push(beat);
        if self.recent_beats.len() < self.window_beats {
            return None;
        }

        let total = self.recent_beats.len();
        let missed = self.recent_beats.iter().filter(|b| b.is_missed).count();
        let hits = self.recent_beats.iter().filter(|b| b.is_hit).count();
        self.recent_beats.clear();

        // Pause protection: if > 75% of beats in the window had no signal at all,
        // assume the player stopped briefly and do NOT drop the BPM.
        if (missed as f64) / (total as f64) > 0.75 {
            return Some(AdaptiveDecision::Paused {
                bpm: self.current_bpm,
            });
        }

        let hit_rate = (hits as f64) * 100.0 / (total as f64);
        let prev = self.prev_eval;
        self.prev_eval = Some((self.current_bpm, hit_rate));

        // Smart rebound: if our last action was slowing down and accuracy got noticeably worse,
        // the pulse is likely too slow -> bounce upward past the previous BPM.
        if self.last_step_dir == -1 {
            if let Some((prev_bpm, prev_rate)) = prev {
                if hit_rate < self.down_threshold && hit_rate + 3.0 < prev_rate {
                    let from = self.current_bpm;
                    let to = prev_bpm.saturating_add(self.step_bpm).min(self.max_bpm);
                    self.current_bpm = to;
                    self.last_step_dir = 1;
                    if to > from {
                        return Some(AdaptiveDecision::ReboundUp {
                            from,
                            to,
                            hit_rate,
                            prev_hit_rate: prev_rate,
                        });
                    }
                }
            }
        }

        if hit_rate < self.down_threshold {
            let from = self.current_bpm;
            let to = from.saturating_sub(self.step_bpm).max(self.min_bpm);
            self.current_bpm = to;
            if to < from {
                self.last_step_dir = -1;
                Some(AdaptiveDecision::SlowDown { from, to, hit_rate })
            } else {
                self.last_step_dir = 0;
                Some(AdaptiveDecision::Hold { bpm: to, hit_rate })
            }
        } else if self.strategy == AdaptiveStrategy::SpeedTrainer && hit_rate >= self.up_threshold {
            let from = self.current_bpm;
            let to = from.saturating_add(self.step_bpm).min(self.max_bpm);
            self.current_bpm = to;
            if to > from {
                self.last_step_dir = 1;
                Some(AdaptiveDecision::SpeedUp { from, to, hit_rate })
            } else {
                self.last_step_dir = 0;
                Some(AdaptiveDecision::Hold { bpm: to, hit_rate })
            }
        } else {
            self.last_step_dir = 0;
            Some(AdaptiveDecision::Hold {
                bpm: self.current_bpm,
                hit_rate,
            })
        }
    }
}

/// Linear Tempo Ramp controller (supports both ramp-up and ramp-down).
pub struct RampController {
    current_bpm: u16,
    end_bpm: u16,
    step_bpm: u16,
    every_bars: u8,
    bars_at_current: u8,
}

impl RampController {
    pub fn new(start_bpm: u16, end_bpm: u16, step_bpm: u16, every_bars: u8) -> Self {
        Self {
            current_bpm: start_bpm.clamp(30, 300),
            end_bpm: end_bpm.clamp(30, 300),
            step_bpm: step_bpm.clamp(1, 30),
            every_bars: every_bars.max(1),
            bars_at_current: 0,
        }
    }

    pub fn current_bpm(&self) -> u16 {
        self.current_bpm
    }

    pub fn end_bpm(&self) -> u16 {
        self.end_bpm
    }

    pub fn is_at_target(&self) -> bool {
        self.current_bpm == self.end_bpm
    }

    /// Call once when an active bar finishes (beat == beats_per_bar - 1).
    /// Returns `Some(next_bpm)` when a tempo step should be queued for the next bar.
    pub fn on_bar_completed(&mut self) -> Option<u16> {
        if self.current_bpm == self.end_bpm {
            return None;
        }
        self.bars_at_current += 1;
        if self.bars_at_current < self.every_bars {
            return None;
        }
        self.bars_at_current = 0;

        let next = if self.current_bpm < self.end_bpm {
            self.current_bpm.saturating_add(self.step_bpm).min(self.end_bpm)
        } else {
            self.current_bpm.saturating_sub(self.step_bpm).max(self.end_bpm)
        };
        if next != self.current_bpm {
            self.current_bpm = next;
            Some(next)
        } else {
            None
        }
    }
}
