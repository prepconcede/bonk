import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BeatResult, SessionReport, trainingModeLabel, Trophy, WaveformSlice } from "../types";
import { TimingChart } from "./TimingChart";
import { BonkMascot, BonkMood } from "./BonkMascot";
import { TrophyIcon } from "./TrophyIcon";

interface ResultsViewProps {
  report: SessionReport;
  selectedOutput: string;
  newlyUnlocked?: Trophy[];
  onNewSession: () => void;
  onRepeatSession: () => void;
  onOpenTrophies?: () => void;
}

function formatOffset(ms: number | null): string {
  if (ms === null) return "—";
  const sign = ms > 0 ? "+" : "";
  return `${sign}${ms.toFixed(1)} мс`;
}

function offsetVerdict(ms: number | null): string {
  if (ms === null) return "нет данных";
  if (ms < -3) return "торопишься";
  if (ms > 3) return "оттягиваешь";
  return "ровно в центр";
}

function summarizeBeatGroup(group: BeatResult[]): {
  total: number;
  hits: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
} {
  const total = group.length;
  const hits = group.filter((b) => b.isHit).length;
  const deltas = group
    .map((b) => b.deltaMs)
    .filter((d): d is number => d !== null);
  const meanOffsetMs =
    deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : null;
  const stdDevMs =
    meanOffsetMs !== null && deltas.length > 0
      ? Math.sqrt(
          deltas.reduce((acc, d) => acc + (d - meanOffsetMs) ** 2, 0) / deltas.length
        )
      : null;
  return {
    total,
    hits,
    hitRate: total > 0 ? (hits * 100) / total : 0,
    meanOffsetMs,
    stdDevMs,
  };
}

const MiniWaveform: React.FC<{ slice: WaveformSlice; isHit: boolean }> = ({ slice, isHit }) => {
  const w = 680;
  const h = 92;
  const padX = 12;
  const plotW = w - padX * 2;
  const midY = h / 2;
  const spanMs = Math.max(1, slice.endMs - slice.startMs);

  const xOfMs = (ms: number) => padX + ((ms - slice.startMs) / spanMs) * plotW;
  const targetX = xOfMs(slice.targetMs);
  const tolLeft = Math.max(padX, xOfMs(slice.targetMs - slice.toleranceMs));
  const tolRight = Math.min(padX + plotW, xOfMs(slice.targetMs + slice.toleranceMs));
  const detectedX = slice.detectedMs !== null ? xOfMs(slice.detectedMs) : null;
  const detColor = isHit ? "#22c55e" : "#f43f5e";

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
      <rect x={padX} y={6} width={plotW} height={h - 24} rx={6} fill="#0e1015" stroke="#262a36" />

      {/* Tolerance band */}
      <rect
        x={tolLeft}
        y={6}
        width={Math.max(1, tolRight - tolLeft)}
        height={h - 24}
        fill="rgba(34, 197, 94, 0.14)"
      />

      {/* Center baseline */}
      <line x1={padX} y1={midY - 6} x2={padX + plotW} y2={midY - 6} stroke="#232732" />

      {/* Waveform envelope bars */}
      {slice.peaks.map((p, i) => {
        const bx = padX + ((i + 0.5) / slice.peaks.length) * plotW;
        const amp = Math.max(1, p * ((h - 32) / 2));
        return (
          <line
            key={i}
            x1={bx}
            y1={midY - 6 - amp}
            x2={bx}
            y2={midY - 6 + amp}
            stroke="#5b6478"
            strokeWidth={Math.max(1.2, plotW / slice.peaks.length - 0.5)}
          />
        );
      })}

      {/* Target click line */}
      <line
        x1={targetX}
        y1={6}
        x2={targetX}
        y2={h - 18}
        stroke="#38bdf8"
        strokeWidth={1.6}
        strokeDasharray="3 2"
      />

      {/* Detected onset line */}
      {detectedX !== null && (
        <line x1={detectedX} y1={6} x2={detectedX} y2={h - 18} stroke={detColor} strokeWidth={2} />
      )}

      {/* Legend labels */}
      <text x={padX + 4} y={h - 4} fill="#8b92a6" fontSize="10" fontFamily="monospace">
        {Math.round(slice.startMs - slice.targetMs)} мс
      </text>
      <text
        x={targetX}
        y={h - 4}
        textAnchor="middle"
        fill="#38bdf8"
        fontSize="10"
        fontFamily="monospace"
      >
        Клик (0 мс)
      </text>
      <text
        x={padX + plotW - 4}
        y={h - 4}
        textAnchor="end"
        fill="#8b92a6"
        fontSize="10"
        fontFamily="monospace"
      >
        +{Math.round(slice.endMs - slice.targetMs)} мс
      </text>
    </svg>
  );
};

export const ResultsView: React.FC<ResultsViewProps> = ({
  report: initialReport,
  selectedOutput,
  newlyUnlocked = [],
  onNewSession,
  onRepeatSession,
  onOpenTrophies,
}) => {
  const [fullReport, setFullReport] = useState<SessionReport>(initialReport);
  const [report, setReport] = useState<SessionReport>(initialReport);
  const [onlyDownbeats, setOnlyDownbeats] = useState<boolean>(false);
  const [hasAudio, setHasAudio] = useState<boolean>(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [waveform, setWaveform] = useState<WaveformSlice | null>(null);
  const [playingMode, setPlayingMode] = useState<"hit" | "context" | null>(null);
  const [snippetSpeed, setSnippetSpeed] = useState<1 | 0.5 | 0.25>(1);
  const [snippetError, setSnippetError] = useState<string | null>(null);
  const playTimerRef = useRef<number | null>(null);

  const hasSubdivisions = useMemo(
    () => fullReport.beats.some((b) => (b.subIndex ?? 0) > 0),
    [fullReport.beats]
  );

  useEffect(() => {
    setFullReport(initialReport);
    setReport(initialReport);
    setOnlyDownbeats(false);
    setSelectedIdx(null);
    setWaveform(null);
    setSnippetError(null);
    invoke<boolean>("has_session_audio", { sessionId: initialReport.id })
      .then(setHasAudio)
      .catch(() => setHasAudio(false));

    return () => {
      if (playTimerRef.current !== null) {
        window.clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
      invoke("stop_beat_snippet").catch(() => {});
    };
  }, [initialReport]);

  const selectedBeat = selectedIdx !== null ? report.beats[selectedIdx] ?? null : null;

  useEffect(() => {
    if (!hasAudio || !selectedBeat) {
      setWaveform(null);
      return;
    }
    let cancelled = false;
    invoke<WaveformSlice>("get_beat_waveform", {
      targetMs: selectedBeat.targetMs,
      detectedMs: selectedBeat.detectedMs,
      toleranceMs: report.toleranceMs,
    })
      .then((slice) => {
        if (!cancelled) setWaveform(slice);
      })
      .catch(() => {
        if (!cancelled) setWaveform(null);
      });
    return () => {
      cancelled = true;
    };
  }, [hasAudio, selectedBeat, report.toleranceMs]);

  const applyReportView = async (source: SessionReport, tol: number, downbeatsOnly: boolean) => {
    try {
      const updatedFull = await invoke<SessionReport>("recalculate_report", {
        report: source,
        newToleranceMs: tol,
      });
      setFullReport(updatedFull);
      if (downbeatsOnly) {
        const filtered = await invoke<SessionReport>("recalculate_report", {
          report: {
            ...updatedFull,
            beats: updatedFull.beats.filter((b) => (b.subIndex ?? 0) === 0),
          },
          newToleranceMs: tol,
        });
        setReport(filtered);
      } else {
        setReport(updatedFull);
      }
    } catch {
      // ignore
    }
  };

  const handlePreviewTolerance = async (newTol: number) => {
    await applyReportView(fullReport, newTol, onlyDownbeats);
  };

  const handleToggleOnlyDownbeats = async (next: boolean) => {
    setOnlyDownbeats(next);
    setSelectedIdx(null);
    await applyReportView(fullReport, fullReport.toleranceMs, next);
  };

  const handlePlaySnippet = async (mode: "hit" | "context", speedOverride?: 1 | 0.5 | 0.25) => {
    if (!selectedBeat) return;
    setSnippetError(null);
    const speed = mode === "hit" ? (speedOverride ?? snippetSpeed) : 1;
    setPlayingMode(mode);
    if (playTimerRef.current !== null) {
      window.clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    try {
      await invoke("play_beat_snippet", {
        targetMs: selectedBeat.targetMs,
        mode,
        speed,
        outputDevice: selectedOutput || null,
      });
      const durationMs = mode === "context" ? 2050 : Math.round(280 / speed) + 80;
      playTimerRef.current = window.setTimeout(() => {
        setPlayingMode(null);
        playTimerRef.current = null;
      }, durationMs);
    } catch (e) {
      setPlayingMode(null);
      setSnippetError(String(e));
    }
  };

  const jumpToNextMiss = () => {
    if (report.beats.length === 0) return;
    const start = selectedIdx !== null ? selectedIdx + 1 : 0;
    for (let offset = 0; offset < report.beats.length; offset++) {
      const i = (start + offset) % report.beats.length;
      if (!report.beats[i].isHit) {
        setSelectedIdx(i);
        return;
      }
    }
    setSelectedIdx(0);
  };

  const hitColor =
    report.hitRate >= 80 ? "text-good" : report.hitRate >= 55 ? "text-warn" : "text-bad";

  const isPractice = report.trainingMode === "practice";
  const isAdaptive = report.trainingMode === "adaptive";
  const isRamp = report.trainingMode === "tempoRamp";
  const bonkMood: BonkMood = isPractice
    ? report.hitRate >= 85
      ? "approved"
      : "watch"
    : report.hitRate < 65
    ? "bonk"
    : report.hitRate < 85
    ? "watch"
    : "approved";
  const missedRatio = report.totalBeats > 0 ? report.missedBeats / report.totalBeats : 0;
  const bpmLabel =
    report.minBpm === report.maxBpm
      ? `${report.minBpm} BPM`
      : `${report.minBpm}–${report.maxBpm} BPM`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row-between" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <h2 style={{ fontSize: 18, margin: 0, whiteSpace: "nowrap" }}>
                {isPractice
                  ? "Итоги спокойной практики"
                  : isAdaptive
                  ? "Итоги адаптивной сессии"
                  : isRamp
                  ? "Итоги рамп-сессии"
                  : "Итоги тренировки"}
              </h2>
              <span className={`mode-badge mode-${report.trainingMode}`}>
                {trainingModeLabel(report.trainingMode)}
              </span>
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
              {bpmLabel} · {Math.round(report.durationSec)} сек · допуск ±{report.toleranceMs} мс
            </div>
          </div>
          <div className="row" style={{ gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ whiteSpace: "nowrap" }}
              onClick={onRepeatSession}
            >
              Повторить <span className="kbd">R</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ whiteSpace: "nowrap" }}
              onClick={onNewSession}
            >
              Новая тренировка
            </button>
          </div>
        </div>

        {hasSubdivisions && (
          <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Показать в отчёте:</span>
            <div className="pill-group" style={{ gap: 6 }}>
              <button
                type="button"
                className={`pill ${!onlyDownbeats ? "active" : ""}`}
                style={{ padding: "5px 11px", fontSize: 12 }}
                onClick={() => handleToggleOnlyDownbeats(false)}
              >
                Все ноты ({fullReport.beats.length})
              </button>
              <button
                type="button"
                className={`pill ${onlyDownbeats ? "active" : ""}`}
                style={{ padding: "5px 11px", fontSize: 12 }}
                onClick={() => handleToggleOnlyDownbeats(true)}
              >
                Только доли ({fullReport.beats.filter((b) => (b.subIndex ?? 0) === 0).length})
              </button>
            </div>
          </div>
        )}
      </div>

      <BonkMascot
        mood={bonkMood}
        hitRate={report.hitRate}
        meanOffsetMs={report.meanOffsetMs}
        missedRatio={missedRatio}
        triggerKey={`${report.id ?? report.startedAt}-${report.toleranceMs}`}
      />

      {newlyUnlocked.length > 0 && (
        <div className="card trophy-unlock-banner">
          <div className="row-between" style={{ marginBottom: 10 }}>
            <div className="card-title" style={{ marginBottom: 0, color: "#fbbf24" }}>
              🏆 {newlyUnlocked.length === 1 ? "Открыт новый трофей!" : "Открыты новые трофеи!"}
            </div>
            {onOpenTrophies && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12 }}
                onClick={onOpenTrophies}
              >
                Все трофеи →
              </button>
            )}
          </div>
          <div className="trophy-unlock-list">
            {newlyUnlocked.map((t) => (
              <div key={t.id} className="trophy-unlock-item">
                <TrophyIcon id={t.id} unlocked size={42} />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)" }}>
                    {t.title}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--shiba)" }}>
                    {t.memeTag} · {t.description}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-label">Попаданий в клик</div>
          <div className={`kpi-value ${hitColor}`}>{report.hitRate.toFixed(1)}%</div>
          <div className="kpi-sub">
            {report.hits} из {report.totalBeats} долей
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Среднее смещение</div>
          <div className="kpi-value">{formatOffset(report.meanOffsetMs)}</div>
          <div className="kpi-sub">{offsetVerdict(report.meanOffsetMs)}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Стабильность (разброс)</div>
          <div className="kpi-value">
            {report.stdDevMs !== null ? `±${report.stdDevMs.toFixed(1)} мс` : "—"}
          </div>
          <div className="kpi-sub">стандартное отклонение</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">Пропущено ударов</div>
          <div className={`kpi-value ${report.missedBeats > 0 ? "text-warn" : "text-good"}`}>
            {report.missedBeats}
          </div>
          <div className="kpi-sub">не найдено в окне поиска</div>
        </div>
      </div>

      <div className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <div className="row">
            <div className="card-title" style={{ marginBottom: 0 }}>
              График попаданий (Early / On-Beat / Late)
            </div>
            {report.beats.some((b) => !b.isHit) && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "4px 10px", fontSize: 11, borderRadius: 7 }}
                onClick={jumpToNextMiss}
              >
                К промаху
              </button>
            )}
          </div>
          <div className="row" style={{ width: 220 }}>
            <span style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap" }}>
              Окно ±{report.toleranceMs} мс
            </span>
            <input
              type="range"
              min={5}
              max={40}
              step={1}
              value={report.toleranceMs}
              onChange={(e) => handlePreviewTolerance(Number(e.target.value))}
            />
          </div>
        </div>
        <TimingChart
          beats={report.beats}
          toleranceMs={report.toleranceMs}
          selectedIndex={selectedIdx}
          onSelectBeat={(idx) => setSelectedIdx(idx)}
        />

        {selectedBeat && selectedIdx !== null && (
          <div className="inspector-box">
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                  Блок {selectedBeat.blockIndex + 1} · Такт {selectedBeat.barIndex} · Доля{" "}
                  {selectedBeat.beatInBar + 1}
                  {(selectedBeat.subIndex ?? 0) > 0 ? ` · саб ${(selectedBeat.subIndex ?? 0) + 1}` : ""}
                </span>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  {selectedBeat.bpm} BPM · {selectedBeat.subdivision}
                  {!selectedBeat.isAudible ? " · тихий клик" : ""}
                </span>
                <span
                  className={`mono ${
                    selectedBeat.isMissed
                      ? "text-bad"
                      : selectedBeat.isHit
                      ? "text-good"
                      : "text-warn"
                  }`}
                  style={{ fontSize: 13, fontWeight: 700 }}
                >
                  {selectedBeat.isMissed ? "ПРОПУСК" : formatOffset(selectedBeat.deltaMs)}
                </span>
              </div>

              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  disabled={selectedIdx <= 0}
                  onClick={() => setSelectedIdx(Math.max(0, selectedIdx - 1))}
                >
                  ←
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  disabled={selectedIdx >= report.beats.length - 1}
                  onClick={() =>
                    setSelectedIdx(Math.min(report.beats.length - 1, selectedIdx + 1))
                  }
                >
                  →
                </button>
                {hasAudio && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: "5px 12px", fontSize: 12 }}
                      title="Прослушать ровно окно мини-осциллографа (±130 мс) с одним кликом в 0 мс"
                      onClick={() => handlePlaySnippet("hit")}
                    >
                      {playingMode === "hit"
                        ? "Играет..."
                        : `▶ Удар${snippetSpeed !== 1 ? ` (${snippetSpeed}×)` : ""}`}
                    </button>
                    <div
                      className="pill-group"
                      style={{ gap: 4 }}
                      title="Скорость прослушивания удара (0.5× и 0.25× помогают лучше слышать флэм)"
                    >
                      {([1, 0.5, 0.25] as const).map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          className={`pill ${snippetSpeed === spd ? "active" : ""}`}
                          style={{ padding: "4px 7px", fontSize: 11.5 }}
                          onClick={() => setSnippetSpeed(spd)}
                        >
                          {spd}×
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      title="Прослушать контекст ±1 сек вокруг доли (искомый клик выделен высоким тоном)"
                      onClick={() => handlePlaySnippet("context")}
                    >
                      {playingMode === "context" ? "Играет..." : "Контекст (2 сек)"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {snippetError && (
              <div className="error-banner" style={{ marginTop: 8 }}>
                {snippetError}
              </div>
            )}

            {hasAudio && waveform ? (
              <div style={{ marginTop: 10 }}>
                <MiniWaveform slice={waveform} isHit={selectedBeat.isHit} />
                <div
                  className="row"
                  style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, gap: 14 }}
                >
                  <span>
                    <span style={{ color: "#38bdf8" }}>━━</span> Клик (цель)
                  </span>
                  <span>
                    <span style={{ color: selectedBeat.isHit ? "#22c55e" : "#f43f5e" }}>━━</span>{" "}
                    Найденный транзиент
                  </span>
                  <span>
                    <span style={{ color: "rgba(34, 197, 94, 0.7)" }}>■</span> Окно допуска ±
                    {report.toleranceMs} мс
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8 }}>
                Аудио-буфер доступен только для последней завершённой сессии (для старых записей из
                истории волна и прослушивание не сохраняются на диск).
              </div>
            )}
          </div>
        )}
      </div>

      {hasSubdivisions && (() => {
        const downbeats = fullReport.beats.filter((b) => (b.subIndex ?? 0) === 0);
        const offbeats = fullReport.beats.filter((b) => (b.subIndex ?? 0) > 0);
        const evenStrokes = fullReport.beats.filter((b) => ((b.subIndex ?? 0) % 2) === 0);
        const oddStrokes = fullReport.beats.filter((b) => ((b.subIndex ?? 0) % 2) === 1);
        const hasTriplets = fullReport.beats.some((b) => b.subdivision.endsWith("T"));
        const groups = [
          { label: "Сильные доли (в клик)", stats: summarizeBeatGroup(downbeats) },
          { label: "Слабые ноты (сабдивижены)", stats: summarizeBeatGroup(offbeats) },
          ...(oddStrokes.length > 0
            ? [
                {
                  label: hasTriplets ? "Чётные позиции в доле" : "Чётные удары (downstroke)",
                  stats: summarizeBeatGroup(evenStrokes),
                },
                {
                  label: hasTriplets ? "Нечётные позиции в доле" : "Нечётные удары (upstroke)",
                  stats: summarizeBeatGroup(oddStrokes),
                },
              ]
            : []),
        ];
        return (
          <div className="card">
            <div className="card-title">Ровность сабдивиженов (сильные vs слабые)</div>
            <div className={groups.length > 2 ? "grid-4" : "grid-2"}>
              {groups.map(({ label, stats }) => (
                <div key={label} className="kpi-card">
                  <div className="kpi-label">{label}</div>
                  <div
                    className={`kpi-value ${
                      stats.hitRate >= 80
                        ? "text-good"
                        : stats.hitRate >= 55
                        ? "text-warn"
                        : "text-bad"
                    }`}
                    style={{ fontSize: 20 }}
                  >
                    {stats.hitRate.toFixed(1)}%
                  </div>
                  <div className="kpi-sub mono">
                    {formatOffset(stats.meanOffsetMs)}
                    {stats.stdDevMs !== null ? ` · ±${stats.stdDevMs.toFixed(1)} мс` : ""}
                  </div>
                  <div className="kpi-sub">
                    {stats.hits} из {stats.total} нот
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {report.audibleStats && (
        <div className="card">
          <div className="card-title">С кликом vs В тишине (внутренний пульс)</div>
          <div className="grid-2">
            {[
              { label: "Слышимый клик", stats: report.audibleStats.audible },
              { label: "В тишине (без клика)", stats: report.audibleStats.silent },
            ].map(({ label, stats }) => (
              <div key={label} className="kpi-card">
                <div className="kpi-label">{label}</div>
                <div className="row-between" style={{ marginTop: 6 }}>
                  <span
                    className={`kpi-value ${
                      stats.hitRate >= 80
                        ? "text-good"
                        : stats.hitRate >= 55
                        ? "text-warn"
                        : "text-bad"
                    }`}
                    style={{ marginTop: 0, fontSize: 22 }}
                  >
                    {stats.hitRate.toFixed(1)}%
                  </span>
                  <span className="mono" style={{ fontSize: 13, color: "var(--muted)" }}>
                    {formatOffset(stats.meanOffsetMs)}
                    {stats.stdDevMs !== null ? ` · ±${stats.stdDevMs.toFixed(1)} мс` : ""}
                  </span>
                </div>
                <div className="kpi-sub">
                  {stats.hits} из {stats.total} долей
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-title">По длительностям</div>
          <table>
            <thead>
              <tr>
                <th>Пульс</th>
                <th>Попадания</th>
                <th>Смещение</th>
                <th>Разброс</th>
              </tr>
            </thead>
            <tbody>
              {report.bySubdivision.map((s) => (
                <tr key={s.subdivision}>
                  <td className="mono">{s.subdivision}</td>
                  <td className="mono">
                    {s.hitRate.toFixed(0)}% ({s.hits}/{s.total})
                  </td>
                  <td className="mono">{formatOffset(s.meanOffsetMs)}</td>
                  <td className="mono">
                    {s.stdDevMs !== null ? `±${s.stdDevMs.toFixed(1)}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-title">По диапазонам BPM</div>
          <table>
            <thead>
              <tr>
                <th>Диапазон</th>
                <th>Попадания</th>
                <th>Смещение</th>
              </tr>
            </thead>
            <tbody>
              {report.byBpmBucket.map((b) => (
                <tr key={b.label}>
                  <td className="mono">{b.label}</td>
                  <td className="mono">
                    {b.hitRate.toFixed(0)}% ({b.hits}/{b.total})
                  </td>
                  <td className="mono">{formatOffset(b.meanOffsetMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
