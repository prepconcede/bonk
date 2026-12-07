mod audio;
mod db;
mod logger;
mod updater;

use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use audio::{
    AudioDevicesInfo, AudioStreamDiagnostics, CalibrationResult, LastSessionAudio,
    LoopbackCalibrationResult,
};
use db::{Database, SessionSummary};
use logger::LogInfo;
use updater::UpdateInfo;
use rhythm_core::{
    build_report, extract_waveform_slice, generate_session_plan, BeatResult, ClickTimbre,
    GamificationSummary, HistoryAnalytics, SessionConfig, SessionReport, WaveformSlice,
};
use tauri::{AppHandle, Manager, State};

struct AppState {
    db: Arc<Database>,
    monitor_stop: Mutex<Option<Arc<AtomicBool>>>,
    session_stop: Mutex<Option<Arc<AtomicBool>>>,
    snippet_stop: Mutex<Option<Arc<AtomicBool>>>,
    tuner_stop: Mutex<Option<Arc<AtomicBool>>>,
    tuner_latency_bits: Arc<AtomicU64>,
    input_level_bits: Arc<AtomicU32>,
    live_bpm: Arc<AtomicU16>,
    last_audio: Arc<Mutex<Option<LastSessionAudio>>>,
    last_diag: Arc<Mutex<Option<AudioStreamDiagnostics>>>,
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

    fn stop_tuner_inner(&self) {
        if let Ok(mut guard) = self.tuner_stop.lock() {
            if let Some(flag) = guard.take() {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }
}

#[tauri::command]
fn list_audio_devices() -> Result<AudioDevicesInfo, String> {
    let res = audio::list_audio_devices();
    match &res {
        Ok(info) => logger::log_info(&format!(
            "list_audio_devices: {} inputs, {} outputs (default_in={:?}, default_out={:?})",
            info.inputs.len(),
            info.outputs.len(),
            info.default_input,
            info.default_output
        )),
        Err(e) => logger::log_error(&format!("list_audio_devices failed: {e}")),
    }
    res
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
) -> Result<Option<f64>, String> {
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
    buffer_size_frames: Option<u32>,
) -> Result<CalibrationResult, String> {
    state.stop_monitor_inner();
    state.stop_session_inner();
    state.stop_tuner_inner();

    let in_name = input_device.clone();
    let out_name = output_device.clone();
    let last_diag = Arc::clone(&state.last_diag);
    let res = tauri::async_runtime::spawn_blocking(move || {
        audio::run_calibration_blocking(
            Some(in_name),
            Some(out_name),
            channel_index,
            buffer_size_frames,
            last_diag,
            app,
        )
    })
    .await
    .map_err(|e| format!("Ошибка потока калибровки: {e}"))??;

    state
        .db
        .set_calibration(&input_device, &output_device, res.latency_ms)?;

    Ok(res)
}

#[tauri::command]
async fn run_loopback_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
    input_device: String,
    output_device: String,
    channel_index: usize,
    buffer_size_frames: Option<u32>,
) -> Result<LoopbackCalibrationResult, String> {
    state.stop_monitor_inner();
    state.stop_session_inner();
    state.stop_tuner_inner();

    let in_name = input_device.clone();
    let out_name = output_device.clone();
    let last_diag = Arc::clone(&state.last_diag);
    let res = tauri::async_runtime::spawn_blocking(move || {
        audio::run_loopback_calibration_blocking(
            Some(in_name),
            Some(out_name),
            channel_index,
            buffer_size_frames,
            last_diag,
            app,
        )
    })
    .await
    .map_err(|e| format!("Ошибка потока loopback-калибровки: {e}"))??;

    state
        .db
        .set_calibration(&input_device, &output_device, res.latency_ms)?;

    Ok(res)
}

#[tauri::command]
fn start_tuner_calibration(
    app: AppHandle,
    state: State<'_, AppState>,
    input_device: Option<String>,
    output_device: Option<String>,
    channel_index: usize,
    buffer_size_frames: Option<u32>,
    initial_latency_ms: f64,
    bpm: Option<u16>,
    click_timbre: Option<ClickTimbre>,
    noise_floor_db: Option<f32>,
    detector_sensitivity: Option<f32>,
) -> Result<(), String> {
    state.stop_monitor_inner();
    state.stop_session_inner();
    state.stop_snippet_inner();
    state.stop_tuner_inner();

    let clamped = initial_latency_ms.clamp(-50.0, 200.0);
    state
        .tuner_latency_bits
        .store(clamped.to_bits(), Ordering::Relaxed);
    let stop_flag = Arc::new(AtomicBool::new(false));

    audio::spawn_tuner_calibration(
        input_device,
        output_device,
        channel_index,
        buffer_size_frames,
        bpm.unwrap_or(100),
        click_timbre.unwrap_or(ClickTimbre::Sine),
        noise_floor_db.unwrap_or(-48.0),
        detector_sensitivity.unwrap_or(1.8),
        Arc::clone(&state.tuner_latency_bits),
        Arc::clone(&stop_flag),
        Arc::clone(&state.last_diag),
        app,
    )?;

    if let Ok(mut guard) = state.tuner_stop.lock() {
        *guard = Some(stop_flag);
    }
    Ok(())
}

#[tauri::command]
fn set_tuner_latency(state: State<'_, AppState>, latency_ms: f64) {
    let clamped = latency_ms.clamp(-50.0, 200.0);
    state
        .tuner_latency_bits
        .store(clamped.to_bits(), Ordering::Relaxed);
}

#[tauri::command]
fn stop_tuner_calibration(state: State<'_, AppState>) {
    state.stop_tuner_inner();
}

#[tauri::command]
fn get_audio_diagnostics(state: State<'_, AppState>) -> Option<AudioStreamDiagnostics> {
    state.last_diag.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn start_session(
    app: AppHandle,
    state: State<'_, AppState>,
    config: SessionConfig,
    input_device: Option<String>,
    output_device: Option<String>,
    channel_index: usize,
    buffer_size_frames: Option<u32>,
    latency_offset_ms: f64,
) -> Result<(), String> {
    state.stop_monitor_inner();
    state.stop_session_inner();
    state.stop_snippet_inner();
    state.stop_tuner_inner();

    logger::log_info(&format!(
        "start_session: mode={:?}, min_bpm={}, max_bpm={}, start_bpm={:?}, subs={:?}, tol={}ms, in={:?} ch={}, out={:?}, buf={:?}, latency={}ms",
        config.training_mode,
        config.min_bpm,
        config.max_bpm,
        config.start_bpm,
        config.subdivisions,
        config.tolerance_ms,
        input_device,
        channel_index,
        output_device,
        buffer_size_frames,
        latency_offset_ms
    ));

    let stop_flag = Arc::new(AtomicBool::new(false));

    let start_res = if config.training_mode.is_continuous_live() {
        audio::spawn_live_session(
            config,
            input_device,
            output_device,
            channel_index,
            buffer_size_frames,
            latency_offset_ms,
            Arc::clone(&state.input_level_bits),
            Arc::clone(&stop_flag),
            Arc::clone(&state.live_bpm),
            Arc::clone(&state.db),
            Arc::clone(&state.last_audio),
            Arc::clone(&state.last_diag),
            app,
        )
    } else {
        let plan = generate_session_plan(&config, None);
        audio::spawn_training_session(
            plan,
            input_device,
            output_device,
            channel_index,
            buffer_size_frames,
            latency_offset_ms,
            Arc::clone(&state.input_level_bits),
            Arc::clone(&stop_flag),
            Arc::clone(&state.db),
            Arc::clone(&state.last_audio),
            Arc::clone(&state.last_diag),
            app,
        )
    };

    if let Err(ref e) = start_res {
        logger::log_error(&format!("start_session failed: {e}"));
    }
    start_res?;

    if let Ok(mut guard) = state.session_stop.lock() {
        *guard = Some(stop_flag);
    }

    Ok(())
}

#[tauri::command]
fn set_live_bpm(state: State<'_, AppState>, bpm: u16) {
    state.live_bpm.store(bpm.clamp(30, 300), Ordering::Relaxed);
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
fn clear_sessions(state: State<'_, AppState>) -> Result<usize, String> {
    if let Ok(mut slot) = state.last_audio.lock() {
        *slot = None;
    }
    let count = state.db.clear_all_sessions()?;
    logger::log_info(&format!("clear_sessions: deleted {count} sessions"));
    Ok(count)
}

#[tauri::command]
fn get_history_analytics(
    state: State<'_, AppState>,
    only_downbeats: Option<bool>,
) -> Result<HistoryAnalytics, String> {
    state
        .db
        .get_history_analytics(40, only_downbeats.unwrap_or(false))
}

#[tauri::command]
fn get_gamification(state: State<'_, AppState>) -> Result<GamificationSummary, String> {
    state.db.get_gamification_summary()
}

#[tauri::command]
fn send_practice_notification(title: String, body: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let esc = |s: &str| s.replace('\'', "''").replace('\r', " ").replace('\n', " ");
        let t = esc(&title);
        let b = esc(&body);
        let script = format!(
            "Add-Type -AssemblyName System.Windows.Forms; \
             Add-Type -AssemblyName System.Drawing; \
             $n = New-Object System.Windows.Forms.NotifyIcon; \
             $n.Icon = [System.Drawing.SystemIcons]::Information; \
             $n.BalloonTipIcon = 'Info'; \
             $n.BalloonTipTitle = '{t}'; \
             $n.BalloonTipText = '{b}'; \
             $n.Visible = $true; \
             $n.ShowBalloonTip(6000); \
             Start-Sleep -Milliseconds 6500; \
             $n.Dispose()"
        );
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Не удалось показать уведомление: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            esc(&body),
            esc(&title)
        );
        std::process::Command::new("osascript")
            .args(["-e", &script])
            .spawn()
            .map_err(|e| format!("Не удалось показать уведомление: {e}"))?;
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (title, body);
        Ok(())
    }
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
        report.training_mode,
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
    mode: Option<String>,
    speed: Option<f64>,
    output_device: Option<String>,
) -> Result<(), String> {
    state.stop_snippet_inner();

    let half_window_ms = if mode.as_deref() == Some("context") {
        1000.0
    } else {
        130.0
    };
    let play_speed = speed.unwrap_or(1.0).clamp(0.25, 1.0);

    let stop_flag = Arc::new(AtomicBool::new(false));
    {
        let guard = state.last_audio.lock().map_err(|e| e.to_string())?;
        let audio = guard
            .as_ref()
            .ok_or_else(|| "Аудио этой сессии недоступно в памяти".to_string())?;
        audio::spawn_beat_snippet(
            audio,
            target_ms,
            half_window_ms,
            play_speed,
            output_device,
            Arc::clone(&stop_flag),
        )?;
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

#[tauri::command]
fn get_log_info() -> LogInfo {
    logger::get_log_info(50)
}

#[tauri::command]
fn open_logs_folder() -> Result<(), String> {
    logger::open_logs_folder()
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(updater::check_for_updates_blocking)
        .await
        .map_err(|e| format!("Ошибка проверки обновлений: {e}"))?
}

#[tauri::command]
async fn install_update(app: AppHandle, download_url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || updater::install_update_blocking(&download_url, &app))
        .await
        .map_err(|e| format!("Ошибка установки обновления: {e}"))?
}

#[tauri::command]
fn open_release_url(url: String) -> Result<(), String> {
    updater::open_external_url(&url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Cannot resolve app_data_dir: {e}"))?;
            logger::init(&data_dir);
            updater::cleanup_old_binary();
            let db_path = data_dir.join("bonk.db");
            let db = Database::open(&db_path).map_err(|e| {
                logger::log_error(&format!("Database open failed: {e}"));
                e
            })?;

            app.manage(AppState {
                db: Arc::new(db),
                monitor_stop: Mutex::new(None),
                session_stop: Mutex::new(None),
                snippet_stop: Mutex::new(None),
                tuner_stop: Mutex::new(None),
                tuner_latency_bits: Arc::new(AtomicU64::new(0.0_f64.to_bits())),
                input_level_bits: Arc::new(AtomicU32::new(0.0_f32.to_bits())),
                live_bpm: Arc::new(AtomicU16::new(90)),
                last_audio: Arc::new(Mutex::new(None)),
                last_diag: Arc::new(Mutex::new(None)),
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
            run_loopback_calibration,
            start_tuner_calibration,
            set_tuner_latency,
            stop_tuner_calibration,
            get_audio_diagnostics,
            start_session,
            set_live_bpm,
            stop_session,
            list_sessions,
            get_session_report,
            delete_session,
            clear_sessions,
            get_history_analytics,
            get_gamification,
            send_practice_notification,
            get_log_info,
            open_logs_folder,
            check_for_updates,
            install_update,
            open_release_url,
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
