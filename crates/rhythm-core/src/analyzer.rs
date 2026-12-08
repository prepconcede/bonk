use crate::models::{
    AudibilityComparison, BarDriftStats, BeatPositionStats, BeatResult, BpmBucketStats,
    GroupTimingStats, HistoryAnalytics, PracticeVsExamComparison, SessionPlan, SessionReport,
    SessionTrendPoint, Subdivision, SubdivisionStats, TrainingMode, WaveformSlice,
    WeakSpotRecommendation,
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
    let min_sub_ms = plan
        .clicks
        .iter()
        .filter(|c| c.is_scored_downbeat)
        .map(|c| c.subdivision.note_duration_ms(c.bpm))
        .fold(f64::INFINITY, f64::min);
    let base_ioi: f64 = if plan.config.score_subdivisions { 20.0 } else { 25.0 };
    let min_ioi_ms = if min_sub_ms.is_finite() {
        base_ioi.min(min_sub_ms * 0.45).max(8.0)
    } else {
        base_ioi
    };

    let cfg = TransientDetectorConfig {
        noise_floor_db: plan.config.noise_floor_db.clamp(-72.0, -18.0),
        threshold_multiplier: plan.config.detector_sensitivity.clamp(1.1, 4.0),
        min_ioi_ms,
        decay_mask_scale: if plan.config.score_subdivisions { 0.16 } else { 0.32 },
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
            attack_peak_db: -6.0,
            short_rms_db: -12.0,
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
    let beat_unit_scale = 4.0 / (if plan.config.beat_unit == 8 { 8.0 } else { 4.0 });
    let score_subs = plan.config.score_subdivisions;

    let mut beats: Vec<BeatResult> = Vec::new();
    let mut used_onsets = vec![false; onsets.len()];

    for click in &plan.clicks {
        if !click.is_scored_downbeat || click.time_ms > max_time {
            continue;
        }

        let beat_ms = (60_000.0 / (click.bpm.max(1) as f64)) * beat_unit_scale;
        let sub_ms = click.subdivision.note_duration_ms(click.bpm).min(beat_ms);
        let grid_sub_count: u8 = if sub_ms < beat_ms - 0.5 {
            (((beat_ms - 0.5) / sub_ms).floor() as u8).saturating_add(1)
        } else {
            1
        };

        // Protected search radius: strictly <= 45% of the active subdivision interval (max 100 ms)
        // so adjacent subdivision windows never overlap and neighboring notes cannot hijack downbeats.
        let search_radius_ms = (0.45 * sub_ms).min(100.0).max(5.0);

        for sub_idx in 0..grid_sub_count {
            let target_ms = click.time_ms + (sub_idx as f64) * sub_ms;
            if target_ms > max_time {
                break;
            }
            let expected_audio_ms = target_ms + latency_offset_ms;

            // Find strongest available onset in this search window so tiny string-tail buzzes
            // (< 25% of the real pick attack) cannot hijack the beat score.
            let mut max_strength = 0.0_f32;
            for (oi, onset) in onsets.iter().enumerate() {
                if used_onsets[oi] {
                    continue;
                }
                if (onset.time_ms - expected_audio_ms).abs() <= search_radius_ms {
                    if onset.strength > max_strength {
                        max_strength = onset.strength;
                    }
                }
            }
            let min_candidate_strength = max_strength * 0.25;

            let mut closest_idx: Option<usize> = None;
            let mut closest_delta: Option<f64> = None;
            let mut closest_detected: Option<f64> = None;

            for (oi, onset) in onsets.iter().enumerate() {
                if used_onsets[oi] {
                    continue;
                }
                let delta = onset.time_ms - expected_audio_ms;
                if delta.abs() <= search_radius_ms && onset.strength >= min_candidate_strength {
                    let is_better = match closest_delta {
                        None => true,
                        Some(prev) => delta.abs() < prev.abs(),
                    };
                    if is_better {
                        closest_idx = Some(oi);
                        closest_delta = Some(delta);
                        closest_detected = Some(onset.time_ms - latency_offset_ms);
                    }
                }
            }

            if let Some(oi) = closest_idx {
                used_onsets[oi] = true;
            }

            if !score_subs && sub_idx > 0 {
                continue;
            }

            let is_missed = closest_delta.is_none();
            let is_hit = closest_delta
                .map(|d| d.abs() <= tolerance)
                .unwrap_or(false);

            beats.push(BeatResult {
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
    }

    let duration_sec = match played_until_ms {
        Some(limit_ms) => plan
            .clicks
            .iter()
            .filter(|c| !c.is_count_in && c.time_ms <= limit_ms)
            .map(|c| (60_000.0 / (c.bpm.max(1) as f64)) * beat_unit_scale)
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
    let (rep_min_bpm, rep_max_bpm) = if plan.config.training_mode.is_continuous_live() && !beats.is_empty() {
        let lo = beats.iter().map(|b| b.bpm).min().unwrap_or(plan.config.min_bpm);
        let hi = beats.iter().map(|b| b.bpm).max().unwrap_or(plan.config.max_bpm);
        (lo, hi)
    } else {
        (plan.config.min_bpm, plan.config.max_bpm)
    };

    build_report(
        None,
        started_at,
        duration_sec,
        rep_min_bpm,
        rep_max_bpm,
        tolerance,
        plan.config.training_mode,
        beats,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn build_report(
    id: Option<i64>,
    started_at: String,
    duration_sec: f64,
    min_bpm: u16,
    max_bpm: u16,
    tolerance_ms: f64,
    training_mode: TrainingMode,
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
    let audible_stats = compute_audibility_comparison(&beats);

    SessionReport {
        id,
        started_at,
        duration_sec,
        min_bpm,
        max_bpm,
        tolerance_ms,
        training_mode,
        hit_rate,
        mean_offset_ms,
        std_dev_ms,
        total_beats,
        hits,
        missed_beats,
        by_subdivision,
        by_bpm_bucket,
        audible_stats,
        beats,
    }
}

fn compute_group_stats(group: &[&BeatResult]) -> GroupTimingStats {
    let total = group.len();
    let hits = group.iter().filter(|b| b.is_hit).count();
    let missed = group.iter().filter(|b| b.is_missed).count();
    let deltas: Vec<f64> = group.iter().filter_map(|b| b.delta_ms).collect();
    let (mean_offset_ms, std_dev_ms) = mean_and_std(&deltas);
    let hit_rate = if total > 0 {
        (hits as f64) * 100.0 / (total as f64)
    } else {
        0.0
    };
    GroupTimingStats {
        total,
        hits,
        missed,
        hit_rate,
        mean_offset_ms,
        std_dev_ms,
    }
}

fn compute_audibility_comparison(beats: &[BeatResult]) -> Option<AudibilityComparison> {
    let audible_group: Vec<&BeatResult> = beats.iter().filter(|b| b.is_audible).collect();
    let silent_group: Vec<&BeatResult> = beats.iter().filter(|b| !b.is_audible).collect();
    if audible_group.is_empty() || silent_group.is_empty() {
        return None;
    }
    Some(AudibilityComparison {
        audible: compute_group_stats(&audible_group),
        silent: compute_group_stats(&silent_group),
    })
}

/// Computes aggregate practice analytics across recent sessions (pure deterministic DSP/stats).
pub fn compute_history_analytics(
    trend: Vec<SessionTrendPoint>,
    beats: &[BeatResult],
) -> HistoryAnalytics {
    let tagged: Vec<(TrainingMode, BeatResult)> = beats
        .iter()
        .cloned()
        .map(|b| (TrainingMode::RandomBlocks, b))
        .collect();
    compute_history_analytics_with_modes(trend, &tagged)
}

/// Computes aggregate practice analytics including Practice vs Exam comparison.
pub fn compute_history_analytics_with_modes(
    trend: Vec<SessionTrendPoint>,
    beats_with_mode: &[(TrainingMode, BeatResult)],
) -> HistoryAnalytics {
    let beats: Vec<BeatResult> = beats_with_mode.iter().map(|(_, b)| b.clone()).collect();
    let sessions_analyzed = trend.len();
    let total_beats = beats.len();

    // 1. Beat-in-bar map (1, 2, 3, 4...)
    let mut by_beat_in_bar = Vec::new();
    let max_beat = beats.iter().map(|b| b.beat_in_bar).max().unwrap_or(0);
    if !beats.is_empty() {
        for pos in 0..=max_beat.min(7) {
            let group: Vec<&BeatResult> = beats.iter().filter(|b| b.beat_in_bar == pos).collect();
            if !group.is_empty() {
                by_beat_in_bar.push(BeatPositionStats {
                    beat_in_bar: pos,
                    stats: compute_group_stats(&group),
                });
            }
        }
    }

    // 2. Drift inside blocks: bars 1..=2 vs bars 5+ (only meaningful for exam blocks)
    let early_group: Vec<&BeatResult> = beats_with_mode
        .iter()
        .filter(|(m, b)| m.is_exam() && b.bar_index >= 1 && b.bar_index <= 2)
        .map(|(_, b)| b)
        .collect();
    let late_group: Vec<&BeatResult> = beats_with_mode
        .iter()
        .filter(|(m, b)| m.is_exam() && b.bar_index >= 5)
        .map(|(_, b)| b)
        .collect();
    let bar_drift = if early_group.len() >= 4 && late_group.len() >= 4 {
        Some(BarDriftStats {
            early_bars: compute_group_stats(&early_group),
            late_bars: compute_group_stats(&late_group),
        })
    } else {
        None
    };

    // 3. Audible vs silent comparison across history
    let audible_stats = compute_audibility_comparison(&beats);

    // 4. Calm Practice vs Exam comparison
    let practice_group: Vec<&BeatResult> = beats_with_mode
        .iter()
        .filter(|(m, _)| *m == TrainingMode::Practice)
        .map(|(_, b)| b)
        .collect();
    let exam_group: Vec<&BeatResult> = beats_with_mode
        .iter()
        .filter(|(m, _)| m.is_exam())
        .map(|(_, b)| b)
        .collect();
    let practice_sessions = trend
        .iter()
        .filter(|s| s.training_mode == TrainingMode::Practice)
        .count();
    let exam_sessions = trend.iter().filter(|s| s.training_mode.is_exam()).count();
    let practice_vs_exam = if practice_group.len() >= 4 && exam_group.len() >= 4 {
        Some(PracticeVsExamComparison {
            practice: compute_group_stats(&practice_group),
            exam: compute_group_stats(&exam_group),
            practice_sessions,
            exam_sessions,
        })
    } else {
        None
    };

    // 5. Weak spot detection: worst subdivision (with >= 8 beats) + its weakest BPM range
    let mut weak_spot: Option<WeakSpotRecommendation> = None;
    let mut worst_sub: Option<(Subdivision, GroupTimingStats, Vec<&BeatResult>)> = None;

    for sub in Subdivision::all() {
        let group: Vec<&BeatResult> = beats.iter().filter(|b| b.subdivision == sub).collect();
        if group.len() < 8 {
            continue;
        }
        let stats = compute_group_stats(&group);
        let is_worse = match &worst_sub {
            None => true,
            Some((_, prev, _)) => stats.hit_rate < prev.hit_rate,
        };
        if is_worse {
            worst_sub = Some((sub, stats, group));
        }
    }

    if let Some((sub, stats, group)) = worst_sub {
        // Focus on the BPM band of missed/off-beat hits for this subdivision (fallback to all beats)
        let bad_bpms: Vec<u16> = group.iter().filter(|b| !b.is_hit).map(|b| b.bpm).collect();
        let src_bpms: Vec<u16> = if bad_bpms.len() >= 3 {
            bad_bpms
        } else {
            group.iter().map(|b| b.bpm).collect()
        };
        let lo = src_bpms.iter().copied().min().unwrap_or(80);
        let hi = src_bpms.iter().copied().max().unwrap_or(120);
        let sug_min = lo.saturating_sub(5).clamp(40, 240);
        let sug_max = (hi + 5).clamp(sug_min, 250);

        let dir_hint = match stats.mean_offset_ms {
            Some(m) if m < -3.0 => format!(", среднее {:.1} мс (спешишь)", m),
            Some(m) if m > 3.0 => format!(", среднее +{:.1} мс (оттягиваешь)", m),
            Some(m) => format!(", среднее {:+.1} мс", m),
            None => String::new(),
        };

        let summary = format!(
            "Слабее всего идут {} в районе {}–{} BPM: {:.0}% попаданий{}",
            sub.label(),
            sug_min,
            sug_max,
            stats.hit_rate,
            dir_hint
        );

        weak_spot = Some(WeakSpotRecommendation {
            subdivision: sub,
            min_bpm: sug_min,
            max_bpm: sug_max,
            hit_rate: stats.hit_rate,
            mean_offset_ms: stats.mean_offset_ms,
            sample_count: stats.total,
            summary,
        });
    }

    HistoryAnalytics {
        sessions_analyzed,
        total_beats,
        trend,
        by_beat_in_bar,
        bar_drift,
        audible_stats,
        weak_spot,
        practice_vs_exam,
        has_subdivision_data: beats.iter().any(|b| b.sub_index > 0),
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
