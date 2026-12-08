use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, Device, Sample, SampleFormat, Stream, StreamConfig};
use rhythm_core::{
    analyze_session, estimate_calibration_latency, estimate_loopback_latency, score_live_beat,
    score_live_subdivisions, AdaptiveDecision, AdaptiveTempoController, BlockPlan, ClickEvent,
    ClickSynthesizer, ClickTimbre, GapClickMode, LiveMetronome, LoopbackCalibrationError,
    RampController, SessionConfig, SessionPlan, SessionReport, Subdivision, TrainingMode,
    TransientDetectorConfig,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::db::Database;
use crate::logger;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamEndpointDiag {
    pub device_name: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub sample_format: String,
    pub requested_buffer_frames: Option<u32>,
    pub fallback_to_default: bool,
    pub first_chunk_frames: usize,
    pub steady_chunk_frames: usize,
    pub min_chunk_frames: usize,
    pub max_chunk_frames: usize,
    pub steady_buffer_ms: f64,
    pub callbacks_observed: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStreamDiagnostics {
    pub host_name: String,
    pub context: String,
    pub recorded_at: String,
    pub input: StreamEndpointDiag,
    pub output: StreamEndpointDiag,
    pub stream_offset_ms: f64,
    pub cpal_playback_delta_ms: Option<f64>,
    pub input_capture_lag_ms: Option<f64>,
    pub applied_latency_ms: f64,
    pub effective_latency_ms: f64,
}

#[derive(Debug, Clone)]
struct StreamSyncState {
    device_name: String,
    sample_rate: u32,
    channels: u16,
    sample_format: String,
    requested_buffer_frames: Option<u32>,
    fallback_to_default: bool,
    callbacks_seen: u32,
    frames_seen: u64,
    first_chunk_frames: usize,
    steady_chunk_frames: usize,
    min_chunk_frames: usize,
    max_chunk_frames: usize,
    /// Shared monotonic epoch for wall-clock stream alignment (used on Windows WASAPI).
    epoch: Instant,
    /// Estimated wall-clock time (ms relative to `epoch`) corresponding to frame 0 of this stream.
    origin_wall_ms: Option<f64>,
    /// Estimated cpal::StreamInstant corresponding to frame 0 of this stream (used on non-Windows).
    origin_instant: Option<cpal::StreamInstant>,
    /// Diagnostic: for input, `callback - capture` (ms); for output, `playback - callback` (ms).
    ts_delta_ms: Option<f64>,
}

impl StreamSyncState {
    fn new(
        device_name: String,
        sample_rate: u32,
        channels: u16,
        sample_format: SampleFormat,
        requested_buffer_frames: Option<u32>,
        fallback_to_default: bool,
        epoch: Instant,
    ) -> Self {
        Self {
            device_name,
            sample_rate,
            channels,
            sample_format: format!("{sample_format:?}"),
            requested_buffer_frames,
            fallback_to_default,
            callbacks_seen: 0,
            frames_seen: 0,
            first_chunk_frames: 0,
            steady_chunk_frames: 0,
            min_chunk_frames: usize::MAX,
            max_chunk_frames: 0,
            epoch,
            origin_wall_ms: None,
            origin_instant: None,
            ts_delta_ms: None,
        }
    }

    fn record_input(&mut self, chunk_frames: usize, ts: cpal::InputStreamTimestamp) {
        if chunk_frames == 0 {
            return;
        }
        let now_ms = self.epoch.elapsed().as_secs_f64() * 1000.0;
        let frames_before = self.frames_seen;
        self.callbacks_seen = self.callbacks_seen.saturating_add(1);
        self.frames_seen = self.frames_seen.saturating_add(chunk_frames as u64);

        if self.callbacks_seen == 1 {
            self.first_chunk_frames = chunk_frames;
        }
        self.steady_chunk_frames = chunk_frames;
        if chunk_frames < self.min_chunk_frames {
            self.min_chunk_frames = chunk_frames;
        }
        if chunk_frames > self.max_chunk_frames {
            self.max_chunk_frames = chunk_frames;
        }

        if self.sample_rate > 0 {
            // Track cpal capture timestamp for diagnostics (and primary sync on macOS/CoreAudio).
            if self.callbacks_seen <= 3 {
                let offset_dur =
                    Duration::from_secs_f64((frames_before as f64) / (self.sample_rate as f64));
                let lag = signed_duration_ms(ts.capture, ts.callback);
                if let Some(lag_ms) = lag {
                    if lag_ms.abs() <= 500.0 {
                        self.ts_delta_ms = Some(lag_ms);
                    }
                }
                if let Some(origin) = ts.capture.sub(offset_dur) {
                    let capture_sane = lag.map(|m| m.abs() <= 500.0).unwrap_or(false);
                    if capture_sane {
                        self.origin_instant = Some(origin);
                    } else if self.origin_instant.is_none() {
                        if let Some(cb_origin) = ts.callback.sub(offset_dur) {
                            self.origin_instant = Some(cb_origin);
                        }
                    }
                }
            }

            // On Windows WASAPI, `IAudioCaptureClient::GetBuffer` QPC timestamps can jump by
            // ±1 engine period (10ms / 10.67ms) between runs depending on driver clock phase,
            // and callback #1 arrives at an arbitrary phase before callback #2.
            // Anchor frame 0 to the monotonic wall clock (QPC via Instant::now()) across
            // settled callbacks #2..#5, taking the minimum to reject one-sided OS scheduler jitter.
            if (2..=5).contains(&self.callbacks_seen) {
                let frames_after_ms = (self.frames_seen as f64) * 1000.0 / (self.sample_rate as f64);
                let origin_ms = now_ms - frames_after_ms;
                self.origin_wall_ms = Some(match self.origin_wall_ms {
                    Some(prev) => prev.min(origin_ms),
                    None => origin_ms,
                });
            }
        }
    }

    fn record_output(&mut self, chunk_frames: usize, ts: cpal::OutputStreamTimestamp) {
        if chunk_frames == 0 {
            return;
        }
        let now_ms = self.epoch.elapsed().as_secs_f64() * 1000.0;
        let frames_before = self.frames_seen;
        self.callbacks_seen = self.callbacks_seen.saturating_add(1);
        self.frames_seen = self.frames_seen.saturating_add(chunk_frames as u64);

        if self.callbacks_seen == 1 {
            self.first_chunk_frames = chunk_frames;
            self.ts_delta_ms = signed_duration_ms(ts.callback, ts.playback);
        }
        self.steady_chunk_frames = chunk_frames;
        if chunk_frames < self.min_chunk_frames {
            self.min_chunk_frames = chunk_frames;
        }
        if chunk_frames > self.max_chunk_frames {
            self.max_chunk_frames = chunk_frames;
        }

        if self.sample_rate > 0 {
            #[cfg(target_os = "windows")]
            {
                if self.callbacks_seen == 1 {
                    self.origin_instant = Some(ts.callback);
                } else if self.callbacks_seen <= 3 {
                    let elapsed_since_first_pull =
                        frames_before.saturating_sub(self.first_chunk_frames as u64);
                    let offset_dur = Duration::from_secs_f64(
                        (elapsed_since_first_pull as f64) / (self.sample_rate as f64),
                    );
                    if let Some(origin) = ts.callback.sub(offset_dur) {
                        self.origin_instant = Some(origin);
                    }
                }

                // On Windows WASAPI, callback #1 pre-fills the full render buffer (e.g. 1056/1126 fr),
                // and callbacks #2..#5 fire on the steady WASAPI engine ticks as each chunk is pulled.
                // Anchor output origin to the monotonic wall clock across callbacks #2..#5, taking
                // the minimum to reject one-sided OS scheduler wake-up jitter.
                if (2..=5).contains(&self.callbacks_seen) {
                    let elapsed_since_first_pull =
                        frames_before.saturating_sub(self.first_chunk_frames as u64);
                    let elapsed_ms =
                        (elapsed_since_first_pull as f64) * 1000.0 / (self.sample_rate as f64);
                    let origin_ms = now_ms - elapsed_ms;
                    self.origin_wall_ms = Some(match self.origin_wall_ms {
                        Some(prev) => prev.min(origin_ms),
                        None => origin_ms,
                    });
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = now_ms;
                if self.callbacks_seen == 1 {
                    let offset_dur =
                        Duration::from_secs_f64((frames_before as f64) / (self.sample_rate as f64));
                    self.origin_instant = ts.playback.sub(offset_dur).or(Some(ts.callback));
                }
            }
        }
    }

    fn to_diag(&self) -> StreamEndpointDiag {
        let min_f = if self.min_chunk_frames == usize::MAX {
            0
        } else {
            self.min_chunk_frames
        };
        let steady_ms = if self.sample_rate > 0 {
            (self.steady_chunk_frames as f64) * 1000.0 / (self.sample_rate as f64)
        } else {
            0.0
        };
        StreamEndpointDiag {
            device_name: self.device_name.clone(),
            sample_rate: self.sample_rate,
            channels: self.channels,
            sample_format: self.sample_format.clone(),
            requested_buffer_frames: self.requested_buffer_frames,
            fallback_to_default: self.fallback_to_default,
            first_chunk_frames: self.first_chunk_frames,
            steady_chunk_frames: self.steady_chunk_frames,
            min_chunk_frames: min_f,
            max_chunk_frames: self.max_chunk_frames,
            steady_buffer_ms: (steady_ms * 100.0).round() / 100.0,
            callbacks_observed: self.callbacks_seen,
        }
    }
}

fn signed_duration_ms(from: cpal::StreamInstant, to: cpal::StreamInstant) -> Option<f64> {
    if let Some(d) = to.duration_since(&from) {
        Some(d.as_secs_f64() * 1000.0)
    } else if let Some(d) = from.duration_since(&to) {
        Some(-(d.as_secs_f64() * 1000.0))
    } else {
        None
    }
}

/// Computes `out_origin_0 - in_origin_0` in milliseconds: how much earlier `samples[0]`
/// was captured relative to when `synth[0]` starts playing.
fn compute_stream_start_offset_ms(
    in_sync: &Arc<Mutex<Option<StreamSyncState>>>,
    out_sync: &Arc<Mutex<Option<StreamSyncState>>>,
) -> Option<f64> {
    let i_guard = in_sync.lock().ok()?;
    let o_guard = out_sync.lock().ok()?;
    let i = i_guard.as_ref()?;
    let o = o_guard.as_ref()?;

    #[cfg(target_os = "windows")]
    {
        if let (Some(i_wall), Some(o_wall)) = (i.origin_wall_ms, o.origin_wall_ms) {
            let ms = o_wall - i_wall;
            if ms.abs() <= 500.0 {
                return Some(ms);
            }
        }
    }

    let (Some(i_orig), Some(o_orig)) = (i.origin_instant, o.origin_instant) else {
        return None;
    };
    if let Some(ms) = signed_duration_ms(i_orig, o_orig) {
        if ms.abs() <= 500.0 {
            return Some(ms);
        }
    }
    Some(0.0)
}

fn compute_cpal_stream_offset_ms(i: &StreamSyncState, o: &StreamSyncState) -> Option<f64> {
    let (Some(i_orig), Some(o_orig)) = (i.origin_instant, o.origin_instant) else {
        return None;
    };
    signed_duration_ms(i_orig, o_orig).filter(|ms| ms.abs() <= 500.0)
}

fn build_and_store_diagnostics(
    context: &str,
    in_sync: &Arc<Mutex<Option<StreamSyncState>>>,
    out_sync: &Arc<Mutex<Option<StreamSyncState>>>,
    stream_offset_ms: f64,
    applied_latency_ms: f64,
    effective_latency_ms: f64,
    last_diag: &Arc<Mutex<Option<AudioStreamDiagnostics>>>,
) {
    let i_state = match in_sync.lock().ok().and_then(|g| g.clone()) {
        Some(s) => s,
        None => return,
    };
    let o_state = match out_sync.lock().ok().and_then(|g| g.clone()) {
        Some(s) => s,
        None => return,
    };
    let host_name = format!("{:?}", cpal::default_host().id());
    let diag = AudioStreamDiagnostics {
        host_name: host_name.clone(),
        context: context.to_string(),
        recorded_at: chrono::Utc::now().to_rfc3339(),
        input: i_state.to_diag(),
        output: o_state.to_diag(),
        stream_offset_ms: (stream_offset_ms * 100.0).round() / 100.0,
        cpal_playback_delta_ms: o_state.ts_delta_ms.map(|v| (v * 100.0).round() / 100.0),
        input_capture_lag_ms: i_state.ts_delta_ms.map(|v| (v * 100.0).round() / 100.0),
        applied_latency_ms: (applied_latency_ms * 10.0).round() / 10.0,
        effective_latency_ms: (effective_latency_ms * 100.0).round() / 100.0,
    };

    let cpal_off = compute_cpal_stream_offset_ms(&i_state, &o_state)
        .map(|v| (v * 100.0).round() / 100.0);
    logger::log_info(&format!(
        "audio_diag[{context}] host={host_name} | IN: '{}' {}Hz {}ch {} req={:?} first={} steady={} ({:.2}ms) min={} max={} lag={:?}ms | OUT: '{}' {}Hz {}ch {} req={:?} first={} steady={} ({:.2}ms) min={} max={} cpal_pb_delta={:?}ms | stream_offset={:.2}ms cpal_offset={:?}ms applied={:.1}ms effective={:.2}ms",
        diag.input.device_name,
        diag.input.sample_rate,
        diag.input.channels,
        diag.input.sample_format,
        diag.input.requested_buffer_frames,
        diag.input.first_chunk_frames,
        diag.input.steady_chunk_frames,
        diag.input.steady_buffer_ms,
        diag.input.min_chunk_frames,
        diag.input.max_chunk_frames,
        diag.input_capture_lag_ms,
        diag.output.device_name,
        diag.output.sample_rate,
        diag.output.channels,
        diag.output.sample_format,
        diag.output.requested_buffer_frames,
        diag.output.first_chunk_frames,
        diag.output.steady_chunk_frames,
        diag.output.steady_buffer_ms,
        diag.output.min_chunk_frames,
        diag.output.max_chunk_frames,
        diag.cpal_playback_delta_ms,
        diag.stream_offset_ms,
        cpal_off,
        diag.applied_latency_ms,
        diag.effective_latency_ms,
    ));

    if let Ok(mut slot) = last_diag.lock() {
        *slot = Some(diag);
    }
}

pub struct LastSessionAudio {
    pub session_id: Option<i64>,
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub plan: SessionPlan,
    pub latency_offset_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDeviceInfo {
    pub name: String,
    pub channels: u16,
    pub sample_rate: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputDeviceInfo {
    pub name: String,
    pub sample_rate: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevicesInfo {
    pub inputs: Vec<InputDeviceInfo>,
    pub outputs: Vec<OutputDeviceInfo>,
    pub default_input: Option<String>,
    pub default_output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTickPayload {
    pub block_index: usize,
    pub total_blocks: usize,
    pub bar_index: u8,
    pub active_bars: u8,
    pub beat_in_bar: u8,
    pub beats_per_bar: u8,
    pub is_count_in: bool,
    pub is_audible: bool,
    pub bpm: u16,
    pub pending_bpm: Option<u16>,
    pub subdivision: Subdivision,
    pub next_subdivision: Option<Subdivision>,
    pub elapsed_ms: f64,
    pub total_ms: f64,
    pub training_mode: TrainingMode,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSubHit {
    pub sub_index: u8,
    pub delta_ms: Option<f64>,
    pub is_hit: bool,
    pub is_missed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFeedbackPayload {
    pub block_index: usize,
    pub bar_index: u8,
    pub beat_in_bar: u8,
    pub delta_ms: Option<f64>,
    pub is_hit: bool,
    pub is_missed: bool,
    pub bpm: u16,
    pub tolerance_ms: f64,
    pub rolling_hit_rate: f64,
    pub rolling_mean_offset_ms: Option<f64>,
    pub rolling_count: usize,
    pub adaptive_status: Option<String>,
    pub pending_bpm: Option<u16>,
    pub sub_hits: Option<Vec<LiveSubHit>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationResult {
    pub latency_ms: f64,
    pub matched_taps: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackCalibrationResult {
    pub latency_ms: f64,
    pub jitter_ms: f64,
    pub matched_pulses: usize,
    pub total_pulses: usize,
    pub snr_db: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunerHitPayload {
    pub beat_num: usize,
    pub delta_ms: Option<f64>,
    pub raw_delta_ms: Option<f64>,
    pub rolling_mean_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub matched_count: usize,
    pub is_missed: bool,
    pub current_latency_ms: f64,
}

pub fn list_audio_devices() -> Result<AudioDevicesInfo, String> {
    let host = cpal::default_host();

    let default_input = host.default_input_device().and_then(|d| d.name().ok());
    let default_output = host.default_output_device().and_then(|d| d.name().ok());

    let mut inputs = Vec::new();
    if let Ok(devs) = host.input_devices() {
        for d in devs {
            if let (Ok(name), Ok(cfg)) = (d.name(), d.default_input_config()) {
                inputs.push(InputDeviceInfo {
                    name,
                    channels: cfg.channels(),
                    sample_rate: cfg.sample_rate().0,
                });
            }
        }
    }

    let mut outputs = Vec::new();
    if let Ok(devs) = host.output_devices() {
        for d in devs {
            if let (Ok(name), Ok(cfg)) = (d.name(), d.default_output_config()) {
                outputs.push(OutputDeviceInfo {
                    name,
                    sample_rate: cfg.sample_rate().0,
                });
            }
        }
    }

    Ok(AudioDevicesInfo {
        inputs,
        outputs,
        default_input,
        default_output,
    })
}

fn find_input_device(name: Option<&str>) -> Result<Device, String> {
    let host = cpal::default_host();
    if let Some(target) = name {
        if let Ok(devs) = host.input_devices() {
            for d in devs {
                if d.name().ok().as_deref() == Some(target) {
                    return Ok(d);
                }
            }
        }
    }
    host.default_input_device()
        .ok_or_else(|| "Не найдено устройство аудиовхода".to_string())
}

fn find_output_device(name: Option<&str>) -> Result<Device, String> {
    let host = cpal::default_host();
    if let Some(target) = name {
        if let Ok(devs) = host.output_devices() {
            for d in devs {
                if d.name().ok().as_deref() == Some(target) {
                    return Ok(d);
                }
            }
        }
    }
    host.default_output_device()
        .ok_or_else(|| "Не найдено устройство аудиовыхода".to_string())
}

fn build_input_stream<F>(
    device: &Device,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    sync_slot: Option<(Arc<Mutex<Option<StreamSyncState>>>, Instant)>,
    on_mono: F,
) -> Result<(Stream, u32), String>
where
    F: FnMut(&[f32]) + Send + 'static,
{
    let supported = device
        .default_input_config()
        .map_err(|e| format!("Ошибка конфигурации входа: {e}"))?;
    let sample_format = supported.sample_format();
    let sample_rate = supported.sample_rate().0;
    let channels_u16 = supported.channels();
    let channels = channels_u16 as usize;
    let ch = channel_index.min(channels.saturating_sub(1));
    let device_name = device.name().unwrap_or_else(|_| "Unknown Input".to_string());

    let mut config: StreamConfig = supported.into();
    let requested = preferred_buffer_frames.filter(|&f| f >= 64 && f <= 4096);
    if let Some(frames) = requested {
        config.buffer_size = BufferSize::Fixed(frames);
    }

    let on_mono = Arc::new(Mutex::new(on_mono));

    let try_build = |cfg: &StreamConfig, fallback: bool| -> Result<Stream, cpal::BuildStreamError> {
        if let Some((ref slot, epoch)) = sync_slot {
            if let Ok(mut g) = slot.lock() {
                *g = Some(StreamSyncState::new(
                    device_name.clone(),
                    sample_rate,
                    channels_u16,
                    sample_format,
                    requested,
                    fallback,
                    epoch,
                ));
            }
        }
        let err_fn = |err| {
            eprintln!("Input stream error: {err}");
            logger::log_error(&format!("Input stream error: {err}"));
        };
        let cb_slot = sync_slot.as_ref().map(|(s, _)| Arc::clone(s));
        let cb_mono = Arc::clone(&on_mono);

        match sample_format {
            SampleFormat::F32 => {
                let mut mono = Vec::with_capacity(2048);
                device.build_input_stream(
                    cfg,
                    move |data: &[f32], info: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        if let Some(ref slot) = cb_slot {
                            if let Ok(mut g) = slot.lock() {
                                if let Some(ref mut st) = *g {
                                    st.record_input(frames, info.timestamp());
                                }
                            }
                        }
                        mono.clear();
                        for frame in data.chunks(channels) {
                            mono.push(frame[ch]);
                        }
                        if let Ok(mut f) = cb_mono.lock() {
                            f(&mono);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::I16 => {
                let mut mono = Vec::with_capacity(2048);
                device.build_input_stream(
                    cfg,
                    move |data: &[i16], info: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        if let Some(ref slot) = cb_slot {
                            if let Ok(mut g) = slot.lock() {
                                if let Some(ref mut st) = *g {
                                    st.record_input(frames, info.timestamp());
                                }
                            }
                        }
                        mono.clear();
                        for frame in data.chunks(channels) {
                            mono.push(frame[ch].to_sample::<f32>());
                        }
                        if let Ok(mut f) = cb_mono.lock() {
                            f(&mono);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::U16 => {
                let mut mono = Vec::with_capacity(2048);
                device.build_input_stream(
                    cfg,
                    move |data: &[u16], info: &cpal::InputCallbackInfo| {
                        let frames = data.len() / channels.max(1);
                        if let Some(ref slot) = cb_slot {
                            if let Ok(mut g) = slot.lock() {
                                if let Some(ref mut st) = *g {
                                    st.record_input(frames, info.timestamp());
                                }
                            }
                        }
                        mono.clear();
                        for frame in data.chunks(channels) {
                            mono.push(frame[ch].to_sample::<f32>());
                        }
                        if let Ok(mut f) = cb_mono.lock() {
                            f(&mono);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            other => Err(cpal::BuildStreamError::BackendSpecific {
                err: cpal::BackendSpecificError {
                    description: format!("Неподдерживаемый формат сэмплов входа: {other:?}"),
                },
            }),
        }
    };

    let stream = match try_build(&config, false) {
        Ok(s) => s,
        Err(first_err) if requested.is_some() => {
            logger::log_warn(&format!(
                "Input Fixed({:?}) failed on '{}': {first_err}; falling back to BufferSize::Default",
                requested, device_name
            ));
            config.buffer_size = BufferSize::Default;
            try_build(&config, true)
                .map_err(|e| format!("Не удалось открыть аудиовход: {e}"))?
        }
        Err(e) => return Err(format!("Не удалось открыть аудиовход: {e}")),
    };

    Ok((stream, sample_rate))
}

fn build_output_stream<F>(
    device: &Device,
    preferred_buffer_frames: Option<u32>,
    sync_slot: Option<(Arc<Mutex<Option<StreamSyncState>>>, Instant)>,
    next_mono: F,
) -> Result<(Stream, u32), String>
where
    F: FnMut() -> f32 + Send + 'static,
{
    let supported = device
        .default_output_config()
        .map_err(|e| format!("Ошибка конфигурации выхода: {e}"))?;
    let sample_format = supported.sample_format();
    let sample_rate = supported.sample_rate().0;
    let channels_u16 = supported.channels();
    let channels = channels_u16 as usize;
    let device_name = device.name().unwrap_or_else(|_| "Unknown Output".to_string());

    let mut config: StreamConfig = supported.into();
    let requested = preferred_buffer_frames.filter(|&f| f >= 64 && f <= 4096);
    if let Some(frames) = requested {
        config.buffer_size = BufferSize::Fixed(frames);
    }

    let next_mono = Arc::new(Mutex::new(next_mono));

    let try_build = |cfg: &StreamConfig, fallback: bool| -> Result<Stream, cpal::BuildStreamError> {
        if let Some((ref slot, epoch)) = sync_slot {
            if let Ok(mut g) = slot.lock() {
                *g = Some(StreamSyncState::new(
                    device_name.clone(),
                    sample_rate,
                    channels_u16,
                    sample_format,
                    requested,
                    fallback,
                    epoch,
                ));
            }
        }
        let err_fn = |err| {
            eprintln!("Output stream error: {err}");
            logger::log_error(&format!("Output stream error: {err}"));
        };
        let cb_slot = sync_slot.as_ref().map(|(s, _)| Arc::clone(s));
        let cb_next = Arc::clone(&next_mono);

        match sample_format {
            SampleFormat::F32 => device.build_output_stream(
                cfg,
                move |data: &mut [f32], info: &cpal::OutputCallbackInfo| {
                    let frames = data.len() / channels.max(1);
                    if let Some(ref slot) = cb_slot {
                        if let Ok(mut g) = slot.lock() {
                            if let Some(ref mut st) = *g {
                                st.record_output(frames, info.timestamp());
                            }
                        }
                    }
                    if let Ok(mut f) = cb_next.lock() {
                        for frame in data.chunks_mut(channels) {
                            let s = f();
                            for out in frame.iter_mut() {
                                *out = s;
                            }
                        }
                    }
                },
                err_fn,
                None,
            ),
            SampleFormat::I16 => device.build_output_stream(
                cfg,
                move |data: &mut [i16], info: &cpal::OutputCallbackInfo| {
                    let frames = data.len() / channels.max(1);
                    if let Some(ref slot) = cb_slot {
                        if let Ok(mut g) = slot.lock() {
                            if let Some(ref mut st) = *g {
                                st.record_output(frames, info.timestamp());
                            }
                        }
                    }
                    if let Ok(mut f) = cb_next.lock() {
                        for frame in data.chunks_mut(channels) {
                            let s: i16 = f().to_sample();
                            for out in frame.iter_mut() {
                                *out = s;
                            }
                        }
                    }
                },
                err_fn,
                None,
            ),
            SampleFormat::U16 => device.build_output_stream(
                cfg,
                move |data: &mut [u16], info: &cpal::OutputCallbackInfo| {
                    let frames = data.len() / channels.max(1);
                    if let Some(ref slot) = cb_slot {
                        if let Ok(mut g) = slot.lock() {
                            if let Some(ref mut st) = *g {
                                st.record_output(frames, info.timestamp());
                            }
                        }
                    }
                    if let Ok(mut f) = cb_next.lock() {
                        for frame in data.chunks_mut(channels) {
                            let s: u16 = f().to_sample();
                            for out in frame.iter_mut() {
                                *out = s;
                            }
                        }
                    }
                },
                err_fn,
                None,
            ),
            other => Err(cpal::BuildStreamError::BackendSpecific {
                err: cpal::BackendSpecificError {
                    description: format!("Неподдерживаемый формат сэмплов выхода: {other:?}"),
                },
            }),
        }
    };

    let stream = match try_build(&config, false) {
        Ok(s) => s,
        Err(first_err) if requested.is_some() => {
            logger::log_warn(&format!(
                "Output Fixed({:?}) failed on '{}': {first_err}; falling back to BufferSize::Default",
                requested, device_name
            ));
            config.buffer_size = BufferSize::Default;
            try_build(&config, true)
                .map_err(|e| format!("Не удалось открыть аудиовыход: {e}"))?
        }
        Err(e) => return Err(format!("Не удалось открыть аудиовыход: {e}")),
    };

    Ok((stream, sample_rate))
}

/// Starts a lightweight background input monitor that writes peak amplitude [0..1] into `level_bits`.
pub fn spawn_input_monitor(
    input_name: Option<String>,
    channel_index: usize,
    level_bits: Arc<AtomicU32>,
    stop_flag: Arc<AtomicBool>,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();

    thread::spawn(move || {
        let setup = (|| {
            let dev = find_input_device(input_name.as_deref())?;
            let level = Arc::clone(&level_bits);
            let (stream, _sr) = build_input_stream(&dev, channel_index, None, None, move |mono| {
                let peak = mono.iter().fold(0.0_f32, |acc, &x| acc.max(x.abs()));
                let prev = f32::from_bits(level.load(Ordering::Relaxed));
                let smoothed = peak.max(prev * 0.82);
                level.store(smoothed.to_bits(), Ordering::Relaxed);
            })?;
            stream
                .play()
                .map_err(|e| format!("Не удалось запустить мониторинг входа: {e}"))?;
            Ok(stream)
        })();

        match setup {
            Ok(stream) => {
                let _ = ready_tx.send(Ok(()));
                while !stop_flag.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(25));
                }
                drop(stream);
                level_bits.store(0.0_f32.to_bits(), Ordering::Relaxed);
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
            }
        }
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток мониторинга завершился неожиданно".to_string())?
}

/// Runs a 10-click calibration at 100 BPM and estimates round-trip latency in ms.
pub fn run_calibration_blocking(
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
    app: AppHandle,
) -> Result<CalibrationResult, String> {
    let click_count = 10usize;
    let bpm = 100u16;
    let beat_ms = 60_000.0 / (bpm as f64);
    let mut clicks = Vec::with_capacity(click_count);
    let mut click_times_ms = Vec::with_capacity(click_count);

    for i in 0..click_count {
        let t = 500.0 + (i as f64) * beat_ms;
        click_times_ms.push(t);
        clicks.push(ClickEvent {
            time_ms: t,
            active_elapsed_ms: 0.0,
            block_index: 0,
            bar_index: 0,
            beat_in_bar: (i % 4) as u8,
            is_count_in: i < 2,
            is_accent: i % 4 == 0,
            is_audible: true,
            is_scored_downbeat: false,
            bpm,
            subdivision: Subdivision::Quarter,
        });
    }
    let total_ms = 500.0 + (click_count as f64) * beat_ms + 300.0;

    let in_dev = find_input_device(input_name.as_deref())?;
    let out_dev = find_output_device(output_name.as_deref())?;

    let sync_epoch = Instant::now();
    let in_sync = Arc::new(Mutex::new(None));
    let out_sync = Arc::new(Mutex::new(None));

    let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
    let (in_stream, in_sr) = build_input_stream(
        &in_dev,
        channel_index,
        preferred_buffer_frames,
        Some((Arc::clone(&in_sync), sync_epoch)),
        move |mono| {
            let _ = rec_tx.send(mono.to_vec());
        },
    )?;

    let out_sr = out_dev
        .default_output_config()
        .map_err(|e| e.to_string())?
        .sample_rate()
        .0;

    let mut synth = ClickSynthesizer::from_clicks(&clicks, total_ms, out_sr);
    let finished = Arc::new(AtomicBool::new(false));
    let fin_clone = Arc::clone(&finished);
    let (beat_tx, beat_rx) = mpsc::channel::<usize>();

    let app_clone = app.clone();
    let beat_thread = thread::spawn(move || {
        while let Ok(beat_num) = beat_rx.recv() {
            let _ = app_clone.emit("calibration:beat", beat_num);
        }
    });

    let (out_stream, _) = build_output_stream(
        &out_dev,
        preferred_buffer_frames,
        Some((Arc::clone(&out_sync), sync_epoch)),
        move || {
            let (s, triggered) = synth.next_sample();
            if let Some(idx) = triggered {
                let _ = beat_tx.send(idx + 1);
            }
            if synth.is_finished() {
                fin_clone.store(true, Ordering::Relaxed);
            }
            s
        },
    )?;

    in_stream.play().map_err(|e| e.to_string())?;
    out_stream.play().map_err(|e| e.to_string())?;

    let mut samples = Vec::<f32>::with_capacity((in_sr as usize) * 8);
    while !finished.load(Ordering::Relaxed) {
        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }
        thread::sleep(Duration::from_millis(20));
    }
    drop(out_stream);
    thread::sleep(Duration::from_millis(160));
    drop(in_stream);
    while let Ok(chunk) = rec_rx.try_recv() {
        samples.extend_from_slice(&chunk);
    }
    let _ = beat_thread.join();

    let (raw_latency_ms, matched_taps) = estimate_calibration_latency(&samples, in_sr, &click_times_ms)
        .ok_or_else(|| {
            "Не удалось распознать достаточно ударов. Проверь входной канал, уровень сигнала и постучи ровнее под клик."
                .to_string()
        })?;

    let stream_offset_ms = compute_stream_start_offset_ms(&in_sync, &out_sync).unwrap_or(0.0);
    let latency_ms = raw_latency_ms - stream_offset_ms;
    build_and_store_diagnostics(
        "tap_calibration",
        &in_sync,
        &out_sync,
        stream_offset_ms,
        latency_ms,
        raw_latency_ms,
        &last_diag,
    );
    logger::log_info(&format!(
        "calibration: raw={raw_latency_ms:.2}ms, stream_offset={stream_offset_ms:.2}ms, residual={latency_ms:.2}ms, matched={matched_taps}"
    ));

    Ok(CalibrationResult {
        latency_ms: (latency_ms * 10.0).round() / 10.0,
        matched_taps,
    })
}

/// Runs an 8-pulse hardware loopback calibration (cable output->input, or headphone pressed
/// against guitar pickup / microphone). Verifies that a real, stable loopback signal exists
/// before returning the pure hardware round-trip latency.
pub fn run_loopback_calibration_blocking(
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
    app: AppHandle,
) -> Result<LoopbackCalibrationResult, String> {
    let pulse_count = 8usize;
    let first_pulse_ms = 450.0;
    let step_ms = 380.0;
    let mut clicks = Vec::with_capacity(pulse_count);
    let mut pulse_times_ms = Vec::with_capacity(pulse_count);

    for i in 0..pulse_count {
        let t = first_pulse_ms + (i as f64) * step_ms;
        pulse_times_ms.push(t);
        clicks.push(ClickEvent {
            time_ms: t,
            active_elapsed_ms: 0.0,
            block_index: 0,
            bar_index: 0,
            beat_in_bar: 0,
            is_count_in: true, // Sharp 1800 Hz sine pulse — cuts through pickup/mic/cable cleanly
            is_accent: true,
            is_audible: true,
            is_scored_downbeat: false,
            bpm: 120,
            subdivision: Subdivision::Quarter,
        });
    }
    let total_ms = first_pulse_ms + (pulse_count as f64) * step_ms + 300.0;

    let in_dev = find_input_device(input_name.as_deref())?;
    let out_dev = find_output_device(output_name.as_deref())?;

    let sync_epoch = Instant::now();
    let in_sync = Arc::new(Mutex::new(None));
    let out_sync = Arc::new(Mutex::new(None));

    let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
    let (in_stream, in_sr) = build_input_stream(
        &in_dev,
        channel_index,
        preferred_buffer_frames,
        Some((Arc::clone(&in_sync), sync_epoch)),
        move |mono| {
            let _ = rec_tx.send(mono.to_vec());
        },
    )?;

    let out_sr = out_dev
        .default_output_config()
        .map_err(|e| e.to_string())?
        .sample_rate()
        .0;

    let mut synth = ClickSynthesizer::from_clicks_with_timbre(&clicks, total_ms, out_sr, ClickTimbre::Sine);
    let finished = Arc::new(AtomicBool::new(false));
    let fin_clone = Arc::clone(&finished);
    let (beat_tx, beat_rx) = mpsc::channel::<usize>();

    let app_clone = app.clone();
    let beat_thread = thread::spawn(move || {
        while let Ok(pulse_num) = beat_rx.recv() {
            let _ = app_clone.emit("calibration:beat", pulse_num);
        }
    });

    let (out_stream, _) = build_output_stream(
        &out_dev,
        preferred_buffer_frames,
        Some((Arc::clone(&out_sync), sync_epoch)),
        move || {
            let (s, triggered) = synth.next_sample();
            if let Some(idx) = triggered {
                let _ = beat_tx.send(idx + 1);
            }
            if synth.is_finished() {
                fin_clone.store(true, Ordering::Relaxed);
            }
            s
        },
    )?;

    in_stream.play().map_err(|e| e.to_string())?;
    out_stream.play().map_err(|e| e.to_string())?;

    let mut samples = Vec::<f32>::with_capacity((in_sr as usize) * 5);
    while !finished.load(Ordering::Relaxed) {
        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }
        thread::sleep(Duration::from_millis(20));
    }
    drop(out_stream);
    thread::sleep(Duration::from_millis(160));
    drop(in_stream);
    while let Ok(chunk) = rec_rx.try_recv() {
        samples.extend_from_slice(&chunk);
    }
    let _ = beat_thread.join();

    let est = estimate_loopback_latency(&samples, in_sr, &pulse_times_ms).map_err(|err| match err {
        LoopbackCalibrationError::NoLoopbackDetected {
            matched_pulses,
            total_pulses,
            snr_db,
        } => format!(
            "Loopback не обнаружен (поймано {matched_pulses} из {total_pulses} импульсов, сигнал/шум {snr_db:.1} дБ). Проверь: приложен ли наушник вплотную к звукоснимателю/микрофону, прибавлена ли громкость выхода и гейн входа, либо подключён ли loopback-кабель."
        ),
        LoopbackCalibrationError::UnstableResponse {
            jitter_ms,
            matched_pulses,
        } => format!(
            "Слишком большой разброс отклика (±{jitter_ms:.1} мс по {matched_pulses} импульсам) — это не похоже на чистый loopback. Держи наушник неподвижно у датчика/микрофона и не задевай струны во время теста."
        ),
    })?;

    let stream_offset_ms = compute_stream_start_offset_ms(&in_sync, &out_sync).unwrap_or(0.0);
    let latency_ms = est.latency_ms - stream_offset_ms;
    build_and_store_diagnostics(
        "loopback_calibration",
        &in_sync,
        &out_sync,
        stream_offset_ms,
        latency_ms,
        est.latency_ms,
        &last_diag,
    );
    logger::log_info(&format!(
        "loopback_calibration: raw={:.2}ms, stream_offset={stream_offset_ms:.2}ms, residual={latency_ms:.2}ms, jitter={:.2}ms, snr={:.1}dB, matched={}/{}",
        est.latency_ms, est.jitter_ms, est.snr_db, est.matched_pulses, est.total_pulses
    ));

    Ok(LoopbackCalibrationResult {
        latency_ms: (latency_ms * 10.0).round() / 10.0,
        jitter_ms: (est.jitter_ms * 100.0).round() / 100.0,
        matched_pulses: est.matched_pulses,
        total_pulses: est.total_pulses,
        snr_db: (est.snr_db * 10.0).round() / 10.0,
    })
}

/// Spawns the full training session on a dedicated audio thread, emitting live ticks and final report.
#[allow(clippy::too_many_arguments)]
pub fn spawn_training_session(
    plan: SessionPlan,
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    latency_offset_ms: f64,
    level_bits: Arc<AtomicU32>,
    stop_flag: Arc<AtomicBool>,
    db: Arc<Database>,
    last_audio: Arc<Mutex<Option<LastSessionAudio>>>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
    app: AppHandle,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();

    thread::spawn(move || {
        let started_at = chrono::Utc::now().to_rfc3339();

        let setup = (|| {
            let in_dev = find_input_device(input_name.as_deref())?;
            let out_dev = find_output_device(output_name.as_deref())?;

            let out_sr = out_dev
                .default_output_config()
                .map_err(|e| e.to_string())?
                .sample_rate()
                .0;

            let sync_epoch = Instant::now();
            let in_sync = Arc::new(Mutex::new(None));
            let out_sync = Arc::new(Mutex::new(None));

            let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
            let level_clone = Arc::clone(&level_bits);

            let (in_stream, in_sr) = build_input_stream(
                &in_dev,
                channel_index,
                preferred_buffer_frames,
                Some((Arc::clone(&in_sync), sync_epoch)),
                move |mono| {
                    let peak = mono.iter().fold(0.0_f32, |acc, &x| acc.max(x.abs()));
                    let prev = f32::from_bits(level_clone.load(Ordering::Relaxed));
                    level_clone.store(peak.max(prev * 0.80).to_bits(), Ordering::Relaxed);
                    let _ = rec_tx.send(mono.to_vec());
                },
            )?;

            let mut synth = ClickSynthesizer::from_clicks_with_options(
                &plan.clicks,
                plan.total_duration_ms,
                out_sr,
                plan.config.click_timbre,
                plan.config.beat_unit,
                plan.config.click_subdivisions,
            );
            let finished = Arc::new(AtomicBool::new(false));
            let fin_clone = Arc::clone(&finished);
            let elapsed_samples = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let elapsed_clone = Arc::clone(&elapsed_samples);

            let (tick_tx, tick_rx) = mpsc::channel::<usize>();
            let clicks_for_cb = plan.clicks.clone();
            let blocks_for_cb = plan.blocks.clone();
            let total_ms = plan.active_duration_ms;
            let beats_per_bar = plan.config.beats_per_bar;
            let training_mode = plan.config.training_mode;
            let app_cb = app.clone();

            let tick_thread = thread::spawn(move || {
                while let Ok(ev_idx) = tick_rx.recv() {
                    if let Some(ev) = clicks_for_cb.get(ev_idx) {
                        let active_bars = blocks_for_cb
                            .get(ev.block_index)
                            .map(|b| if ev.is_count_in { b.count_in_bars } else { b.active_bars })
                            .unwrap_or(4);
                        // Look ahead one bar inside the same block to preview upcoming Pyramid subdivision change
                        let next_subdivision = clicks_for_cb
                            .get(ev_idx + beats_per_bar as usize)
                            .filter(|nxt| {
                                nxt.block_index == ev.block_index
                                    && !nxt.is_count_in
                                    && nxt.subdivision != ev.subdivision
                            })
                            .map(|nxt| nxt.subdivision);
                        let payload = SessionTickPayload {
                            block_index: ev.block_index,
                            total_blocks: blocks_for_cb.len(),
                            bar_index: ev.bar_index,
                            active_bars,
                            beat_in_bar: ev.beat_in_bar,
                            beats_per_bar,
                            is_count_in: ev.is_count_in,
                            is_audible: ev.is_audible,
                            bpm: ev.bpm,
                            pending_bpm: None,
                            subdivision: ev.subdivision,
                            next_subdivision,
                            elapsed_ms: ev.active_elapsed_ms,
                            total_ms,
                            training_mode,
                        };
                        let _ = app_cb.emit("session:tick", payload);
                    }
                }
            });

            let (out_stream, _) = build_output_stream(
                &out_dev,
                preferred_buffer_frames,
                Some((Arc::clone(&out_sync), sync_epoch)),
                move || {
                    let (s, triggered) = synth.next_sample();
                    elapsed_clone.store(synth.current_sample, Ordering::Relaxed);

                    if let Some(ev_idx) = triggered {
                        let _ = tick_tx.send(ev_idx);
                    }

                    if synth.is_finished() {
                        fin_clone.store(true, Ordering::Relaxed);
                    }
                    s
                },
            )?;

            in_stream.play().map_err(|e| e.to_string())?;
            out_stream.play().map_err(|e| e.to_string())?;

            Ok((
                in_stream,
                out_stream,
                in_sr,
                out_sr,
                rec_rx,
                tick_thread,
                finished,
                elapsed_samples,
                in_sync,
                out_sync,
            ))
        })();

        let (
            in_stream,
            out_stream,
            in_sr,
            out_sr,
            rec_rx,
            tick_thread,
            finished,
            elapsed_samples,
            in_sync,
            out_sync,
        ) = match setup {
                Ok(v) => {
                    let _ = ready_tx.send(Ok(()));
                    v
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                    return;
                }
            };

        let est_samples = ((plan.total_duration_ms / 1000.0 + 2.0) * (in_sr as f64)) as usize;
        let mut samples = Vec::<f32>::with_capacity(est_samples);

        // Prepare real-time beat evaluation queue for Exam / Pyramid modes
        let mut pending_eval: VecDeque<ClickEvent> = if plan.config.show_live_feedback {
            plan.clicks
                .iter()
                .filter(|c| c.is_scored_downbeat)
                .cloned()
                .collect()
        } else {
            VecDeque::new()
        };
        let mut rolling_window: VecDeque<(bool, Option<f64>)> = VecDeque::with_capacity(16);
        let score_subs = plan.config.score_subdivisions;
        let beat_unit = plan.config.beat_unit;
        let beat_unit_scale = 4.0 / (if beat_unit == 8 { 8.0 } else { 4.0 });
        let min_sub_ms = plan
            .clicks
            .iter()
            .filter(|c| c.is_scored_downbeat)
            .map(|c| c.subdivision.note_duration_ms(c.bpm))
            .fold(f64::INFINITY, f64::min);
        let base_ioi: f64 = if score_subs { 20.0 } else { 25.0 };
        let min_ioi_ms = if min_sub_ms.is_finite() {
            base_ioi.min(min_sub_ms * 0.45).max(8.0)
        } else {
            base_ioi
        };
        let det_cfg = TransientDetectorConfig {
            noise_floor_db: plan.config.noise_floor_db.clamp(-72.0, -18.0),
            threshold_multiplier: plan.config.detector_sensitivity.clamp(1.1, 4.0),
            min_ioi_ms,
            decay_mask_scale: if score_subs { 0.16 } else { 0.32 },
            ..TransientDetectorConfig::default()
        };

        let mut stream_offset_resolved: Option<f64> = None;
        let mut diag_logged = false;

        while !finished.load(Ordering::Relaxed) && !stop_flag.load(Ordering::Relaxed) {
            while let Ok(chunk) = rec_rx.try_recv() {
                samples.extend_from_slice(&chunk);
            }

            if !diag_logged {
                let in_cbs = in_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                let out_cbs = out_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                if in_cbs >= 5 && out_cbs >= 5 {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                        diag_logged = true;
                        build_and_store_diagnostics(
                            "training_session",
                            &in_sync,
                            &out_sync,
                            off,
                            latency_offset_ms,
                            latency_offset_ms + off,
                            &last_diag,
                        );
                    }
                } else if stream_offset_resolved.is_none() {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                    }
                }
            }
            let effective_latency_ms = latency_offset_ms + stream_offset_resolved.unwrap_or(0.0);

            if !pending_eval.is_empty() {
                let audio_ms = (samples.len() as f64) * 1000.0 / (in_sr.max(1) as f64);
                while let Some(front) = pending_eval.front() {
                    let beat_ms = (60_000.0 / (front.bpm.max(1) as f64)) * beat_unit_scale;
                    let needed_ms = if score_subs {
                        front.time_ms + beat_ms + effective_latency_ms + 70.0
                    } else {
                        front.time_ms + effective_latency_ms + 135.0
                    };
                    if audio_ms < needed_ms {
                        break;
                    }
                    let click = pending_eval.pop_front().unwrap();
                    let (res, sub_hits) = if score_subs {
                        let all = score_live_subdivisions(
                            &samples,
                            in_sr,
                            &click,
                            beat_unit,
                            effective_latency_ms,
                            plan.config.tolerance_ms,
                            det_cfg,
                        );
                        let main = all[0].clone();
                        let subs = if all.len() > 1 {
                            Some(
                                all[1..]
                                    .iter()
                                    .map(|b| LiveSubHit {
                                        sub_index: b.sub_index,
                                        delta_ms: b.delta_ms,
                                        is_hit: b.is_hit,
                                        is_missed: b.is_missed,
                                    })
                                    .collect(),
                            )
                        } else {
                            None
                        };
                        (main, subs)
                    } else {
                        let main = score_live_beat(
                            &samples,
                            in_sr,
                            &click,
                            beat_unit,
                            effective_latency_ms,
                            plan.config.tolerance_ms,
                            det_cfg,
                        );
                        (main, None)
                    };

                    if rolling_window.len() >= 16 {
                        rolling_window.pop_front();
                    }
                    rolling_window.push_back((res.is_hit, res.delta_ms));
                    let rolling_count = rolling_window.len();
                    let rolling_hit_rate = if rolling_count > 0 {
                        (rolling_window.iter().filter(|(h, _)| *h).count() as f64) * 100.0
                            / (rolling_count as f64)
                    } else {
                        0.0
                    };
                    let deltas: Vec<f64> =
                        rolling_window.iter().filter_map(|(_, d)| *d).collect();
                    let rolling_mean_offset_ms = if !deltas.is_empty() {
                        Some(deltas.iter().sum::<f64>() / (deltas.len() as f64))
                    } else {
                        None
                    };

                    let fb = LiveFeedbackPayload {
                        block_index: click.block_index,
                        bar_index: click.bar_index,
                        beat_in_bar: click.beat_in_bar,
                        delta_ms: res.delta_ms,
                        is_hit: res.is_hit,
                        is_missed: res.is_missed,
                        bpm: click.bpm,
                        tolerance_ms: plan.config.tolerance_ms,
                        rolling_hit_rate,
                        rolling_mean_offset_ms,
                        rolling_count,
                        adaptive_status: None,
                        pending_bpm: None,
                        sub_hits,
                    };
                    let _ = app.emit("session:live-feedback", fb);
                }
            }

            thread::sleep(Duration::from_millis(20));
        }

        let played_ms = if stop_flag.load(Ordering::Relaxed) {
            let s = elapsed_samples.load(Ordering::Relaxed);
            Some((s as f64) * 1000.0 / (out_sr as f64))
        } else {
            None
        };

        let final_stream_offset = stream_offset_resolved
            .or_else(|| compute_stream_start_offset_ms(&in_sync, &out_sync))
            .unwrap_or(0.0);
        let effective_latency_ms = latency_offset_ms + final_stream_offset;
        if !diag_logged {
            build_and_store_diagnostics(
                "training_session",
                &in_sync,
                &out_sync,
                final_stream_offset,
                latency_offset_ms,
                effective_latency_ms,
                &last_diag,
            );
        }

        // Stop click output first, then wait for the audio tail of the last click to arrive on input
        drop(out_stream);
        let tail_ms = (effective_latency_ms.max(0.0) + 180.0).clamp(160.0, 400.0) as u64;
        thread::sleep(Duration::from_millis(tail_ms));

        drop(in_stream);
        level_bits.store(0.0_f32.to_bits(), Ordering::Relaxed);

        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }
        let _ = tick_thread.join();

        let mut report: SessionReport = analyze_session(
            &plan,
            &samples,
            in_sr,
            effective_latency_ms,
            played_ms,
            started_at,
        );

        if report.total_beats > 0 {
            if let Ok(id) = db.save_session(&plan, &report) {
                report.id = Some(id);
            }
        }

        if let Ok(mut slot) = last_audio.lock() {
            *slot = Some(LastSessionAudio {
                session_id: report.id,
                samples,
                sample_rate: in_sr,
                plan,
                latency_offset_ms: effective_latency_ms,
            });
        }

        let _ = app.emit("session:complete", report);
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток сессии завершился неожиданно".to_string())?
}

/// Spawns a continuous live session (Practice or Adaptive mode) with real-time beat scoring
/// and bar-boundary BPM updates.
#[allow(clippy::too_many_arguments)]
pub fn spawn_live_session(
    config: SessionConfig,
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    latency_offset_ms: f64,
    level_bits: Arc<AtomicU32>,
    stop_flag: Arc<AtomicBool>,
    live_bpm: Arc<AtomicU16>,
    db: Arc<Database>,
    last_audio: Arc<Mutex<Option<LastSessionAudio>>>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
    app: AppHandle,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();

    thread::spawn(move || {
        let started_at = chrono::Utc::now().to_rfc3339();
        let training_mode = config.training_mode;
        let beats_per_bar = config.beats_per_bar.max(1);
        let active_click_beats = config
            .active_click_beats
            .clone()
            .unwrap_or_else(|| (0..beats_per_bar).collect());
        let subdivision = config
            .subdivisions
            .first()
            .copied()
            .unwrap_or(Subdivision::Quarter);
        let lo_bpm = config.min_bpm.min(config.max_bpm).clamp(30, 300);
        let hi_bpm = config.min_bpm.max(config.max_bpm).clamp(30, 300);
        let start_bpm = match training_mode {
            TrainingMode::Practice | TrainingMode::TempoRamp => {
                config.start_bpm.unwrap_or(config.min_bpm).clamp(30, 300)
            }
            TrainingMode::Adaptive => config.start_bpm.unwrap_or(lo_bpm).clamp(lo_bpm, hi_bpm),
            _ => lo_bpm,
        };
        let ramp_end_bpm = config.ramp_end_bpm.unwrap_or(config.max_bpm).clamp(30, 300);
        live_bpm.store(start_bpm, Ordering::Relaxed);

        let setup = (|| {
            let in_dev = find_input_device(input_name.as_deref())?;
            let out_dev = find_output_device(output_name.as_deref())?;

            let out_sr = out_dev
                .default_output_config()
                .map_err(|e| e.to_string())?
                .sample_rate()
                .0;

            let sync_epoch = Instant::now();
            let in_sync = Arc::new(Mutex::new(None));
            let out_sync = Arc::new(Mutex::new(None));

            let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
            let level_clone = Arc::clone(&level_bits);

            let (in_stream, in_sr) = build_input_stream(
                &in_dev,
                channel_index,
                preferred_buffer_frames,
                Some((Arc::clone(&in_sync), sync_epoch)),
                move |mono| {
                    let peak = mono.iter().fold(0.0_f32, |acc, &x| acc.max(x.abs()));
                    let prev = f32::from_bits(level_clone.load(Ordering::Relaxed));
                    level_clone.store(peak.max(prev * 0.80).to_bits(), Ordering::Relaxed);
                    let _ = rec_tx.send(mono.to_vec());
                },
            )?;

            // 2 bars count-in at start; on mid-session BPM change: 2 bars in Adaptive, 1 bar in Practice/Ramp
            let transition_bars = if training_mode == TrainingMode::Adaptive { 2 } else { 1 };
            let mut metro = LiveMetronome::new(
                out_sr,
                start_bpm,
                beats_per_bar,
                active_click_beats.clone(),
                config.gap_click,
                subdivision,
                config.click_timbre,
                2,
            )
            .with_transition_bars(transition_bars)
            .with_beat_unit(config.beat_unit)
            .with_click_subdivisions(config.click_subdivisions);

            let (click_tx, click_rx) = mpsc::channel::<ClickEvent>();
            let bpm_atomic_out = Arc::clone(&live_bpm);

            let (out_stream, _) = build_output_stream(
                &out_dev,
                preferred_buffer_frames,
                Some((Arc::clone(&out_sync), sync_epoch)),
                move || {
                    let desired = bpm_atomic_out.load(Ordering::Relaxed);
                    if desired >= 30 && desired <= 300 {
                        metro.set_pending_bpm(desired);
                    }
                    let (s, ev) = metro.next_sample();
                    if let Some(c) = ev {
                        let _ = click_tx.send(c);
                    }
                    s
                },
            )?;

            in_stream.play().map_err(|e| e.to_string())?;
            out_stream.play().map_err(|e| e.to_string())?;

            Ok((in_stream, out_stream, in_sr, out_sr, rec_rx, click_rx, in_sync, out_sync))
        })();

        let (in_stream, out_stream, in_sr, _out_sr, rec_rx, click_rx, in_sync, out_sync) = match setup {
            Ok(v) => {
                let _ = ready_tx.send(Ok(()));
                v
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
                return;
            }
        };

        let mut samples = Vec::<f32>::with_capacity((in_sr as usize) * 60);
        let mut recorded_clicks: Vec<ClickEvent> = Vec::new();
        let mut pending_eval: VecDeque<ClickEvent> = VecDeque::new();
        let mut rolling_window: VecDeque<(bool, Option<f64>)> = VecDeque::with_capacity(16);

        let score_subs = config.score_subdivisions;
        let beat_unit_live = config.beat_unit;
        let beat_unit_scale_live = 4.0 / (if beat_unit_live == 8 { 8.0 } else { 4.0 });
        let base_ioi_live: f64 = if score_subs { 20.0 } else { 25.0 };
        let min_sub_ms_live = subdivision.note_duration_ms(hi_bpm.max(start_bpm));
        let det_cfg = TransientDetectorConfig {
            noise_floor_db: config.noise_floor_db.clamp(-72.0, -18.0),
            threshold_multiplier: config.detector_sensitivity.clamp(1.1, 4.0),
            min_ioi_ms: base_ioi_live.min(min_sub_ms_live * 0.45).max(8.0),
            decay_mask_scale: if score_subs { 0.16 } else { 0.32 },
            ..TransientDetectorConfig::default()
        };

        let mut adaptive = if training_mode == TrainingMode::Adaptive {
            Some(AdaptiveTempoController::new(
                lo_bpm,
                hi_bpm,
                start_bpm,
                config.adaptive_step_bpm,
                config.adaptive_eval_bars,
                beats_per_bar,
                config.adaptive_down_threshold,
                config.adaptive_up_threshold,
                config.adaptive_strategy,
            ))
        } else {
            None
        };

        let mut ramp = if training_mode == TrainingMode::TempoRamp {
            Some(RampController::new(
                start_bpm,
                ramp_end_bpm,
                config.ramp_step_bpm,
                config.ramp_every_bars,
            ))
        } else {
            None
        };

        let mut last_adaptive_status: Option<String> = None;
        let mut stream_offset_resolved: Option<f64> = None;
        let mut diag_logged = false;

        while !stop_flag.load(Ordering::Relaxed) {
            while let Ok(chunk) = rec_rx.try_recv() {
                samples.extend_from_slice(&chunk);
            }

            if !diag_logged {
                let in_cbs = in_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                let out_cbs = out_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                if in_cbs >= 5 && out_cbs >= 5 {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                        diag_logged = true;
                        build_and_store_diagnostics(
                            "live_session",
                            &in_sync,
                            &out_sync,
                            off,
                            latency_offset_ms,
                            latency_offset_ms + off,
                            &last_diag,
                        );
                    }
                } else if stream_offset_resolved.is_none() {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                    }
                }
            }
            let effective_latency_ms = latency_offset_ms + stream_offset_resolved.unwrap_or(0.0);

            while let Ok(ev) = click_rx.try_recv() {
                // In TempoRamp mode, schedule the next BPM step at the end of every N-th active bar
                if let Some(rc) = ramp.as_mut() {
                    if !ev.is_count_in && ev.beat_in_bar + 1 >= beats_per_bar {
                        if let Some(next_bpm) = rc.on_bar_completed() {
                            live_bpm.store(next_bpm, Ordering::Relaxed);
                            let arrow = if next_bpm > ev.bpm { "↑" } else { "↓" };
                            if rc.is_at_target() {
                                last_adaptive_status = Some(format!(
                                    "{} Выходим на цель {} BPM",
                                    arrow, next_bpm
                                ));
                            } else {
                                last_adaptive_status = Some(format!(
                                    "{} След. такт: {} BPM (цель {})",
                                    arrow,
                                    next_bpm,
                                    rc.end_bpm()
                                ));
                            }
                        } else if rc.is_at_target() {
                            last_adaptive_status = Some(format!(
                                "Цель {} BPM достигнута — держим темп",
                                rc.end_bpm()
                            ));
                        }
                    }
                }

                let desired = live_bpm.load(Ordering::Relaxed);
                let pending_bpm = if desired != ev.bpm { Some(desired) } else { None };
                let payload = SessionTickPayload {
                    block_index: ev.block_index,
                    total_blocks: 0,
                    bar_index: ev.bar_index,
                    active_bars: if ev.is_count_in { 2 } else { 0 },
                    beat_in_bar: ev.beat_in_bar,
                    beats_per_bar,
                    is_count_in: ev.is_count_in,
                    is_audible: ev.is_audible,
                    bpm: ev.bpm,
                    pending_bpm,
                    subdivision: ev.subdivision,
                    next_subdivision: None,
                    elapsed_ms: ev.active_elapsed_ms,
                    total_ms: 0.0,
                    training_mode,
                };
                let _ = app.emit("session:tick", payload);

                if ev.is_scored_downbeat {
                    pending_eval.push_back(ev.clone());
                }
                recorded_clicks.push(ev);
            }

            // Evaluate beats once enough audio has arrived past their search window
            let audio_ms = (samples.len() as f64) * 1000.0 / (in_sr.max(1) as f64);
            while let Some(front) = pending_eval.front() {
                let beat_ms = (60_000.0 / (front.bpm.max(1) as f64)) * beat_unit_scale_live;
                let needed_ms = if score_subs {
                    front.time_ms + beat_ms + effective_latency_ms + 70.0
                } else {
                    front.time_ms + effective_latency_ms + 135.0
                };
                if audio_ms < needed_ms {
                    break;
                }
                let click = pending_eval.pop_front().unwrap();
                let (res, sub_hits) = if score_subs {
                    let all = score_live_subdivisions(
                        &samples,
                        in_sr,
                        &click,
                        beat_unit_live,
                        effective_latency_ms,
                        config.tolerance_ms,
                        det_cfg,
                    );
                    let main = all[0].clone();
                    let subs = if all.len() > 1 {
                        Some(
                            all[1..]
                                .iter()
                                .map(|b| LiveSubHit {
                                    sub_index: b.sub_index,
                                    delta_ms: b.delta_ms,
                                    is_hit: b.is_hit,
                                    is_missed: b.is_missed,
                                })
                                .collect(),
                        )
                    } else {
                        None
                    };
                    (main, subs)
                } else {
                    let main = score_live_beat(
                        &samples,
                        in_sr,
                        &click,
                        beat_unit_live,
                        effective_latency_ms,
                        config.tolerance_ms,
                        det_cfg,
                    );
                    (main, None)
                };

                if rolling_window.len() >= 16 {
                    rolling_window.pop_front();
                }
                rolling_window.push_back((res.is_hit, res.delta_ms));
                let rolling_count = rolling_window.len();
                let rolling_hit_rate = if rolling_count > 0 {
                    (rolling_window.iter().filter(|(h, _)| *h).count() as f64) * 100.0
                        / (rolling_count as f64)
                } else {
                    0.0
                };
                let deltas: Vec<f64> = rolling_window.iter().filter_map(|(_, d)| *d).collect();
                let rolling_mean_offset_ms = if !deltas.is_empty() {
                    Some(deltas.iter().sum::<f64>() / (deltas.len() as f64))
                } else {
                    None
                };

                if let Some(ctrl) = adaptive.as_mut() {
                    if let Some(decision) = ctrl.push_beat(res.clone()) {
                        match decision {
                            AdaptiveDecision::SlowDown { from: _, to, hit_rate } => {
                                live_bpm.store(to, Ordering::Relaxed);
                                last_adaptive_status = Some(format!(
                                    "↓ Снижаем до {} BPM (точность {:.0}%)",
                                    to, hit_rate
                                ));
                            }
                            AdaptiveDecision::SpeedUp { from: _, to, hit_rate } => {
                                live_bpm.store(to, Ordering::Relaxed);
                                last_adaptive_status = Some(format!(
                                    "↑ Ускоряем до {} BPM (точность {:.0}%)",
                                    to, hit_rate
                                ));
                            }
                            AdaptiveDecision::ReboundUp {
                                from: _,
                                to,
                                hit_rate,
                                prev_hit_rate,
                            } => {
                                live_bpm.store(to, Ordering::Relaxed);
                                last_adaptive_status = Some(format!(
                                    "↺ Медленнее хуже ({:.0}% < {:.0}%) → вверх до {} BPM",
                                    hit_rate, prev_hit_rate, to
                                ));
                            }
                            AdaptiveDecision::Hold { bpm, hit_rate } => {
                                let label = if config.adaptive_strategy
                                    == rhythm_core::AdaptiveStrategy::SweetSpot
                                    && hit_rate >= config.adaptive_down_threshold
                                {
                                    format!(
                                        "Комфортный темп найден: {} BPM (точность {:.0}%)",
                                        bpm, hit_rate
                                    )
                                } else {
                                    format!("Держим {} BPM (точность {:.0}%)", bpm, hit_rate)
                                };
                                last_adaptive_status = Some(label);
                            }
                            AdaptiveDecision::Paused { bpm } => {
                                last_adaptive_status = Some(format!(
                                    "Пауза — темп {} BPM на месте",
                                    bpm
                                ));
                            }
                        }
                    }
                }

                let desired = live_bpm.load(Ordering::Relaxed);
                let pending_bpm = if desired != click.bpm { Some(desired) } else { None };
                let fb = LiveFeedbackPayload {
                    block_index: click.block_index,
                    bar_index: click.bar_index,
                    beat_in_bar: click.beat_in_bar,
                    delta_ms: res.delta_ms,
                    is_hit: res.is_hit,
                    is_missed: res.is_missed,
                    bpm: click.bpm,
                    tolerance_ms: config.tolerance_ms,
                    rolling_hit_rate,
                    rolling_mean_offset_ms,
                    rolling_count,
                    adaptive_status: last_adaptive_status.clone(),
                    pending_bpm,
                    sub_hits,
                };
                let _ = app.emit("session:live-feedback", fb);
            }

            thread::sleep(Duration::from_millis(20));
        }

        let final_stream_offset = stream_offset_resolved
            .or_else(|| compute_stream_start_offset_ms(&in_sync, &out_sync))
            .unwrap_or(0.0);
        let effective_latency_ms = latency_offset_ms + final_stream_offset;
        if !diag_logged {
            build_and_store_diagnostics(
                "live_session",
                &in_sync,
                &out_sync,
                final_stream_offset,
                latency_offset_ms,
                effective_latency_ms,
                &last_diag,
            );
        }

        // Stop click output first so no extra click fires while we wait for the input audio tail
        drop(out_stream);
        while let Ok(ev) = click_rx.try_recv() {
            recorded_clicks.push(ev);
        }

        let tail_ms = (effective_latency_ms.max(0.0) + 180.0).clamp(160.0, 400.0) as u64;
        thread::sleep(Duration::from_millis(tail_ms));

        drop(in_stream);
        level_bits.store(0.0_f32.to_bits(), Ordering::Relaxed);

        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }

        // Build SessionPlan from actually played clicks so full offline analysis,
        // DB storage, waveform inspector, and 2-sec DI+click playback work seamlessly.
        let mut blocks: Vec<BlockPlan> = Vec::new();
        for c in &recorded_clicks {
            if c.is_count_in {
                continue;
            }
            if let Some(last) = blocks.last_mut() {
                if last.block_index == c.block_index {
                    last.end_ms = c.time_ms + 60_000.0 / (c.bpm.max(1) as f64);
                    last.active_bars = last.active_bars.max(c.bar_index);
                    continue;
                }
            }
            blocks.push(BlockPlan {
                block_index: c.block_index,
                bpm: c.bpm,
                subdivision: c.subdivision,
                count_in_bars: if blocks.is_empty() { 2 } else { 1 },
                active_bars: 1,
                start_ms: c.time_ms,
                end_ms: c.time_ms + 60_000.0 / (c.bpm.max(1) as f64),
            });
        }

        let beat_unit_scale = 4.0 / (if config.beat_unit == 8 { 8.0 } else { 4.0 });
        let total_duration_ms = recorded_clicks
            .last()
            .map(|c| c.time_ms + (60_000.0 / (c.bpm.max(1) as f64)) * beat_unit_scale)
            .unwrap_or(0.0);
        let active_duration_ms = recorded_clicks
            .iter()
            .filter(|c| !c.is_count_in)
            .map(|c| (60_000.0 / (c.bpm.max(1) as f64)) * beat_unit_scale)
            .sum::<f64>();

        let plan = SessionPlan {
            config,
            blocks,
            clicks: recorded_clicks,
            total_duration_ms,
            active_duration_ms,
        };

        let mut report: SessionReport = analyze_session(
            &plan,
            &samples,
            in_sr,
            effective_latency_ms,
            None,
            started_at,
        );

        if report.total_beats > 0 {
            if let Ok(id) = db.save_session(&plan, &report) {
                report.id = Some(id);
            }
        }

        if let Ok(mut slot) = last_audio.lock() {
            *slot = Some(LastSessionAudio {
                session_id: report.id,
                samples,
                sample_rate: in_sr,
                plan,
                latency_offset_ms: effective_latency_ms,
            });
        }

        let _ = app.emit("session:complete", report);
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток live-сессии завершился неожиданно".to_string())?
}

/// Plays a mixed snippet (recorded DI aligned by latency + synthesized metronome click)
/// centered around `target_ms`.
/// - Isolated hit mode (`half_window_ms <= 250.0`): plays exactly the mini-waveform window (`±130 ms`)
///   with a single reference click at `target_ms` (works for missed beats too) and optional `speed` (`1.0` / `0.5` / `0.25`).
/// - Context mode (`half_window_ms > 250.0`): plays `±1000 ms` with the target click distinctly accented
///   and surrounding clicks softer so the inspected beat stands out clearly.
pub fn spawn_beat_snippet(
    last_audio: &LastSessionAudio,
    target_ms: f64,
    half_window_ms: f64,
    speed: f64,
    output_name: Option<String>,
    stop_flag: Arc<AtomicBool>,
) -> Result<(), String> {
    let safe_half = half_window_ms.clamp(60.0, 1500.0);
    let safe_speed = speed.clamp(0.25, 1.0);
    let is_isolated = safe_half <= 250.0;

    let window_start_ms = (target_ms - safe_half).max(0.0);
    let window_end_ms = target_ms + safe_half;
    let src_duration_ms = (window_end_ms - window_start_ms).max(120.0);
    let play_duration_ms = src_duration_ms / safe_speed;

    let out_dev = find_output_device(output_name.as_deref())?;
    let out_sr = out_dev
        .default_output_config()
        .map_err(|e| e.to_string())?
        .sample_rate()
        .0;

    let total_out_samples = ((play_duration_ms / 1000.0) * (out_sr as f64)).round() as usize;
    let in_sr = last_audio.sample_rate.max(1) as f64;
    let in_samples = &last_audio.samples;

    // Extract & linearly resample latency-aligned DI slice at `safe_speed`
    let mut di = vec![0.0_f32; total_out_samples];
    let mut peak = 0.0_f32;
    for (i, slot) in di.iter_mut().enumerate() {
        let t_ms = window_start_ms + (i as f64) * 1000.0 * safe_speed / (out_sr as f64);
        let audio_ms = t_ms + last_audio.latency_offset_ms;
        if audio_ms >= 0.0 {
            let pos = (audio_ms / 1000.0) * in_sr;
            let idx = pos.floor() as usize;
            if idx + 1 < in_samples.len() {
                let frac = (pos - idx as f64) as f32;
                let v = in_samples[idx] * (1.0 - frac) + in_samples[idx + 1] * frac;
                *slot = v;
                let a = v.abs();
                if a > peak {
                    peak = a;
                }
            }
        }
    }

    // Gentle normalization so quiet DI is clearly audible, without boosting pure room silence on missed beats
    let di_gain = if peak > 0.005 {
        (0.65 / peak).min(6.0)
    } else {
        1.0
    };

    let target_offset_ms = ((target_ms - window_start_ms) / safe_speed).max(0.0);
    let target_click = ClickEvent {
        time_ms: target_offset_ms,
        active_elapsed_ms: 0.0,
        block_index: 0,
        bar_index: 1,
        beat_in_bar: 0,
        is_count_in: !is_isolated, // Distinct higher pitch in 2-sec context mode
        is_accent: true,
        is_audible: true,
        is_scored_downbeat: false,
        bpm: 120,
        subdivision: Subdivision::Quarter,
    };

    let mut target_synth = ClickSynthesizer::from_clicks_with_timbre(
        &[target_click],
        play_duration_ms,
        out_sr,
        last_audio.plan.config.click_timbre,
    );

    let bg_clicks: Vec<ClickEvent> = if is_isolated {
        Vec::new()
    } else {
        last_audio
            .plan
            .clicks
            .iter()
            .filter(|c| {
                c.time_ms >= window_start_ms
                    && c.time_ms <= window_end_ms
                    && (c.time_ms - target_ms).abs() > 2.0
            })
            .map(|c| {
                let mut copy = c.clone();
                copy.time_ms = (c.time_ms - window_start_ms) / safe_speed;
                copy.is_audible = true;
                copy.is_accent = false;
                copy.is_count_in = false;
                copy
            })
            .collect()
    };

    let mut bg_synth = ClickSynthesizer::from_clicks_with_timbre(
        &bg_clicks,
        play_duration_ms,
        out_sr,
        last_audio.plan.config.click_timbre,
    );

    let fade_sec = if is_isolated { 0.010 } else { 0.015 };
    let fade_len = ((fade_sec * out_sr as f32) as usize).max(1);
    let mut mixed = Vec::with_capacity(total_out_samples);

    for (i, &s_di) in di.iter().enumerate() {
        let (s_target, _) = target_synth.next_sample();
        let (s_bg, _) = bg_synth.next_sample();
        let fade_in = if i < fade_len {
            i as f32 / fade_len as f32
        } else {
            1.0
        };
        let fade_out = if i + fade_len >= total_out_samples {
            (total_out_samples.saturating_sub(i)) as f32 / fade_len as f32
        } else {
            1.0
        };
        let env = fade_in.min(fade_out);
        let click_mix = if is_isolated {
            s_target * 0.68
        } else {
            s_target * 0.78 + s_bg * 0.36
        };
        let m = (s_di * di_gain * 0.72 + click_mix) * env;
        mixed.push(m.clamp(-0.98, 0.98));
    }

    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    thread::spawn(move || {
        let setup = (|| {
            let dev = find_output_device(output_name.as_deref())?;
            let finished = Arc::new(AtomicBool::new(false));
            let fin_clone = Arc::clone(&finished);
            let mut cursor = 0usize;
            let len = mixed.len();

            let (stream, _) = build_output_stream(&dev, None, None, move || {
                if cursor < len {
                    let v = mixed[cursor];
                    cursor += 1;
                    v
                } else {
                    fin_clone.store(true, Ordering::Relaxed);
                    0.0
                }
            })?;
            stream
                .play()
                .map_err(|e| format!("Не удалось воспроизвести фрагмент: {e}"))?;
            Ok((stream, finished))
        })();

        match setup {
            Ok((stream, finished)) => {
                let _ = ready_tx.send(Ok(()));
                while !finished.load(Ordering::Relaxed) && !stop_flag.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(20));
                }
                drop(stream);
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
            }
        }
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток воспроизведения завершился неожиданно".to_string())?
}

/// Plays a short 4-beat preview (1 accent + 3 regular beats at 120 BPM) of a chosen click timbre.
pub fn spawn_timbre_preview(
    timbre: ClickTimbre,
    output_name: Option<String>,
    stop_flag: Arc<AtomicBool>,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    thread::spawn(move || {
        let setup = (|| {
            let dev = find_output_device(output_name.as_deref())?;
            let out_sr = dev
                .default_output_config()
                .map_err(|e| e.to_string())?
                .sample_rate()
                .0;
            let clicks: Vec<ClickEvent> = (0..4)
                .map(|i| ClickEvent {
                    time_ms: 40.0 + (i as f64) * 320.0,
                    active_elapsed_ms: 0.0,
                    block_index: 0,
                    bar_index: 1,
                    beat_in_bar: i as u8,
                    is_count_in: false,
                    is_accent: i == 0,
                    is_audible: true,
                    is_scored_downbeat: false,
                    bpm: 120,
                    subdivision: Subdivision::Quarter,
                })
                .collect();
            let mut synth = ClickSynthesizer::from_clicks_with_timbre(&clicks, 1380.0, out_sr, timbre);
            let finished = Arc::new(AtomicBool::new(false));
            let fin_clone = Arc::clone(&finished);

            let (stream, _) = build_output_stream(&dev, None, None, move || {
                let (s, _) = synth.next_sample();
                if synth.is_finished() {
                    fin_clone.store(true, Ordering::Relaxed);
                }
                s
            })?;
            stream
                .play()
                .map_err(|e| format!("Не удалось воспроизвести тембр: {e}"))?;
            Ok((stream, finished))
        })();

        match setup {
            Ok((stream, finished)) => {
                let _ = ready_tx.send(Ok(()));
                while !finished.load(Ordering::Relaxed) && !stop_flag.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(20));
                }
                drop(stream);
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
            }
        }
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток превью тембра завершился неожиданно".to_string())?
}

/// Runs a continuous "tuner-style" live latency calibration loop: plays a steady click
/// and scores every hit in real time using the live `tuner_latency_bits` slider value
/// without restarting the audio streams.
#[allow(clippy::too_many_arguments)]
pub fn spawn_tuner_calibration(
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    preferred_buffer_frames: Option<u32>,
    bpm: u16,
    timbre: ClickTimbre,
    noise_floor_db: f32,
    detector_sensitivity: f32,
    tuner_latency_bits: Arc<AtomicU64>,
    stop_flag: Arc<AtomicBool>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
    app: AppHandle,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();

    thread::spawn(move || {
        let safe_bpm = bpm.clamp(60, 160);
        let setup = (|| {
            let in_dev = find_input_device(input_name.as_deref())?;
            let out_dev = find_output_device(output_name.as_deref())?;

            let out_sr = out_dev
                .default_output_config()
                .map_err(|e| e.to_string())?
                .sample_rate()
                .0;

            let sync_epoch = Instant::now();
            let in_sync = Arc::new(Mutex::new(None));
            let out_sync = Arc::new(Mutex::new(None));

            let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
            let (in_stream, in_sr) = build_input_stream(
                &in_dev,
                channel_index,
                preferred_buffer_frames,
                Some((Arc::clone(&in_sync), sync_epoch)),
                move |mono| {
                    let _ = rec_tx.send(mono.to_vec());
                },
            )?;

            let mut metro = LiveMetronome::new(
                out_sr,
                safe_bpm,
                4,
                vec![0, 1, 2, 3],
                GapClickMode::Off,
                Subdivision::Quarter,
                timbre,
                0,
            );

            let (click_tx, click_rx) = mpsc::channel::<ClickEvent>();
            let (out_stream, _) = build_output_stream(
                &out_dev,
                preferred_buffer_frames,
                Some((Arc::clone(&out_sync), sync_epoch)),
                move || {
                    let (s, ev) = metro.next_sample();
                    if let Some(c) = ev {
                        let _ = click_tx.send(c);
                    }
                    s
                },
            )?;

            in_stream.play().map_err(|e| e.to_string())?;
            out_stream.play().map_err(|e| e.to_string())?;

            Ok((in_stream, out_stream, in_sr, rec_rx, click_rx, in_sync, out_sync))
        })();

        let (in_stream, out_stream, in_sr, rec_rx, click_rx, in_sync, out_sync) = match setup {
            Ok(v) => {
                let _ = ready_tx.send(Ok(()));
                v
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e));
                return;
            }
        };

        let mut samples = Vec::<f32>::with_capacity((in_sr as usize) * 30);
        let mut pending_eval: VecDeque<(usize, ClickEvent)> = VecDeque::new();
        let mut rolling_raw: VecDeque<f64> = VecDeque::with_capacity(8);
        let mut beat_counter: usize = 0;

        let det_cfg = TransientDetectorConfig {
            noise_floor_db: noise_floor_db.clamp(-72.0, -18.0),
            threshold_multiplier: detector_sensitivity.clamp(1.1, 4.0),
            min_ioi_ms: 25.0,
            decay_mask_scale: 0.32,
            ..TransientDetectorConfig::default()
        };

        let mut stream_offset_resolved: Option<f64> = None;
        let mut diag_logged = false;

        while !stop_flag.load(Ordering::Relaxed) {
            while let Ok(chunk) = rec_rx.try_recv() {
                samples.extend_from_slice(&chunk);
            }

            let slider_ms = f64::from_bits(tuner_latency_bits.load(Ordering::Relaxed));

            if !diag_logged {
                let in_cbs = in_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                let out_cbs = out_sync
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.callbacks_seen))
                    .unwrap_or(0);
                if in_cbs >= 5 && out_cbs >= 5 {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                        diag_logged = true;
                        build_and_store_diagnostics(
                            "tuner_calibration",
                            &in_sync,
                            &out_sync,
                            off,
                            slider_ms,
                            slider_ms + off,
                            &last_diag,
                        );
                    }
                } else if stream_offset_resolved.is_none() {
                    if let Some(off) = compute_stream_start_offset_ms(&in_sync, &out_sync) {
                        stream_offset_resolved = Some(off);
                    }
                }
            }

            let stream_off = stream_offset_resolved.unwrap_or(0.0);
            let effective_latency_ms = slider_ms + stream_off;

            while let Ok(ev) = click_rx.try_recv() {
                beat_counter += 1;
                let _ = app.emit("calibration:beat", beat_counter);
                pending_eval.push_back((beat_counter, ev));
            }

            let audio_ms = (samples.len() as f64) * 1000.0 / (in_sr.max(1) as f64);
            while let Some((_, front)) = pending_eval.front() {
                let needed_ms = front.time_ms + effective_latency_ms + 140.0;
                if audio_ms < needed_ms {
                    break;
                }
                let (b_num, click) = pending_eval.pop_front().unwrap();
                let res = score_live_beat(
                    &samples,
                    in_sr,
                    &click,
                    4,
                    effective_latency_ms,
                    2.0,
                    det_cfg,
                );

                let raw_delta_ms = res.delta_ms.map(|d| d + slider_ms);
                if let Some(raw) = raw_delta_ms {
                    if rolling_raw.len() >= 8 {
                        rolling_raw.pop_front();
                    }
                    rolling_raw.push_back(raw);
                }

                let matched_count = rolling_raw.len();
                let (rolling_mean_ms, jitter_ms) = if matched_count > 0 {
                    let mean_raw = rolling_raw.iter().sum::<f64>() / (matched_count as f64);
                    let var = rolling_raw
                        .iter()
                        .map(|x| (x - mean_raw).powi(2))
                        .sum::<f64>()
                        / (matched_count as f64);
                    (
                        Some(((mean_raw - slider_ms) * 10.0).round() / 10.0),
                        Some((var.sqrt() * 100.0).round() / 100.0),
                    )
                } else {
                    (None, None)
                };

                let payload = TunerHitPayload {
                    beat_num: b_num,
                    delta_ms: res.delta_ms.map(|d| (d * 10.0).round() / 10.0),
                    raw_delta_ms: raw_delta_ms.map(|d| (d * 10.0).round() / 10.0),
                    rolling_mean_ms,
                    jitter_ms,
                    matched_count,
                    is_missed: res.is_missed,
                    current_latency_ms: (slider_ms * 10.0).round() / 10.0,
                };
                let _ = app.emit("calibration:tuner-hit", payload);
            }

            thread::sleep(Duration::from_millis(20));
        }

        drop(out_stream);
        drop(in_stream);
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток тюнера калибровки завершился неожиданно".to_string())?
}
