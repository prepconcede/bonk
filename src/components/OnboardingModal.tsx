import React from "react";
import { AudioDevicesInfo, ClickTimbre } from "../types";
import { ReminderSettings } from "./TrophiesView";

interface OnboardingModalProps {
  devices: AudioDevicesInfo | null;
  selectedInput: string;
  selectedOutput: string;
  channelIndex: number;
  inputLevel: number;
  clickTimbre: ClickTimbre;
  reminder: ReminderSettings;
  onSelectInput: (name: string) => void;
  onSelectOutput: (name: string) => void;
  onSelectChannel: (ch: number) => void;
  onSelectTimbre: (timbre: ClickTimbre) => void;
  onChangeReminder: (next: ReminderSettings) => void;
  onComplete: () => void;
}

const TIMBRE_OPTIONS: { value: ClickTimbre; label: string }[] = [
  { value: "sine", label: "Синус" },
  { value: "woodblock", label: "Вудблок" },
  { value: "rimshot", label: "Римшот" },
  { value: "hiHat", label: "Хай-хэт" },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  devices,
  selectedInput,
  selectedOutput,
  channelIndex,
  inputLevel,
  clickTimbre,
  reminder,
  onSelectInput,
  onSelectOutput,
  onSelectChannel,
  onSelectTimbre,
  onChangeReminder,
  onComplete,
}) => {
  const currentInputInfo = devices?.inputs.find((d) => d.name === selectedInput);
  const channelCount = currentInputInfo?.channels ?? 1;
  const levelPct = Math.min(100, Math.round(Math.sqrt(Math.max(0, inputLevel)) * 100));

  return (
    <div className="modal-backdrop streak-splash-backdrop">
      <div className="modal" style={{ maxWidth: 500, gap: 16 }}>
        <div className="row" style={{ gap: 14 }}>
          <img
            src="/bonk-icon.png"
            alt="Bonk"
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              border: "1px solid var(--border-warm)",
              objectFit: "cover",
            }}
          />
          <div>
            <h2 style={{ fontSize: 18 }}>Добро пожаловать в BONK!</h2>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
              Быстрая первоначальная настройка (потом всё можно поменять в Настройках)
            </div>
          </div>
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
          <div className="row-between">
            <label>Проверка сигнала</label>
            <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
              {levelPct}%
            </span>
          </div>
          <div className="vu-track">
            <div className="vu-fill" style={{ width: `${levelPct}%` }} />
          </div>
        </div>

        <div className="field">
          <label>Звук клика (нажми, чтобы послушать)</label>
          <div className="pill-group">
            {TIMBRE_OPTIONS.map((t) => (
              <button
                key={t.value}
                type="button"
                className={`pill ${clickTimbre === t.value ? "active" : ""}`}
                style={{ fontSize: 12, padding: "6px 12px" }}
                onClick={() => onSelectTimbre(t.value)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className="row-between"
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: "var(--surface-2)",
            border: "1px solid var(--border)",
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Ежедневное напоминание</div>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>
              По умолчанию выключено — можешь включить, если хочешь
            </div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <input
              type="time"
              value={reminder.time}
              disabled={!reminder.enabled}
              style={{
                width: 96,
                padding: "4px 8px",
                fontSize: 12,
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                color: "var(--text)",
                fontFamily: "var(--mono)",
                opacity: reminder.enabled ? 1 : 0.45,
              }}
              onChange={(e) => onChangeReminder({ ...reminder, time: e.target.value || "20:00" })}
            />
            <button
              type="button"
              className={`pill ${reminder.enabled ? "active" : ""}`}
              style={{ padding: "5px 10px", fontSize: 11.5 }}
              onClick={() => onChangeReminder({ ...reminder, enabled: !reminder.enabled })}
            >
              {reminder.enabled ? "Вкл" : "Выкл"}
            </button>
          </div>
        </div>

        <button type="button" className="btn btn-primary btn-lg" onClick={onComplete}>
          Готово — погнали!
        </button>
      </div>
    </div>
  );
};
