import React, { useState } from "react";
import {
  ALL_SUBDIVISIONS,
  AudioDevicesInfo,
  ClickTimbre,
  GapClickMode,
  SessionConfig,
  SessionPreset,
  Subdivision,
  TrainingMode,
} from "../types";

interface SetupViewProps {
  config: SessionConfig;
  onChangeConfig: (next: SessionConfig) => void;
  presets: SessionPreset[];
  onSavePreset: (name: string) => void;
  onApplyPreset: (preset: SessionPreset) => void;
  onDeletePreset: (id: string) => void;
  devices: AudioDevicesInfo | null;
  selectedInput: string;
  selectedOutput: string;
  channelIndex: number;
  latencyMs: number;
  inputLevel: number;
  error: string | null;
  onSelectInput: (name: string) => void;
  onSelectOutput: (name: string) => void;
  onSelectChannel: (ch: number) => void;
  onRefreshDevices: () => void;
  onOpenCalibration: () => void;
  onPreviewTimbre: (timbre: ClickTimbre) => void;
  onStart: () => void;
}

const DURATION_PRESETS = [
  { label: "1 мин", sec: 60 },
  { label: "3 мин", sec: 180 },
  { label: "5 мин", sec: 300 },
  { label: "10 мин", sec: 600 },
];

const GAP_CLICK_OPTIONS: { value: GapClickMode; label: string; tip: string }[] = [
  { value: "off", label: "Выкл", tip: "Клик звучит на всех рабочих тактах без пауз" },
  {
    value: "twoOnTwoOff",
    label: "2 через 2",
    tip: "2 такта с кликом -> 2 такта тишины (все доли продолжают оцениваться)",
  },
  {
    value: "threeOnOneOff",
    label: "3 через 1",
    tip: "3 такта с кликом -> 1 такт тишины для проверки внутреннего пульса",
  },
  {
    value: "random",
    label: "Случайно",
    tip: "1-й такт блока всегда с кликом, остальные случайно замолкают (~38%)",
  },
];

const TRAINING_MODE_OPTIONS: { value: TrainingMode; label: string; tip: string }[] = [
  {
    value: "randomBlocks",
    label: "Случайные блоки",
    tip: "Каждый блок случайный BPM и длительность (2 такта привыкания + 4–8 рабочих)",
  },
  {
    value: "pyramid",
    label: "Пирамида",
    tip: "Один BPM, выбранные длительности идут вверх-вниз каждые 1/2/4 такта без пауз",
  },
];

const TIMBRE_OPTIONS: { value: ClickTimbre; label: string; tip: string }[] = [
  { value: "sine", label: "Синус", tip: "Классический чистый электронный клик" },
  { value: "woodblock", label: "Вудблок", tip: "Деревянный резонансный клик" },
  { value: "rimshot", label: "Римшот", tip: "Острый барабанный щелчок по ободу" },
  { value: "hiHat", label: "Хай-хэт", tip: "Короткий металлический чик хай-хэта" },
];

const SUBDIVISION_TIPS: Record<Subdivision, string> = {
  "1/4": "Четверти — 1 нота на долю клика",
  "1/8": "Восьмые — 2 ноты на долю клика",
  "1/8T": "Восьмые триоли — 3 ноты на долю клика",
  "1/16": "Шестнадцатые — 4 ноты на долю клика",
  "1/16T": "Шестнадцатые триоли — 6 нот на долю клика",
  "1/32": "Тридцать вторые — 8 нот на долю клика",
};

export const SetupView: React.FC<SetupViewProps> = ({
  config,
  onChangeConfig,
  presets,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  devices,
  selectedInput,
  selectedOutput,
  channelIndex,
  latencyMs,
  inputLevel,
  error,
  onSelectInput,
  onSelectOutput,
  onSelectChannel,
  onRefreshDevices,
  onOpenCalibration,
  onPreviewTimbre,
  onStart,
}) => {
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");

  const currentInputInfo = devices?.inputs.find((d) => d.name === selectedInput);
  const channelCount = currentInputInfo?.channels ?? 1;

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setPresetName("");
    setAddingPreset(false);
  };

  const toggleSubdivision = (sub: Subdivision) => {
    const exists = config.subdivisions.includes(sub);
    if (exists && config.subdivisions.length === 1) return;
    const next = exists
      ? config.subdivisions.filter((s) => s !== sub)
      : [...config.subdivisions, sub];
    onChangeConfig({ ...config, subdivisions: next });
  };

  const toggleClickBeat = (beatIdx: number) => {
    const exists = config.activeClickBeats.includes(beatIdx);
    const next = exists
      ? config.activeClickBeats.filter((b) => b !== beatIdx)
      : [...config.activeClickBeats, beatIdx].sort((a, b) => a - b);
    onChangeConfig({ ...config, activeClickBeats: next });
  };

  const levelPct = Math.min(100, Math.round(Math.sqrt(Math.max(0, inputLevel)) * 100));
  const bpmRangeLabel =
    config.minBpm === config.maxBpm
      ? `${config.minBpm} BPM`
      : `${config.minBpm}–${config.maxBpm} BPM`;
  const durMin = Math.round(config.durationSec / 60);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {error && <div className="error-banner">{error}</div>}

      <div className="setup-hero">
        <div className="setup-hero-left">
          <img src="/bonk-icon.png" alt="Bonk Shiba" className="setup-hero-avatar" />
          <div>
            <div className="setup-hero-title">Не спеши — иначе будет BONK</div>
            <div className="setup-hero-sub">
              {bpmRangeLabel} · {config.subdivisions.join(" / ")} · {durMin} мин · ±
              {config.toleranceMs} мс
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ padding: "9px 16px", fontSize: 13 }}
          onClick={onStart}
        >
          В бой <span className="kbd kbd-dark">Space</span>
        </button>
      </div>

      <div className="card" style={{ padding: "12px 16px" }}>
        <div className="row-between" style={{ flexWrap: "wrap", gap: 10 }}>
          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
            <span className="card-title" style={{ marginBottom: 0 }}>
              Пресеты
            </span>
            {presets.length === 0 && !addingPreset && (
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                Сохраняй частые сетапы в один клик
              </span>
            )}
            {presets.map((p) => (
              <div key={p.id} className="preset-chip">
                <button
                  type="button"
                  className="preset-apply"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onApplyPreset(p);
                  }}
                  title={`${p.config.minBpm}–${p.config.maxBpm} BPM · ${p.config.subdivisions.join(", ")}`}
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  className="preset-del"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onDeletePreset(p.id);
                  }}
                  title="Удалить пресет"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          {addingPreset ? (
            <form className="row" onSubmit={handleSavePresetSubmit} style={{ gap: 6 }}>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Название пресета..."
                autoFocus
                style={{ width: 170, padding: "5px 10px", fontSize: 13 }}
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
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "5px 10px", fontSize: 12 }}
              onClick={() => setAddingPreset(true)}
            >
              + Сохранить текущий
            </button>
          )}
        </div>
      </div>

      <div className="grid-2">
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card-title">Темп и длительность</div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}>
              <label>BPM от</label>
              <input
                type="number"
                min={30}
                max={260}
                value={config.minBpm}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    minBpm: Math.max(30, Math.min(260, Number(e.target.value) || 60)),
                  })
                }
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label>BPM до</label>
              <input
                type="number"
                min={30}
                max={260}
                value={config.maxBpm}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    maxBpm: Math.max(30, Math.min(260, Number(e.target.value) || 140)),
                  })
                }
              />
            </div>
          </div>

          <div className="field">
            <label>Время сессии</label>
            <div className="pill-group">
              {DURATION_PRESETS.map((p) => (
                <button
                  key={p.sec}
                  type="button"
                  className={`pill ${config.durationSec === p.sec ? "active" : ""}`}
                  onClick={() => onChangeConfig({ ...config, durationSec: p.sec })}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Режим тренировки</label>
            <div className="pill-group">
              {TRAINING_MODE_OPTIONS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  className={`pill has-tip ${config.trainingMode === m.value ? "active" : ""}`}
                  style={{ fontSize: 13, padding: "7px 12px" }}
                  data-tip={m.tip}
                  title={m.tip}
                  onClick={() => onChangeConfig({ ...config, trainingMode: m.value })}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {TRAINING_MODE_OPTIONS.find((m) => m.value === config.trainingMode)?.tip}
            </span>
            {config.trainingMode === "pyramid" && (
              <div className="row" style={{ marginTop: 4, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>
                  Смена длительности без count-in каждые:
                </span>
                {[1, 2, 4].map((bars) => (
                  <button
                    key={bars}
                    type="button"
                    className={`pill ${config.pyramidBarsPerStep === bars ? "active" : ""}`}
                    style={{ padding: "3px 9px", fontSize: 12 }}
                    onClick={() => onChangeConfig({ ...config, pyramidBarsPerStep: bars })}
                  >
                    {bars} {bars === 1 ? "такт" : bars < 5 ? "такта" : "тактов"}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <label>
              {config.trainingMode === "pyramid"
                ? "Длительности (ступеньки пирамиды вверх-вниз)"
                : "Длительности (случайная смена каждый блок)"}
            </label>
            <div className="pill-group">
              {ALL_SUBDIVISIONS.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  className={`pill has-tip ${config.subdivisions.includes(sub) ? "active" : ""}`}
                  data-tip={SUBDIVISION_TIPS[sub]}
                  title={SUBDIVISION_TIPS[sub]}
                  onClick={() => toggleSubdivision(sub)}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Gap-Click (исчезающий клик)</label>
            <div className="pill-group">
              {GAP_CLICK_OPTIONS.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  className={`pill has-tip ${config.gapClick === g.value ? "active" : ""}`}
                  style={{ fontSize: 12, padding: "6px 11px" }}
                  data-tip={g.tip}
                  title={g.tip}
                  onClick={() => onChangeConfig({ ...config, gapClick: g.value })}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              {GAP_CLICK_OPTIONS.find((g) => g.value === config.gapClick)?.tip}
            </span>
          </div>

          <div className="field">
            <div className="row-between">
              <label>Звучащие доли клика (рабочие такты)</label>
              <div className="row" style={{ gap: 6 }}>
                {[
                  { label: "Все", beats: [0, 1, 2, 3] },
                  { label: "2 и 4", beats: [1, 3] },
                  { label: "1 и 3", beats: [0, 2] },
                  { label: "Только 1", beats: [0] },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: "3px 8px", fontSize: 11, borderRadius: 7 }}
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        activeClickBeats: preset.beats.filter((b) => b < config.beatsPerBar),
                      })
                    }
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pill-group">
              {Array.from({ length: config.beatsPerBar }, (_, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`pill ${config.activeClickBeats.includes(idx) ? "active" : ""}`}
                  style={{ minWidth: 44 }}
                  onClick={() => toggleClickBeat(idx)}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              На 2 тактах привыкания всегда звучат все доли (в таймер не идут). Оценивается каждая
              четвертная доля, даже если клик на ней выключен.
            </span>
          </div>
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="row-between" style={{ marginBottom: 0 }}>
            <div className="card-title" style={{ marginBottom: 0 }}>
              Аудио и точность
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
            <label>Аудиовход (DI / микрофон)</label>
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
              <label>Уровень входа</label>
              <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)" }}>
                {levelPct}%
              </span>
            </div>
            <div className="vu-track">
              <div className="vu-fill" style={{ width: `${levelPct}%` }} />
            </div>
          </div>

          <div className="row-between" style={{ marginTop: 2 }}>
            <div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Компенсация задержки</div>
              <div style={{ fontFamily: "var(--mono)", fontSize: 15, marginTop: 2 }}>
                {latencyMs.toFixed(1)} мс
              </div>
            </div>
            <button type="button" className="btn btn-secondary" onClick={onOpenCalibration}>
              Калибровать
            </button>
          </div>

          <details className="advanced-details">
            <summary>Тонкая настройка детектора</summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
              <div className="field">
                <div className="row-between">
                  <label>Noise Gate (порог тишины)</label>
                  <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)" }}>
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
                  <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)" }}>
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
            </div>
          </details>
        </div>
      </div>

      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <div className="card-title" style={{ marginBottom: 0 }}>
            Окно попадания (на каждую четвертную долю)
          </div>
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: 16,
              fontWeight: 700,
              color: "var(--accent)",
            }}
          >
            ±{config.toleranceMs} мс
          </span>
        </div>
        <input
          type="range"
          min={5}
          max={40}
          step={1}
          value={config.toleranceMs}
          onChange={(e) =>
            onChangeConfig({ ...config, toleranceMs: Number(e.target.value) })
          }
        />
        <div className="row-between" style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          <span>±5 мс (жестко)</span>
          <span>±10 мс (стандарт)</span>
          <span>±40 мс (мягко)</span>
        </div>
      </div>

      <button type="button" className="btn btn-primary btn-lg" onClick={onStart}>
        Начать тренировку <span className="kbd kbd-dark">Space</span>
      </button>
    </div>
  );
};
