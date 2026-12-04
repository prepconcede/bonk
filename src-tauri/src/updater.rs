use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::logger;

const GITHUB_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/prepconcede/bonk/releases/latest";
const ALLOWED_URL_PREFIX: &str = "https://github.com/prepconcede/bonk/";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub notes: String,
    pub can_auto_install: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

fn parse_semver(raw: &str) -> Option<(u32, u32, u32)> {
    let clean = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let main = clean.split('-').next()?;
    let mut parts = main.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    Some((major, minor, patch))
}

fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver(current), parse_semver(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

fn pick_platform_asset(assets: &[GhAsset]) -> (Option<String>, Option<String>, bool) {
    #[cfg(target_os = "windows")]
    {
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".exe") && a.name.to_lowercase().contains("win"))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".exe")))
        {
            return (
                Some(a.browser_download_url.clone()),
                Some(a.name.clone()),
                true,
            );
        }
        return (None, None, false);
    }

    #[cfg(target_os = "macos")]
    {
        let arch_hint = if cfg!(target_arch = "aarch64") {
            "aarch64"
        } else {
            "x64"
        };
        if let Some(a) = assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".dmg") && a.name.to_lowercase().contains(arch_hint))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".dmg")))
        {
            return (
                Some(a.browser_download_url.clone()),
                Some(a.name.clone()),
                false,
            );
        }
        return (None, None, false);
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = assets;
        (None, None, false)
    }
}

/// Removes the leftover `*.old` executable after a successful Windows self-update.
pub fn cleanup_old_binary() {
    #[cfg(target_os = "windows")]
    {
        if let Ok(exe) = std::env::current_exe() {
            let old_path = old_exe_path(&exe);
            if old_path.exists() {
                match fs::remove_file(&old_path) {
                    Ok(_) => logger::log_info(&format!(
                        "updater: cleaned up previous binary {}",
                        old_path.display()
                    )),
                    Err(e) => logger::log_info(&format!(
                        "updater: could not remove previous binary {}: {e}",
                        old_path.display()
                    )),
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn old_exe_path(exe: &std::path::Path) -> PathBuf {
    let mut os = exe.as_os_str().to_os_string();
    os.push(".old");
    PathBuf::from(os)
}

#[cfg(target_os = "windows")]
fn new_exe_path(exe: &std::path::Path) -> PathBuf {
    let mut os = exe.as_os_str().to_os_string();
    os.push(".new");
    PathBuf::from(os)
}

pub fn check_for_updates_blocking() -> Result<UpdateInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout_read(Duration::from_secs(10))
        .build();

    let resp = agent
        .get(GITHUB_LATEST_RELEASE_URL)
        .set("User-Agent", &format!("Bonk/{current_version}"))
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| format!("Не удалось проверить обновления: {e}"))?;

    let release: GhRelease = resp
        .into_json()
        .map_err(|e| format!("Ошибка разбора ответа GitHub Releases: {e}"))?;

    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();
    let has_update = is_newer_version(&current_version, &latest_version);
    let (download_url, asset_name, can_auto_install) = pick_platform_asset(&release.assets);

    logger::log_info(&format!(
        "updater: current={current_version}, latest={latest_version}, has_update={has_update}, asset={asset_name:?}"
    ));

    Ok(UpdateInfo {
        current_version,
        latest_version,
        has_update,
        release_url: release.html_url,
        download_url,
        asset_name,
        notes: release.body.unwrap_or_default(),
        can_auto_install,
    })
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    if !url.starts_with(ALLOWED_URL_PREFIX)
        && !url.starts_with("https://objects.githubusercontent.com/")
    {
        return Err("Разрешены только ссылки релизов Bonk на GitHub".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }
}

pub fn install_update_blocking(download_url: &str, app: &AppHandle) -> Result<(), String> {
    if !download_url.starts_with(ALLOWED_URL_PREFIX)
        && !download_url.starts_with("https://objects.githubusercontent.com/")
    {
        return Err("Недопустимый URL загрузки обновления".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        open_external_url(download_url)
    }

    #[cfg(target_os = "windows")]
    {
        let current_exe =
            std::env::current_exe().map_err(|e| format!("Не удалось определить путь к Bonk.exe: {e}"))?;
        let exe_str = current_exe.to_string_lossy().to_lowercase();
        if exe_str.contains("\\target\\debug\\") {
            return Err(
                "Автообновление работает только в собранном portable Bonk.exe (сейчас запущен dev-режим)."
                    .to_string(),
            );
        }

        let new_path = new_exe_path(&current_exe);
        let old_path = old_exe_path(&current_exe);

        logger::log_info(&format!(
            "updater: downloading update from {download_url} to {}",
            new_path.display()
        ));

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(120))
            .build();

        let resp = agent
            .get(download_url)
            .set("User-Agent", &format!("Bonk/{}", env!("CARGO_PKG_VERSION")))
            .call()
            .map_err(|e| format!("Ошибка загрузки обновления: {e}"))?;

        let total_bytes = resp
            .header("Content-Length")
            .and_then(|v| v.parse::<u64>().ok());

        let mut reader = resp.into_reader();
        let mut out = File::create(&new_path)
            .map_err(|e| format!("Не удалось создать временный файл обновления рядом с Bonk.exe: {e}"))?;

        let mut buf = [0u8; 64 * 1024];
        let mut downloaded: u64 = 0;
        let mut header_checked = false;
        let mut last_emitted_pct: Option<u8> = None;

        loop {
            let n = reader.read(&mut buf).map_err(|e| {
                let _ = fs::remove_file(&new_path);
                format!("Ошибка чтения потока загрузки: {e}")
            })?;
            if n == 0 {
                break;
            }
            if !header_checked {
                header_checked = true;
                if n < 2 || &buf[..2] != b"MZ" {
                    drop(out);
                    let _ = fs::remove_file(&new_path);
                    return Err(
                        "Скачанный файл не является исполняемым файлом Windows (.exe).".to_string(),
                    );
                }
            }
            out.write_all(&buf[..n]).map_err(|e| {
                let _ = fs::remove_file(&new_path);
                format!("Ошибка записи файла обновления: {e}")
            })?;
            downloaded += n as u64;

            let pct = total_bytes.map(|tot| ((downloaded.saturating_mul(100)) / tot.max(1)).min(100) as u8);
            if pct != last_emitted_pct || total_bytes.is_none() {
                last_emitted_pct = pct;
                let _ = app.emit(
                    "update:progress",
                    UpdateProgressPayload {
                        downloaded_bytes: downloaded,
                        total_bytes,
                        percent: pct,
                    },
                );
            }
        }
        out.flush().map_err(|e| format!("Ошибка сохранения файла: {e}"))?;
        drop(out);

        if downloaded < 1_000_000 {
            let _ = fs::remove_file(&new_path);
            return Err(format!(
                "Скачанный файл слишком мал ({downloaded} байт) — загрузка прервалась."
            ));
        }

        // Swap running Bonk.exe -> Bonk.exe.old, then Bonk.exe.new -> Bonk.exe
        if old_path.exists() {
            let _ = fs::remove_file(&old_path);
        }
        fs::rename(&current_exe, &old_path).map_err(|e| {
            let _ = fs::remove_file(&new_path);
            format!("Не удалось заменить текущий Bonk.exe (возможно, нет прав записи в папку): {e}")
        })?;

        if let Err(e) = fs::rename(&new_path, &current_exe) {
            // Roll back so the user is never left without Bonk.exe
            let _ = fs::rename(&old_path, &current_exe);
            let _ = fs::remove_file(&new_path);
            return Err(format!("Не удалось установить новый Bonk.exe: {e}"));
        }

        logger::log_info("updater: swap complete, spawning updated Bonk.exe and exiting");
        Command::new(&current_exe)
            .spawn()
            .map_err(|e| format!("Обновление установлено, но не удалось перезапустить Bonk.exe: {e}"))?;

        app.exit(0);
        Ok(())
    }
}
