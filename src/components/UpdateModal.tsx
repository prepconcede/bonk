import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { UpdateInfo, UpdateProgressPayload } from "../types";

interface UpdateModalProps {
  update: UpdateInfo;
  onClose: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({ update, onClose }) => {
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unlistenPromise = listen<UpdateProgressPayload>("update:progress", (ev) => {
      setProgress(ev.payload);
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, []);

  const handleInstall = async () => {
    const targetUrl = update.downloadUrl || update.releaseUrl;
    setInstalling(true);
    setError(null);
    setProgress(null);
    try {
      await invoke("install_update", { downloadUrl: targetUrl });
      if (!update.canAutoInstall) {
        onClose();
      }
    } catch (e) {
      setError(String(e));
      setInstalling(false);
    }
  };

  const handleOpenGitHub = async () => {
    try {
      await invoke("open_release_url", { url: update.releaseUrl });
    } catch (e) {
      setError(String(e));
    }
  };

  const mbDownloaded = progress ? (progress.downloadedBytes / (1024 * 1024)).toFixed(1) : null;
  const mbTotal =
    progress?.totalBytes ? (progress.totalBytes / (1024 * 1024)).toFixed(1) : null;

  return (
    <div className="modal-backdrop" onClick={() => !installing && onClose()}>
      <div className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <div>
            <h3 style={{ fontSize: 16, margin: 0 }}>Доступно обновление Bonk</h3>
            <div className="mono" style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
              v{update.currentVersion} →{" "}
              <span style={{ color: "var(--accent)", fontWeight: 700 }}>
                v{update.latestVersion}
              </span>
            </div>
          </div>
          <button className="btn btn-secondary" onClick={onClose} disabled={installing}>
            Позже
          </button>
        </div>

        {update.notes.trim() && (
          <div
            style={{
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "10px 12px",
              maxHeight: 240,
              overflowY: "auto",
              fontSize: 12.5,
              lineHeight: 1.55,
              color: "var(--text)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {update.notes.trim()}
          </div>
        )}

        {installing && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="row-between" style={{ fontSize: 12, color: "var(--muted)" }}>
              <span>
                Загрузка {update.assetName || "обновления"}...
              </span>
              <span className="mono">
                {progress?.percent !== null && progress?.percent !== undefined
                  ? `${progress.percent}%`
                  : mbDownloaded
                  ? `${mbDownloaded} МБ`
                  : "..."}
                {mbDownloaded && mbTotal ? ` (${mbDownloaded} / ${mbTotal} МБ)` : ""}
              </span>
            </div>
            <div className="vu-track" style={{ height: 8 }}>
              <div
                className="vu-fill"
                style={{
                  width: `${progress?.percent ?? 15}%`,
                  transition: "width 120ms linear",
                }}
              />
            </div>
          </div>
        )}

        {error && <div className="error-banner">{error}</div>}

        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          {update.canAutoInstall && update.downloadUrl ? (
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={installing}
              onClick={handleInstall}
            >
              {installing ? "Обновляю Bonk..." : "Обновить и перезапустить"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={installing}
              onClick={handleInstall}
            >
              {update.assetName ? `Скачать ${update.assetName}` : "Скачать обновление"}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={installing}
            onClick={handleOpenGitHub}
          >
            GitHub
          </button>
        </div>

        {!update.canAutoInstall && (
          <div style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.4 }}>
            После переноса нового <code>Bonk.app</code> в <code>Applications</code> на macOS может
            понадобиться <code>xattr -cr /Applications/Bonk.app</code>.
          </div>
        )}
      </div>
    </div>
  );
};
