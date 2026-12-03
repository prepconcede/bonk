import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CalibrationResult } from "../types";

interface CalibrationModalProps {
  inputDevice: string;
  outputDevice: string;
  channelIndex: number;
  currentLatencyMs: number;
  onSave: (latencyMs: number) => void;
  onClose: () => void;
}

export const CalibrationModal: React.FC<CalibrationModalProps> = ({
  inputDevice,
  outputDevice,
  channelIndex,
  currentLatencyMs,
  onSave,
  onClose,
}) => {
  const [latency, setLatency] = useState<number>(currentLatencyMs);
  const [running, setRunning] = useState(false);
  const [beatNum, setBeatNum] = useState<number>(0);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unlistenPromise = listen<number>("calibration:beat", (ev) => {
      setBeatNum(ev.payload);
    });
    return () => {
      unlistenPromise.then((u) => u());
    };
  }, []);

  const handleAutoCalibrate = async () => {
    setRunning(true);
    setError(null);
    setInfo(null);
    setBeatNum(0);
    try {
      const res = await invoke<CalibrationResult>("run_calibration", {
        inputDevice,
        outputDevice,
        channelIndex,
      });
      setLatency(res.latencyMs);
      setInfo(
        `Готово: измерено ${res.latencyMs.toFixed(1)} мс (распознано ударов: ${res.matchedTaps}).`
      );
      onSave(res.latencyMs);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
      setBeatNum(0);
    }
  };

  const handleManualSave = async () => {
    try {
      await invoke("set_calibration", {
        inputDevice,
        outputDevice,
        latencyMs: latency,
      });
      onSave(latency);
      onClose();
    } catch (e) {
      setError(String(e));
    }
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

        <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
          Прозвучит 10 кликов в 100 BPM. Пропусти первые 2, чтобы поймать темп, затем постучи
          медиатором по приглушенным струнам (для DI) или хлопни рядом с микрофоном ровно в клик.
        </p>

        <button
          className="btn btn-primary"
          onClick={handleAutoCalibrate}
          disabled={running}
        >
          {running ? `Идет запись... клик ${beatNum} / 10` : "Запустить авто-калибровку (10 кликов)"}
        </button>

        {info && (
          <div style={{ fontSize: 13, color: "var(--accent)" }}>
            {info}
          </div>
        )}
        {error && <div className="error-banner">{error}</div>}

        <div className="field" style={{ marginTop: 4 }}>
          <div className="row-between">
            <label>Ручная подстройка смещения</label>
            <span style={{ fontFamily: "var(--mono)", fontSize: 14 }}>
              {latency >= 0 ? `+${latency.toFixed(1)}` : latency.toFixed(1)} мс
            </span>
          </div>
          <input
            type="range"
            min={-50}
            max={200}
            step={0.5}
            value={latency}
            onChange={(e) => setLatency(parseFloat(e.target.value))}
            disabled={running}
          />
        </div>

        <button className="btn btn-secondary" onClick={handleManualSave} disabled={running}>
          Сохранить {latency.toFixed(1)} мс
        </button>
      </div>
    </div>
  );
};
