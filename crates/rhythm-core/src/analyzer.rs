use crate::models::{
    BeatResult, BpmBucketStats, SessionPlan, SessionReport, Subdivision, SubdivisionStats,
    WaveformSlice,
};
use crate::transient::{detect_onsets, DetectedOnset, TransientDetectorConfig};

pub fn analyze_session(
    plan: &SessionPlan,
    samples: &[f32],
    sample_rate: u32,
    latency_offset_ms: f64,
    played_until_ms: Option<f64>,
    started_at: String,
) -> SessionReport {
    let cfg = TransientDetectorConfig {
        noise_floor_db: plan.config.noise_floor_db.clamp(-72.0, -18.0),
        threshold_multiplier: plan.config.detector_sensitivity.clamp(1.1, 4.0),
        ..TransientDetectorConfig::default()
    };
    let onsets = detect_onsets(samples, sample_rate, cfg);

    analyze_with_detected_onsets(
        plan,
        &onsets,
        latency_offset_ms,
        played_until_ms,
        started_at,
    )
}

/// Extracts a normalized peak envelope around `target_ms` (already compensated by `latency_offset_ms`)
/// so the UI can render a mini oscilloscope of a beat hit or miss.
pub fn extract_waveform_slice(
    samples: &[f32],
    sample_rate: u32,
    latency_offset_ms: f64,
    target_ms: f64,
    detected_ms: Option<f64>,
    tolerance_ms: f64,
    half_window_ms: f64,
    num_bins: usize,
) -> WaveformSlice {
    let start_ms = target_ms - half_window_ms;
    let end_ms = target_ms + half_window_ms;
    let bins = num_bins.max(16);

    if samples.is_empty() || sample_rate == 0 {
        return WaveformSlice {
            start_ms,
            end_ms,
            target_ms,
            detected_ms,
            tolerance_ms,
            peaks: vec![0.0; bins],
        };
    }

    let sr = sample_rate as f64;
    let total_window_ms = (end_ms - start_ms).max(1.0);
    let mut raw_peaks = vec![0.0_f32; bins];
    let mut max_peak = 0.0_f32;

    for (b, slot) in raw_peaks.iter_mut().enumerate() {
        let bin_t0 = start_ms + (b as f64 / bins as f64) * total_window_ms + latency_offset_ms;
        let bin_t1 =
            start_ms + ((b + 1) as f64 / bins as f64) * total_window_ms + latency_offset_ms;

        let s0 = ((bin_t0 / 1000.0) * sr).floor() as isize;
        let s1 = ((bin_t1 / 1000.0) * sr).ceil() as isize;

        let lo = s0.max(0) as usize;
        let hi = (s1.max(0) as usize).min(samples.len());
        if lo < hi {
            let mut p = 0.0_f32;
            for &v in &samples[lo..hi] {
                let a = v.abs();
                if a > p {
                    p = a;
                }
            }
            *slot = p;
            if p > max_peak {
                max_peak = p;
            }
        }
    }

    let norm = max_peak.max(1e-4);
    for p in &mut raw_peaks {
        *p = (*p / norm).clamp(0.0, 1.0);
    }

    WaveformSlice {
        start_ms,
        end_ms,
        target_ms,
        detected_ms,
        tolerance_ms,
        peaks: raw_peaks,
    }
}

pub fn analyze_with_onsets(
    plan: &SessionPlan,
    onset_times_ms: &[f64],
    latency_offset_ms: f64,
    played_until_ms: Option<f64>,
    started_at: String,
) -> SessionReport {
    let synthetic: Vec<DetectedOnset> = onset_times_ms
        .iter()
        .map(|&t| DetectedOnset {
            time_ms: t,
            strength: 1.0,
        })
        .collect();
    analyze_with_detected_onsets(
        plan,
        &synthetic,
        latency_offset_ms,
        played_until_ms,
        started_at,
    )
}

pub fn analyze_with_detected_onsets(
    plan: &SessionPlan,
    onsets: &[DetectedOnset],
    latency_offset_ms: f64,
    played_until_ms: Option<f64>,
    started_at: String,
) -> SessionReport {
    let max_time = played_until_ms.unwrap_or(plan.total_duration_ms + 1.0);
    let tolerance = plan.config.tolerance_ms.max(1.0);

    let mut beats: Vec<BeatResult> = Vec::new();

    for click in &plan.clicks {
        if !click.is_scored_downbeat || click.time_ms > max_time {
            continue;
        }

        // Protected search radius: never wider than 45% of the active subdivision so 1/16 & 1/32
        // notes right before beat 1 cannot be mistaken for beat 1.
        let sub_ms = click.subdivision.note_duration_ms(click.bpm);
        let search_radius_ms = (0.45 * sub_ms).min(100.0).max(tolerance + 5.0);

        let expected_audio_ms = click.time_ms + latency_offset_ms;

        // First find the strongest onset in this search window so tiny string-tail buzzes
        // (< 25% of the real pick attack in the same window) cannot hijack the beat score.
        let mut max_strength = 0.0_f32;
        for onset in onsets {
            if (onset.time_ms - expected_audio_ms).abs() <= search_radius_ms {
                if onset.strength > max_strength {
                    max_strength = onset.strength;
                }
            }
        }
        let min_candidate_strength = max_strength * 0.25;

        let mut closest_delta: Option<f64> = None;
        let mut closest_detected: Option<f64> = None;

        for onset in onsets {
            let delta = onset.time_ms - expected_audio_ms;
            if delta.abs() <= search_radius_ms && onset.strength >= min_candidate_strength {
                let is_better = match closest_delta {
                    None => true,
                    Some(prev) => delta.abs() < prev.abs(),
                };
                if is_better {
                    closest_delta = Some(delta);
                    closest_detected = Some(onset.time_ms - latency_offset_ms);
                }
            }
        }

        let is_missed = closest_delta.is_none();
        let is_hit = closest_delta
            .map(|d| d.abs() <= tolerance)
            .unwrap_or(false);

        beats.push(BeatResult {
            block_index: click.block_index,
            bar_index: click.bar_index,
            beat_in_bar: click.beat_in_bar,
            bpm: click.bpm,
            subdivision: click.subdivision,
            target_ms: click.time_ms,
            detected_ms: closest_detected,
            delta_ms: closest_delta,
            is_hit,
            is_missed,
        });
    }

    let duration_sec = match played_until_ms {
        Some(limit_ms) => plan
            .clicks
            .iter()
            .filter(|c| !c.is_count_in && c.time_ms <= limit_ms)
            .map(|c| 60_000.0 / (c.bpm.max(1) as f64))
            .sum::<f64>()
            / 1000.0,
        None => {
            if plan.active_duration_ms > 0.0 {
                plan.active_duration_ms / 1000.0
            } else {
                plan.total_duration_ms / 1000.0
            }
        }
    };
    build_report(
        None,
        started_at,
        duration_sec,
        plan.config.min_bpm,
        plan.config.max_bpm,
        tolerance,
        beats,
    )
}

pub fn build_report(
    id: Option<i64>,
    started_at: String,
    duration_sec: f64,
    min_bpm: u16,
    max_bpm: u16,
    tolerance_ms: f64,
    mut beats: Vec<BeatResult>,
) -> SessionReport {
    for b in &mut beats {
        b.is_hit = b
            .delta_ms
            .map(|d| d.abs() <= tolerance_ms)
            .unwrap_or(false);
        b.is_missed = b.delta_ms.is_none();
    }

    let total_beats = beats.len();
    let hits = beats.iter().filter(|b| b.is_hit).count();
    let missed_beats = beats.iter().filter(|b| b.is_missed).count();
    let hit_rate = if total_beats > 0 {
        (hits as f64) * 100.0 / (total_beats as f64)
    } else {
        0.0
    };

    let deltas: Vec<f64> = beats.iter().filter_map(|b| b.delta_ms).collect();
    let (mean_offset_ms, std_dev_ms) = mean_and_std(&deltas);

    let by_subdivision = compute_subdivision_stats(&beats);
    let by_bpm_bucket = compute_bpm_buckets(&beats, min_bpm, max_bpm);

    SessionReport {
        id,
        started_at,
        duration_sec,
        min_bpm,
        max_bpm,
        tolerance_ms,
        hit_rate,
        mean_offset_ms,
        std_dev_ms,
        total_beats,
        hits,
        missed_beats,
        by_subdivision,
        by_bpm_bucket,
        beats,
    }
}

fn mean_and_std(values: &[f64]) -> (Option<f64>, Option<f64>) {
    if values.is_empty() {
        return (None, None);
    }
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    let variance = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n;
    (Some(mean), Some(variance.sqrt()))
}

fn compute_subdivision_stats(beats: &[BeatResult]) -> Vec<SubdivisionStats> {
    let mut out = Vec::new();
    for sub in Subdivision::all() {
        let group: Vec<&BeatResult> = beats.iter().filter(|b| b.subdivision == sub).collect();
        if group.is_empty() {
            continue;
        }
        let total = group.len();
        let hits = group.iter().filter(|b| b.is_hit).count();
        let missed = group.iter().filter(|b| b.is_missed).count();
        let deltas: Vec<f64> = group.iter().filter_map(|b| b.delta_ms).collect();
        let (mean_offset_ms, std_dev_ms) = mean_and_std(&deltas);

        out.push(SubdivisionStats {
            subdivision: sub,
            total,
            hits,
            missed,
            hit_rate: (hits as f64) * 100.0 / (total as f64),
            mean_offset_ms,
            std_dev_ms,
        });
    }
    out
}

fn compute_bpm_buckets(beats: &[BeatResult], min_bpm: u16, max_bpm: u16) -> Vec<BpmBucketStats> {
    if beats.is_empty() {
        return Vec::new();
    }

    let lo = min_bpm.min(max_bpm);
    let hi = min_bpm.max(max_bpm);
    let span = hi.saturating_sub(lo);

    let bucket_count = if span < 12 {
        1
    } else if span < 35 {
        2
    } else if span < 70 {
        3
    } else {
        4
    };

    let mut out = Vec::new();
    let step = ((span as f64) + 1.0) / (bucket_count as f64);

    for i in 0..bucket_count {
        let b_lo = lo + ((i as f64) * step).floor() as u16;
        let b_hi = if i + 1 == bucket_count {
            hi
        } else {
            (lo + (((i + 1) as f64) * step).floor() as u16).saturating_sub(1).max(b_lo)
        };

        let group: Vec<&BeatResult> = beats
            .iter()
            .filter(|b| b.bpm >= b_lo && b.bpm <= b_hi)
            .collect();

        if group.is_empty() {
            continue;
        }

        let total = group.len();
        let hits = group.iter().filter(|b| b.is_hit).count();
        let missed = group.iter().filter(|b| b.is_missed).count();
        let deltas: Vec<f64> = group.iter().filter_map(|b| b.delta_ms).collect();
        let (mean_offset_ms, _) = mean_and_std(&deltas);

        let label = if b_lo == b_hi {
            format!("{b_lo} BPM")
        } else {
            format!("{b_lo}–{b_hi} BPM")
        };

        out.push(BpmBucketStats {
            label,
            min_bpm: b_lo,
            max_bpm: b_hi,
            total,
            hits,
            missed,
            hit_rate: (hits as f64) * 100.0 / (total as f64),
            mean_offset_ms,
        });
    }

    out
}
