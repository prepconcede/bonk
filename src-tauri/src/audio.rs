use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Device, Sample, SampleFormat, Stream, StreamConfig};
use rhythm_core::{
    analyze_session, estimate_calibration_latency, ClickEvent, ClickSynthesizer, ClickTimbre,
    SessionPlan, SessionReport, Subdivision,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::db::Database;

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
    pub subdivision: Subdivision,
    pub next_subdivision: Option<Subdivision>,
    pub elapsed_ms: f64,
    pub total_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationResult {
    pub latency_ms: f64,
    pub matched_taps: usize,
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
    mut on_mono: F,
) -> Result<(Stream, u32), String>
where
    F: FnMut(&[f32]) + Send + 'static,
{
    let supported = device
        .default_input_config()
        .map_err(|e| format!("Ошибка конфигурации входа: {e}"))?;
    let sample_format = supported.sample_format();
    let sample_rate = supported.sample_rate().0;
    let channels = supported.channels() as usize;
    let ch = channel_index.min(channels.saturating_sub(1));
    let config: StreamConfig = supported.into();

    let err_fn = |err| eprintln!("Input stream error: {err}");

    let stream = match sample_format {
        SampleFormat::F32 => {
            let mut mono = Vec::with_capacity(2048);
            device.build_input_stream(
                &config,
                move |data: &[f32], _| {
                    mono.clear();
                    for frame in data.chunks(channels) {
                        mono.push(frame[ch]);
                    }
                    on_mono(&mono);
                },
                err_fn,
                None,
            )
        }
        SampleFormat::I16 => {
            let mut mono = Vec::with_capacity(2048);
            device.build_input_stream(
                &config,
                move |data: &[i16], _| {
                    mono.clear();
                    for frame in data.chunks(channels) {
                        mono.push(frame[ch].to_sample::<f32>());
                    }
                    on_mono(&mono);
                },
                err_fn,
                None,
            )
        }
        SampleFormat::U16 => {
            let mut mono = Vec::with_capacity(2048);
            device.build_input_stream(
                &config,
                move |data: &[u16], _| {
                    mono.clear();
                    for frame in data.chunks(channels) {
                        mono.push(frame[ch].to_sample::<f32>());
                    }
                    on_mono(&mono);
                },
                err_fn,
                None,
            )
        }
        other => return Err(format!("Неподдерживаемый формат сэмплов входа: {other:?}")),
    }
    .map_err(|e| format!("Не удалось открыть аудиовход: {e}"))?;

    Ok((stream, sample_rate))
}

fn build_output_stream<F>(device: &Device, mut next_mono: F) -> Result<(Stream, u32), String>
where
    F: FnMut() -> f32 + Send + 'static,
{
    let supported = device
        .default_output_config()
        .map_err(|e| format!("Ошибка конфигурации выхода: {e}"))?;
    let sample_format = supported.sample_format();
    let sample_rate = supported.sample_rate().0;
    let channels = supported.channels() as usize;
    let config: StreamConfig = supported.into();

    let err_fn = |err| eprintln!("Output stream error: {err}");

    let stream = match sample_format {
        SampleFormat::F32 => device.build_output_stream(
            &config,
            move |data: &mut [f32], _| {
                for frame in data.chunks_mut(channels) {
                    let s = next_mono();
                    for out in frame.iter_mut() {
                        *out = s;
                    }
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::I16 => device.build_output_stream(
            &config,
            move |data: &mut [i16], _| {
                for frame in data.chunks_mut(channels) {
                    let s: i16 = next_mono().to_sample();
                    for out in frame.iter_mut() {
                        *out = s;
                    }
                }
            },
            err_fn,
            None,
        ),
        SampleFormat::U16 => device.build_output_stream(
            &config,
            move |data: &mut [u16], _| {
                for frame in data.chunks_mut(channels) {
                    let s: u16 = next_mono().to_sample();
                    for out in frame.iter_mut() {
                        *out = s;
                    }
                }
            },
            err_fn,
            None,
        ),
        other => return Err(format!("Неподдерживаемый формат сэмплов выхода: {other:?}")),
    }
    .map_err(|e| format!("Не удалось открыть аудиовыход: {e}"))?;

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
            let (stream, _sr) = build_input_stream(&dev, channel_index, move |mono| {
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

    let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
    let (in_stream, in_sr) = build_input_stream(&in_dev, channel_index, move |mono| {
        let _ = rec_tx.send(mono.to_vec());
    })?;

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

    let (out_stream, _) = build_output_stream(&out_dev, move || {
        let (s, triggered) = synth.next_sample();
        if let Some(idx) = triggered {
            let _ = beat_tx.send(idx + 1);
        }
        if synth.is_finished() {
            fin_clone.store(true, Ordering::Relaxed);
        }
        s
    })?;

    in_stream.play().map_err(|e| e.to_string())?;
    out_stream.play().map_err(|e| e.to_string())?;

    let mut samples = Vec::<f32>::with_capacity((in_sr as usize) * 8);
    while !finished.load(Ordering::Relaxed) {
        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }
        thread::sleep(Duration::from_millis(20));
    }
    thread::sleep(Duration::from_millis(120));

    drop(out_stream);
    drop(in_stream);
    while let Ok(chunk) = rec_rx.try_recv() {
        samples.extend_from_slice(&chunk);
    }
    let _ = beat_thread.join();

    let (latency_ms, matched_taps) = estimate_calibration_latency(&samples, in_sr, &click_times_ms)
        .ok_or_else(|| {
            "Не удалось распознать достаточно ударов. Проверь входной канал, уровень сигнала и постучи ровнее под клик."
                .to_string()
        })?;

    Ok(CalibrationResult {
        latency_ms: (latency_ms * 10.0).round() / 10.0,
        matched_taps,
    })
}

/// Spawns the full training session on a dedicated audio thread, emitting live ticks and final report.
pub fn spawn_training_session(
    plan: SessionPlan,
    input_name: Option<String>,
    output_name: Option<String>,
    channel_index: usize,
    latency_offset_ms: f64,
    level_bits: Arc<AtomicU32>,
    stop_flag: Arc<AtomicBool>,
    db: Arc<Database>,
    last_audio: Arc<Mutex<Option<LastSessionAudio>>>,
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

            let (rec_tx, rec_rx) = mpsc::channel::<Vec<f32>>();
            let level_clone = Arc::clone(&level_bits);

            let (in_stream, in_sr) = build_input_stream(&in_dev, channel_index, move |mono| {
                let peak = mono.iter().fold(0.0_f32, |acc, &x| acc.max(x.abs()));
                let prev = f32::from_bits(level_clone.load(Ordering::Relaxed));
                level_clone.store(peak.max(prev * 0.80).to_bits(), Ordering::Relaxed);
                let _ = rec_tx.send(mono.to_vec());
            })?;

            let mut synth = ClickSynthesizer::from_clicks_with_timbre(
                &plan.clicks,
                plan.total_duration_ms,
                out_sr,
                plan.config.click_timbre,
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
                            subdivision: ev.subdivision,
                            next_subdivision,
                            elapsed_ms: ev.active_elapsed_ms,
                            total_ms,
                        };
                        let _ = app_cb.emit("session:tick", payload);
                    }
                }
            });

            let (out_stream, _) = build_output_stream(&out_dev, move || {
                let (s, triggered) = synth.next_sample();
                elapsed_clone.store(synth.current_sample, Ordering::Relaxed);

                if let Some(ev_idx) = triggered {
                    let _ = tick_tx.send(ev_idx);
                }

                if synth.is_finished() {
                    fin_clone.store(true, Ordering::Relaxed);
                }
                s
            })?;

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
            ))
        })();

        let (in_stream, out_stream, in_sr, out_sr, rec_rx, tick_thread, finished, elapsed_samples) =
            match setup {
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

        while !finished.load(Ordering::Relaxed) && !stop_flag.load(Ordering::Relaxed) {
            while let Ok(chunk) = rec_rx.try_recv() {
                samples.extend_from_slice(&chunk);
            }
            thread::sleep(Duration::from_millis(25));
        }

        // Wait a tiny tail so the very last beat's audio arrives in the input buffer
        thread::sleep(Duration::from_millis(160));

        drop(out_stream);
        drop(in_stream);
        level_bits.store(0.0_f32.to_bits(), Ordering::Relaxed);

        while let Ok(chunk) = rec_rx.try_recv() {
            samples.extend_from_slice(&chunk);
        }
        let _ = tick_thread.join();

        let played_ms = if stop_flag.load(Ordering::Relaxed) {
            let s = elapsed_samples.load(Ordering::Relaxed);
            Some((s as f64) * 1000.0 / (out_sr as f64))
        } else {
            None
        };

        let mut report: SessionReport = analyze_session(
            &plan,
            &samples,
            in_sr,
            latency_offset_ms,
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
                latency_offset_ms,
            });
        }

        let _ = app.emit("session:complete", report);
    });

    ready_rx
        .recv()
        .map_err(|_| "Поток сессии завершился неожиданно".to_string())?
}

/// Plays a ~2 second mixed snippet (recorded DI aligned by latency + synthesized metronome click)
/// centered around `target_ms` so the user can hear their timing miss in context.
pub fn spawn_beat_snippet(
    last_audio: &LastSessionAudio,
    target_ms: f64,
    output_name: Option<String>,
    stop_flag: Arc<AtomicBool>,
) -> Result<(), String> {
    let window_start_ms = (target_ms - 1000.0).max(0.0);
    let window_end_ms = target_ms + 1000.0;
    let duration_ms = (window_end_ms - window_start_ms).max(200.0);

    let out_dev = find_output_device(output_name.as_deref())?;
    let out_sr = out_dev
        .default_output_config()
        .map_err(|e| e.to_string())?
        .sample_rate()
        .0;

    let total_out_samples = ((duration_ms / 1000.0) * (out_sr as f64)).round() as usize;
    let in_sr = last_audio.sample_rate.max(1) as f64;
    let in_samples = &last_audio.samples;

    // Extract & linearly resample latency-aligned DI slice
    let mut di = vec![0.0_f32; total_out_samples];
    let mut peak = 0.0_f32;
    for (i, slot) in di.iter_mut().enumerate() {
        let t_ms = window_start_ms + (i as f64) * 1000.0 / (out_sr as f64);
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

    // Gentle normalization so quiet DI is clearly audible alongside the click
    let di_gain = if peak > 1e-4 {
        (0.65 / peak).min(6.0)
    } else {
        1.0
    };

    // Build clicks in snippet coordinates (force audible so user hears the reference grid)
    let snippet_clicks: Vec<ClickEvent> = last_audio
        .plan
        .clicks
        .iter()
        .filter(|c| c.time_ms >= window_start_ms && c.time_ms <= window_end_ms)
        .map(|c| {
            let mut copy = c.clone();
            copy.time_ms -= window_start_ms;
            copy.is_audible = true;
            copy
        })
        .collect();

    let mut synth = ClickSynthesizer::from_clicks_with_timbre(
        &snippet_clicks,
        duration_ms,
        out_sr,
        last_audio.plan.config.click_timbre,
    );
    let fade_len = ((0.015 * out_sr as f32) as usize).max(1);
    let mut mixed = Vec::with_capacity(total_out_samples);

    for (i, &s_di) in di.iter().enumerate() {
        let (s_click, _) = synth.next_sample();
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
        let m = (s_di * di_gain * 0.72 + s_click * 0.65) * env;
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

            let (stream, _) = build_output_stream(&dev, move || {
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

            let (stream, _) = build_output_stream(&dev, move || {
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
