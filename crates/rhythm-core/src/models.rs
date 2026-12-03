use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Subdivision {
    #[serde(rename = "1/4")]
    Quarter,
    #[serde(rename = "1/8")]
    Eighth,
    #[serde(rename = "1/16")]
    Sixteenth,
    #[serde(rename = "1/32")]
    ThirtySecond,
}

impl Subdivision {
    pub fn all() -> [Subdivision; 4] {
        [
            Subdivision::Quarter,
            Subdivision::Eighth,
            Subdivision::Sixteenth,
            Subdivision::ThirtySecond,
        ]
    }

    pub fn label(self) -> &'static str {
        match self {
            Subdivision::Quarter => "1/4",
            Subdivision::Eighth => "1/8",
            Subdivision::Sixteenth => "1/16",
            Subdivision::ThirtySecond => "1/32",
        }
    }

    pub fn notes_per_quarter(self) -> f64 {
        match self {
            Subdivision::Quarter => 1.0,
            Subdivision::Eighth => 2.0,
            Subdivision::Sixteenth => 4.0,
            Subdivision::ThirtySecond => 8.0,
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
            "1/16" => Some(Subdivision::Sixteenth),
            "1/32" => Some(Subdivision::ThirtySecond),
            _ => None,
        }
    }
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
}

fn default_beats_per_bar() -> u8 {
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
    pub bpm: u16,
    pub subdivision: Subdivision,
    pub target_ms: f64,
    pub detected_ms: Option<f64>,
    pub delta_ms: Option<f64>,
    pub is_hit: bool,
    pub is_missed: bool,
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
    pub hit_rate: f64,
    pub mean_offset_ms: Option<f64>,
    pub std_dev_ms: Option<f64>,
    pub total_beats: usize,
    pub hits: usize,
    pub missed_beats: usize,
    pub by_subdivision: Vec<SubdivisionStats>,
    pub by_bpm_bucket: Vec<BpmBucketStats>,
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
