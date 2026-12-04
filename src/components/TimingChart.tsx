import React, { useEffect, useRef, useState } from "react";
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  const zoomLevels = beats.length > 350 ? [1, 2, 4, 8, 16] : beats.length > 120 ? [1, 2, 4, 8] : [1, 2, 4];
  const [zoom, setZoom] = useState<number>(1);
  const [isDragging, setIsDragging] = useState(false);

  // Reset zoom when beat list length changes significantly (e.g. toggling All notes / Downbeats)
  useEffect(() => {
    setZoom((prev) => (zoomLevels.includes(prev) ? prev : 1));
  }, [beats.length]);

  const basePlotW = 720;
  const plotW = Math.round(basePlotW * zoom);
  const padX = 14;
  const svgW = plotW + padX * 2;
  const height = 226;
  const axisW = 46;
  const padT = 30;
  const padB = 14;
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
    if (beats.length <= 1) return padX + plotW / 2;
    return padX + (idx / (beats.length - 1)) * plotW;
  };

  // Auto-scroll to selected beat when zoomed in
  useEffect(() => {
    if (selectedIndex === null || zoom <= 1) return;
    const el = scrollRef.current;
    if (!el || beats.length <= 1) return;
    const targetX = (selectedIndex / (beats.length - 1)) * el.scrollWidth;
    const desiredLeft = Math.max(0, targetX - el.clientWidth / 2);
    el.scrollTo({ left: desiredLeft, behavior: "smooth" });
  }, [selectedIndex, zoom, beats.length]);

  const changeZoom = (nextZoom: number) => {
    const clamped = zoomLevels.reduce((best, lvl) =>
      Math.abs(lvl - nextZoom) < Math.abs(best - nextZoom) ? lvl : best
    );
    const el = scrollRef.current;
    const centerRatio =
      el && el.scrollWidth > 0 ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5;
    setZoom(clamped);
    window.requestAnimationFrame(() => {
      const box = scrollRef.current;
      if (!box) return;
      if (clamped === 1) {
        box.scrollLeft = 0;
      } else {
        box.scrollLeft = Math.max(0, centerRatio * box.scrollWidth - box.clientWidth / 2);
      }
    });
  };

  const stepZoom = (dir: 1 | -1) => {
    const idx = zoomLevels.indexOf(zoom);
    const nextIdx = Math.max(0, Math.min(zoomLevels.length - 1, idx + dir));
    changeZoom(zoomLevels[nextIdx]);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      stepZoom(e.deltaY < 0 ? 1 : -1);
      return;
    }
    if (zoom > 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      const el = scrollRef.current;
      if (el) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (zoom <= 1 || e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      scrollLeft: el.scrollLeft,
      moved: false,
    };
    setIsDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active) return;
    const el = scrollRef.current;
    if (!el) return;
    const dx = e.clientX - st.startX;
    if (Math.abs(dx) > 4) {
      st.moved = true;
    }
    el.scrollLeft = st.scrollLeft - dx;
  };

  const handleMouseUpOrLeave = () => {
    if (dragStateRef.current.active) {
      dragStateRef.current.active = false;
      setIsDragging(false);
    }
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
  const yTicks = [-yLimit, -toleranceMs, 0, toleranceMs, yLimit];

  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 6 }}>
      {/* Zoom controls */}
      {beats.length > 24 && (
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>
            {zoom > 1
              ? "Перетаскивай график мышью или крути колесо для прокрутки · Ctrl+колесо — масштаб"
              : "Приблизь график, чтобы рассмотреть отдельные сегменты и ноты"}
          </span>
          <div className="row" style={{ gap: 4 }}>
            <span style={{ fontSize: 11, color: "var(--muted)", marginRight: 2 }}>Масштаб:</span>
            {zoomLevels.map((lvl) => (
              <button
                key={lvl}
                type="button"
                className={`pill ${zoom === lvl ? "active" : ""}`}
                style={{ padding: "2px 8px", fontSize: 11, minWidth: 32 }}
                onClick={() => changeZoom(lvl)}
              >
                {lvl}×
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Fixed Y axis + scrollable plot */}
      <div style={{ display: "flex", width: "100%", alignItems: "stretch" }}>
        <svg
          width={axisW}
          height={height}
          viewBox={`0 0 ${axisW} ${height}`}
          style={{ flexShrink: 0, display: "block" }}
        >
          {yTicks.map((val, i) => {
            const y = yOf(val);
            return (
              <text
                key={i}
                x={axisW - 6}
                y={y + 4}
                textAnchor="end"
                fill="#8b92a6"
                fontSize="10"
                fontFamily="monospace"
              >
                {val > 0 ? `+${Math.round(val)}` : `${Math.round(val)}`}
              </text>
            );
          })}
        </svg>

        <div
          ref={scrollRef}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUpOrLeave}
          onMouseLeave={handleMouseUpOrLeave}
          style={{
            flex: 1,
            minWidth: 0,
            overflowX: zoom > 1 ? "auto" : "hidden",
            cursor: zoom > 1 ? (isDragging ? "grabbing" : "grab") : "default",
            userSelect: "none",
          }}
        >
          <svg
            viewBox={`0 0 ${svgW} ${height}`}
            style={{
              width: zoom === 1 ? "100%" : `${svgW}px`,
              height: `${height}px`,
              display: "block",
            }}
          >
            {/* Tempo / subdivision segment bands & top labels */}
            {segments.map((seg, sIdx) => {
              const xStart =
                sIdx === 0 ? padX : (xOf(segments[sIdx - 1].endIdx) + xOf(seg.startIdx)) / 2;
              const xEnd =
                sIdx === segments.length - 1
                  ? padX + plotW
                  : (xOf(seg.endIdx) + xOf(segments[sIdx + 1].startIdx)) / 2;
              const segW = Math.max(0, xEnd - xStart);
              const centerX = xStart + segW / 2;
              const count = seg.endIdx - seg.startIdx + 1;

              let label: string | null = null;
              if (segments.length === 1) {
                label = `${seg.bpm} BPM · ${seg.subdivision}`;
              } else if (segW >= 62) {
                label = `${seg.bpm} · ${seg.subdivision}`;
              } else if (segW >= 28) {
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
                      y={18}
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
              x={padX}
              y={tolTop}
              width={plotW}
              height={Math.max(1, tolBot - tolTop)}
              fill="rgba(34, 197, 94, 0.13)"
            />

            {/* Horizontal grid lines */}
            {yTicks.map((val, i) => {
              const y = yOf(val);
              const isZero = val === 0;
              return (
                <line
                  key={i}
                  x1={padX}
                  y1={y}
                  x2={padX + plotW}
                  y2={y}
                  stroke={isZero ? "#4b5563" : "#232732"}
                  strokeDasharray={isZero ? undefined : "3 3"}
                />
              );
            })}

            {/* Axis hints */}
            <text x={padX + 6} y={padT + 12} fill="#8b92a6" fontSize="10">
              Позже (+)
            </text>
            <text x={padX + 6} y={padT + plotH - 6} fill="#8b92a6" fontSize="10">
              Раньше (-)
            </text>

            {/* Zero line emphasis */}
            <line x1={padX} y1={zeroY} x2={padX + plotW} y2={zeroY} stroke="#6b7280" strokeWidth={1.2} />

            {/* Beat points */}
            {beats.map((b, idx) => {
              const cx = xOf(idx);
              const isSelected = selectedIndex === idx;
              const isSub = (b.subIndex ?? 0) > 0;
              const subTag = isSub ? ` · саб ${(b.subIndex ?? 0) + 1}` : "";
              const interactive = Boolean(onSelectBeat);

              const handlePointClick = () => {
                if (dragStateRef.current.moved) return;
                onSelectBeat?.(idx);
              };

              if (b.isMissed || b.deltaMs === null) {
                const cross = isSub ? 3 : 4;
                return (
                  <g
                    key={idx}
                    style={{ cursor: interactive ? "pointer" : "default" }}
                    onClick={handlePointClick}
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
                  onClick={handlePointClick}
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
          </svg>
        </div>
      </div>

      {/* Centered static caption */}
      <div style={{ textAlign: "center", fontSize: 11, color: "#8b92a6" }}>
        {beats.some((b) => (b.subIndex ?? 0) > 0)
          ? `Все ноты — доли и сабдивижены (всего ${beats.length}) · кликни по точке для разбора`
          : `Четвертные доли по ходу сессии (всего ${beats.length}) · кликни по точке для разбора`}
      </div>
    </div>
  );
};
