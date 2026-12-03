import React from "react";
import { BeatResult } from "../types";

interface TimingChartProps {
  beats: BeatResult[];
  toleranceMs: number;
  selectedIndex?: number | null;
  onSelectBeat?: (index: number) => void;
}

export const TimingChart: React.FC<TimingChartProps> = ({
  beats,
  toleranceMs,
  selectedIndex = null,
  onSelectBeat,
}) => {
  const width = 760;
  const height = 220;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxAbs = Math.max(
    45,
    toleranceMs * 2.2,
    ...beats.map((b) => (b.deltaMs !== null ? Math.abs(b.deltaMs) + 6 : 0))
  );
  const yLimit = Math.ceil(maxAbs / 10) * 10;

  const yOf = (ms: number) => {
    const clamped = Math.max(-yLimit, Math.min(yLimit, ms));
    const norm = (yLimit - clamped) / (2 * yLimit);
    return padT + norm * plotH;
  };

  const xOf = (idx: number) => {
    if (beats.length <= 1) return padL + plotW / 2;
    return padL + (idx / (beats.length - 1)) * plotW;
  };

  const tolTop = yOf(toleranceMs);
  const tolBot = yOf(-toleranceMs);
  const zeroY = yOf(0);

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        {/* Tolerance pocket band */}
        <rect
          x={padL}
          y={tolTop}
          width={plotW}
          height={Math.max(1, tolBot - tolTop)}
          fill="rgba(34, 197, 94, 0.13)"
        />

        {/* Horizontal grid lines */}
        {[-yLimit, -toleranceMs, 0, toleranceMs, yLimit].map((val, i) => {
          const y = yOf(val);
          const isZero = val === 0;
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke={isZero ? "#4b5563" : "#232732"}
                strokeDasharray={isZero ? undefined : "3 3"}
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fill="#8b92a6"
                fontSize="10"
                fontFamily="monospace"
              >
                {val > 0 ? `+${Math.round(val)}` : `${Math.round(val)}`}
              </text>
            </g>
          );
        })}

        {/* Axis hints */}
        <text x={padL + 6} y={padT + 12} fill="#8b92a6" fontSize="10">
          Позже (+)
        </text>
        <text x={padL + 6} y={padT + plotH - 6} fill="#8b92a6" fontSize="10">
          Раньше (-)
        </text>

        {/* Zero line emphasis */}
        <line x1={padL} y1={zeroY} x2={padL + plotW} y2={zeroY} stroke="#6b7280" strokeWidth={1.2} />

        {/* Beat points */}
        {beats.map((b, idx) => {
          const cx = xOf(idx);
          const isSelected = selectedIndex === idx;
          const interactive = Boolean(onSelectBeat);

          if (b.isMissed || b.deltaMs === null) {
            return (
              <g
                key={idx}
                style={{ cursor: interactive ? "pointer" : "default" }}
                onClick={() => onSelectBeat?.(idx)}
              >
                <circle cx={cx} cy={zeroY} r={9} fill="transparent" />
                {isSelected && (
                  <circle
                    cx={cx}
                    cy={zeroY}
                    r={7}
                    fill="none"
                    stroke="#eef0f4"
                    strokeWidth={1.6}
                  />
                )}
                <line
                  x1={cx - 4}
                  y1={zeroY - 4}
                  x2={cx + 4}
                  y2={zeroY + 4}
                  stroke="#f43f5e"
                  strokeWidth={isSelected ? 2.2 : 1.5}
                />
                <line
                  x1={cx + 4}
                  y1={zeroY - 4}
                  x2={cx - 4}
                  y2={zeroY + 4}
                  stroke="#f43f5e"
                  strokeWidth={isSelected ? 2.2 : 1.5}
                />
                <title>{`Такт ${b.barIndex} · Доля ${b.beatInBar + 1} (${b.bpm} BPM, ${b.subdivision}): ПРОПУСК (клик — разбор)`}</title>
              </g>
            );
          }

          const cy = yOf(b.deltaMs);
          const color = b.isHit ? "#22c55e" : Math.abs(b.deltaMs) <= toleranceMs * 2 ? "#f59e0b" : "#f43f5e";
          const sign = b.deltaMs > 0 ? "+" : "";

          return (
            <g
              key={idx}
              style={{ cursor: interactive ? "pointer" : "default" }}
              onClick={() => onSelectBeat?.(idx)}
            >
              <circle cx={cx} cy={cy} r={9} fill="transparent" />
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={7}
                  fill="none"
                  stroke="#eef0f4"
                  strokeWidth={1.6}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 4.8 : 3.6}
                fill={color}
                opacity={isSelected ? 1 : 0.9}
              />
              <title>{`Такт ${b.barIndex} · Доля ${b.beatInBar + 1} | ${b.bpm} BPM | ${b.subdivision} | ${sign}${b.deltaMs.toFixed(1)} мс (клик — разбор)`}</title>
            </g>
          );
        })}

        {/* X axis label */}
        <text
          x={padL + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fill="#8b92a6"
          fontSize="10"
        >
          Четвертные доли по ходу сессии (всего {beats.length}) · кликни по точке для разбора
        </text>
      </svg>
    </div>
  );
};
