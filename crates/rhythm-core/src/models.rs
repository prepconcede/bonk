use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Subdivision {
    #[serde(rename = "1/4")]
    Quarter,
    #[serde(rename = "1/8")]
    Eighth,
    #[serde(rename = "1/8T")]
    EighthTriplet,
    #[serde(rename = "1/16")]
    Sixteenth,
    #[serde(rename = "1/16T")]
    SixteenthTriplet,
    #[serde(rename = "1/32")]
    ThirtySecond,
    #[serde(rename = "1/32T")]
    ThirtySecondTriplet,
}

impl Subdivision {
    pub fn all() -> [Subdivision; 7] {
        [
            Subdivision::Quarter,
            Subdivision::Eighth,
            Subdivision::EighthTriplet,
            Subdivision::Sixteenth,
            Subdivision::SixteenthTriplet,
            Subdivision::ThirtySecond,
            Subdivision::ThirtySecondTriplet,
        ]
    }

    pub fn label(self) -> &'static str {
        match self {
            Subdivision::Quarter => "1/4",
            Subdivision::Eighth => "1/8",
            Subdivision::EighthTriplet => "1/8T",
            Subdivision::Sixteenth => "1/16",
            Subdivision::SixteenthTriplet => "1/16T",
            Subdivision::ThirtySecond => "1/32",
            Subdivision::ThirtySecondTriplet => "1/32T",
        }
    }

    pub fn notes_per_quarter(self) -> f64 {
        match self {
            Subdivision::Quarter => 1.0,
            Subdivision::Eighth => 2.0,
            Subdivision::EighthTriplet => 3.0,
            Subdivision::Sixteenth => 4.0,
            Subdivision::SixteenthTriplet => 6.0,
            Subdivision::ThirtySecond => 8.0,
            Subdivision::ThirtySecondTriplet => 12.0,
        }
    }

    pub fn note_duration_ms(self, bpm: u16) -> f64 {
        let quarter_ms = 60_000.0 / (bpm.max(1) as f64);
        quarter_ms / self.notes_per_quarter()
    }

    pub fn from_label(s: &str) -> Option<Self> {
        match s {
            "1/4" => Some(Subdivision::Quarter),
            "1/8" => Some(Subdivision::Eighth),
            "1/8T" => Some(Subdivision::EighthTriplet),
            "1/16" => Some(Subdivision::Sixteenth),
            "1/16T" => Some(Subdivision::SixteenthTriplet),
            "1/32" => Some(Subdivision::ThirtySecond),
            "1/32T" => Some(Subdivision::ThirtySecondTriplet),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GapClickMode {
    #[default]
    Off,
    TwoOnTwoOff,
    ThreeOnOneOff,
    Random,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrainingMode {
    #[default]
    RandomBlocks,
    Pyramid,
    Practice,
    Adaptive,
    TempoRamp,
}

impl TrainingMode {
    pub fn as_db_str(self) -> &'static str {
        match self {
            TrainingMode::RandomBlocks => "randomBlocks",
            TrainingMode::Pyramid => "pyramid",
            TrainingMode::Practice => "practice",
            TrainingMode::Adaptive => "adaptive",
            TrainingMode::TempoRamp => "tempoRamp",
        }
    }

    pub fn from_db_str(s: &str) -> Self {
        match s {
            "pyramid" => TrainingMode::Pyramid,
            "practice" => TrainingMode::Practice,
            "adaptive" => TrainingMode::Adaptive,
            "tempoRamp" => TrainingMode::TempoRamp,
            _ => TrainingMode::RandomBlocks,
        }
    }

    pub fn is_continuous_live(self) -> bool {
        matches!(
            self,
            TrainingMode::Practice | TrainingMode::Adaptive | TrainingMode::TempoRamp
        )
    }

    pub fn is_exam(self) -> bool {
        matches!(self, TrainingMode::RandomBlocks | TrainingMode::Pyramid)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AdaptiveStrategy {
    #[default]
    SpeedTrainer,
    SweetSpot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClickTimbre {
    #[default]
    Sine,
    Woodblock,
    Rimshot,
    HiHat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionConfig {
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub duration_sec: u32,
    pub subdivisions: Vec<Subdivision>,
    pub tolerance_ms: f64,
    #[serde(default = "default_beats_per_bar")]
    pub beats_per_bar: u8,
    /// Time signature denominator: 4 (quarter-note beat) or 8 (eighth-note beat, e.g. 7/8)
    #[serde(default = "default_beat_unit")]
    pub beat_unit: u8,
    /// 0-based beat indices that play audibly during active bars (None = all beats; Some([]) = silent)
    #[serde(default)]
    pub active_click_beats: Option<Vec<u8>>,
    #[serde(default = "default_min_active_bars")]
    pub min_active_bars: u8,
    #[serde(default = "default_max_active_bars")]
    pub max_active_bars: u8,
    /// Noise gate floor in dB for transient detector (default -48.0 dB)
    #[serde(default = "default_noise_floor_db")]
    pub noise_floor_db: f32,
    /// Adaptive threshold multiplier for spectral flux peak picking (default 1.8; lower = more sensitive)
    #[serde(default = "default_detector_sensitivity")]
    pub detector_sensitivity: f32,
    #[serde(default)]
    pub gap_click: GapClickMode,
    #[serde(default)]
    pub training_mode: TrainingMode,
    /// Number of bars per subdivision step in Pyramid mode (default 2)
    #[serde(default = "default_pyramid_bars_per_step")]
    pub pyramid_bars_per_step: u8,
    #[serde(default)]
    pub click_timbre: ClickTimbre,
    /// Starting BPM for Practice / Adaptive modes (defaults to min_bpm if None)
    #[serde(default)]
    pub start_bpm: Option<u16>,
    /// BPM adjustment step in Adaptive mode (default 5)
    #[serde(default = "default_adaptive_step_bpm")]
    pub adaptive_step_bpm: u16,
    /// Number of bars per evaluation window in Adaptive mode (default 2)
    #[serde(default = "default_adaptive_eval_bars")]
    pub adaptive_eval_bars: u8,
    /// Hit-rate (%) below which Adaptive mode slows down (default 60.0)
    #[serde(default = "default_adaptive_down_threshold")]
    pub adaptive_down_threshold: f64,
    /// Hit-rate (%) at or above which Adaptive mode speeds up (default 85.0)
    #[serde(default = "default_adaptive_up_threshold")]
    pub adaptive_up_threshold: f64,
    /// Show real-time timing deviation meter during the session (default true)
    #[serde(default = "default_true")]
    pub show_live_feedback: bool,
    /// Target end BPM for TempoRamp mode (may be higher for ramp-up or lower for ramp-down)
    #[serde(default)]
    pub ramp_end_bpm: Option<u16>,
    /// BPM step size for TempoRamp mode (default 5)
    #[serde(default = "default_adaptive_step_bpm")]
    pub ramp_step_bpm: u16,
    /// Bars per step in TempoRamp mode (default 4)
    #[serde(default = "default_ramp_every_bars")]
    pub ramp_every_bars: u8,
    /// Strategy for Adaptive mode: SpeedTrainer (push higher) or SweetSpot (find & lock best tempo)
    #[serde(default)]
    pub adaptive_strategy: AdaptiveStrategy,
    /// Play quieter subdivision clicks (1/8, 1/16, 1/32, triplets) between quarter beats
    #[serde(default)]
    pub click_subdivisions: bool,
    /// Evaluate timing accuracy on every subdivision note (not just quarter/main beats)
    #[serde(default)]
    pub score_subdivisions: bool,
}

fn default_ramp_every_bars() -> u8 {
    4
}

fn default_beats_per_bar() -> u8 {
    4
}
fn default_beat_unit() -> u8 {
    4
}
fn default_min_active_bars() -> u8 {
    4
}
fn default_max_active_bars() -> u8 {
    8
}
fn default_noise_floor_db() -> f32 {
    -48.0
}
fn default_detector_sensitivity() -> f32 {
    1.8
}
fn default_pyramid_bars_per_step() -> u8 {
    2
}
fn default_adaptive_step_bpm() -> u16 {
    5
}
fn default_adaptive_eval_bars() -> u8 {
    2
}
fn default_adaptive_down_threshold() -> f64 {
    60.0
}
fn default_adaptive_up_threshold() -> f64 {
    85.0
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockPlan {
    pub block_index: usize,
    pub bpm: u16,
    pub subdivision: Subdivision,
    pub count_in_bars: u8,
    pub active_bars: u8,
    pub start_ms: f64,
    pub end_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClickEvent {
    pub time_ms: f64,
    /// Cumulative active (non-count-in) session time at this click, used for the live timer
    #[serde(default)]
    pub active_elapsed_ms: f64,
    pub block_index: usize,
    /// 1..=count_in_bars during count-in, 1..=active_bars during active bars
    pub bar_index: u8,
    /// 0..beats_per_bar
    pub beat_in_bar: u8,
    pub is_count_in: bool,
    pub is_accent: bool,
    pub is_audible: bool,
    pub is_scored_downbeat: bool,
    pub bpm: u16,
    pub subdivision: Subdivision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPlan {
    pub config: SessionConfig,
    pub blocks: Vec<BlockPlan>,
    pub clicks: Vec<ClickEvent>,
    pub total_duration_ms: f64,
    #[serde(default)]
    pub active_duration_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeatResult {
    pub block_index: usize,
    pub bar_index: u8,
    pub beat_in_bar: u8,
    /// 0 = main beat (downbeat/quarter), 1..N-1 = intermediate subdivision within the beat
    #[serde(default)]
    pub sub_index: u8,
    pub bpm: u16,
    pub subdivision: Subdivision,
    pub target_ms: f64,
    pub detected_ms: Option<f64>,
    pub delta_ms: Option<f64>,
    pub is_hit: bool,
    pub is_missed: bool,
    #[serde(default = "default_true")]
    pub is_audible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupTimingStats {
    pub total: usize,
    pub hits: usize,
    pub missed: usize,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudibilityComparison {
    pub audible: GroupTimingStats,
    pub silent: GroupTimingStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubdivisionStats {
    pub subdivision: Subdivision,
    pub total: usize,
    pub hits: usize,
    pub missed: usize,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BpmBucketStats {
    pub label: String,
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub total: usize,
    pub hits: usize,
    pub missed: usize,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionReport {
    pub id: Option<i64>,
    pub started_at: String,
    pub duration_sec: f64,
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub tolerance_ms: f64,
    #[serde(default)]
    pub training_mode: TrainingMode,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
    pub total_beats: usize,
    pub hits: usize,
    pub missed_beats: usize,
    pub by_subdivision: Vec<SubdivisionStats>,
    pub by_bpm_bucket: Vec<BpmBucketStats>,
    #[serde(default)]
    pub audible_stats: Option<AudibilityComparison>,
    pub beats: Vec<BeatResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaveformSlice {
    pub start_ms: f64,
    pub end_ms: f64,
    pub target_ms: f64,
    pub detected_ms: Option<f64>,
    pub tolerance_ms: f64,
    /// Normalized peak amplitudes [0..1] across evenly spaced bins in [start_ms, end_ms]
    pub peaks: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTrendPoint {
    pub session_id: i64,
    pub started_at: String,
    #[serde(default)]
    pub training_mode: TrainingMode,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
    pub total_beats: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeatPositionStats {
    /// 0-based beat index in bar (0 = beat 1)
    pub beat_in_bar: u8,
    pub stats: GroupTimingStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BarDriftStats {
    pub early_bars: GroupTimingStats,
    pub late_bars: GroupTimingStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeakSpotRecommendation {
    pub subdivision: Subdivision,
    pub min_bpm: u16,
    pub max_bpm: u16,
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub sample_count: usize,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeVsExamComparison {
    pub practice: GroupTimingStats,
    pub exam: GroupTimingStats,
    pub practice_sessions: usize,
    pub exam_sessions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAnalytics {
    pub sessions_analyzed: usize,
    pub total_beats: usize,
    pub trend: Vec<SessionTrendPoint>,
    pub by_beat_in_bar: Vec<BeatPositionStats>,
    pub bar_drift: Option<BarDriftStats>,
    pub audible_stats: Option<AudibilityComparison>,
    pub weak_spot: Option<WeakSpotRecommendation>,
    #[serde(default)]
    pub practice_vs_exam: Option<PracticeVsExamComparison>,
    #[serde(default)]
    pub has_subdivision_data: bool,
}
