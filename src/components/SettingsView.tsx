import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AudioDevicesInfo,
  AudioStreamDiagnostics,
  ClickTimbre,
  SessionConfig,
  UpdateInfo,
} from "../types";
import { ReminderSettings } from "./TrophiesView";

const TIMBRE_OPTIONS: { value: ClickTimbre; label: string; tip: string }[] = [
  { value: "sine", label: "Синус", tip: "Классический чистый электронный клик" },
  { value: "woodblock", label: "Вудблок", tip: "Деревянный резонансный клик" },
  { value: "rimshot", label: "Римшот", tip: "Острый барабанный щелчок по ободу" },
  { value: "hiHat", label: "Хай-хэт", tip: "Короткий металлический чик хай-хэта" },
];

interface LogInfo {
  logPath: string;
  recentLines: string;
}

interface SettingsViewProps {
  config: SessionConfig;
  onChangeConfig: (next: SessionConfig) => void;
  devices: AudioDevicesInfo | null;
  selectedInput: string;
  selectedOutput: string;
  channelIndex: number;
  bufferSizeFrames: number | null;
  latencyMs: number;
  isCalibrated: boolean;
  inputLevel: number;
  reminder: ReminderSettings;
  onSelectInput: (name: string) => void;
  onSelectOutput: (name: string) => void;
  onSelectChannel: (ch: number) => void;
  onSelectBufferSize: (frames: number | null) => void;
  onRefreshDevices: () => void;
  onOpenCalibration: () => void;
  onPreviewTimbre: (timbre: ClickTimbre) => void;
  onChangeReminder: (next: ReminderSettings) => void;
  onTestReminder: () => Promise<void>;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  updateCheckError: string | null;
  onCheckUpdates: () => void;
  onOpenUpdateModal: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  onChangeConfig,
  devices,
  selectedInput,
  selectedOutput,
  channelIndex,
  bufferSizeFrames,
  latencyMs,
  isCalibrated,
  inputLevel,
  reminder,
  onSelectInput,
  onSelectOutput,
  onSelectChannel,
  onSelectBufferSize,
  onRefreshDevices,
  onOpenCalibration,
  onPreviewTimbre,
  onChangeReminder,
  onTestReminder,
  updateInfo,
  checkingUpdate,
  updateCheckError,
  onCheckUpdates,
  onOpenUpdateModal,
}) => {
  const [testSent, setTestSent] = useState(false);
  const [logInfo, setLogInfo] = useState<LogInfo | null>(null);
  const [audioDiag, setAudioDiag] = useState<AudioStreamDiagnostics | null>(null);
  const [copiedLog, setCopiedLog] = useState(false);

  const currentInputInfo = devices?.inputs.find((d) => d.name === selectedInput);
  const channelCount = currentInputInfo?.channels ?? 1;
  const levelPct = Math.min(100, Math.round(Math.sqrt(Math.max(0, inputLevel)) * 100));

  const refreshLogs = () => {
    invoke<LogInfo>("get_log_info")
      .then(setLogInfo)
      .catch(() => {});
    invoke<AudioStreamDiagnostics | null>("get_audio_diagnostics")
      .then(setAudioDiag)
      .catch(() => {});
  };

  useEffect(() => {
    refreshLogs();
  }, []);

  const handleCopyLog = async () => {
    if (!logInfo?.recentLines) return;
    try {
      await navigator.clipboard.writeText(logInfo.recentLines);
      setCopiedLog(true);
      window.setTimeout(() => setCopiedLog(false), 2200);
    } catch {
      // ignore
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="grid-2">
        {/* Audio Devices Card */}
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="row-between">
            <div className="card-title" style={{ marginBottom: 0 }}>
              Аудиоустройства
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "5px 10px", fontSize: 12 }}
              onClick={onRefreshDevices}
            >
              Обновить
            </button>
          </div>

          <div className="field">
            <label>Аудиовход (DI гитары / микрофон)</label>
            <select value={selectedInput} onChange={(e) => onSelectInput(e.target.value)}>
              {devices?.inputs.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name} ({d.channels} ch)
                </option>
              ))}
            </select>
          </div>

          {channelCount > 1 && (
            <div className="field">
              <label>Входной моно-канал</label>
              <select
                value={channelIndex}
                onChange={(e) => onSelectChannel(Number(e.target.value))}
              >
                {Array.from({ length: channelCount }, (_, idx) => (
                  <option key={idx} value={idx}>
                    Channel {idx + 1}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label>Выход клика</label>
            <select value={selectedOutput} onChange={(e) => onSelectOutput(e.target.value)}>
              {devices?.outputs.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Размер буфера аудио (вход / выход)</label>
            <select
              value={bufferSizeFrames === null ? "auto" : String(bufferSizeFrames)}
              onChange={(e) =>
                onSelectBufferSize(e.target.value === "auto" ? null : Number(e.target.value))
              }
            >
              <option value="auto">Авто (по умолчанию драйвера)</option>
              <option value="128">128 фреймов (мин. задержка)</option>
              <option value="256">256 фреймов (~5.3 мс @ 48 кГц)</option>
              <option value="512">512 фреймов (~10.7 мс @ 48 кГц)</option>
              <option value="1024">1024 фрейма (~21.3 мс @ 48 кГц)</option>
            </select>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>
              На Windows (WASAPI Shared) система обычно сама фиксирует шаг буфера (как правило, 10
              мс / 480 фр); на macOS размер буфера применяется напрямую. Если драйвер не
              поддерживает фиксированный буфер, Bonk откатится на режим драйвера.
            </div>
          </div>

          <div className="field">
            <label>Тембр клика (нажми для прослушивания)</label>
            <div className="pill-group">
              {TIMBRE_OPTIONS.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={`pill has-tip ${config.clickTimbre === t.value ? "active" : ""}`}
                  style={{ fontSize: 12, padding: "6px 11px" }}
                  data-tip={t.tip}
                  title={t.tip}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onChangeConfig({ ...config, clickTimbre: t.value });
                    onPreviewTimbre(t.value);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <div className="row-between">
              <label>Уровень входа (проверка сигнала)</label>
              <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                {levelPct}%
              </span>
            </div>
            <div className="vu-track">
              <div className="vu-fill" style={{ width: `${levelPct}%` }} />
            </div>
          </div>

          <div className="row-between" style={{ paddingTop: 4 }}>
            <div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Компенсация задержки</div>
              <div className="mono" style={{ fontSize: 15, marginTop: 2 }}>
                {isCalibrated ? (
                  `${latencyMs.toFixed(1)} мс`
                ) : (
                  <span style={{ color: "#fbbf24", fontSize: 13 }}>
                    не откалибровано (0.0 мс)
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="btn btn-secondary" onClick={onOpenCalibration}>
              Калибровать
            </button>
          </div>
        </div>

        {/* Detector & Daily Reminder Card */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="card-title" style={{ marginBottom: 0 }}>
              Тонкая настройка детектора (DSP)
            </div>

            <div className="field">
              <div className="row-between">
                <label>Noise Gate (порог тишины)</label>
                <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                  {config.noiseFloorDb} дБ
                </span>
              </div>
              <input
                type="range"
                min={-66}
                max={-24}
                step={2}
                value={config.noiseFloorDb}
                onChange={(e) =>
                  onChangeConfig({ ...config, noiseFloorDb: Number(e.target.value) })
                }
              />
              <div className="row-between" style={{ fontSize: 10, color: "var(--muted)" }}>
                <span>-66 дБ (тихий DI)</span>
                <span>-48 дБ (стандарт)</span>
                <span>-24 дБ (шумный мик)</span>
              </div>
            </div>

            <div className="field">
              <div className="row-between">
                <label>Порог атаки (множитель)</label>
                <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                  ×{config.detectorSensitivity.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={1.2}
                max={3.0}
                step={0.1}
                value={config.detectorSensitivity}
                onChange={(e) =>
                  onChangeConfig({ ...config, detectorSensitivity: Number(e.target.value) })
                }
              />
              <div className="row-between" style={{ fontSize: 10, color: "var(--muted)" }}>
                <span>×1.2 (чувствительнее)</span>
                <span>×1.8 (стандарт)</span>
                <span>×3.0 (строже)</span>
              </div>
            </div>

            <div
              className="row-between"
              style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Отклонения в реальном времени</div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                  Живые 2 такта (текущий + прошлый) и шкала Early / Late во время игры
                </div>
              </div>
              <button
                type="button"
                className={`pill ${config.showLiveFeedback ? "active" : ""}`}
                style={{ padding: "5px 12px", fontSize: 12 }}
                onClick={() =>
                  onChangeConfig({ ...config, showLiveFeedback: !config.showLiveFeedback })
                }
              >
                {config.showLiveFeedback ? "Вкл" : "Выкл"}
              </button>
            </div>
          </div>

          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="card-title" style={{ marginBottom: 0 }}>
              Ежедневное напоминание
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Пришлёт системное уведомление в выбранное время, если ты ещё не сдал экзамен сегодня
              (пока Bonk открыт).
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input
                type="time"
                value={reminder.time}
                disabled={!reminder.enabled}
                style={{
                  width: 112,
                  padding: "6px 10px",
                  fontSize: 13,
                  background: "var(--surface-2)",
                  border: "1px solid var(--border)",
                  borderRadius: 10,
                  color: "var(--text)",
                  fontFamily: "var(--mono)",
                  opacity: reminder.enabled ? 1 : 0.45,
                }}
                onChange={(e) =>
                  onChangeReminder({ ...reminder, time: e.target.value || "20:00" })
                }
              />
              <button
                type="button"
                className={`pill ${reminder.enabled ? "active" : ""}`}
                style={{ padding: "6px 12px", fontSize: 12 }}
                onClick={() => onChangeReminder({ ...reminder, enabled: !reminder.enabled })}
              >
                {reminder.enabled ? "Вкл" : "Выкл"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "6px 12px", fontSize: 12 }}
                onClick={async () => {
                  await onTestReminder();
                  setTestSent(true);
                  window.setTimeout(() => setTestSent(false), 2500);
                }}
              >
                {testSent ? "Отправлено ✓" : "Тест"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* App Updates Card */}
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="row-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <div className="card-title" style={{ marginBottom: 2 }}>
              Версия и обновления
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {updateInfo ? (
                updateInfo.hasUpdate ? (
                  <>
                    Текущая <span className="mono">v{updateInfo.currentVersion}</span> ·{" "}
                    <span style={{ color: "var(--accent)", fontWeight: 600 }}>
                      доступна v{updateInfo.latestVersion}
                    </span>
                  </>
                ) : (
                  <>
                    Установлена последняя версия{" "}
                    <span className="mono">v{updateInfo.currentVersion}</span>
                  </>
                )
              ) : (
                "Проверка обновлений через GitHub Releases"
              )}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "5px 11px", fontSize: 12 }}
              disabled={checkingUpdate}
              onClick={onCheckUpdates}
            >
              {checkingUpdate ? "Проверяю..." : "Проверить обновления"}
            </button>
            {updateInfo?.hasUpdate && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: "5px 12px", fontSize: 12 }}
                onClick={onOpenUpdateModal}
              >
                Обновить до v{updateInfo.latestVersion}
              </button>
            )}
          </div>
        </div>
        {updateCheckError && <div className="error-banner">{updateCheckError}</div>}
      </div>

      {/* Diagnostics & Log File Card */}
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div>
            <div className="card-title" style={{ marginBottom: 2 }}>
              Диагностика и логи
            </div>
            <div className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
              {logInfo?.logPath || "Лог-файл создаётся автоматически при запуске"}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "5px 11px", fontSize: 12 }}
              onClick={refreshLogs}
            >
              Обновить
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "5px 11px", fontSize: 12 }}
              onClick={handleCopyLog}
            >
              {copiedLog ? "Скопировано ✓" : "Копировать лог"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: "5px 12px", fontSize: 12 }}
              onClick={() => invoke("open_logs_folder").catch(() => {})}
            >
              Открыть папку логов
            </button>
          </div>
        </div>

        {audioDiag ? (
          <div
            style={{
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "10px 12px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
              fontSize: 12,
            }}
          >
            <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <span style={{ fontWeight: 600, color: "var(--text)" }}>
                Аудиопотоки последнего запуска ({audioDiag.hostName} · {audioDiag.context})
              </span>
              <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                stream_offset: {audioDiag.streamOffsetMs >= 0 ? "+" : ""}
                {audioDiag.streamOffsetMs.toFixed(2)} мс · итог:{" "}
                {audioDiag.effectiveLatencyMs >= 0 ? "+" : ""}
                {audioDiag.effectiveLatencyMs.toFixed(2)} мс
              </span>
            </div>
            <div className="grid-2" style={{ gap: 8 }}>
              <div
                className="mono"
                style={{
                  fontSize: 11,
                  color: "var(--muted)",
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: "7px 9px",
                  lineHeight: 1.5,
                }}
              >
                <div style={{ color: "var(--text)", fontWeight: 600, marginBottom: 2 }}>
                  IN: {audioDiag.input.deviceName}
                </div>
                <div>
                  {audioDiag.input.sampleRate} Hz · {audioDiag.input.channels} ch ·{" "}
                  {audioDiag.input.sampleFormat}
                </div>
                <div>
                  Буфер: steady <strong>{audioDiag.input.steadyChunkFrames}</strong> фр (
                  {audioDiag.input.steadyBufferMs.toFixed(2)} мс) · 1-й:{" "}
                  {audioDiag.input.firstChunkFrames} · min/max: {audioDiag.input.minChunkFrames}/
                  {audioDiag.input.maxChunkFrames}
                </div>
                <div>
                  Запрошен:{" "}
                  {audioDiag.input.requestedBufferFrames
                    ? `${audioDiag.input.requestedBufferFrames} фр${
                        audioDiag.input.fallbackToDefault ? " (откат на Авто)" : ""
                      }`
                    : "Авто"}
                  {audioDiag.inputCaptureLagMs !== null
                    ? ` · capture lag: ${audioDiag.inputCaptureLagMs.toFixed(2)} мс`
                    : ""}
                </div>
              </div>
              <div
                className="mono"
                style={{
                  fontSize: 11,
                  color: "var(--muted)",
                  background: "var(--bg)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: "7px 9px",
                  lineHeight: 1.5,
                }}
              >
                <div style={{ color: "var(--text)", fontWeight: 600, marginBottom: 2 }}>
                  OUT: {audioDiag.output.deviceName}
                </div>
                <div>
                  {audioDiag.output.sampleRate} Hz · {audioDiag.output.channels} ch ·{" "}
                  {audioDiag.output.sampleFormat}
                </div>
                <div>
                  Буфер: steady <strong>{audioDiag.output.steadyChunkFrames}</strong> фр (
                  {audioDiag.output.steadyBufferMs.toFixed(2)} мс) · 1-й:{" "}
                  {audioDiag.output.firstChunkFrames} · min/max: {audioDiag.output.minChunkFrames}/
                  {audioDiag.output.maxChunkFrames}
                </div>
                <div>
                  Запрошен:{" "}
                  {audioDiag.output.requestedBufferFrames
                    ? `${audioDiag.output.requestedBufferFrames} фр${
                        audioDiag.output.fallbackToDefault ? " (откат на Авто)" : ""
                      }`
                    : "Авто"}
                  {audioDiag.cpalPlaybackDeltaMs !== null
                    ? ` · cpal pb-cb: ${audioDiag.cpalPlaybackDeltaMs.toFixed(2)} мс`
                    : ""}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Запусти любую тренировку или калибровку, чтобы увидеть реальные размеры буферов входа и
            выхода от драйвера.
          </div>
        )}

        {logInfo?.recentLines && (
          <pre
            className="mono"
            style={{
              fontSize: 11,
              color: "var(--muted)",
              background: "var(--bg)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "10px 12px",
              maxHeight: 150,
              overflowY: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {logInfo.recentLines}
          </pre>
        )}
      </div>
    </div>
  );
};
