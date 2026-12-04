use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::models::TrainingMode;

/// Minimal per-session aggregate needed to compute exam streaks & trophies deterministically.
#[derive(Debug, Clone)]
pub struct ExamSessionSnapshot {
    /// Local or UTC calendar date `YYYY-MM-DD`
    pub date_ymd: String,
    pub training_mode: TrainingMode,
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub tolerance_ms: f64,
    pub hit_rate: f64,
    pub total_beats: usize,
    pub hits: usize,
    pub silent_beats: usize,
    pub silent_hits: usize,
    pub fast_sub_beats: usize, // 1/32 or 1/32T beats
    pub fast_sub_hits: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrophyRarity {
    Common,
    Rare,
    Epic,
    Legendary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trophy {
    pub id: String,
    pub title: String,
    pub meme_tag: String,
    pub description: String,
    pub rarity: TrophyRarity,
    pub unlocked: bool,
    /// 0.0..=1.0
    pub progress: f64,
    pub progress_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayActivity {
    pub date_ymd: String,
    pub exam_count: usize,
    pub is_today: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExamStreakInfo {
    pub current_streak_days: usize,
    pub best_streak_days: usize,
    pub practiced_today: bool,
    pub exam_sessions_count: usize,
    pub exam_total_hits: usize,
    pub last_14_days: Vec<DayActivity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GamificationSummary {
    pub streak: ExamStreakInfo,
    pub trophies: Vec<Trophy>,
    pub unlocked_count: usize,
    pub total_count: usize,
}

const MIN_EXAM_BEATS: usize = 16;

/// Converts `YYYY-MM-DD` to days since Unix epoch (Howard Hinnant's civil-from-days algorithm).
fn parse_ymd_to_days(ymd: &str) -> Option<i64> {
    let mut parts = ymd.get(0..10)?.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let y_adj = y - if m <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = y_adj - era * 400;
    let m_adj = m + if m > 2 { -3 } else { 9 };
    let doy = (153 * m_adj + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

fn days_to_ymd(z: i64) -> String {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let y_final = y + if m <= 2 { 1 } else { 0 };
    format!("{:04}-{:02}-{:02}", y_final, m, d)
}

/// Computes Exam-only streaks and 12 Shiba/Doge meme trophies from session history.
pub fn compute_gamification(
    sessions: &[ExamSessionSnapshot],
    today_ymd: &str,
) -> GamificationSummary {
    // Only genuine Exam sessions (RandomBlocks / Pyramid) with >= 16 beats count
    let exams: Vec<&ExamSessionSnapshot> = sessions
        .iter()
        .filter(|s| s.training_mode.is_exam() && s.total_beats >= MIN_EXAM_BEATS)
        .collect();

    let today_day = parse_ymd_to_days(today_ymd).unwrap_or(0);

    // Count exam sessions per calendar day
    let mut day_counts = std::collections::HashMap::<i64, usize>::new();
    let mut unique_days_set = HashSet::<i64>::new();
    for s in &exams {
        if let Some(d) = parse_ymd_to_days(&s.date_ymd) {
            *day_counts.entry(d).or_insert(0) += 1;
            unique_days_set.insert(d);
        }
    }

    let practiced_today = unique_days_set.contains(&today_day);

    // Current streak: count backwards from today (or yesterday if not yet practiced today)
    let mut current_streak_days = 0usize;
    let mut cursor = if practiced_today {
        today_day
    } else {
        today_day - 1
    };
    while unique_days_set.contains(&cursor) {
        current_streak_days += 1;
        cursor -= 1;
    }

    // Best streak across all history
    let mut sorted_days: Vec<i64> = unique_days_set.iter().copied().collect();
    sorted_days.sort_unstable();
    let mut best_streak_days = 0usize;
    let mut run = 0usize;
    let mut prev_day: Option<i64> = None;
    for d in sorted_days {
        if prev_day.map(|p| d == p + 1).unwrap_or(false) {
            run += 1;
        } else {
            run = 1;
        }
        if run > best_streak_days {
            best_streak_days = run;
        }
        prev_day = Some(d);
    }

    // Last 14 days calendar (oldest -> today)
    let mut last_14_days = Vec::with_capacity(14);
    for offset in (0..14).rev() {
        let d = today_day - offset;
        last_14_days.push(DayActivity {
            date_ymd: days_to_ymd(d),
            exam_count: *day_counts.get(&d).unwrap_or(&0),
            is_today: offset == 0,
        });
    }

    let exam_sessions_count = exams.len();
    let exam_total_hits: usize = exams.iter().map(|s| s.hits).sum();

    // Evaluate 12 Doge / Cheems / Shiba trophies
    let has_first_exam = exam_sessions_count >= 1;
    let has_bonk = exams.iter().any(|s| s.hit_rate < 65.0);
    let has_no_bonk = exams.iter().any(|s| s.hit_rate >= 65.0);

    let best_pocket_rate = exams
        .iter()
        .filter(|s| s.tolerance_ms <= 10.0)
        .map(|s| s.hit_rate)
        .fold(0.0_f64, f64::max);
    let has_pocket_doge = best_pocket_rate >= 85.0;

    let best_swole_rate = exams
        .iter()
        .filter(|s| s.tolerance_ms <= 10.0 && s.max_bpm >= 140)
        .map(|s| s.hit_rate)
        .fold(0.0_f64, f64::max);
    let has_swole_doge = best_swole_rate >= 90.0;

    let best_sniper_rate = exams
        .iter()
        .filter(|s| s.tolerance_ms <= 7.0)
        .map(|s| s.hit_rate)
        .fold(0.0_f64, f64::max);
    let has_sniper = best_sniper_rate >= 80.0;

    let best_silent_rate = exams
        .iter()
        .filter(|s| s.silent_beats >= 16)
        .map(|s| (s.silent_hits as f64) * 100.0 / (s.silent_beats as f64))
        .fold(0.0_f64, f64::max);
    let has_zen = best_silent_rate >= 80.0;

    let best_pyramid_rate = exams
        .iter()
        .filter(|s| s.training_mode == TrainingMode::Pyramid)
        .map(|s| s.hit_rate)
        .fold(0.0_f64, f64::max);
    let has_pyramid = best_pyramid_rate >= 80.0;

    let best_shred_rate = exams
        .iter()
        .filter(|s| s.fast_sub_beats >= 16)
        .map(|s| (s.fast_sub_hits as f64) * 100.0 / (s.fast_sub_beats as f64))
        .fold(0.0_f64, f64::max);
    let has_shred = best_shred_rate >= 75.0;

    let streak_best_or_curr = best_streak_days.max(current_streak_days);

    let trophies = vec![
        Trophy {
            id: "first_exam".into(),
            title: "Первая смена".into(),
            meme_tag: "Rookie Doge".into(),
            description: "Пройди свой первый экзамен (минимум 16 долей).".into(),
            rarity: TrophyRarity::Common,
            unlocked: has_first_exam,
            progress: if has_first_exam { 1.0 } else { 0.0 },
            progress_text: format!("{}/1 экзамен", exam_sessions_count.min(1)),
        },
        Trophy {
            id: "first_bonk".into(),
            title: "BONK! Получил битой".into(),
            meme_tag: "Bonked Cheems".into(),
            description: "Слови первый BONK на экзамене (<65% попаданий). Боевое крещение!".into(),
            rarity: TrophyRarity::Common,
            unlocked: has_bonk,
            progress: if has_bonk { 1.0 } else { 0.0 },
            progress_text: if has_bonk {
                "Посвящён!".into()
            } else {
                "Пока без шишек".into()
            },
        },
        Trophy {
            id: "no_bonk".into(),
            title: "Хороший мальчик".into(),
            meme_tag: "Good Boy Doge".into(),
            description: "Сдай экзамен без биты (≥65% попаданий).".into(),
            rarity: TrophyRarity::Common,
            unlocked: has_no_bonk,
            progress: if has_no_bonk { 1.0 } else { 0.0 },
            progress_text: if has_no_bonk {
                "Сдано!".into()
            } else {
                "Нужно ≥65%".into()
            },
        },
        Trophy {
            id: "pocket_doge".into(),
            title: "Much Groove, Very Pocket".into(),
            meme_tag: "Classic Doge".into(),
            description: "Набери ≥85% попаданий на экзамене с допуском ≤ ±10 мс.".into(),
            rarity: TrophyRarity::Rare,
            unlocked: has_pocket_doge,
            progress: (best_pocket_rate / 85.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 85%", best_pocket_rate),
        },
        Trophy {
            id: "pyramid_pharaoh".into(),
            title: "Фараон Пирамиды".into(),
            meme_tag: "Pharaoh Shiba".into(),
            description: "Пройди экзамен в режиме Пирамида с точностью ≥80%.".into(),
            rarity: TrophyRarity::Rare,
            unlocked: has_pyramid,
            progress: (best_pyramid_rate / 80.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 80%", best_pyramid_rate),
        },
        Trophy {
            id: "metronome_zen".into(),
            title: "Внутренний дзен".into(),
            meme_tag: "Zen Doge".into(),
            description: "Попади ≥80% по тихим долям (Gap-Click или выключенные доли, от 16 долей).".into(),
            rarity: TrophyRarity::Rare,
            unlocked: has_zen,
            progress: (best_silent_rate / 80.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 80%", best_silent_rate),
        },
        Trophy {
            id: "streak_3".into(),
            title: "3 дня без прогулов".into(),
            meme_tag: "Fire Doge".into(),
            description: "Сдавай хотя бы один экзамен 3 дня подряд.".into(),
            rarity: TrophyRarity::Rare,
            unlocked: streak_best_or_curr >= 3,
            progress: (streak_best_or_curr as f64 / 3.0).clamp(0.0, 1.0),
            progress_text: format!("{} / 3 дн.", streak_best_or_curr.min(3)),
        },
        Trophy {
            id: "sniper_shiba".into(),
            title: "Лазерный пёс".into(),
            meme_tag: "Laser Eyes Doge".into(),
            description: "Сдай экзамен с жёстким допуском ≤ ±7 мс и точностью ≥80%.".into(),
            rarity: TrophyRarity::Epic,
            unlocked: has_sniper,
            progress: (best_sniper_rate / 80.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 80%", best_sniper_rate),
        },
        Trophy {
            id: "shred_doge".into(),
            title: "Шред-сиба 1/32".into(),
            meme_tag: "Speed Doge".into(),
            description: "Выбей ≥75% на 1/32 или 1/32T в экзамене (от 16 долей за сессию).".into(),
            rarity: TrophyRarity::Epic,
            unlocked: has_shred,
            progress: (best_shred_rate / 75.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 75%", best_shred_rate),
        },
        Trophy {
            id: "streak_7".into(),
            title: "Неделя ритм-полиции".into(),
            meme_tag: "Officer Shiba".into(),
            description: "Стрик экзаменов 7 дней подряд — железная дисциплина!".into(),
            rarity: TrophyRarity::Epic,
            unlocked: streak_best_or_curr >= 7,
            progress: (streak_best_or_curr as f64 / 7.0).clamp(0.0, 1.0),
            progress_text: format!("{} / 7 дн.", streak_best_or_curr.min(7)),
        },
        Trophy {
            id: "swole_doge".into(),
            title: "Swole Doge 140+".into(),
            meme_tag: "Swole Doge".into(),
            description: "Набери ≥90% на экзамене с темпом ≥140 BPM и допуском ≤ ±10 мс.".into(),
            rarity: TrophyRarity::Legendary,
            unlocked: has_swole_doge,
            progress: (best_swole_rate / 90.0).clamp(0.0, 1.0),
            progress_text: format!("Лучший: {:.0}% / 90%", best_swole_rate),
        },
        Trophy {
            id: "veteran_1000".into(),
            title: "Король кармана".into(),
            meme_tag: "King Doge".into(),
            description: "Накопи 1000 точных попаданий суммарно во всех экзаменах.".into(),
            rarity: TrophyRarity::Legendary,
            unlocked: exam_total_hits >= 1000,
            progress: (exam_total_hits as f64 / 1000.0).clamp(0.0, 1.0),
            progress_text: format!("{} / 1000", exam_total_hits.min(1000)),
        },
    ];

    let unlocked_count = trophies.iter().filter(|t| t.unlocked).count();
    let total_count = trophies.len();

    GamificationSummary {
        streak: ExamStreakInfo {
            current_streak_days,
            best_streak_days,
            practiced_today,
            exam_sessions_count,
            exam_total_hits,
            last_14_days,
        },
        trophies,
        unlocked_count,
        total_count,
    }
}
