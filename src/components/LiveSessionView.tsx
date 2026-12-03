import React from "react";
import { SessionTickPayload } from "../types";

interface LiveSessionViewProps {
  tick: SessionTickPayload | null;
  inputLevel: number;
  onStop: () => void;
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const LiveSessionView: React.FC<LiveSessionViewProps> = ({
  tick,
  inputLevel,
  onStop,
}) => {
  const isCountIn = tick?.isCountIn ?? true;
  const isSilentGap = !isCountIn && tick !== null && !tick.isAudible;
  const beatsPerBar = tick?.beatsPerBar ?? 4;
  const remainingMs = tick ? Math.max(0, tick.totalMs - tick.elapsedMs) : 0;
  const progressPct =
    tick && tick.totalMs > 0 ? Math.min(100, (tick.elapsedMs / tick.totalMs) * 100) : 0;
  const isDownbeat = tick?.beatInBar === 0;
  const levelPct = Math.min(100, Math.round(Math.sqrt(Math.max(0, inputLevel)) * 100));

  return (
    <div className="live-container">
      <div className={`live-mascot-ring ${isDownbeat ? "accent-pulse" : ""}`}>
        <img src="/bonk-icon.png" alt="Bonk" />
      </div>

      <div
        className={`phase-badge ${
          isCountIn ? "count-in" : isSilentGap ? "silent-gap" : "play"
        }`}
      >
        {isCountIn
          ? `ПРИВЫКАЙ К ПУЛЬСУ (${tick?.barIndex ?? 1} / ${tick?.activeBars ?? 2})`
          : isSilentGap
          ? "ТИШИНА — ДЕРЖИ ПУЛЬС"
          : "ИГРАЙ"}
      </div>

      <div className="live-hero">
        <div className="hero-metric">
          <div className="hero-value">{tick?.bpm ?? "--"}</div>
          <div className="hero-label">BPM</div>
        </div>
        <div className="hero-metric">
          <div className="hero-value sub">{tick?.subdivision ?? "--"}</div>
          <div className="hero-label">
            {tick?.nextSubdivision ? `ДАЛЕЕ: ${tick.nextSubdivision}` : "ПУЛЬСАЦИЯ"}
          </div>
        </div>
      </div>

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

      <div className="live-meta">
        <span>
          {isCountIn
            ? `Привыкание: такт ${tick?.barIndex ?? 1} / ${tick?.activeBars ?? 2}`
            : `Такт: ${tick?.barIndex ?? 0} / ${tick?.activeBars ?? 0}`}
        </span>
        <span>Осталось: {formatTime(remainingMs)}</span>
      </div>

      <div className="live-progress-track">
        <div className="live-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div style={{ width: "100%", maxWidth: 320 }}>
        <div className="vu-track">
          <div className="vu-fill" style={{ width: `${levelPct}%` }} />
        </div>
      </div>

      <button type="button" className="btn btn-danger" onClick={onStop}>
        Остановить и показать итоги <span className="kbd">Space</span>
      </button>
    </div>
  );
};
