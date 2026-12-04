pub mod analyzer;
pub mod gamification;
pub mod live;
pub mod metronome;
pub mod models;
pub mod scheduler;
pub mod transient;

pub use analyzer::{
    analyze_session, analyze_with_onsets, build_report, compute_history_analytics,
    compute_history_analytics_with_modes, extract_waveform_slice,
};
pub use gamification::{
    compute_gamification, DayActivity, ExamSessionSnapshot, ExamStreakInfo, GamificationSummary,
    Trophy, TrophyRarity,
};
pub use live::{
    score_live_beat, score_live_subdivisions, AdaptiveDecision, AdaptiveTempoController,
    RampController,
};
pub use metronome::{ClickLevel, ClickSynthesizer, LiveMetronome};
pub use models::*;
pub use scheduler::generate_session_plan;
pub use transient::{
    detect_onsets, estimate_calibration_latency, estimate_loopback_latency, DetectedOnset,
    LoopbackCalibrationError, LoopbackCalibrationEstimate, TransientDetectorConfig,
};

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn make_pick_attack_signal(sample_rate: u32, duration_sec: f64, hit_times_ms: &[f64]) -> Vec<f32> {
        let len = (duration_sec * sample_rate as f64) as usize;
        let mut buf = vec![0.0_f32; len];
        for &t_ms in hit_times_ms {
            let start = ((t_ms / 1000.0) * sample_rate as f64).round() as usize;
            // Simulate 8-string guitar DI: low 55 Hz fundamental + bright 2.5 kHz pick transient
            let decay_samples = (0.18 * sample_rate as f64) as usize;
            let fade_samples = (0.02 * sample_rate as f64) as usize;
            for i in 0..decay_samples {
                if start + i >= len {
                    break;
                }
                let t = (i as f32) / (sample_rate as f32);
                let fade = if i + fade_samples > decay_samples {
                    ((decay_samples - i) as f32) / (fade_samples as f32)
                } else {
                    1.0
                };
                let pick = (TAU * 2600.0 * t).sin() * (-t * 240.0).exp() * 0.7;
                let body = (TAU * 55.0 * t).sin() * (-t * 15.0).exp() * 0.5;
                buf[start + i] += (pick + body) * fade;
            }
        }
        buf
    }

    #[test]
    fn transient_detector_is_accurate_within_2ms() {
        let sr = 48_000;
        let expected = vec![500.0, 1100.0, 1700.0, 2300.0, 2900.0];
        let audio = make_pick_attack_signal(sr, 3.5, &expected);
        let onsets = detect_onsets(&audio, sr, TransientDetectorConfig::default());

        assert_eq!(onsets.len(), expected.len(), "expected 5 onsets, got {:?}", onsets);
        for (det, exp) in onsets.iter().zip(expected.iter()) {
            let err = (det.time_ms - exp).abs();
            assert!(err < 2.0, "onset error too large: {err} ms (det={}, exp={})", det.time_ms, exp);
        }
    }

    #[test]
    fn analyzer_scores_hits_and_offsets_correctly() {
        let config = SessionConfig {
            min_bpm: 100,
            max_bpm: 120,
            duration_sec: 30,
            subdivisions: vec![Subdivision::Eighth, Subdivision::Sixteenth],
            tolerance_ms: 10.0,
            beats_per_bar: 4,
            beat_unit: 4,
            active_click_beats: None,
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::Off,
            training_mode: TrainingMode::RandomBlocks,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Sine,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: false,
        };
        let plan = generate_session_plan(&config, Some(42));
        let scored: Vec<f64> = plan
            .clicks
            .iter()
            .filter(|c| c.is_scored_downbeat)
            .map(|c| c.time_ms)
            .collect();
        assert!(!scored.is_empty());

        // Shift alternating hits: -5ms (hit), +18ms (miss), +4ms (hit), -15ms (miss)
        let latency = 35.0;
        let pattern = [-5.0, 18.0, 4.0, -15.0];
        let simulated_onsets: Vec<f64> = scored
            .iter()
            .enumerate()
            .map(|(i, &t)| t + latency + pattern[i % pattern.len()])
            .collect();

        let report = analyze_with_onsets(&plan, &simulated_onsets, latency, None, "2026-12-03T00:00:00Z".into());
        assert_eq!(report.total_beats, scored.len());
        assert_eq!(report.missed_beats, 0);
        // Half of pattern entries (-5, +4) are within ±10ms
        let expected_hits = scored.iter().enumerate().filter(|(i, _)| pattern[i % 4].abs() <= 10.0).count();
        assert_eq!(report.hits, expected_hits);
    }

    #[test]
    fn calibration_recovers_median_latency() {
        let sr = 48_000;
        let clicks = vec![500.0, 1100.0, 1700.0, 2300.0, 2900.0, 3500.0, 4100.0, 4700.0];
        let true_latency = 42.0;
        let tapped: Vec<f64> = clicks.iter().map(|&c| c + true_latency).collect();
        let audio = make_pick_attack_signal(sr, 5.5, &tapped);

        let (est, matched) = estimate_calibration_latency(&audio, sr, &clicks).expect("calibration failed");
        assert!(matched >= 5);
        assert!((est - true_latency).abs() < 2.0, "estimated {est}, expected {true_latency}");
    }

    #[test]
    fn custom_click_beats_mutes_only_active_bars_and_keeps_scoring_beat_one() {
        let config = SessionConfig {
            min_bpm: 120,
            max_bpm: 120,
            duration_sec: 12,
            subdivisions: vec![Subdivision::Quarter],
            tolerance_ms: 10.0,
            beats_per_bar: 4,
            beat_unit: 4,
            active_click_beats: Some(vec![1, 3]), // only beats 2 & 4
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::Off,
            training_mode: TrainingMode::RandomBlocks,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Sine,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: false,
        };
        let plan = generate_session_plan(&config, Some(7));

        // Count-in should have 2 bars (8 beats in 4/4) per block, all audible, and excluded from active timer
        assert!(plan.blocks.iter().all(|b| b.count_in_bars == 2));
        let count_in: Vec<&ClickEvent> = plan.clicks.iter().filter(|c| c.is_count_in).collect();
        assert_eq!(count_in.len(), plan.blocks.len() * 8);
        assert!(count_in.iter().all(|c| c.is_audible));
        // Active timer excludes count-in bars so active_duration_ms >= requested duration_sec * 1000
        assert!(plan.active_duration_ms >= 12_000.0);
        assert!(plan.total_duration_ms > plan.active_duration_ms);
        // First block count-in stays at active_elapsed_ms == 0.0
        for c in plan.clicks.iter().filter(|c| c.block_index == 0 && c.is_count_in) {
            assert_eq!(c.active_elapsed_ms, 0.0);
        }

        // Active bars should only have beats 1 & 3 (0-based = 2nd & 4th beat) audible,
        // while ALL quarter-note beats (0..4) are scored even when muted!
        let active: Vec<&ClickEvent> = plan.clicks.iter().filter(|c| !c.is_count_in).collect();
        assert!(!active.is_empty());
        for c in &active {
            let expected_audible = c.beat_in_bar == 1 || c.beat_in_bar == 3;
            assert_eq!(c.is_audible, expected_audible);
            assert!(c.is_scored_downbeat);
        }
    }

    #[test]
    fn loud_spike_does_not_suppress_quiet_notes() {
        let sr = 48_000;
        let expected = vec![400.0, 1000.0, 1600.0, 2200.0, 2800.0];
        let mut audio = make_pick_attack_signal(sr, 3.6, &expected);
        // Make all notes quiet (palm-muted / soft pick ~0.08 amplitude)
        for s in &mut audio {
            *s *= 0.08;
        }
        // Inject one huge accidental spike at 3200 ms (~20x louder)
        let spike = make_pick_attack_signal(sr, 3.6, &[3200.0]);
        for (a, b) in audio.iter_mut().zip(spike.iter()) {
            *a += b * 1.5;
        }

        let onsets = detect_onsets(&audio, sr, TransientDetectorConfig::default());
        assert!(
            onsets.len() >= 6,
            "quiet notes were suppressed by loud spike: got {:?}",
            onsets
        );
        for &exp in &expected {
            let closest = onsets
                .iter()
                .map(|o| (o.time_ms - exp).abs())
                .fold(f64::INFINITY, f64::min);
            assert!(
                closest < 2.5,
                "missed quiet note at {exp} ms (closest err = {closest} ms)"
            );
        }
    }

    #[test]
    fn waveform_slice_places_peak_near_target() {
        let sr = 48_000;
        let audio = make_pick_attack_signal(sr, 2.0, &[1040.0]);
        // target at 1000ms with +40ms latency means the attack sits right at target_ms
        let slice = extract_waveform_slice(&audio, sr, 40.0, 1000.0, Some(1000.0), 10.0, 120.0, 120);
        assert_eq!(slice.peaks.len(), 120);
        let (max_idx, &max_val) = slice
            .peaks
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .unwrap();
        assert!(max_val > 0.9);
        // Center bin is around 60
        assert!(
            (max_idx as isize - 60).abs() <= 4,
            "expected peak near center bin 60, got {max_idx}"
        );
    }

    #[test]
    fn decay_ring_after_attack_is_not_detected_as_new_onset() {
        let sr = 48_000;
        // Real pick attack at 960 ms (-40 ms before a 1000 ms beat)
        let mut audio = make_pick_attack_signal(sr, 1.5, &[960.0]);
        // Small fret/string buzz artifact 35 ms later (at 995 ms, right near the beat)
        let buzz = make_pick_attack_signal(sr, 1.5, &[995.0]);
        for (a, b) in audio.iter_mut().zip(buzz.iter()) {
            *a += b * 0.06;
        }

        let onsets = detect_onsets(&audio, sr, TransientDetectorConfig::default());
        assert_eq!(
            onsets.len(),
            1,
            "string tail buzz at 995ms should be masked, got {:?}",
            onsets
        );
        assert!(
            (onsets[0].time_ms - 960.0).abs() < 2.0,
            "expected real attack at 960ms, got {} ms",
            onsets[0].time_ms
        );
    }

    #[test]
    fn gap_click_two_on_two_off_mutes_bars_3_4_and_keeps_scoring() {
        let config = SessionConfig {
            min_bpm: 120,
            max_bpm: 120,
            duration_sec: 16,
            subdivisions: vec![Subdivision::EighthTriplet],
            tolerance_ms: 10.0,
            beats_per_bar: 4,
            beat_unit: 4,
            active_click_beats: None,
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::TwoOnTwoOff,
            training_mode: TrainingMode::RandomBlocks,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Woodblock,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: false,
        };
        let plan = generate_session_plan(&config, Some(11));
        let active: Vec<&ClickEvent> = plan.clicks.iter().filter(|c| !c.is_count_in).collect();
        assert!(!active.is_empty());
        for c in &active {
            let expected_audible = c.bar_index <= 2;
            assert_eq!(c.is_audible, expected_audible, "bar {}", c.bar_index);
            assert!(c.is_scored_downbeat);
        }
    }

    #[test]
    fn pyramid_mode_steps_subdivisions_without_count_in() {
        let config = SessionConfig {
            min_bpm: 120,
            max_bpm: 120,
            duration_sec: 20,
            subdivisions: vec![
                Subdivision::Quarter,
                Subdivision::EighthTriplet,
                Subdivision::Sixteenth,
            ],
            tolerance_ms: 10.0,
            beats_per_bar: 4,
            beat_unit: 4,
            active_click_beats: None,
            min_active_bars: 4,
            max_active_bars: 8,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::Off,
            training_mode: TrainingMode::Pyramid,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Rimshot,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: false,
        };
        let plan = generate_session_plan(&config, Some(5));
        // Sequence: 1/4, 1/8T, 1/16, 1/8T, 1/4 -> 5 steps * 2 bars = 10 active bars in 1 block
        let block0_active: Vec<&ClickEvent> = plan
            .clicks
            .iter()
            .filter(|c| c.block_index == 0 && !c.is_count_in && c.beat_in_bar == 0)
            .collect();
        assert_eq!(block0_active.len(), 10);
        assert_eq!(block0_active[0].subdivision, Subdivision::Quarter);
        assert_eq!(block0_active[2].subdivision, Subdivision::EighthTriplet);
        assert_eq!(block0_active[4].subdivision, Subdivision::Sixteenth);
        assert_eq!(block0_active[6].subdivision, Subdivision::EighthTriplet);
        assert_eq!(block0_active[8].subdivision, Subdivision::Quarter);
    }

    #[test]
    fn all_click_timbres_produce_non_zero_bounded_audio() {
        let click = ClickEvent {
            time_ms: 0.0,
            active_elapsed_ms: 0.0,
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            is_count_in: false,
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: true,
            bpm: 120,
            subdivision: Subdivision::Quarter,
        };
        for timbre in [
            ClickTimbre::Sine,
            ClickTimbre::Woodblock,
            ClickTimbre::Rimshot,
            ClickTimbre::HiHat,
        ] {
            let mut synth = ClickSynthesizer::from_clicks_with_timbre(&[click.clone()], 100.0, 48_000, timbre);
            let mut peak = 0.0_f32;
            while !synth.is_finished() {
                let (s, _) = synth.next_sample();
                assert!(s.is_finite() && s.abs() <= 1.0, "timbre {timbre:?} out of bounds: {s}");
                peak = peak.max(s.abs());
            }
            assert!(peak > 0.1, "timbre {timbre:?} produced silence (peak={peak})");
        }
    }

    #[test]
    fn history_analytics_identifies_weak_spot_and_bar_drift() {
        let mut beats = Vec::new();
        // 1/4 at 100 BPM: solid hits on bars 1-2
        for i in 0..12 {
            beats.push(BeatResult {
                block_index: 0,
                bar_index: if i < 6 { 1 } else { 2 },
                beat_in_bar: (i % 4) as u8,
                sub_index: 0,
                bpm: 100,
                subdivision: Subdivision::Quarter,
                target_ms: i as f64 * 600.0,
                detected_ms: Some(i as f64 * 600.0 + 2.0),
                delta_ms: Some(2.0),
                is_hit: true,
                is_missed: false,
                is_audible: true,
            });
        }
        // 1/16 at 130 BPM on bars 5-6: rushing misses (-16 ms)
        for i in 0..12 {
            beats.push(BeatResult {
                block_index: 1,
                bar_index: if i < 6 { 5 } else { 6 },
                beat_in_bar: (i % 4) as u8,
                sub_index: 0,
                bpm: 130,
                subdivision: Subdivision::Sixteenth,
                target_ms: 10_000.0 + i as f64 * 460.0,
                detected_ms: Some(10_000.0 + i as f64 * 460.0 - 16.0),
                delta_ms: Some(-16.0),
                is_hit: false,
                is_missed: false,
                is_audible: false,
            });
        }

        let analytics = compute_history_analytics(vec![], &beats);
        assert_eq!(analytics.total_beats, 24);
        assert_eq!(analytics.by_beat_in_bar.len(), 4);
        assert!(analytics.audible_stats.is_some());

        let drift = analytics.bar_drift.expect("expected bar drift");
        assert!(drift.early_bars.hit_rate > 95.0);
        assert!(drift.late_bars.hit_rate < 5.0);

        let weak = analytics.weak_spot.expect("expected weak spot");
        assert_eq!(weak.subdivision, Subdivision::Sixteenth);
        assert!(weak.min_bpm <= 130 && weak.max_bpm >= 130);
    }

    #[test]
    fn live_metronome_applies_bpm_change_on_bar_boundary() {
        let sr = 48_000;
        let mut metro = LiveMetronome::new(
            sr,
            120,
            4,
            vec![0, 1, 2, 3],
            GapClickMode::Off,
            Subdivision::Quarter,
            ClickTimbre::Sine,
            1, // 1 bar count-in
        );

        let mut events = Vec::new();
        // Run for ~8 seconds to cover initial count-in + active bar 1 + transition count-in + active bar 2
        for _ in 0..(sr * 8) {
            let (_s, ev) = metro.next_sample();
            if let Some(c) = ev {
                // Request BPM change mid-bar on active bar 1, beat 1
                if !c.is_count_in && c.bar_index == 1 && c.beat_in_bar == 1 {
                    metro.set_pending_bpm(100);
                }
                events.push(c);
            }
        }

        // First 4 clicks are initial count-in at 120 BPM
        assert!(events.len() >= 14);
        for c in &events[0..4] {
            assert!(c.is_count_in);
            assert_eq!(c.bpm, 120);
        }
        // Active bar 1 (beats 0..4) must stay at 120 BPM even though 100 was requested on beat 1
        for c in &events[4..8] {
            assert!(!c.is_count_in);
            assert!(c.is_scored_downbeat);
            assert_eq!(c.bpm, 120);
        }
        // Next bar (events 8..12) switches to 100 BPM with 1 bar of unscored transition count-in
        for c in &events[8..12] {
            assert_eq!(c.bpm, 100);
            assert_eq!(c.block_index, 1);
            assert!(c.is_count_in);
            assert!(!c.is_scored_downbeat);
            assert!(c.is_audible);
        }
        // After the 1-bar transition, scoring resumes at 100 BPM
        assert_eq!(events[12].bpm, 100);
        assert!(!events[12].is_count_in);
        assert!(events[12].is_scored_downbeat);
    }

    #[test]
    fn score_live_beat_matches_attack_accurately() {
        let sr = 48_000;
        let latency = 30.0;
        let target_ms = 1000.0;
        // Player hits -6 ms early -> audio arrives at 1000 + 30 - 6 = 1024 ms
        let audio = make_pick_attack_signal(sr, 2.0, &[1024.0]);
        let click = ClickEvent {
            time_ms: target_ms,
            active_elapsed_ms: 1000.0,
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            is_count_in: false,
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: true,
            bpm: 100,
            subdivision: Subdivision::Eighth,
        };

        let res = score_live_beat(
            &audio,
            sr,
            &click,
            4,
            latency,
            10.0,
            TransientDetectorConfig::default(),
        );
        assert!(res.is_hit, "expected hit, got {:?}", res);
        let d = res.delta_ms.expect("expected delta");
        assert!((d - (-6.0)).abs() < 2.0, "expected ~-6ms, got {d}");
    }

    #[test]
    fn adaptive_tempo_controller_two_way_and_pause_protection() {
        let mut ctrl = AdaptiveTempoController::new(
            60,
            140,
            100,
            5,
            1,
            4,
            60.0,
            85.0,
            AdaptiveStrategy::SpeedTrainer,
        );

        let make_beat = |bpm: u16, is_hit: bool, is_missed: bool| BeatResult {
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            sub_index: 0,
            bpm,
            subdivision: Subdivision::Quarter,
            target_ms: 0.0,
            detected_ms: if is_missed { None } else { Some(0.0) },
            delta_ms: if is_missed { None } else if is_hit { Some(2.0) } else { Some(25.0) },
            is_hit,
            is_missed,
            is_audible: true,
        };

        // 1. All missed (player paused) -> Paused, BPM stays 100
        let mut dec = None;
        for _ in 0..4 {
            dec = ctrl.push_beat(make_beat(100, false, true));
        }
        assert_eq!(dec, Some(AdaptiveDecision::Paused { bpm: 100 }));
        assert_eq!(ctrl.current_bpm(), 100);

        // 2. Poor accuracy (1/4 = 25% < 60%) -> SlowDown 100 -> 95
        for i in 0..4 {
            dec = ctrl.push_beat(make_beat(100, i == 0, false));
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::SlowDown {
                from: 100,
                to: 95,
                hit_rate: 25.0
            })
        );
        assert_eq!(ctrl.current_bpm(), 95);

        // 3. Hysteresis (3/4 = 75%, between 60% and 85%) -> Hold at 95
        for i in 0..4 {
            dec = ctrl.push_beat(make_beat(95, i < 3, false));
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::Hold {
                bpm: 95,
                hit_rate: 75.0
            })
        );

        // 4. High accuracy (4/4 = 100% >= 85%) -> SpeedUp 95 -> 100
        for _ in 0..4 {
            dec = ctrl.push_beat(make_beat(95, true, false));
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::SpeedUp {
                from: 95,
                to: 100,
                hit_rate: 100.0
            })
        );
        assert_eq!(ctrl.current_bpm(), 100);
    }

    #[test]
    fn history_analytics_compares_practice_vs_exam() {
        let mut tagged = Vec::new();
        // Practice: 100% hit rate
        for i in 0..8 {
            tagged.push((
                TrainingMode::Practice,
                BeatResult {
                    block_index: 0,
                    bar_index: 1,
                    beat_in_bar: (i % 4) as u8,
                    sub_index: 0,
                    bpm: 90,
                    subdivision: Subdivision::Quarter,
                    target_ms: i as f64 * 600.0,
                    detected_ms: Some(i as f64 * 600.0 + 1.0),
                    delta_ms: Some(1.0),
                    is_hit: true,
                    is_missed: false,
                    is_audible: true,
                },
            ));
        }
        // Exam: 50% hit rate
        for i in 0..8 {
            tagged.push((
                TrainingMode::RandomBlocks,
                BeatResult {
                    block_index: 0,
                    bar_index: 1,
                    beat_in_bar: (i % 4) as u8,
                    sub_index: 0,
                    bpm: 110,
                    subdivision: Subdivision::Quarter,
                    target_ms: i as f64 * 545.0,
                    detected_ms: Some(i as f64 * 545.0 + if i % 2 == 0 { 2.0 } else { -18.0 }),
                    delta_ms: Some(if i % 2 == 0 { 2.0 } else { -18.0 }),
                    is_hit: i % 2 == 0,
                    is_missed: false,
                    is_audible: true,
                },
            ));
        }

        let trend = vec![
            SessionTrendPoint {
                session_id: 1,
                started_at: "2026-12-04T00:00:00Z".into(),
                training_mode: TrainingMode::Practice,
                hit_rate: 100.0,
                mean_offset_ms: Some(1.0),
                std_dev_ms: Some(0.0),
                total_beats: 8,
            },
            SessionTrendPoint {
                session_id: 2,
                started_at: "2026-12-04T01:00:00Z".into(),
                training_mode: TrainingMode::RandomBlocks,
                hit_rate: 50.0,
                mean_offset_ms: Some(-8.0),
                std_dev_ms: Some(10.0),
                total_beats: 8,
            },
        ];

        let analytics = compute_history_analytics_with_modes(trend, &tagged);
        let cmp = analytics.practice_vs_exam.expect("expected practice vs exam comparison");
        assert_eq!(cmp.practice_sessions, 1);
        assert_eq!(cmp.exam_sessions, 1);
        assert!(cmp.practice.hit_rate > 99.0);
        assert!((cmp.exam.hit_rate - 50.0).abs() < 0.1);
    }

    #[test]
    fn adaptive_controller_rebounds_up_when_slowing_down_worsens_accuracy() {
        let mut ctrl = AdaptiveTempoController::new(
            60,
            140,
            80,
            5,
            1,
            4,
            60.0,
            85.0,
            AdaptiveStrategy::SpeedTrainer,
        );
        let make_beat = |bpm: u16, is_hit: bool| BeatResult {
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            sub_index: 0,
            bpm,
            subdivision: Subdivision::Quarter,
            target_ms: 0.0,
            detected_ms: Some(0.0),
            delta_ms: Some(if is_hit { 2.0 } else { 25.0 }),
            is_hit,
            is_missed: false,
            is_audible: true,
        };

        // Window 1 at 80 BPM: 50% (2/4) -> slows down to 75 BPM
        let mut dec = None;
        for i in 0..4 {
            dec = ctrl.push_beat(make_beat(80, i < 2));
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::SlowDown {
                from: 80,
                to: 75,
                hit_rate: 50.0
            })
        );

        // Window 2 at 75 BPM: worse accuracy 25% (1/4) -> smart rebound up to 85 BPM!
        for i in 0..4 {
            dec = ctrl.push_beat(make_beat(75, i == 0));
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::ReboundUp {
                from: 75,
                to: 85,
                hit_rate: 25.0,
                prev_hit_rate: 50.0
            })
        );
        assert_eq!(ctrl.current_bpm(), 85);
    }

    #[test]
    fn ramp_controller_supports_up_and_down_and_clamps_at_target() {
        let mut up = RampController::new(90, 102, 5, 2);
        assert_eq!(up.on_bar_completed(), None);
        assert_eq!(up.on_bar_completed(), Some(95));
        assert_eq!(up.on_bar_completed(), None);
        assert_eq!(up.on_bar_completed(), Some(100));
        assert_eq!(up.on_bar_completed(), None);
        assert_eq!(up.on_bar_completed(), Some(102));
        assert!(up.is_at_target());
        assert_eq!(up.on_bar_completed(), None);

        let mut down = RampController::new(100, 92, 5, 1);
        assert_eq!(down.on_bar_completed(), Some(95));
        assert_eq!(down.on_bar_completed(), Some(92));
        assert!(down.is_at_target());
        assert_eq!(down.on_bar_completed(), None);
    }

    #[test]
    fn thirty_second_triplet_subdivision_math() {
        assert_eq!(Subdivision::from_label("1/32T"), Some(Subdivision::ThirtySecondTriplet));
        assert_eq!(Subdivision::ThirtySecondTriplet.notes_per_quarter(), 12.0);
        // At 120 BPM (500 ms quarter), 1/32T is 500 / 12 ≈ 41.67 ms
        let dur = Subdivision::ThirtySecondTriplet.note_duration_ms(120);
        assert!((dur - 41.6667).abs() < 0.01);
    }

    #[test]
    fn adaptive_sweet_spot_locks_comfortable_tempo_without_speeding_up() {
        let mut ctrl = AdaptiveTempoController::new(
            60,
            140,
            95,
            5,
            1,
            4,
            60.0,
            85.0,
            AdaptiveStrategy::SweetSpot,
        );
        let beat = BeatResult {
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            sub_index: 0,
            bpm: 95,
            subdivision: Subdivision::Quarter,
            target_ms: 0.0,
            detected_ms: Some(0.0),
            delta_ms: Some(1.0),
            is_hit: true,
            is_missed: false,
            is_audible: true,
        };
        let mut dec = None;
        for _ in 0..4 {
            dec = ctrl.push_beat(beat.clone());
        }
        assert_eq!(
            dec,
            Some(AdaptiveDecision::Hold {
                bpm: 95,
                hit_rate: 100.0
            })
        );
        assert_eq!(ctrl.current_bpm(), 95);
    }

    #[test]
    fn gamification_counts_only_exam_sessions_for_streaks_and_trophies() {
        let sessions = vec![
            // Practice session should be completely ignored for exam streak & trophies
            ExamSessionSnapshot {
                date_ymd: "2026-12-04".into(),
                training_mode: TrainingMode::Practice,
                min_bpm: 150,
                max_bpm: 150,
                tolerance_ms: 5.0,
                hit_rate: 100.0,
                total_beats: 64,
                hits: 64,
                silent_beats: 32,
                silent_hits: 32,
                fast_sub_beats: 32,
                fast_sub_hits: 32,
            },
            // 3 consecutive days of exam sessions (Dec 2, 3, 4)
            ExamSessionSnapshot {
                date_ymd: "2026-12-02".into(),
                training_mode: TrainingMode::RandomBlocks,
                min_bpm: 90,
                max_bpm: 120,
                tolerance_ms: 10.0,
                hit_rate: 55.0,
                total_beats: 32,
                hits: 18,
                silent_beats: 0,
                silent_hits: 0,
                fast_sub_beats: 0,
                fast_sub_hits: 0,
            },
            ExamSessionSnapshot {
                date_ymd: "2026-12-03".into(),
                training_mode: TrainingMode::Pyramid,
                min_bpm: 100,
                max_bpm: 100,
                tolerance_ms: 10.0,
                hit_rate: 88.0,
                total_beats: 40,
                hits: 35,
                silent_beats: 0,
                silent_hits: 0,
                fast_sub_beats: 0,
                fast_sub_hits: 0,
            },
            ExamSessionSnapshot {
                date_ymd: "2026-12-04".into(),
                training_mode: TrainingMode::RandomBlocks,
                min_bpm: 120,
                max_bpm: 150,
                tolerance_ms: 7.0,
                hit_rate: 92.0,
                total_beats: 50,
                hits: 46,
                silent_beats: 20,
                silent_hits: 18,
                fast_sub_beats: 20,
                fast_sub_hits: 16,
            },
        ];

        let summary = compute_gamification(&sessions, "2026-12-04");
        assert_eq!(summary.streak.current_streak_days, 3);
        assert_eq!(summary.streak.best_streak_days, 3);
        assert!(summary.streak.practiced_today);
        assert_eq!(summary.streak.exam_sessions_count, 3);
        assert_eq!(summary.streak.last_14_days.len(), 14);

        let is_unlocked = |id: &str| {
            summary
                .trophies
                .iter()
                .find(|t| t.id == id)
                .map(|t| t.unlocked)
                .unwrap_or(false)
        };
        assert!(is_unlocked("first_exam"));
        assert!(is_unlocked("first_bonk"));
        assert!(is_unlocked("no_bonk"));
        assert!(is_unlocked("pocket_doge"));
        assert!(is_unlocked("pyramid_pharaoh"));
        assert!(is_unlocked("metronome_zen"));
        assert!(is_unlocked("streak_3"));
        assert!(is_unlocked("sniper_shiba"));
        assert!(is_unlocked("shred_doge"));
        assert!(is_unlocked("swole_doge"));
        assert!(!is_unlocked("streak_7"));
        assert!(!is_unlocked("veteran_1000"));
    }

    #[test]
    fn seven_eight_time_signature_halves_beat_interval_and_counts_7_beats_per_bar() {
        let config = SessionConfig {
            min_bpm: 120,
            max_bpm: 120,
            duration_sec: 10,
            subdivisions: vec![Subdivision::Eighth],
            tolerance_ms: 10.0,
            beats_per_bar: 7,
            beat_unit: 8,
            active_click_beats: None,
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::Off,
            training_mode: TrainingMode::RandomBlocks,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Sine,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: false,
        };
        let plan = generate_session_plan(&config, Some(99));
        // At 120 BPM with beat_unit=8, each 8th-note beat is 250 ms
        assert!(plan.clicks.len() >= 14);
        let dt = plan.clicks[1].time_ms - plan.clicks[0].time_ms;
        assert!((dt - 250.0).abs() < 0.01, "expected 250ms per 1/8 beat, got {dt}");
        // Count-in has 2 bars * 7 beats = 14 clicks
        let ci_count = plan.clicks.iter().filter(|c| c.block_index == 0 && c.is_count_in).count();
        assert_eq!(ci_count, 14);
    }

    #[test]
    fn click_synthesizer_emits_audible_subdivision_clicks_including_count_in() {
        let sr = 48_000;
        let click = ClickEvent {
            time_ms: 0.0,
            active_elapsed_ms: 0.0,
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            is_count_in: true,
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: false,
            bpm: 120, // 500 ms per quarter; 1/16 = 125 ms -> sub clicks at 125, 250, 375 ms
            subdivision: Subdivision::Sixteenth,
        };
        let mut synth = ClickSynthesizer::from_clicks_with_options(
            &[click],
            500.0,
            sr,
            ClickTimbre::Sine,
            4,
            true,
        );
        let mut main_events = 0usize;
        let mut samples = Vec::new();
        while !synth.is_finished() {
            let (s, ev) = synth.next_sample();
            assert!(s.is_finite() && s.abs() <= 1.0);
            if ev.is_some() {
                main_events += 1;
            }
            samples.push(s);
        }
        // Only the main beat emits an event_index; subdivision clicks stay silent to the tick stream
        assert_eq!(main_events, 1);

        // Verify audio energy exists right at 125 ms, 250 ms, 375 ms (the 3 intermediate 1/16 clicks)
        for sub_ms in [125.0, 250.0, 375.0] {
            let idx = ((sub_ms / 1000.0) * (sr as f64)).round() as usize;
            let peak = samples[idx..(idx + 120).min(samples.len())]
                .iter()
                .fold(0.0_f32, |acc, &x| acc.max(x.abs()));
            assert!(
                peak > 0.08 && peak < 0.5,
                "expected quieter subdivision click at {sub_ms} ms, got peak={peak}"
            );
        }
    }

    #[test]
    fn live_metronome_produces_subdivision_clicks_without_extra_events() {
        let sr = 48_000;
        let mut metro = LiveMetronome::new(
            sr,
            120,
            4,
            vec![0, 1, 2, 3],
            GapClickMode::Off,
            Subdivision::Eighth,
            ClickTimbre::Woodblock,
            1,
        )
        .with_click_subdivisions(true);

        let mut samples = Vec::with_capacity(sr as usize);
        let mut beat_events = 0usize;
        // 1 second at 120 BPM = 2 beats (at 40 ms and 540 ms) + 2 intermediate 1/8 clicks (290 ms, 790 ms)
        for _ in 0..sr {
            let (s, ev) = metro.next_sample();
            if ev.is_some() {
                beat_events += 1;
            }
            samples.push(s);
        }
        assert_eq!(beat_events, 2);
        // Check intermediate 1/8 click at ~290 ms (during count-in!)
        let idx = ((290.0 / 1000.0) * (sr as f64)).round() as usize;
        let peak = samples[idx..(idx + 200).min(samples.len())]
            .iter()
            .fold(0.0_f32, |acc, &x| acc.max(x.abs()));
        assert!(peak > 0.05, "expected audible count-in subdivision click at 290ms, got peak={peak}");
    }

    #[test]
    fn analyzer_scores_all_sixteenth_subdivisions_one_to_one() {
        let config = SessionConfig {
            min_bpm: 120,
            max_bpm: 120,
            duration_sec: 4,
            subdivisions: vec![Subdivision::Sixteenth],
            tolerance_ms: 10.0,
            beats_per_bar: 4,
            beat_unit: 4,
            active_click_beats: None,
            min_active_bars: 2,
            max_active_bars: 2,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
            gap_click: GapClickMode::Off,
            training_mode: TrainingMode::RandomBlocks,
            pyramid_bars_per_step: 2,
            click_timbre: ClickTimbre::Sine,
            start_bpm: None,
            adaptive_step_bpm: 5,
            adaptive_eval_bars: 2,
            adaptive_down_threshold: 60.0,
            adaptive_up_threshold: 85.0,
            show_live_feedback: true,
            ramp_end_bpm: None,
            ramp_step_bpm: 5,
            ramp_every_bars: 4,
            adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
            click_subdivisions: false,
            score_subdivisions: true,
        };
        let plan = generate_session_plan(&config, Some(12));
        let scored_downbeats: Vec<&ClickEvent> = plan
            .clicks
            .iter()
            .filter(|c| c.is_scored_downbeat)
            .collect();
        assert!(!scored_downbeats.is_empty());

        // Simulate perfect downstrokes (sub 0, 2: +1ms) and slightly rushing upstrokes (sub 1, 3: -6ms)
        let latency = 20.0;
        let sub_ms = 125.0; // 120 BPM 1/16
        let mut onsets = Vec::new();
        for c in &scored_downbeats {
            for s in 0..4u8 {
                let err = if s % 2 == 0 { 1.0 } else { -6.0 };
                onsets.push(c.time_ms + (s as f64) * sub_ms + latency + err);
            }
        }

        let report = analyze_with_onsets(&plan, &onsets, latency, None, "2026-12-04T00:00:00Z".into());
        assert_eq!(report.total_beats, scored_downbeats.len() * 4);
        assert_eq!(report.missed_beats, 0);
        assert_eq!(report.hits, report.total_beats);
        assert!(report.beats.iter().any(|b| b.sub_index == 3));
    }

    #[test]
    fn score_live_subdivisions_evaluates_all_notes_in_beat() {
        let sr = 48_000;
        let latency = 25.0;
        let target_ms = 800.0;
        // 100 BPM -> quarter = 600 ms, 1/8T = 200 ms -> 3 notes at 800, 1000, 1200 ms
        let expected_audio = vec![800.0 + latency + 2.0, 1000.0 + latency - 4.0, 1200.0 + latency + 15.0];
        let audio = make_pick_attack_signal(sr, 2.0, &expected_audio);
        let click = ClickEvent {
            time_ms: target_ms,
            active_elapsed_ms: 800.0,
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            is_count_in: false,
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: true,
            bpm: 100,
            subdivision: Subdivision::EighthTriplet,
        };
        let cfg = TransientDetectorConfig {
            min_ioi_ms: 20.0,
            decay_mask_scale: 0.16,
            ..TransientDetectorConfig::default()
        };
        let res = score_live_subdivisions(&audio, sr, &click, 4, latency, 10.0, cfg);
        assert_eq!(res.len(), 3);
        assert_eq!(res[0].sub_index, 0);
        assert!(res[0].is_hit);
        assert_eq!(res[1].sub_index, 1);
        assert!(res[1].is_hit);
        assert_eq!(res[2].sub_index, 2);
        assert!(!res[2].is_hit && !res[2].is_missed);
    }

    #[test]
    fn metronome_loopback_has_submillisecond_jitter() {
        let sr = 48_000;
        let beat_ms = 1000.0; // 60 BPM
        let count = 16usize;
        let clicks: Vec<ClickEvent> = (0..count)
            .map(|i| ClickEvent {
                time_ms: 500.0 + (i as f64) * beat_ms,
                active_elapsed_ms: (i as f64) * beat_ms,
                block_index: 0,
                bar_index: (i / 4 + 1) as u8,
                beat_in_bar: (i % 4) as u8,
                is_count_in: false,
                is_accent: i % 4 == 0,
                is_audible: true,
                is_scored_downbeat: true,
                bpm: 60,
                subdivision: Subdivision::Quarter,
            })
            .collect();
        let total_ms = 500.0 + (count as f64) * beat_ms + 300.0;

        for timbre in [
            ClickTimbre::Sine,
            ClickTimbre::Woodblock,
            ClickTimbre::Rimshot,
            ClickTimbre::HiHat,
        ] {
            let mut synth = ClickSynthesizer::from_clicks_with_timbre(&clicks, total_ms, sr, timbre);
            let mut buf = Vec::with_capacity(((total_ms / 1000.0) * sr as f64) as usize + 512);
            while !synth.is_finished() {
                let (s, _) = synth.next_sample();
                buf.push(s);
            }
            let onsets = detect_onsets(&buf, sr, TransientDetectorConfig::default());
            assert_eq!(
                onsets.len(),
                count,
                "timbre {timbre:?}: expected {count} onsets, got {}",
                onsets.len()
            );
            let deltas: Vec<f64> = onsets
                .iter()
                .zip(clicks.iter())
                .map(|(o, c)| o.time_ms - c.time_ms)
                .collect();
            let mean = deltas.iter().sum::<f64>() / (deltas.len() as f64);
            let std = (deltas.iter().map(|d| (d - mean).powi(2)).sum::<f64>() / (deltas.len() as f64)).sqrt();
            let max_spread = deltas
                .iter()
                .map(|d| (d - mean).abs())
                .fold(0.0_f64, f64::max);
            assert!(
                std < 0.35,
                "timbre {timbre:?}: std dev too high ({std:.3} ms), deltas={deltas:?}"
            );
            assert!(
                max_spread < 1.0,
                "timbre {timbre:?}: max spread too high ({max_spread:.3} ms), deltas={deltas:?}"
            );
        }
    }

    #[test]
    fn live_and_final_agree_on_7_8_beat_unit_search_radius() {
        let sr = 48_000;
        let latency = 20.0;
        // 7/8 at 180 BPM: beat_ms = (60000/180)*0.5 = 166.67 ms, search_radius = 0.45 * 166.67 = 75.0 ms
        // An attack at +87 ms is outside 75 ms -> BOTH live and final must mark it as missed.
        let target_ms = 1000.0;
        let audio = make_pick_attack_signal(sr, 2.0, &[target_ms + latency + 87.0]);
        let click = ClickEvent {
            time_ms: target_ms,
            active_elapsed_ms: 1000.0,
            block_index: 0,
            bar_index: 1,
            beat_in_bar: 0,
            is_count_in: false,
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: true,
            bpm: 180,
            subdivision: Subdivision::Quarter,
        };
        let live_res = score_live_beat(
            &audio,
            sr,
            &click,
            8,
            latency,
            10.0,
            TransientDetectorConfig::default(),
        );
        assert!(live_res.is_missed, "expected live miss in 7/8 at +87ms, got {:?}", live_res);

        let plan = SessionPlan {
            config: SessionConfig {
                min_bpm: 180,
                max_bpm: 180,
                duration_sec: 10,
                subdivisions: vec![Subdivision::Quarter],
                tolerance_ms: 10.0,
                beats_per_bar: 7,
                beat_unit: 8,
                active_click_beats: Some(vec![0, 1, 2, 3, 4, 5, 6]),
                min_active_bars: 1,
                max_active_bars: 1,
                noise_floor_db: -48.0,
                detector_sensitivity: 1.8,
                gap_click: GapClickMode::Off,
                training_mode: TrainingMode::RandomBlocks,
                pyramid_bars_per_step: 2,
                click_timbre: ClickTimbre::Sine,
                start_bpm: None,
                adaptive_step_bpm: 5,
                adaptive_eval_bars: 2,
                adaptive_down_threshold: 60.0,
                adaptive_up_threshold: 85.0,
                show_live_feedback: true,
                ramp_end_bpm: None,
                ramp_step_bpm: 5,
                ramp_every_bars: 4,
                adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
                click_subdivisions: false,
                score_subdivisions: false,
            },
            blocks: vec![],
            clicks: vec![click],
            total_duration_ms: 1500.0,
            active_duration_ms: 1500.0,
        };
        let report = analyze_session(&plan, &audio, sr, latency, None, "2026-12-04T00:00:00Z".into());
        assert_eq!(report.total_beats, 1);
        assert_eq!(report.missed_beats, 1);
    }

    #[test]
    fn adaptive_min_ioi_detects_fast_subdivisions() {
        let sr = 48_000;
        let latency = 15.0;
        // 260 BPM 1/32T -> 19.23 ms between notes (below legacy fixed 20 ms min_ioi_ms)
        let bpm = 260u16;
        let sub_ms = Subdivision::ThirtySecondTriplet.note_duration_ms(bpm);
        let beat_ms = 60_000.0 / (bpm as f64);
        let mut clicks = Vec::new();
        let mut onset_times = Vec::new();
        for b in 0..4u8 {
            let t = 500.0 + (b as f64) * beat_ms;
            clicks.push(ClickEvent {
                time_ms: t,
                active_elapsed_ms: (b as f64) * beat_ms,
                block_index: 0,
                bar_index: 1,
                beat_in_bar: b,
                is_count_in: false,
                is_accent: b == 0,
                is_audible: true,
                is_scored_downbeat: true,
                bpm,
                subdivision: Subdivision::ThirtySecondTriplet,
            });
            for s in 0..12u8 {
                onset_times.push(t + (s as f64) * sub_ms + latency);
            }
        }
        let audio = make_pick_attack_signal(sr, 2.5, &onset_times);
        let plan = SessionPlan {
            config: SessionConfig {
                min_bpm: bpm,
                max_bpm: bpm,
                duration_sec: 10,
                subdivisions: vec![Subdivision::ThirtySecondTriplet],
                tolerance_ms: 10.0,
                beats_per_bar: 4,
                beat_unit: 4,
                active_click_beats: Some(vec![0, 1, 2, 3]),
                min_active_bars: 1,
                max_active_bars: 1,
                noise_floor_db: -48.0,
                detector_sensitivity: 1.8,
                gap_click: GapClickMode::Off,
                training_mode: TrainingMode::RandomBlocks,
                pyramid_bars_per_step: 2,
                click_timbre: ClickTimbre::Sine,
                start_bpm: None,
                adaptive_step_bpm: 5,
                adaptive_eval_bars: 2,
                adaptive_down_threshold: 60.0,
                adaptive_up_threshold: 85.0,
                show_live_feedback: true,
                ramp_end_bpm: None,
                ramp_step_bpm: 5,
                ramp_every_bars: 4,
                adaptive_strategy: AdaptiveStrategy::SpeedTrainer,
                click_subdivisions: false,
                score_subdivisions: true,
            },
            blocks: vec![],
            clicks,
            total_duration_ms: 2000.0,
            active_duration_ms: 2000.0,
        };
        let report = analyze_session(&plan, &audio, sr, latency, None, "2026-12-04T00:00:00Z".into());
        assert_eq!(report.total_beats, 48);
        assert!(
            report.hits >= 44,
            "expected almost all 48 fast 1/32T attacks detected, got {}/{}",
            report.hits,
            report.total_beats
        );
    }

    #[test]
    fn loopback_calibration_measures_exact_hardware_delay() {
        let sr = 48_000;
        let true_rtl = 27.4;
        let pulses: Vec<f64> = (0..8).map(|i| 450.0 + (i as f64) * 380.0).collect();
        let arrived: Vec<f64> = pulses.iter().map(|&t| t + true_rtl).collect();
        let audio = make_pick_attack_signal(sr, 4.0, &arrived);

        let est = estimate_loopback_latency(&audio, sr, &pulses).expect("expected valid loopback");
        assert_eq!(est.matched_pulses, 8);
        assert!(
            (est.latency_ms - true_rtl).abs() < 1.0,
            "expected ~{true_rtl} ms, got {:.2} ms",
            est.latency_ms
        );
        assert!(est.jitter_ms < 0.5, "jitter too high: {:.2} ms", est.jitter_ms);
        assert!(est.snr_db > 15.0, "expected high SNR, got {:.1} dB", est.snr_db);
    }

    #[test]
    fn loopback_calibration_rejects_silence_and_unstable_taps() {
        let sr = 48_000;
        let pulses: Vec<f64> = (0..8).map(|i| 450.0 + (i as f64) * 380.0).collect();

        // 1. Pure silence -> NoLoopbackDetected
        let silence = vec![0.0_f32; sr as usize * 4];
        let err = estimate_loopback_latency(&silence, sr, &pulses).unwrap_err();
        assert!(matches!(err, LoopbackCalibrationError::NoLoopbackDetected { .. }));

        // 2. Wildly inconsistent offsets (like random noise or sloppy manual tapping) -> UnstableResponse
        let jittered: Vec<f64> = pulses
            .iter()
            .enumerate()
            .map(|(i, &t)| t + 20.0 + if i % 2 == 0 { -18.0 } else { 22.0 })
            .collect();
        let noisy_audio = make_pick_attack_signal(sr, 4.0, &jittered);
        let err2 = estimate_loopback_latency(&noisy_audio, sr, &pulses).unwrap_err();
        assert!(matches!(err2, LoopbackCalibrationError::UnstableResponse { .. }));
    }
}
