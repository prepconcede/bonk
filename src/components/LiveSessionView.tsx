import React, { useEffect, useMemo, useState } from "react";
import {
  isLiveContinuousMode,
  LiveFeedbackPayload,
  SessionConfig,
  SessionTickPayload,
} from "../types";

interface LiveSessionViewProps {
  tick: SessionTickPayload | null;
  feedback: LiveFeedbackPayload | null;
  feedbackHistory: LiveFeedbackPayload[];
  config: SessionConfig;
  inputLevel: number;
  onSetLiveBpm: (bpm: number) => void;
  onStop: () => void;
}

interface BarSnapshot {
  key: string;
  barIndex: number;
  bpm: number;
  beats: (LiveFeedbackPayload | null)[];
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function barVerdict(beats: (LiveFeedbackPayload | null)[]): string | null {
  const deltas = beats
    .filter((b): b is LiveFeedbackPayload => b !== null && !b.isMissed && b.deltaMs !== null)
    .map((b) => b.deltaMs as number);
  if (deltas.length === 0) return null;
  const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  const sign = mean > 0 ? "+" : "";
  const dir = mean < -3 ? "спешил" : mean > 3 ? "оттягивал" : "ровно";
  return `ср. ${sign}${mean.toFixed(1)} мс · ${dir}`;
}

const BarRow: React.FC<{
  label: string;
  bar: BarSnapshot;
  beatsPerBar: number;
  toleranceMs: number;
  isPrevious?: boolean;
}> = ({ label, bar, beatsPerBar, toleranceMs, isPrevious }) => {
  const maxSpan = 45;
  const verdict = barVerdict(bar.beats);

  return (
    <div className={`bar-timeline-row ${isPrevious ? "prev-bar" : "curr-bar"}`}>
      <div className="row-between" style={{ marginBottom: 6 }}>
        <span className="bar-timeline-label">
          {label} <span className="mono">#{bar.barIndex}</span>
        </span>
        <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
          {verdict ?? `${bar.bpm} BPM`}
        </span>
      </div>

      <div
        className="bar-beat-grid"
        style={{
          gridTemplateColumns: `repeat(${Math.min(beatsPerBar, 8)}, minmax(0, 1fr))`,
        }}
      >
        {Array.from({ length: beatsPerBar }, (_, idx) => {
          const item = bar.beats[idx] ?? null;
          if (!item) {
            return (
              <div key={idx} className="bar-beat-cell empty">
                <span className="bar-beat-num">{idx + 1}</span>
              </div>
            );
          }
          const delta = item.deltaMs;
          const clamped = delta !== null ? Math.max(-maxSpan, Math.min(maxSpan, delta)) : 0;
          const dotPct = ((clamped + maxSpan) / (maxSpan * 2)) * 100;
          const tolPct = Math.min(100, (toleranceMs / maxSpan) * 100);
          const stateCls = item.isMissed ? "missed" : item.isHit ? "hit" : "off";
          const valText =
            item.isMissed || delta === null
              ? "×"
              : `${delta > 0 ? "+" : ""}${Math.round(delta)}`;

          return (
            <div key={idx} className={`bar-beat-cell filled ${stateCls}`}>
              <div className="bar-beat-top">
                <span className="bar-beat-num">{idx + 1}</span>
                <span className="bar-beat-val mono">{valText}</span>
              </div>
              <div className="mini-pocket-track">
                <div
                  className="mini-pocket-zone"
                  style={{ left: `${50 - tolPct / 2}%`, width: `${tolPct}%` }}
                />
                <div className="mini-pocket-center" />
                {!item.isMissed && delta !== null && (
                  <div
                    className={`mini-pocket-dot ${item.isHit ? "hit" : "off"}`}
                    style={{ left: `${dotPct}%` }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const LivePocketMeter: React.FC<{
  tick: SessionTickPayload | null;
  feedback: LiveFeedbackPayload | null;
  history: LiveFeedbackPayload[];
  beatsPerBar: number;
  toleranceMs: number;
}> = ({ tick, feedback, history, beatsPerBar, toleranceMs }) => {
  const { currentBar, prevBar } = useMemo(() => {
    const map = new Map<string, BarSnapshot>();
    const order: string[] = [];

    for (const item of history) {
      const key = `${item.blockIndex}:${item.barIndex}`;
      let snap = map.get(key);
      if (!snap) {
        snap = {
          key,
          barIndex: item.barIndex,
          bpm: item.bpm,
          beats: Array(beatsPerBar).fill(null),
        };
        map.set(key, snap);
        order.push(key);
      }
      if (item.beatInBar < beatsPerBar) {
        snap.beats[item.beatInBar] = item;
      }
    }

    // Ensure the currently playing bar from `tick` is always shown on top even before beat 0 is scored
    if (tick && !tick.isCountIn) {
      const liveKey = `${tick.blockIndex}:${tick.barIndex}`;
      if (!map.has(liveKey)) {
        map.set(liveKey, {
          key: liveKey,
          barIndex: tick.barIndex,
          bpm: tick.bpm,
          beats: Array(beatsPerBar).fill(null),
        });
        order.push(liveKey);
      }
    }

    const currKey = order.length > 0 ? order[order.length - 1] : null;
    const prevKey = order.length > 1 ? order[order.length - 2] : null;

    return {
      currentBar: currKey ? map.get(currKey) ?? null : null,
      prevBar: prevKey ? map.get(prevKey) ?? null : null,
    };
  }, [history, tick?.blockIndex, tick?.barIndex, tick?.isCountIn, tick?.bpm, beatsPerBar]);

  const delta = feedback?.deltaMs ?? null;
  let statusText = "Слушаю атаку...";
  let statusClass = "text-muted";
  if (feedback) {
    if (feedback.isMissed) {
      statusText = "ПРОПУСК";
      statusClass = "text-warn";
    } else if (delta !== null) {
      const sign = delta > 0 ? "+" : "";
      const dir =
        Math.abs(delta) <= toleranceMs
          ? "В КЛИК"
          : delta < 0
          ? "СПЕШИШЬ"
          : "ОТТЯГИВАЕШЬ";
      statusText = `${sign}${delta.toFixed(1)} мс · ${dir}`;
      statusClass = feedback.isHit ? "text-good" : "text-bad";
    }
  }

  const meanStr =
    feedback?.rollingMeanOffsetMs !== null && feedback?.rollingMeanOffsetMs !== undefined
      ? `ср. ${feedback.rollingMeanOffsetMs > 0 ? "+" : ""}${feedback.rollingMeanOffsetMs.toFixed(1)} мс`
      : null;

  return (
    <div className="pocket-meter-card">
      <div className="row-between" style={{ marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
        <span className={`mono ${statusClass}`} style={{ fontSize: 15, fontWeight: 700 }}>
          {statusText}
        </span>
        <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
          {feedback && feedback.rollingCount > 0
            ? `${feedback.rollingHitRate.toFixed(0)}%${meanStr ? ` · ${meanStr}` : ""}`
            : `Допуск ±${toleranceMs} мс`}
        </span>
      </div>

      <div className="bar-timeline-stack">
        {currentBar && (
          <BarRow
            key={`curr-${currentBar.key}`}
            label="Текущий такт"
            bar={currentBar}
            beatsPerBar={beatsPerBar}
            toleranceMs={toleranceMs}
          />
        )}
        {prevBar && (
          <BarRow
            key={`prev-${prevBar.key}`}
            label="Прошлый такт"
            bar={prevBar}
            beatsPerBar={beatsPerBar}
            toleranceMs={toleranceMs}
            isPrevious
          />
        )}
      </div>
    </div>
  );
};

export const LiveSessionView: React.FC<LiveSessionViewProps> = ({
  tick,
  feedback,
  feedbackHistory,
  config,
  inputLevel,
  onSetLiveBpm,
  onStop,
}) => {
  const mode = tick?.trainingMode ?? config.trainingMode;
  const isContinuous = isLiveContinuousMode(mode);
  const isPractice = mode === "practice";
  const isAdaptive = mode === "adaptive";
  const isRamp = mode === "tempoRamp";
  const rampStart = config.startBpm ?? config.minBpm;
  const rampEnd = config.rampEndBpm ?? config.maxBpm;
  const isRampDown = isRamp && rampStart > rampEnd;

  const [targetBpm, setTargetBpm] = useState<number>(config.startBpm ?? config.minBpm);

  useEffect(() => {
    if (tick && isPractice) {
      setTargetBpm(tick.pendingBpm ?? tick.bpm);
    }
  }, [tick?.bpm, tick?.pendingBpm, isPractice]);

  const isCountIn = tick?.isCountIn ?? true;
  const isSilentGap = !isCountIn && tick !== null && !tick.isAudible;
  const beatsPerBar = tick?.beatsPerBar ?? config.beatsPerBar;
  const remainingMs = tick ? Math.max(0, tick.totalMs - tick.elapsedMs) : 0;
  const progressPct =
    tick && tick.totalMs > 0 ? Math.min(100, (tick.elapsedMs / tick.totalMs) * 100) : 0;
  const isDownbeat = tick?.beatInBar === 0;
  const levelPct = Math.min(100, Math.round(Math.sqrt(Math.max(0, inputLevel)) * 100));

  const pendingBpm = feedback?.pendingBpm ?? tick?.pendingBpm ?? null;

  const adjustPracticeBpm = (delta: number) => {
    const base = targetBpm || tick?.bpm || config.minBpm;
    const next = Math.max(30, Math.min(300, base + delta));
    setTargetBpm(next);
    onSetLiveBpm(next);
  };

  const badgeClass = isCountIn
    ? "count-in"
    : isSilentGap
    ? "silent-gap"
    : isAdaptive
    ? "adaptive"
    : isRamp
    ? isRampDown
      ? "ramp-down"
      : "ramp-up"
    : "play";

  const isTempoTransition = isCountIn && isContinuous && tick !== null && tick.blockIndex > 0;

  const badgeText = isTempoTransition
    ? `НОВЫЙ ТЕМП: ${tick?.bpm ?? "--"} BPM — ПРИВЫКАЙ`
    : isCountIn
    ? `ПРИВЫКАЙ К ПУЛЬСУ (${tick?.barIndex ?? 1} / ${tick?.activeBars || 1})`
    : isSilentGap
    ? "ТИШИНА — ДЕРЖИ ПУЛЬС"
    : isPractice
    ? "СПОКОЙНАЯ ПРАКТИКА"
    : isAdaptive
    ? "АДАПТИВНЫЙ ТЕМП"
    : isRamp
    ? isRampDown
      ? "ЗАМЕДЛЕНИЕ ↓"
      : "РАЗГОН ↑"
    : "ИГРАЙ";

  return (
    <div className="live-container">
      <div className={`live-mascot-ring ${isDownbeat ? "accent-pulse" : ""}`}>
        <img src="/bonk-icon.png" alt="Bonk" />
      </div>

      <div className={`phase-badge ${badgeClass}`}>{badgeText}</div>

      <div className="live-hero">
        <div className="hero-metric">
          <div className="hero-value">{tick?.bpm ?? "--"}</div>
          <div className="hero-label">
            {pendingBpm && tick && pendingBpm !== tick.bpm
              ? `СЛЕД. ТАКТ: ${pendingBpm} BPM`
              : "BPM"}
          </div>
        </div>
        <div className="hero-metric">
          <div className="hero-value sub">{tick?.subdivision ?? config.subdivisions[0] ?? "1/4"}</div>
          <div className="hero-label">
            {tick?.nextSubdivision ? `ДАЛЕЕ: ${tick.nextSubdivision}` : "ПУЛЬСАЦИЯ"}
          </div>
        </div>
      </div>

      {isPractice && (
        <div className="row" style={{ gap: 8 }}>
          {[-5, -1, 1, 5].map((d) => (
            <button
              key={d}
              type="button"
              className="btn btn-secondary mono"
              style={{ padding: "6px 12px", fontSize: 13 }}
              onClick={(e) => {
                e.currentTarget.blur();
                adjustPracticeBpm(d);
              }}
            >
              {d > 0 ? `+${d}` : d} BPM
            </button>
          ))}
        </div>
      )}

      {(isAdaptive || isRamp) && (
        <div className={`adaptive-status-pill ${isRamp ? (isRampDown ? "ramp-down" : "ramp-up") : ""}`}>
          {feedback?.adaptiveStatus ??
            (isRamp
              ? `${rampStart} → ${rampEnd} BPM · шаг ${isRampDown ? "−" : "+"}${config.rampStepBpm} каждые ${config.rampEveryBars} такта`
              : `Коридор ${config.minBpm}–${config.maxBpm} BPM · шаг ±${config.adaptiveStepBpm} каждые ${config.adaptiveEvalBars} такта`)}
        </div>
      )}

      <div className="beat-dots">
        {Array.from({ length: beatsPerBar }, (_, i) => {
          const lit = tick?.beatInBar === i;
          return (
            <div
              key={i}
              className={`beat-dot ${i === 0 ? "accent" : ""} ${lit ? "lit" : ""} ${
                isCountIn ? "count-in" : ""
              }`}
            />
          );
        })}
      </div>

      {config.showLiveFeedback && (!isCountIn || isTempoTransition) && (
        <LivePocketMeter
          tick={tick}
          feedback={feedback}
          history={feedbackHistory}
          beatsPerBar={beatsPerBar}
          toleranceMs={config.toleranceMs}
        />
      )}

      <div className="live-meta">
        <span>
          Размер: {beatsPerBar}/{config.beatUnit === 8 ? 8 : 4}
        </span>
        <span>
          {isCountIn
            ? `Привыкание: такт ${tick?.barIndex ?? 1} / ${tick?.activeBars || 1}`
            : isContinuous
            ? `Такт: #${tick?.barIndex ?? 1}`
            : `Такт: ${tick?.barIndex ?? 0} / ${tick?.activeBars ?? 0}`}
        </span>
        <span>
          {isContinuous
            ? `Прошло: ${formatTime(tick?.elapsedMs ?? 0)}`
            : `Осталось: ${formatRemaining(remainingMs)}`}
        </span>
      </div>

      {!isContinuous && (
        <div className="live-progress-track">
          <div className="live-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      )}

      <div style={{ width: "100%", maxWidth: 320 }}>
        <div className="vu-track">
          <div className="vu-fill" style={{ width: `${levelPct}%` }} />
        </div>
      </div>

      <button type="button" className="btn btn-danger" onClick={onStop}>
        Остановить и показать итоги <span className="kbd">Space</span>
      </button>

      {config.scoreSubdivisions && config.showLiveFeedback && !isCountIn && (() => {
        const recentSubs = feedbackHistory
          .filter((f) => f.subHits && f.subHits.length > 0)
          .slice(-4)
          .reverse();
        if (recentSubs.length === 0) return null;
        const opacities = [0.94, 0.72, 0.48, 0.28];
        return (
          <div
            style={{
              position: "fixed",
              right: 18,
              top: 86,
              display: "flex",
              flexDirection: "column",
              gap: 6,
              pointerEvents: "none",
              zIndex: 20,
              maxWidth: 240,
            }}
          >
            <div
              style={{
                fontSize: 10,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--muted)",
                textAlign: "right",
                paddingRight: 4,
              }}
            >
              Сабдивижены
            </div>
            {recentSubs.map((item, rowIdx) => (
              <div
                key={`${item.blockIndex}-${item.barIndex}-${item.beatInBar}-${rowIdx}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: 6,
                  padding: "5px 9px",
                  borderRadius: 10,
                  background: "rgba(20, 22, 30, 0.86)",
                  border: "1px solid var(--border)",
                  opacity: opacities[rowIdx] ?? 0.25,
                  transition: "opacity 0.2s ease",
                }}
              >
                <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>
                  Д{item.beatInBar + 1}
                </span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, justifyContent: "flex-end" }}>
                  {(item.subHits ?? []).map((sh) => {
                    const color = sh.isMissed
                      ? "#f43f5e"
                      : sh.isHit
                      ? "#22c55e"
                      : "#f59e0b";
                    const txt =
                      sh.isMissed || sh.deltaMs === null
                        ? "×"
                        : `${sh.deltaMs > 0 ? "+" : ""}${Math.round(sh.deltaMs)}`;
                    return (
                      <span
                        key={sh.subIndex}
                        className="mono"
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          color,
                          padding: "1px 5px",
                          borderRadius: 6,
                          background: "rgba(255,255,255,0.04)",
                          border: `1px solid ${color}44`,
                        }}
                      >
                        {txt}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        );
      })()}
    </div>
  );
};
