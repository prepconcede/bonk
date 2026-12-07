use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024; // 2 MB auto-rotation

struct FileLogger {
    path: PathBuf,
    file: Mutex<Option<File>>,
}

static LOGGER: OnceLock<FileLogger> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogInfo {
    pub log_path: String,
    pub recent_lines: String,
}

pub fn init(app_data_dir: &Path) {
    let logs_dir = app_data_dir.join("logs");
    let _ = fs::create_dir_all(&logs_dir);
    let path = logs_dir.join("bonk.log");

    // Simple rotation if log exceeds 2 MB
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            let backup = logs_dir.join("bonk.prev.log");
            let _ = fs::rename(&path, &backup);
        }
    }

    let file = OpenOptions::new().create(true).append(true).open(&path).ok();

    let _ = LOGGER.set(FileLogger {
        path,
        file: Mutex::new(file),
    });

    log_info(&format!(
        "=== Bonk v{} started (os={}, arch={}) ===",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    ));
}

pub fn log_info(msg: &str) {
    write_line("INFO", msg);
}

pub fn log_warn(msg: &str) {
    write_line("WARN", msg);
}

pub fn log_error(msg: &str) {
    write_line("ERROR", msg);
}

fn write_line(level: &str, msg: &str) {
    let ts = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[{ts}] [{level}] {msg}\n");
    if let Some(logger) = LOGGER.get() {
        if let Ok(mut guard) = logger.file.lock() {
            if let Some(f) = guard.as_mut() {
                let _ = f.write_all(line.as_bytes());
                let _ = f.flush();
            }
        }
    }
}

pub fn get_log_info(max_lines: usize) -> LogInfo {
    let Some(logger) = LOGGER.get() else {
        return LogInfo {
            log_path: String::new(),
            recent_lines: String::new(),
        };
    };

    let content = fs::read_to_string(&logger.path).unwrap_or_default();
    let lines: Vec<&str> = content.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    let recent_lines = lines[start..].join("\n");

    LogInfo {
        log_path: logger.path.to_string_lossy().to_string(),
        recent_lines,
    }
}

pub fn open_logs_folder() -> Result<(), String> {
    let logger = LOGGER
        .get()
        .ok_or_else(|| "Логгер ещё не инициализирован".to_string())?;
    let dir = logger
        .path
        .parent()
        .ok_or_else(|| "Не удалось определить папку логов".to_string())?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть Проводник: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть Finder: {e}"))?;
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = dir;
        Ok(())
    }
}
