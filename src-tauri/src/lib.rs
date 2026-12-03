mod audio;
mod db;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use audio::{AudioDevicesInfo, CalibrationResult, LastSessionAudio};
use db::{Database, SessionSummary};
use rhythm_core::{
    build_report, extract_waveform_slice, generate_session_plan, BeatResult, ClickTimbre,
    HistoryAnalytics, SessionConfig, SessionReport, WaveformSlice,
};
use tauri::{AppHandle, Manager, State};

struct AppState {
    db: Arc<Database>,
    monitor_stop: Mutex<Option<Arc<AtomicBool>>>,
    session_stop: Mutex<Option<Arc<AtomicBool>>>,
    snippet_stop: Mutex<Option<Arc<AtomicBool>>>,
    input_level_bits: Arc<AtomicU32>,
    last_audio: Arc<Mutex<Option<LastSessionAudio>>>,
}

impl AppState {
    fn stop_monitor_inner(&self) {
        if let Ok(mut guard) = self.monitor_stop.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    fn stop_session_inner(&self) {
        if let Ok(mut guard) = self.session_stop.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    fn stop_snippet_inner(&self) {
        if let Ok(mut guard) = self.snippet_stop.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }
}

#[tauri::command]
fn list_audio_devices() -> Result<AudioDevicesInfo, String> {
    audio::list_audio_devices()
}

#[tauri::command]
fn start_input_monitor(
    state: State<'_, AppState>,
    input_device: Option<String>,
    channel_index: usize,
) -> Result<(), String> {
    state.stop_monitor_inner();
    let stop_flag = Arc::new(AtomicBool::new(false));
    audio::spawn_input_monitor(
        input_device,
        channel_index,
        Arc::clone(&state.input_level_bits),
        Arc::clone(&stop_flag),
    )?;
    if let Ok(mut guard) = state.monitor_stop.lock() {
        *guard = Some(stop_flag);
    }
    Ok(())
}

#[tauri::command]
fn stop_input_monitor(state: State<'_, AppState>) {
    state.stop_monitor_inner();
}

#[tauri::command]
fn get_input_level(state: State<'_, AppState>) -> f32 {
    f32::from_bits(state.input_level_bits.load(Ordering::Relaxed))
}

#[tauri::command]
fn get_calibration(
    state: State<'_, AppState>,
    input_device: String,
    output_device: String,
) -> Result<f64, String> {
    state.db.get_calibration(&input_device, &output_device)
}

#[tauri::command]
fn set_calibration(
    state: State<'_, AppState>,
    input_device: String,
    output_device: String,
    latency_ms: f64,
) -> Result<(), String> {
    state
        .db
        .set_calibration(&input_device, &output_device, latency_ms)
}

#[tauri::command]
async fn run_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
    input_device: String,
    output_device: String,
    channel_index: usize,
) -> Result<CalibrationResult, String> {
    state.stop_monitor_inner();
    state.stop_session_inner();

    let in_name = input_device.clone();
    let out_name = output_device.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        audio::run_calibration_blocking(Some(in_name), Some(out_name), channel_index, app)
    })
    .await
    .map_err(|e| format!("Ошибка потока калибровки: {e}"))??;

    state
        .db
        .set_calibration(&input_device, &output_device, res.latency_ms)?;

    Ok(res)
}

#[tauri::command]
fn start_session(
    app: AppHandle,
    state: State<'_, AppState>,
    config: SessionConfig,
    input_device: Option<String>,
    output_device: Option<String>,
    channel_index: usize,
    latency_offset_ms: f64,
) -> Result<(), String> {
    state.stop_monitor_inner();
    state.stop_session_inner();
    state.stop_snippet_inner();

    let plan = generate_session_plan(&config, None);
    let stop_flag = Arc::new(AtomicBool::new(false));

    audio::spawn_training_session(
        plan,
        input_device,
        output_device,
        channel_index,
        latency_offset_ms,
        Arc::clone(&state.input_level_bits),
        Arc::clone(&stop_flag),
        Arc::clone(&state.db),
        Arc::clone(&state.last_audio),
        app,
    )?;

    if let Ok(mut guard) = state.session_stop.lock() {
        *guard = Some(stop_flag);
    }

    Ok(())
}

#[tauri::command]
fn stop_session(state: State<'_, AppState>) {
    state.stop_session_inner();
}

#[tauri::command]
fn list_sessions(state: State<'_, AppState>) -> Result<Vec<SessionSummary>, String> {
    state.db.list_sessions()
}

#[tauri::command]
fn get_session_report(
    state: State<'_, AppState>,
    session_id: i64,
) -> Result<Option<SessionReport>, String> {
    state.db.get_session_report(session_id)
}

#[tauri::command]
fn delete_session(state: State<'_, AppState>, session_id: i64) -> Result<(), String> {
    state.db.delete_session(session_id)
}

#[tauri::command]
fn get_history_analytics(state: State<'_, AppState>) -> Result<HistoryAnalytics, String> {
    state.db.get_history_analytics(20)
}

#[tauri::command]
fn recalculate_report(
    report: SessionReport,
    new_tolerance_ms: f64,
) -> SessionReport {
    let beats: Vec<BeatResult> = report.beats;
    build_report(
        report.id,
        report.started_at,
        report.duration_sec,
        report.min_bpm,
        report.max_bpm,
        new_tolerance_ms.max(1.0),
        beats,
    )
}

#[tauri::command]
fn has_session_audio(state: State<'_, AppState>, session_id: Option<i64>) -> bool {
    if let Ok(guard) = state.last_audio.lock() {
        if let Some(ref audio) = *guard {
            return audio.session_id == session_id && !audio.samples.is_empty();
        }
    }
    false
}

#[tauri::command]
fn get_beat_waveform(
    state: State<'_, AppState>,
    target_ms: f64,
    detected_ms: Option<f64>,
    tolerance_ms: f64,
) -> Result<WaveformSlice, String> {
    let guard = state.last_audio.lock().map_err(|e| e.to_string())?;
    let audio = guard
        .as_ref()
        .ok_or_else(|| "Аудио этой сессии недоступно в памяти".to_string())?;

    Ok(extract_waveform_slice(
        &audio.samples,
        audio.sample_rate,
        audio.latency_offset_ms,
        target_ms,
        detected_ms,
        tolerance_ms,
        130.0,
        180,
    ))
}

#[tauri::command]
fn play_beat_snippet(
    state: State<'_, AppState>,
    target_ms: f64,
    output_device: Option<String>,
) -> Result<(), String> {
    state.stop_snippet_inner();

    let stop_flag = Arc::new(AtomicBool::new(false));
    {
        let guard = state.last_audio.lock().map_err(|e| e.to_string())?;
        let audio = guard
            .as_ref()
            .ok_or_else(|| "Аудио этой сессии недоступно в памяти".to_string())?;
        audio::spawn_beat_snippet(audio, target_ms, output_device, Arc::clone(&stop_flag))?;
    }

    if let Ok(mut guard) = state.snippet_stop.lock() {
        *guard = Some(stop_flag);
    }
    Ok(())
}

#[tauri::command]
fn stop_beat_snippet(state: State<'_, AppState>) {
    state.stop_snippet_inner();
}

#[tauri::command]
fn preview_click_timbre(
    state: State<'_, AppState>,
    timbre: ClickTimbre,
    output_device: Option<String>,
) -> Result<(), String> {
    state.stop_snippet_inner();
    let stop_flag = Arc::new(AtomicBool::new(false));
    audio::spawn_timbre_preview(timbre, output_device, Arc::clone(&stop_flag))?;
    if let Ok(mut guard) = state.snippet_stop.lock() {
        *guard = Some(stop_flag);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Cannot resolve app_data_dir: {e}"))?;
            let db_path = data_dir.join("bonk.db");
            let db = Database::open(&db_path)?;

            app.manage(AppState {
                db: Arc::new(db),
                monitor_stop: Mutex::new(None),
                session_stop: Mutex::new(None),
                snippet_stop: Mutex::new(None),
                input_level_bits: Arc::new(AtomicU32::new(0.0_f32.to_bits())),
                last_audio: Arc::new(Mutex::new(None)),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_audio_devices,
            start_input_monitor,
            stop_input_monitor,
            get_input_level,
            get_calibration,
            set_calibration,
            run_calibration,
            start_session,
            stop_session,
            list_sessions,
            get_session_report,
            delete_session,
            get_history_analytics,
            recalculate_report,
            has_session_audio,
            get_beat_waveform,
            play_beat_snippet,
            stop_beat_snippet,
            preview_click_timbre,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Bonk application");
}
