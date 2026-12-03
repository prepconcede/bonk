use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::models::{BlockPlan, ClickEvent, SessionConfig, SessionPlan, Subdivision};

pub fn generate_session_plan(config: &SessionConfig, seed: Option<u64>) -> SessionPlan {
    let mut rng = match seed {
        Some(s) => StdRng::seed_from_u64(s),
        None => StdRng::from_entropy(),
    };

    let min_bpm = config.min_bpm.min(config.max_bpm).clamp(30, 300);
    let max_bpm = config.min_bpm.max(config.max_bpm).clamp(30, 300);
    let subdivisions = if config.subdivisions.is_empty() {
        vec![Subdivision::Quarter]
    } else {
        config.subdivisions.clone()
    };
    let beats_per_bar = config.beats_per_bar.max(1);
    let active_click_beats: Vec<u8> = match &config.active_click_beats {
        Some(list) => list
            .iter()
            .copied()
            .filter(|&b| b < beats_per_bar)
            .collect(),
        None => (0..beats_per_bar).collect(),
    };
    let min_active = config.min_active_bars.max(1);
    let max_active = config.max_active_bars.max(min_active);
    let target_ms = (config.duration_sec.max(10) as f64) * 1000.0;

    let count_in_bars: u8 = 2;
    let mut blocks = Vec::new();
    let mut clicks = Vec::new();
    let mut current_ms = 0.0_f64;
    let mut active_ms = 0.0_f64;
    let mut prev_bpm: Option<u16> = None;
    let mut prev_sub: Option<Subdivision> = None;
    let mut block_index = 0usize;

    while active_ms < target_ms {
        let bpm = pick_bpm(&mut rng, min_bpm, max_bpm, prev_bpm);
        let subdivision = pick_subdivision(&mut rng, &subdivisions, prev_sub);
        let planned_active_bars = rng.gen_range(min_active..=max_active);

        let beat_ms = 60_000.0 / (bpm as f64);
        let block_start_ms = current_ms;

        // 2 bars count-in (not scored, excluded from session timer; all beats audible to lock onto BPM)
        for ci_bar in 1..=count_in_bars {
            for beat in 0..beats_per_bar {
                clicks.push(ClickEvent {
                    time_ms: current_ms,
                    active_elapsed_ms: active_ms,
                    block_index,
                    bar_index: ci_bar,
                    beat_in_bar: beat,
                    is_count_in: true,
                    is_accent: beat == 0,
                    is_audible: true,
                    is_scored_downbeat: false,
                    bpm,
                    subdivision,
                });
                current_ms += beat_ms;
            }
        }

        // Active bars: finish the bar that crosses target_ms cleanly
        let mut actual_active_bars = 0u8;
        for bar in 1..=planned_active_bars {
            for beat in 0..beats_per_bar {
                clicks.push(ClickEvent {
                    time_ms: current_ms,
                    active_elapsed_ms: active_ms,
                    block_index,
                    bar_index: bar,
                    beat_in_bar: beat,
                    is_count_in: false,
                    is_accent: beat == 0,
                    is_audible: active_click_beats.contains(&beat),
                    is_scored_downbeat: true,
                    bpm,
                    subdivision,
                });
                current_ms += beat_ms;
                active_ms += beat_ms;
            }
            actual_active_bars = bar;
            if active_ms >= target_ms {
                break;
            }
        }

        blocks.push(BlockPlan {
            block_index,
            bpm,
            subdivision,
            count_in_bars,
            active_bars: actual_active_bars,
            start_ms: block_start_ms,
            end_ms: current_ms,
        });

        prev_bpm = Some(bpm);
        prev_sub = Some(subdivision);
        block_index += 1;
    }

    SessionPlan {
        config: SessionConfig {
            min_bpm,
            max_bpm,
            subdivisions,
            beats_per_bar,
            active_click_beats: Some(active_click_beats),
            min_active_bars: min_active,
            max_active_bars: max_active,
            ..config.clone()
        },
        blocks,
        clicks,
        total_duration_ms: current_ms,
        active_duration_ms: active_ms,
    }
}

fn pick_bpm(rng: &mut StdRng, min_bpm: u16, max_bpm: u16, prev: Option<u16>) -> u16 {
    if min_bpm == max_bpm {
        return min_bpm;
    }
    for _ in 0..8 {
        let candidate = rng.gen_range(min_bpm..=max_bpm);
        if Some(candidate) != prev {
            return candidate;
        }
    }
    rng.gen_range(min_bpm..=max_bpm)
}

fn pick_subdivision(
    rng: &mut StdRng,
    pool: &[Subdivision],
    prev: Option<Subdivision>,
) -> Subdivision {
    if pool.len() == 1 {
        return pool[0];
    }
    for _ in 0..6 {
        let candidate = pool[rng.gen_range(0..pool.len())];
        if Some(candidate) != prev {
            return candidate;
        }
    }
    pool[rng.gen_range(0..pool.len())]
}
