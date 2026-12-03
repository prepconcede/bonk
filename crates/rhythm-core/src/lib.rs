pub mod analyzer;
pub mod metronome;
pub mod models;
pub mod scheduler;
pub mod transient;

pub use analyzer::{analyze_session, analyze_with_onsets, build_report, extract_waveform_slice};
pub use metronome::ClickSynthesizer;
pub use models::*;
pub use scheduler::generate_session_plan;
pub use transient::{detect_onsets, estimate_calibration_latency, DetectedOnset, TransientDetectorConfig};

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
            active_click_beats: None,
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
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
            active_click_beats: Some(vec![1, 3]), // only beats 2 & 4
            min_active_bars: 4,
            max_active_bars: 4,
            noise_floor_db: -48.0,
            detector_sensitivity: 1.8,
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
}
