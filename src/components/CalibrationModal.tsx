import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CalibrationResult, LoopbackCalibrationResult } from "../types";

interface CalibrationPreset {
  id: string;
  name: string;
  latencyMs: number;
}

const STORAGE_CAL_PRESETS_KEY = "bonk:calibrationPresets:v1";

function loadCalibrationPresets(): CalibrationPreset[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_CAL_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is CalibrationPreset =>
        typeof p?.id === "string" &&
        typeof p?.name === "string" &&
        typeof p?.latencyMs === "number" &&
        Number.isFinite(p.latencyMs)
    );
  } catch {
    return [];
  }
}

interface CalibrationModalProps {
  inputDevice: string;
  outputDevice: string;
  channelIndex: number;
  currentLatencyMs: number;
  onSave: (latencyMs: number) => void;
  onClose: () => void;
}

type CalibrationMode = "loopback" | "tap";

const clampLatency = (v: number) => Math.round(Math.max(-50, Math.min(200, v)) * 10) / 10;

export const CalibrationModal: React.FC<CalibrationModalProps> = ({
  inputDevice,
  outputDevice,
  channelIndex,
  currentLatencyMs,
  onSave,
  onClose,
}) => {
  const [mode, setMode] = useState<CalibrationMode>("loopback");
  const [latency, setLatency] = useState<number>(clampLatency(currentLatencyMs));
  const [draft, setDraft] = useState<string>(clampLatency(currentLatencyMs).toFixed(1));
  const [inputFocused, setInputFocused] = useState(false);

  const [presets, setPresets] = useState<CalibrationPreset[]>(loadCalibrationPresets);
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");

  const [running, setRunning] = useState(false);
  const [beatNum, setBeatNum] = useState<number>(0);
  const [info, setInfo] = useState<string | null>(null);
  const [loopbackStats, setLoopbackStats] = useState<LoopbackCalibrationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_CAL_PRESETS_KEY, JSON.stringify(presets));
    } catch {
      // ignore
    }
  }, [presets]);

  useEffect(() => {
    if (!inputFocused) {
      setDraft(latency.toFixed(1));
    }
  }, [latency, inputFocused]);

  useEffect(() => {
    const unlistenPromise = listen<number>("calibration:beat", (ev) => {
      setBeatNum(ev.payload);
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, []);

  const commitDraft = () => {
    const normalized = draft.trim().replace(",", ".");
    const parsed = Number(normalized);
    if (normalized !== "" && Number.isFinite(parsed)) {
      const clamped = clampLatency(parsed);
      setLatency(clamped);
      setDraft(clamped.toFixed(1));
    } else {
      setDraft(latency.toFixed(1));
    }
  };

  const handleLoopbackCalibrate = async () => {
    setRunning(true);
    setError(null);
    setInfo(null);
    setLoopbackStats(null);
    setBeatNum(0);
    try {
      const res = await invoke<LoopbackCalibrationResult>("run_loopback_calibration", {
        inputDevice,
        outputDevice,
        channelIndex,
      });
      const val = clampLatency(res.latencyMs);
      setLatency(val);
      setLoopbackStats(res);
      setInfo(`Аппаратная задержка сохранена: ${val >= 0 ? "+" : ""}${val.toFixed(1)} мс.`);
      onSave(val);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
      setBeatNum(0);
    }
  };

  const handleTapCalibrate = async () => {
    setRunning(true);
    setError(null);
    setInfo(null);
    setLoopbackStats(null);
    setBeatNum(0);
    try {
      const res = await invoke<CalibrationResult>("run_calibration", {
        inputDevice,
        outputDevice,
        channelIndex,
      });
      const val = clampLatency(res.latencyMs);
      setLatency(val);
      setInfo(
        `Готово: измерено ${val >= 0 ? "+" : ""}${val.toFixed(1)} мс (распознано ударов: ${res.matchedTaps}).`
      );
      onSave(val);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
      setBeatNum(0);
    }
  };

  const persistLatency = async (val: number, closeAfter = false) => {
    const safe = clampLatency(val);
    try {
      await invoke("set_calibration", {
        inputDevice,
        outputDevice,
        latencyMs: safe,
      });
      setLatency(safe);
      onSave(safe);
      if (closeAfter) onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleApplyPreset = async (preset: CalibrationPreset) => {
    setError(null);
    setLoopbackStats(null);
    await persistLatency(preset.latencyMs, false);
    setInfo(
      `Применён пресет "${preset.name}": ${preset.latencyMs >= 0 ? "+" : ""}${preset.latencyMs.toFixed(1)} мс.`
    );
  };

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const val = clampLatency(latency);
    setPresets((prev) => {
      const existing = prev.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
      if (existing) {
        return prev.map((p) => (p.id === existing.id ? { ...p, name: trimmed, latencyMs: val } : p));
      }
      return [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          latencyMs: val,
        },
      ];
    });
    setPresetName("");
    setAddingPreset(false);
  };

  const handleDeletePreset = (id: string) => {
    setPresets((prev) => prev.filter((p) => p.id !== id));
  };

  return (
    <div className="modal-backdrop" onClick={() => !running && onClose()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row-between">
          <h3 style={{ fontSize: 16 }}>Калибровка задержки</h3>
          <button className="btn btn-secondary" onClick={onClose} disabled={running}>
            Закрыть
          </button>
        </div>

        {/* Calibration presets */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: "10px 12px",
            borderRadius: 10,
            background: "var(--surface-2)",
            border: "1px solid var(--border)",
          }}
        >
          <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>
              Пресеты калибровки
            </span>
            {!addingPreset && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "3px 9px", fontSize: 11.5 }}
                disabled={running}
                onClick={() => setAddingPreset(true)}
              >
                + Сохранить {latency >= 0 ? `+${latency.toFixed(1)}` : latency.toFixed(1)} мс
              </button>
            )}
          </div>

          {addingPreset && (
            <form className="row" onSubmit={handleSavePresetSubmit} style={{ gap: 6 }}>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Напр.: Гитара DI, Микрофон..."
                autoFocus
                style={{ flex: 1, padding: "5px 10px", fontSize: 12.5 }}
              />
              <button
                type="submit"
                className="btn btn-primary"
                style={{ padding: "5px 10px", fontSize: 12 }}
              >
                Сохранить
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "5px 9px", fontSize: 12 }}
                onClick={() => {
                  setAddingPreset(false);
                  setPresetName("");
                }}
              >
                Отмена
              </button>
            </form>
          )}

          {presets.length === 0 && !addingPreset ? (
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
              Сохраняй отдельные значения для гитары (DI) и микрофона, чтобы переключаться в один клик.
            </span>
          ) : (
            <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
              {presets.map((p) => {
                const isActive = Math.abs(p.latencyMs - latency) < 0.05;
                return (
                  <div
                    key={p.id}
                    className="preset-chip"
                    style={
                      isActive
                        ? { borderColor: "var(--accent)", background: "rgba(34, 197, 94, 0.12)" }
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      className="preset-apply"
                      disabled={running}
                      onClick={() => handleApplyPreset(p)}
                    >
                      {p.name}{" "}
                      <span className="mono" style={{ opacity: 0.8 }}>
                        ({p.latencyMs >= 0 ? `+${p.latencyMs.toFixed(1)}` : p.latencyMs.toFixed(1)} мс)
                      </span>
                    </button>
                    <button
                      type="button"
                      className="preset-del"
                      disabled={running}
                      onClick={() => handleDeletePreset(p.id)}
                      title="Удалить пресет"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="pill-group" style={{ marginBottom: 4 }}>
          <button
            type="button"
            className={`pill ${mode === "loopback" ? "active" : ""}`}
            style={{ fontSize: 12.5, padding: "6px 12px" }}
            disabled={running}
            onClick={() => {
              setMode("loopback");
              setError(null);
              setInfo(null);
            }}
          >
            Аппаратная (Loopback)
          </button>
          <button
            type="button"
            className={`pill ${mode === "tap" ? "active" : ""}`}
            style={{ fontSize: 12.5, padding: "6px 12px" }}
            disabled={running}
            onClick={() => {
              setMode("tap");
              setError(null);
              setInfo(null);
            }}
          >
            По стуку (резервный)
          </button>
        </div>

        {mode === "loopback" ? (
          <>
            <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5, margin: 0 }}>
              Измеряет чистую задержку аудиокарты без участия рук — твоя собственная спешка или
              оттяжка останутся честными. Выбери любой способ:
            </p>
            <ul
              style={{
                fontSize: 12.5,
                color: "var(--muted)",
                lineHeight: 1.5,
                margin: "2px 0 6px 18px",
                padding: 0,
              }}
            >
              <li>
                <strong style={{ color: "var(--text)" }}>Без кабеля (гитара / мик):</strong>{" "}
                прибавь громкость наушников и приложи чашку вплотную к звукоснимателю или микрофону.
              </li>
              <li>
                <strong style={{ color: "var(--text)" }}>Через кабель:</strong> соедини выход карты
                со входом патч-кабелем (гейн на минимум, чтобы не клиповало).
              </li>
            </ul>
            <button
              className="btn btn-primary"
              onClick={handleLoopbackCalibrate}
              disabled={running}
            >
              {running
                ? `Импульсный тест... ${beatNum} / 8`
                : "Запустить аппаратную калибровку (3 сек)"}
            </button>
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5, margin: 0 }}>
              Прозвучит 10 кликов в 100 BPM. Пропусти первые 2, чтобы поймать темп, затем постучи
              медиатором по приглушенным струнам (для DI) или хлопни рядом с микрофоном ровно в клик.
            </p>
            <div
              style={{
                fontSize: 11.5,
                color: "#fbbf24",
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(245, 158, 11, 0.3)",
                borderRadius: 8,
                padding: "7px 10px",
                lineHeight: 1.4,
              }}
            >
              Внимание: калибровка по стуку может частично "спрятать" твою привычную спешку или
              оттяжку. Если есть возможность — используй аппаратный Loopback.
            </div>
            <button
              className="btn btn-primary"
              onClick={handleTapCalibrate}
              disabled={running}
            >
              {running ? `Идет запись... клик ${beatNum} / 10` : "Запустить калибровку по стуку (10 кликов)"}
            </button>
          </>
        )}

        {info && (
          <div style={{ fontSize: 13, color: "var(--accent)", fontWeight: 600 }}>
            {info}
          </div>
        )}
        {loopbackStats && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              fontSize: 12,
              fontFamily: "var(--mono)",
              color: "var(--text)",
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "8px 10px",
            }}
          >
            <span>
              Откликов: <strong>{loopbackStats.matchedPulses}/{loopbackStats.totalPulses}</strong>
            </span>
            <span>
              Разброс (jitter):{" "}
              <strong style={{ color: loopbackStats.jitterMs <= 1.0 ? "#22c55e" : "#fbbf24" }}>
                ±{loopbackStats.jitterMs.toFixed(2)} мс
              </strong>
            </span>
            <span>
              SNR: <strong>+{loopbackStats.snrDb.toFixed(1)} дБ</strong>
            </span>
          </div>
        )}
        {error && <div className="error-banner">{error}</div>}

        <div className="field" style={{ marginTop: 4 }}>
          <div className="row-between" style={{ gap: 8 }}>
            <label>Ручная подстройка смещения (шаг 0.1 мс)</label>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "3px 8px", fontSize: 12 }}
                disabled={running}
                onClick={() => setLatency((v) => clampLatency(v - 0.1))}
              >
                −0.1
              </button>
              <input
                type="text"
                inputMode="decimal"
                value={inputFocused ? draft : latency.toFixed(1)}
                disabled={running}
                style={{
                  width: 74,
                  padding: "4px 8px",
                  fontSize: 13,
                  fontFamily: "var(--mono)",
                  textAlign: "right",
                }}
                onFocus={(e) => {
                  setInputFocused(true);
                  setDraft(latency.toFixed(1));
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^0-9.,-]/g, "");
                  setDraft(clean);
                  const normalized = clean.replace(",", ".");
                  const parsed = Number(normalized);
                  if (
                    normalized !== "" &&
                    normalized !== "-" &&
                    normalized !== "." &&
                    normalized !== "-." &&
                    Number.isFinite(parsed) &&
                    parsed >= -50 &&
                    parsed <= 200
                  ) {
                    setLatency(clampLatency(parsed));
                  }
                }}
                onBlur={() => {
                  setInputFocused(false);
                  commitDraft();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    setDraft(latency.toFixed(1));
                    setInputFocused(false);
                    e.currentTarget.blur();
                  }
                }}
              />
              <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                мс
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "3px 8px", fontSize: 12 }}
                disabled={running}
                onClick={() => setLatency((v) => clampLatency(v + 0.1))}
              >
                +0.1
              </button>
            </div>
          </div>
          <input
            type="range"
            min={-50}
            max={200}
            step={0.1}
            value={latency}
            onChange={(e) => setLatency(clampLatency(parseFloat(e.target.value)))}
            disabled={running}
          />
        </div>

        <button
          className="btn btn-secondary"
          onClick={() => persistLatency(latency, true)}
          disabled={running}
        >
          Сохранить {latency >= 0 ? `+${latency.toFixed(1)}` : latency.toFixed(1)} мс
        </button>
      </div>
    </div>
  );
};
