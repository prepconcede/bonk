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
  const height = 238;
  const padL = 48;
  const padR = 16;
  const padT = 32;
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

  // Group contiguous beats into segments by (blockIndex, bpm, subdivision)
  const segments: {
    startIdx: number;
    endIdx: number;
    blockIndex: number;
    bpm: number;
    subdivision: string;
  }[] = [];
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const prev = segments[segments.length - 1];
    if (
      prev &&
      prev.blockIndex === b.blockIndex &&
      prev.bpm === b.bpm &&
      prev.subdivision === b.subdivision
    ) {
      prev.endIdx = i;
    } else {
      segments.push({
        startIdx: i,
        endIdx: i,
        blockIndex: b.blockIndex,
        bpm: b.bpm,
        subdivision: b.subdivision,
      });
    }
  }

  const allSameBpm = segments.length > 0 && segments.every((s) => s.bpm === segments[0].bpm);
  const allSameSub =
    segments.length > 0 && segments.every((s) => s.subdivision === segments[0].subdivision);

  const tolTop = yOf(toleranceMs);
  const tolBot = yOf(-toleranceMs);
  const zeroY = yOf(0);

  return (
    <div style={{ width: "100%", overflowX: "auto" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        {/* Tempo / subdivision segment bands & top labels */}
        {segments.map((seg, sIdx) => {
          const xStart =
            sIdx === 0 ? padL : (xOf(segments[sIdx - 1].endIdx) + xOf(seg.startIdx)) / 2;
          const xEnd =
            sIdx === segments.length - 1
              ? padL + plotW
              : (xOf(seg.endIdx) + xOf(segments[sIdx + 1].startIdx)) / 2;
          const segW = Math.max(0, xEnd - xStart);
          const centerX = xStart + segW / 2;
          const count = seg.endIdx - seg.startIdx + 1;

          let label: string | null = null;
          if (segments.length === 1) {
            label = `${seg.bpm} BPM · ${seg.subdivision}`;
          } else if (segW >= 62) {
            label = `${seg.bpm} · ${seg.subdivision}`;
          } else if (segW >= 30) {
            label = allSameBpm ? seg.subdivision : allSameSub ? `${seg.bpm}` : seg.subdivision;
          }

          return (
            <g key={`${seg.blockIndex}-${seg.startIdx}`}>
              {segments.length > 1 && sIdx % 2 === 1 && (
                <rect
                  x={xStart}
                  y={padT}
                  width={segW}
                  height={plotH}
                  fill="rgba(255, 255, 255, 0.032)"
                />
              )}
              {sIdx > 0 && (
                <line
                  x1={xStart}
                  y1={padT - 14}
                  x2={xStart}
                  y2={padT + plotH}
                  stroke="#313748"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
              )}
              <rect x={xStart} y={4} width={segW} height={22} fill="transparent">
                <title>{`Блок ${seg.blockIndex + 1} · ${seg.bpm} BPM · ${seg.subdivision} (${count} нот)`}</title>
              </rect>
              {label && (
                <text
                  x={centerX}
                  y={19}
                  textAnchor="middle"
                  fill={sIdx % 2 === 0 ? "#cbd5e1" : "#94a3b8"}
                  fontSize="10"
                  fontWeight={600}
                  fontFamily="monospace"
                  style={{ pointerEvents: "none" }}
                >
                  {label}
                </text>
              )}
            </g>
          );
        })}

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
          const isSub = (b.subIndex ?? 0) > 0;
          const subTag = isSub ? ` · саб ${(b.subIndex ?? 0) + 1}` : "";
          const interactive = Boolean(onSelectBeat);

          if (b.isMissed || b.deltaMs === null) {
            const cross = isSub ? 3 : 4;
            return (
              <g
                key={idx}
                style={{ cursor: interactive ? "pointer" : "default" }}
                onClick={() => onSelectBeat?.(idx)}
              >
                <circle cx={cx} cy={zeroY} r={8} fill="transparent" />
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
                  x1={cx - cross}
                  y1={zeroY - cross}
                  x2={cx + cross}
                  y2={zeroY + cross}
                  stroke="#f43f5e"
                  strokeWidth={isSelected ? 2.2 : isSub ? 1.2 : 1.5}
                  opacity={isSub ? 0.72 : 1}
                />
                <line
                  x1={cx + cross}
                  y1={zeroY - cross}
                  x2={cx - cross}
                  y2={zeroY + cross}
                  stroke="#f43f5e"
                  strokeWidth={isSelected ? 2.2 : isSub ? 1.2 : 1.5}
                  opacity={isSub ? 0.72 : 1}
                />
                <title>{`Такт ${b.barIndex} · Доля ${b.beatInBar + 1}${subTag} (${b.bpm} BPM, ${b.subdivision}): ПРОПУСК (клик — разбор)`}</title>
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
              <circle cx={cx} cy={cy} r={8} fill="transparent" />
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
                r={isSelected ? 4.8 : isSub ? 2.5 : 3.7}
                fill={color}
                opacity={isSelected ? 1 : isSub ? 0.78 : 0.95}
              />
              <title>{`Такт ${b.barIndex} · Доля ${b.beatInBar + 1}${subTag} | ${b.bpm} BPM | ${b.subdivision} | ${sign}${b.deltaMs.toFixed(1)} мс (клик — разбор)`}</title>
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
          {beats.some((b) => (b.subIndex ?? 0) > 0)
            ? `Все ноты — доли и сабдивижены (всего ${beats.length}) · кликни по точке для разбора`
            : `Четвертные доли по ходу сессии (всего ${beats.length}) · кликни по точке для разбора`}
        </text>
      </svg>
    </div>
  );
};
