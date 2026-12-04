import React, { useEffect, useState } from "react";
import {
  AdaptiveStrategy,
  ALL_SUBDIVISIONS,
  GapClickMode,
  isExamMode,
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
  selectedInput: string;
  selectedOutput: string;
  channelIndex: number;
  latencyMs: number;
  isCalibrated: boolean;
  inputLevel: number;
  error: string | null;
  onOpenCalibration: () => void;
  onOpenSettings: () => void;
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

type ModeGroup = "exam" | "practice" | "adaptive";

const MODE_GROUPS: {
  id: ModeGroup;
  title: string;
  desc: string;
  defaultMode: TrainingMode;
}[] = [
  {
    id: "exam",
    title: "Экзамен",
    desc: "С таймером и оценкой BONK",
    defaultMode: "randomBlocks",
  },
  {
    id: "practice",
    title: "Практика",
    desc: "Ровно, разгон ↑ или спад ↓",
    defaultMode: "practice",
  },
  {
    id: "adaptive",
    title: "Адаптивный",
    desc: "Темп подстраивается сам",
    defaultMode: "adaptive",
  },
];

const ADAPTIVE_STRATEGY_OPTIONS: {
  value: AdaptiveStrategy;
  label: string;
  desc: string;
}[] = [
  {
    value: "speedTrainer",
    label: "Авто-разгон",
    desc: "Попадаешь ≥85% → ускоряет, мажешь <60% → замедляет (а если медленнее хуже — разворачивает вверх).",
  },
  {
    value: "sweetSpot",
    label: "Точка комфорта",
    desc: "Ищет темп, в котором ты играешь точнее всего, и фиксируется на нём без дальнейшего разгона.",
  },
];

const TIME_SIGNATURE_PRESETS: { label: string; beats: number; unit: number }[] = [
  { label: "3/4", beats: 3, unit: 4 },
  { label: "4/4", beats: 4, unit: 4 },
  { label: "5/4", beats: 5, unit: 4 },
  { label: "7/8", beats: 7, unit: 8 },
];

const SUBDIVISION_TIPS: Record<Subdivision, string> = {
  "1/4": "Четверти — 1 нота на долю клика",
  "1/8": "Восьмые — 2 ноты на долю клика",
  "1/8T": "Восьмые триоли — 3 ноты на долю клика",
  "1/16": "Шестнадцатые — 4 ноты на долю клика",
  "1/16T": "Шестнадцатые триоли — 6 нот на долю клика",
  "1/32": "Тридцать вторые — 8 нот на долю клика",
  "1/32T": "Тридцать вторые триоли — 12 нот на долю клика",
};

const NumericInput: React.FC<{
  value: number;
  min: number;
  max: number;
  onCommit: (val: number) => void;
  style?: React.CSSProperties;
}> = ({ value, min, max, onCommit, style }) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = () => {
    const trimmed = draft.trim();
    const parsed = Number(trimmed);
    if (trimmed !== "" && Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
      setDraft(String(clamped));
      onCommit(clamped);
    } else {
      setDraft(String(value));
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={focused ? draft : String(value)}
      style={style}
      onFocus={(e) => {
        setFocused(true);
        setDraft(String(value));
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const clean = e.target.value.replace(/[^\d]/g, "");
        setDraft(clean);
        const parsed = Number(clean);
        if (clean !== "" && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(Math.round(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(String(value));
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
    />
  );
};

export const SetupView: React.FC<SetupViewProps> = ({
  config,
  onChangeConfig,
  presets,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  selectedInput,
  selectedOutput,
  channelIndex,
  latencyMs,
  isCalibrated,
  inputLevel,
  error,
  onOpenCalibration,
  onOpenSettings,
  onStart,
}) => {
  const [addingPreset, setAddingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [customSigOpen, setCustomSigOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const beatUnit = config.beatUnit === 8 ? 8 : 4;
  const isPresetSig = TIME_SIGNATURE_PRESETS.some(
    (p) => p.beats === config.beatsPerBar && p.unit === beatUnit
  );
  const showCustomSig = customSigOpen || !isPresetSig;

  const applyTimeSignature = (beats: number, unit: number) => {
    const clampedBeats = Math.max(2, Math.min(16, beats));
    const safeUnit = unit === 8 ? 8 : 4;
    onChangeConfig({
      ...config,
      beatsPerBar: clampedBeats,
      beatUnit: safeUnit,
      activeClickBeats: Array.from({ length: clampedBeats }, (_, i) => i),
    });
  };

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSavePreset(trimmed);
    setPresetName("");
    setAddingPreset(false);
  };

  const isPractice = config.trainingMode === "practice";
  const isAdaptive = config.trainingMode === "adaptive";
  const isRamp = config.trainingMode === "tempoRamp";
  const isContinuous = isPractice || isAdaptive || isRamp;
  const practiceBpm = config.startBpm ?? config.minBpm;
  const rampEndBpm = config.rampEndBpm ?? config.maxBpm;
  const isRampDown = isRamp && practiceBpm > rampEndBpm;

  const toggleSubdivision = (sub: Subdivision) => {
    if (isContinuous) {
      onChangeConfig({ ...config, subdivisions: [sub] });
      return;
    }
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
  const bpmRangeLabel = isPractice
    ? `${practiceBpm} BPM`
    : isRamp
    ? `${practiceBpm} → ${rampEndBpm} BPM`
    : isAdaptive
    ? `старт ${practiceBpm} (${config.minBpm}–${config.maxBpm} BPM)`
    : config.minBpm === config.maxBpm
    ? `${config.minBpm} BPM`
    : `${config.minBpm}–${config.maxBpm} BPM`;
  const durMin = Math.round(config.durationSec / 60);
  const heroTitle = isPractice
    ? "Спокойная практика — найди свой грув"
    : isAdaptive
    ? "Адаптивный темп — скорость подстраивается под тебя"
    : isRamp
    ? isRampDown
      ? "Плавное замедление — держи медленный пульс"
      : "Плавный разгон — выходи на новый темп"
    : "Не спеши — иначе будет BONK";
  const heroSub = isContinuous
    ? `${bpmRangeLabel} · ${config.subdivisions[0] ?? "1/4"} · без таймера · ±${config.toleranceMs} мс`
    : `${bpmRangeLabel} · ${config.subdivisions.join(" / ")} · ${durMin} мин · ±${config.toleranceMs} мс`;

  const heroModeClass = isPractice
    ? "practice"
    : isAdaptive
    ? "adaptive"
    : isRamp
    ? isRampDown
      ? "ramp-down"
      : "ramp-up"
    : "exam";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {error && <div className="error-banner">{error}</div>}

      <div className={`setup-hero mode-${heroModeClass}`}>
        <div className="setup-hero-left">
          <img src="/bonk-icon.png" alt="Bonk Shiba" className="setup-hero-avatar" />
          <div>
            <div className="setup-hero-title">{heroTitle}</div>
            <div className="setup-hero-sub">{heroSub}</div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ padding: "12px 24px", fontSize: 15, fontWeight: 700, whiteSpace: "nowrap" }}
          onClick={onStart}
        >
          {isPractice ? "Начать практику" : isAdaptive || isRamp ? "Запустить" : "Начать"}{" "}
          <span className="kbd kbd-dark">Space</span>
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
          <div className="card-title">Режим и темп</div>

          <div className="mode-tabs-grid">
            {MODE_GROUPS.map((g) => {
              const activeGroup: ModeGroup = isExamMode(config.trainingMode)
                ? "exam"
                : config.trainingMode === "adaptive"
                ? "adaptive"
                : "practice";
              const isActive = activeGroup === g.id;
              const accentClass =
                g.id === "practice" && isRamp
                  ? isRampDown
                    ? "ramp-down"
                    : "ramp-up"
                  : g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`mode-tab-card accent-${accentClass} ${isActive ? "active" : ""}`}
                  onClick={() => {
                    if (isActive) return;
                    const nextMode = g.defaultMode;
                    const nextSubs =
                      nextMode !== "randomBlocks" &&
                      nextMode !== "pyramid" &&
                      config.subdivisions.length > 1
                        ? [config.subdivisions[0]]
                        : config.subdivisions;
                    onChangeConfig({
                      ...config,
                      trainingMode: nextMode,
                      subdivisions: nextSubs,
                      startBpm: config.startBpm ?? config.minBpm,
                      rampEndBpm: config.rampEndBpm ?? config.maxBpm,
                    });
                  }}
                >
                  <span className="mode-tab-title">{g.title}</span>
                  <span className="mode-tab-desc">{g.desc}</span>
                </button>
              );
            })}
          </div>

          {isExamMode(config.trainingMode) && (
            <div className="field">
              <label>Формат экзамена</label>
              <div className="pill-group">
                <button
                  type="button"
                  className={`pill mode-pill-exam ${
                    config.trainingMode === "randomBlocks" ? "active" : ""
                  }`}
                  style={{ fontSize: 12.5, padding: "6px 12px" }}
                  onClick={() => onChangeConfig({ ...config, trainingMode: "randomBlocks" })}
                >
                  Случайные блоки
                </button>
                <button
                  type="button"
                  className={`pill mode-pill-exam ${
                    config.trainingMode === "pyramid" ? "active" : ""
                  }`}
                  style={{ fontSize: 12.5, padding: "6px 12px" }}
                  onClick={() => onChangeConfig({ ...config, trainingMode: "pyramid" })}
                >
                  Пирамида длительностей
                </button>
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                {config.trainingMode === "pyramid"
                  ? "Один BPM, длительности идут вверх-вниз ступеньками без пауз на привыкание."
                  : "Каждый блок случайный BPM и длительность: 2 такта привыкания + 4–8 рабочих тактов."}
              </span>
              {config.trainingMode === "pyramid" && (
                <div className="row" style={{ marginTop: 4, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>
                    Смена длительности каждые:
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
          )}

          {(isPractice || isRamp) && (
            <div className="field">
              <label>Сценарий практики (без таймера)</label>
              <div className="pill-group">
                <button
                  type="button"
                  className={`pill mode-pill-practice ${isPractice ? "active" : ""}`}
                  style={{ fontSize: 12.5, padding: "6px 12px" }}
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      trainingMode: "practice",
                      subdivisions: [config.subdivisions[0] ?? "1/4"],
                    })
                  }
                >
                  Ровный темп
                </button>
                <button
                  type="button"
                  className={`pill mode-pill-ramp-up ${isRamp && !isRampDown ? "active" : ""}`}
                  style={{ fontSize: 12.5, padding: "6px 12px" }}
                  onClick={() => {
                    const lo = Math.min(practiceBpm, rampEndBpm);
                    const hi = Math.max(practiceBpm, rampEndBpm);
                    onChangeConfig({
                      ...config,
                      trainingMode: "tempoRamp",
                      startBpm: lo,
                      rampEndBpm: hi === lo ? Math.min(240, lo + 30) : hi,
                      subdivisions: [config.subdivisions[0] ?? "1/4"],
                    });
                  }}
                >
                  Разгон ↑
                </button>
                <button
                  type="button"
                  className={`pill mode-pill-ramp-down ${isRampDown ? "active" : ""}`}
                  style={{ fontSize: 12.5, padding: "6px 12px" }}
                  onClick={() => {
                    const lo = Math.min(practiceBpm, rampEndBpm);
                    const hi = Math.max(practiceBpm, rampEndBpm);
                    onChangeConfig({
                      ...config,
                      trainingMode: "tempoRamp",
                      startBpm: hi === lo ? Math.min(240, lo + 30) : hi,
                      rampEndBpm: lo,
                      subdivisions: [config.subdivisions[0] ?? "1/4"],
                    });
                  }}
                >
                  Замедление ↓
                </button>
              </div>
            </div>
          )}

          {isAdaptive && (
            <div className="field">
              <label>Цель адаптации</label>
              <div className="pill-group">
                {ADAPTIVE_STRATEGY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`pill mode-pill-adaptive ${
                      config.adaptiveStrategy === opt.value ? "active" : ""
                    }`}
                    style={{ fontSize: 12.5, padding: "6px 12px" }}
                    onClick={() => onChangeConfig({ ...config, adaptiveStrategy: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                {ADAPTIVE_STRATEGY_OPTIONS.find((o) => o.value === config.adaptiveStrategy)?.desc}
              </span>
            </div>
          )}

          {isPractice ? (
            <div className="field">
              <div className="row-between">
                <label>Фиксированный темп (BPM)</label>
                <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: "var(--accent)" }}>
                  {practiceBpm} BPM
                </span>
              </div>
              <div className="row">
                <input
                  type="range"
                  min={40}
                  max={220}
                  step={1}
                  value={practiceBpm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onChangeConfig({ ...config, startBpm: v });
                  }}
                />
                <NumericInput
                  min={30}
                  max={260}
                  value={practiceBpm}
                  style={{ width: 82 }}
                  onCommit={(v) => onChangeConfig({ ...config, startBpm: v })}
                />
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                Без таймера: играешь сколько нужно, темп можно подкрутить кнопками ±BPM прямо во
                время игры.
              </span>
            </div>
          ) : isAdaptive ? (
            <>
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Старт BPM</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={practiceBpm}
                    onCommit={(v) => onChangeConfig({ ...config, startBpm: v })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Пол (min)</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={config.minBpm}
                    onCommit={(v) => onChangeConfig({ ...config, minBpm: v })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Потолок (max)</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={config.maxBpm}
                    onCommit={(v) => onChangeConfig({ ...config, maxBpm: v })}
                  />
                </div>
              </div>
              <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Шаг:</span>
                  {[2, 5, 10].map((step) => (
                    <button
                      key={step}
                      type="button"
                      className={`pill ${config.adaptiveStepBpm === step ? "active" : ""}`}
                      style={{ padding: "3px 9px", fontSize: 12 }}
                      onClick={() => onChangeConfig({ ...config, adaptiveStepBpm: step })}
                    >
                      ±{step}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Оценка каждые:</span>
                  {[2, 4].map((bars) => (
                    <button
                      key={bars}
                      type="button"
                      className={`pill ${config.adaptiveEvalBars === bars ? "active" : ""}`}
                      style={{ padding: "3px 9px", fontSize: 12 }}
                      onClick={() => onChangeConfig({ ...config, adaptiveEvalBars: bars })}
                    >
                      {bars} такта
                    </button>
                  ))}
                </div>
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                Ниже {config.adaptiveDownThreshold}% → замедляет, выше {config.adaptiveUpThreshold}
                % → ускоряет. Если при замедлении стало хуже — сам разворачивает вверх!
              </span>
            </>
          ) : isRamp ? (
            <>
              <div className="row" style={{ alignItems: "flex-end" }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Старт BPM</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={practiceBpm}
                    onCommit={(v) => onChangeConfig({ ...config, startBpm: v })}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "9px 11px", fontSize: 13 }}
                  title="Поменять местами (разгон ↔ замедление)"
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      startBpm: rampEndBpm,
                      rampEndBpm: practiceBpm,
                    })
                  }
                >
                  ⇄
                </button>
                <div className="field" style={{ flex: 1 }}>
                  <label>Финиш BPM</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={rampEndBpm}
                    onCommit={(v) => onChangeConfig({ ...config, rampEndBpm: v })}
                  />
                </div>
              </div>
              <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Шаг:</span>
                  {[2, 5, 10].map((step) => (
                    <button
                      key={step}
                      type="button"
                      className={`pill ${config.rampStepBpm === step ? "active" : ""}`}
                      style={{ padding: "3px 9px", fontSize: 12 }}
                      onClick={() => onChangeConfig({ ...config, rampStepBpm: step })}
                    >
                      {isRampDown ? `−${step}` : `+${step}`}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Каждые:</span>
                  {[2, 4, 8].map((bars) => (
                    <button
                      key={bars}
                      type="button"
                      className={`pill ${config.rampEveryBars === bars ? "active" : ""}`}
                      style={{ padding: "3px 9px", fontSize: 12 }}
                      onClick={() => onChangeConfig({ ...config, rampEveryBars: bars })}
                    >
                      {bars} {bars < 5 ? "такта" : "тактов"}
                    </button>
                  ))}
                </div>
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                {isRampDown
                  ? `Плавное замедление ${practiceBpm} → ${rampEndBpm} BPM (бирюзовый режим — тренировка медленного пульса).`
                  : `Плавный разгон ${practiceBpm} → ${rampEndBpm} BPM (фиолетовый режим — Speed Trainer).`}
              </span>
            </>
          ) : (
            <>
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>BPM от</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={config.minBpm}
                    onCommit={(v) => onChangeConfig({ ...config, minBpm: v })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>BPM до</label>
                  <NumericInput
                    min={30}
                    max={260}
                    value={config.maxBpm}
                    onCommit={(v) => onChangeConfig({ ...config, maxBpm: v })}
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
            </>
          )}

          <div className="field">
            <div className="row-between">
              <label>
                {isContinuous
                  ? "Длительность (пульсация)"
                  : config.trainingMode === "pyramid"
                  ? "Длительности (ступеньки пирамиды вверх-вниз)"
                  : "Длительности (случайная смена каждый блок)"}
              </label>
              {!isContinuous && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "3px 8px", fontSize: 11, borderRadius: 7 }}
                  onClick={() => onChangeConfig({ ...config, subdivisions: ["1/4"] })}
                >
                  Только 1/4
                </button>
              )}
            </div>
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

          {beatUnit === 8 && config.subdivisions.some((s) => s.endsWith("T")) && (
            <div
              style={{
                padding: "7px 10px",
                borderRadius: 8,
                background: "rgba(245, 158, 11, 0.12)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                fontSize: 11.5,
                color: "#fbbf24",
                lineHeight: 1.4,
              }}
            >
              Триоли (1/8T, 1/16T, 1/32T) в размерах /8 сейчас не выравниваются по группировке
              такта (например, 2+2+3). Для точной сетки используй прямые длительности или размер /4.
            </div>
          )}

          <div
            style={{
              borderTop: "1px solid var(--border)",
              paddingTop: 10,
              marginTop: 2,
            }}
          >
            <button
              type="button"
              className="row-between"
              onClick={() => setAdvancedOpen((v) => !v)}
              style={{
                width: "100%",
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                borderRadius: 10,
                padding: "9px 12px",
                cursor: "pointer",
                color: "var(--text)",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              <span>{advancedOpen ? "▾" : "▸"} Расширенные настройки</span>
              <span
                className="mono"
                style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}
              >
                {[
                  `${config.beatsPerBar}/${beatUnit}`,
                  config.gapClick !== "off"
                    ? `Gap: ${GAP_CLICK_OPTIONS.find((g) => g.value === config.gapClick)?.label}`
                    : null,
                  config.clickSubdivisions && config.scoreSubdivisions
                    ? "Сабд: клик+оценка"
                    : config.clickSubdivisions
                    ? "Сабд: клик"
                    : config.scoreSubdivisions
                    ? "Сабд: оценка"
                    : null,
                  config.activeClickBeats.length < config.beatsPerBar
                    ? `Доли: ${config.activeClickBeats.map((b) => b + 1).join(",")}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>

            {advancedOpen && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                  marginTop: 12,
                  paddingTop: 4,
                }}
              >
                <div className="field">
                  <label>Сабдивижены (метроном и оценка)</label>
                  <label
                    className="row"
                    style={{
                      marginTop: 2,
                      gap: 8,
                      cursor: "pointer",
                      fontSize: 12.5,
                      color: "var(--text)",
                      userSelect: "none",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(config.clickSubdivisions)}
                      onChange={(e) =>
                        onChangeConfig({ ...config, clickSubdivisions: e.target.checked })
                      }
                      style={{ width: 15, height: 15, accentColor: "var(--accent)", cursor: "pointer" }}
                    />
                    <span>Кликать сабдивижены в метрономе</span>
                  </label>
                  {config.clickSubdivisions && (
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>
                      Тихие щелчки между долями (включая 2 такта привыкания): 1-я доля — сильный
                      акцент, четверти — средний, сабдивижены — тише.
                    </span>
                  )}
                  <label
                    className="row"
                    style={{
                      marginTop: 4,
                      gap: 8,
                      cursor: "pointer",
                      fontSize: 12.5,
                      color: "var(--text)",
                      userSelect: "none",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(config.scoreSubdivisions)}
                      onChange={(e) =>
                        onChangeConfig({ ...config, scoreSubdivisions: e.target.checked })
                      }
                      style={{ width: 15, height: 15, accentColor: "var(--accent)", cursor: "pointer" }}
                    />
                    <span>Оценивать попадания в сабдивижены</span>
                  </label>
                  {config.scoreSubdivisions && (
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>
                      Отслеживает каждую ноту внутри доли (1/8, 1/16, 1/32, триоли) с разбором
                      сильных vs слабых ударов. Лучше всего работает на ровном штрихе в умеренных
                      темпах.
                    </span>
                  )}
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
                    <label>Размер такта</label>
                    <span
                      className="mono"
                      style={{ fontSize: 12, color: "var(--shiba)", fontWeight: 700 }}
                    >
                      {config.beatsPerBar}/{beatUnit}
                    </span>
                  </div>
                  <div className="pill-group">
                    {TIME_SIGNATURE_PRESETS.map((p) => {
                      const active =
                        !customSigOpen && config.beatsPerBar === p.beats && beatUnit === p.unit;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          className={`pill ${active ? "active" : ""}`}
                          style={{ fontSize: 12.5, padding: "6px 12px" }}
                          onClick={() => {
                            setCustomSigOpen(false);
                            applyTimeSignature(p.beats, p.unit);
                          }}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={`pill ${showCustomSig ? "active" : ""}`}
                      style={{ fontSize: 12.5, padding: "6px 12px" }}
                      onClick={() => setCustomSigOpen(true)}
                    >
                      Свой
                    </button>
                  </div>
                  {showCustomSig && (
                    <div className="row" style={{ marginTop: 4, gap: 8 }}>
                      <NumericInput
                        min={2}
                        max={16}
                        value={config.beatsPerBar}
                        style={{ width: 72, padding: "6px 10px", fontSize: 13 }}
                        onCommit={(v) => applyTimeSignature(v, beatUnit)}
                      />
                      <span className="mono" style={{ color: "var(--muted)", fontSize: 15 }}>
                        /
                      </span>
                      {[4, 8].map((u) => (
                        <button
                          key={u}
                          type="button"
                          className={`pill ${beatUnit === u ? "active" : ""}`}
                          style={{ padding: "5px 12px", fontSize: 12.5 }}
                          onClick={() => applyTimeSignature(config.beatsPerBar, u)}
                        >
                          {u}
                        </button>
                      ))}
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>
                        {beatUnit === 8 ? "восьмыми долями" : "четвертными долями"}
                      </span>
                    </div>
                  )}
                </div>

                <div className="field">
                  <label>Звучащие доли клика (рабочие такты)</label>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {[
                      {
                        label: "Все",
                        beats: Array.from({ length: config.beatsPerBar }, (_, i) => i),
                      },
                      ...(config.beatsPerBar >= 4
                        ? [
                            { label: "2 и 4", beats: [1, 3] },
                            { label: "1 и 3", beats: [0, 2] },
                          ]
                        : []),
                      { label: "Только 1", beats: [0] },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className="btn btn-secondary"
                        style={{
                          padding: "4px 10px",
                          fontSize: 11.5,
                          borderRadius: 8,
                          whiteSpace: "nowrap",
                        }}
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
                    На 2 тактах привыкания всегда звучат все доли (в таймер не идут). Оценивается
                    каждая четвертная доля, даже если клик на ней выключен.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          className="card"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
            alignSelf: "start",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="row-between" style={{ marginBottom: 0 }}>
              <div className="card-title" style={{ marginBottom: 0 }}>
                Калибровка и точность
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "5px 10px", fontSize: 12, whiteSpace: "nowrap" }}
                onClick={onOpenSettings}
              >
                Настройки аудио →
              </button>
            </div>

            <div
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                fontSize: 12,
                display: "flex",
                flexDirection: "column",
                gap: 5,
              }}
            >
              <div className="row-between">
                <span style={{ color: "var(--muted)" }}>Вход:</span>
                <span className="mono" style={{ color: "var(--text)", fontSize: 11.5 }}>
                  {selectedInput ? `${selectedInput} (ch ${channelIndex + 1})` : "не выбран"}
                </span>
              </div>
              <div className="row-between">
                <span style={{ color: "var(--muted)" }}>Выход:</span>
                <span className="mono" style={{ color: "var(--text)", fontSize: 11.5 }}>
                  {selectedOutput || "по умолчанию"}
                </span>
              </div>
            </div>
          </div>

          <div className="field">
            <div className="row-between">
              <label>Уровень входа</label>
              <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)" }}>
                {levelPct}%
              </span>
            </div>
            <div className="vu-track" style={{ height: 10 }}>
              <div className="vu-fill" style={{ width: `${levelPct}%` }} />
            </div>
          </div>

          <div
            className="row-between"
            style={{
              padding: "14px 14px",
              borderRadius: 12,
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
            }}
          >
            <div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Компенсация задержки</div>
              <div style={{ fontFamily: "var(--mono)", fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                {isCalibrated ? (
                  `${latencyMs.toFixed(1)} мс`
                ) : (
                  <span style={{ color: "#fbbf24", fontSize: 14 }}>
                    не откалибровано (0.0 мс)
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="btn btn-secondary" onClick={onOpenCalibration}>
              Калибровать
            </button>
          </div>

          <div className="field" style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}>
            <div className="row-between">
              <label>Окно попадания (на четвертную долю)</label>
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
            <div className="row-between" style={{ fontSize: 10.5, color: "var(--muted)" }}>
              <span>±5 мс (жестко)</span>
              <span>±10 мс (стандарт)</span>
              <span>±40 мс (мягко)</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
