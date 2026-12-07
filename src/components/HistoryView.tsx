import React, { useState } from "react";
import {
  HistoryAnalytics,
  isExamMode,
  PracticeVsExamComparison,
  SessionSummary,
  trainingModeLabel,
  WeakSpotRecommendation,
} from "../types";
import { BonkMascot } from "./BonkMascot";

interface HistoryViewProps {
  sessions: SessionSummary[];
  analytics: HistoryAnalytics | null;
  onlyDownbeats: boolean;
  onToggleOnlyDownbeats: (next: boolean) => void;
  onOpen: (id: number) => void;
  onDelete: (id: number) => void;
  onClearAll: () => void;
  onTrainWeakSpot: (weak: WeakSpotRecommendation) => void;
}

type HistoryTab = "all" | "exam" | "practice" | "adaptive";

function fmtOffset(ms: number | null): string {
  if (ms === null) return "—";
  const sign = ms > 0 ? "+" : "";
  return `${sign}${ms.toFixed(1)} мс`;
}

function rateClass(rate: number): string {
  return rate >= 80 ? "text-good" : rate >= 55 ? "text-warn" : "text-bad";
}

function practiceVsExamVerdict(cmp: PracticeVsExamComparison): string {
  const diff = cmp.practice.hitRate - cmp.exam.hitRate;
  if (diff >= 8) {
    return `Под давлением экзамена точность проседает на ${diff.toFixed(
      1
    )}% — в спокойном темпе ты уже держишь лучше, тренируй переключения и удержание под стрессом.`;
  }
  if (diff >= 3) {
    return `На экзамене точность чуть ниже (на ${diff.toFixed(
      1
    )}%) — нормальная разница, ты уже близок к переносу практики в боевой режим.`;
  }
  if (diff <= -4) {
    return `На экзамене ты собираешься и играешь даже точнее на ${Math.abs(diff).toFixed(
      1
    )}% — хороший боевой фокус!`;
  }
  return "Стресс экзамена почти не влияет на твой микротайминг — отличная устойчивость!";
}

const TrendChart: React.FC<{ analytics: HistoryAnalytics }> = ({ analytics }) => {
  const pts = analytics.trend;
  if (pts.length < 2) return null;

  const w = 720;
  const h = 110;
  const padL = 36;
  const padR = 14;
  const padT = 12;
  const padB = 20;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const xOf = (i: number) => padL + (i / (pts.length - 1)) * plotW;
  const yOf = (rate: number) => padT + ((100 - Math.max(0, Math.min(100, rate))) / 100) * plotH;

  const polyline = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.hitRate).toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {[0, 50, 65, 100].map((v) => {
        const y = yOf(v);
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              stroke={v === 65 ? "rgba(244, 63, 94, 0.35)" : "#232732"}
              strokeDasharray="3 3"
            />
            <text
              x={padL - 6}
              y={y + 3}
              textAnchor="end"
              fill={v === 65 ? "#f43f5e" : "#8e93a6"}
              fontSize="9"
              fontFamily="monospace"
            >
              {v}%
            </text>
          </g>
        );
      })}
      <polyline fill="none" stroke="#22c55e" strokeWidth="2.2" points={polyline} />
      {pts.map((p, i) => {
        const cx = xOf(i);
        const cy = yOf(p.hitRate);
        const color =
          p.trainingMode === "practice"
            ? "#22c55e"
            : p.trainingMode === "adaptive"
            ? "#38bdf8"
            : p.hitRate >= 80
            ? "#22c55e"
            : p.hitRate >= 65
            ? "#f59e0b"
            : "#f43f5e";
        return (
          <circle key={p.sessionId} cx={cx} cy={cy} r={3.6} fill={color}>
            <title>{`Сессия #${p.sessionId} (${trainingModeLabel(p.trainingMode)}): ${p.hitRate.toFixed(1)}% (${fmtOffset(p.meanOffsetMs)})`}</title>
          </circle>
        );
      })}
      <text x={padL + plotW / 2} y={h - 4} textAnchor="middle" fill="#8e93a6" fontSize="10">
        Прогресс попаданий за последние {pts.length} сессий (красная линия — порог BONK 65%)
      </text>
    </svg>
  );
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  sessions,
  analytics,
  onlyDownbeats,
  onToggleOnlyDownbeats,
  onOpen,
  onDelete,
  onClearAll,
  onTrainWeakSpot,
}) => {
  const [activeTab, setActiveTab] = useState<HistoryTab>("all");
  const [confirmClear, setConfirmClear] = useState(false);

  if (sessions.length === 0) {
    return (
      <div className="card" style={{ padding: 22 }}>
        <BonkMascot mood="idle" compact />
        <div style={{ marginTop: 12, fontSize: 13, color: "var(--muted)" }}>
          Пока нет сохраненных тренировок. Пройди первую сессию — она автоматически сохранится здесь.
        </div>
      </div>
    );
  }

  const examCount = sessions.filter((s) => isExamMode(s.trainingMode)).length;
  const practiceCount = sessions.filter(
    (s) => s.trainingMode === "practice" || s.trainingMode === "tempoRamp"
  ).length;
  const adaptiveCount = sessions.filter((s) => s.trainingMode === "adaptive").length;

  const filteredSessions = sessions.filter((s) => {
    if (activeTab === "all") return true;
    if (activeTab === "exam") return isExamMode(s.trainingMode);
    if (activeTab === "practice") {
      return s.trainingMode === "practice" || s.trainingMode === "tempoRamp";
    }
    return s.trainingMode === "adaptive";
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {analytics && analytics.totalBeats > 0 && (
        <>
          {analytics.hasSubdivisionData && (
            <div
              className="card row-between"
              style={{ padding: "10px 16px", flexWrap: "wrap", gap: 10 }}
            >
              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
                Аналитика по сессиям с сабдивиженами:
              </span>
              <div className="pill-group" style={{ gap: 6 }}>
                <button
                  type="button"
                  className={`pill ${!onlyDownbeats ? "active" : ""}`}
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={() => onToggleOnlyDownbeats(false)}
                >
                  Все ноты
                </button>
                <button
                  type="button"
                  className={`pill ${onlyDownbeats ? "active" : ""}`}
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={() => onToggleOnlyDownbeats(true)}
                >
                  Только доли
                </button>
              </div>
            </div>
          )}

          {analytics.practiceVsExam && (
            <div className="card" style={{ borderColor: "rgba(34, 197, 94, 0.35)" }}>
              <div className="card-title" style={{ marginBottom: 4 }}>
                Спокойная практика vs Экзамен
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12 }}>
                Сравнение твоего микротайминга в спокойном темпе (без давления таймера) против
                экзаменационного режима со сменой темпа и длительностей.
              </div>
              <div className="grid-2" style={{ gap: 12 }}>
                <div className="kpi-card" style={{ borderTopColor: "var(--accent)" }}>
                  <div className="kpi-label">
                    Спокойная практика ({analytics.practiceVsExam.practiceSessions} сес.)
                  </div>
                  <div className="row-between" style={{ marginTop: 6 }}>
                    <span
                      className={`kpi-value ${rateClass(analytics.practiceVsExam.practice.hitRate)}`}
                      style={{ marginTop: 0, fontSize: 22 }}
                    >
                      {analytics.practiceVsExam.practice.hitRate.toFixed(1)}%
                    </span>
                    <span className="mono" style={{ fontSize: 12.5, color: "var(--muted)" }}>
                      {fmtOffset(analytics.practiceVsExam.practice.meanOffsetMs)}
                      {analytics.practiceVsExam.practice.stdDevMs !== null
                        ? ` · ±${analytics.practiceVsExam.practice.stdDevMs.toFixed(1)} мс`
                        : ""}
                    </span>
                  </div>
                  <div className="kpi-sub">
                    {analytics.practiceVsExam.practice.hits} из{" "}
                    {analytics.practiceVsExam.practice.total} долей
                  </div>
                </div>

                <div className="kpi-card" style={{ borderTopColor: "var(--rose)" }}>
                  <div className="kpi-label">
                    Экзамен ({analytics.practiceVsExam.examSessions} сес.)
                  </div>
                  <div className="row-between" style={{ marginTop: 6 }}>
                    <span
                      className={`kpi-value ${rateClass(analytics.practiceVsExam.exam.hitRate)}`}
                      style={{ marginTop: 0, fontSize: 22 }}
                    >
                      {analytics.practiceVsExam.exam.hitRate.toFixed(1)}%
                    </span>
                    <span className="mono" style={{ fontSize: 12.5, color: "var(--muted)" }}>
                      {fmtOffset(analytics.practiceVsExam.exam.meanOffsetMs)}
                      {analytics.practiceVsExam.exam.stdDevMs !== null
                        ? ` · ±${analytics.practiceVsExam.exam.stdDevMs.toFixed(1)} мс`
                        : ""}
                    </span>
                  </div>
                  <div className="kpi-sub">
                    {analytics.practiceVsExam.exam.hits} из {analytics.practiceVsExam.exam.total}{" "}
                    долей
                  </div>
                </div>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text)", marginTop: 10 }}>
                {practiceVsExamVerdict(analytics.practiceVsExam)}
              </div>
            </div>
          )}

          {analytics.weakSpot && (
            <div
              className="card"
              style={{
                borderColor: "var(--border-warm)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div className="card-title" style={{ marginBottom: 4 }}>
                  Слабое место (по последним {analytics.sessionsAnalyzed} сессиям)
                </div>
                <div style={{ fontSize: 14, color: "var(--text)", fontWeight: 600 }}>
                  {analytics.weakSpot.summary}
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                  На основе {analytics.weakSpot.sampleCount} долей · нажми кнопку, чтобы сразу
                  подставить этот диапазон в тренировку
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: "9px 15px", fontSize: 13 }}
                onClick={() => onTrainWeakSpot(analytics.weakSpot!)}
              >
                Потренить слабое место
              </button>
            </div>
          )}

          {analytics.trend.length >= 2 && (
            <div className="card">
              <div className="card-title" style={{ marginBottom: 4 }}>
                Динамика точности
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
                Как меняется твой % попаданий от сессии к сессии. Ниже красной линии (65%) — BONK.
              </div>
              <TrendChart analytics={analytics} />
            </div>
          )}

          <div className={analytics.audibleStats ? "grid-2" : undefined}>
            {analytics.byBeatInBar.length > 0 && (
              <div className="card">
                <div className="card-title" style={{ marginBottom: 4 }}>
                  По долям такта (1–2–3–4)
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
                  На какой счёт чаще промахи: минус (−) — спешишь, плюс (+) — опаздываешь.
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>Доля</th>
                      <th>Попадания</th>
                      <th>Смещение</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.byBeatInBar.map((b) => (
                      <tr key={b.beatInBar}>
                        <td className="mono">{b.beatInBar + 1}</td>
                        <td className={`mono ${rateClass(b.stats.hitRate)}`}>
                          {b.stats.hitRate.toFixed(0)}% ({b.stats.total})
                        </td>
                        <td className="mono">{fmtOffset(b.stats.meanOffsetMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {analytics.audibleStats && (
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div>
                  <div className="card-title" style={{ marginBottom: 4 }}>
                    Держишь ли пульс без клика?
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    Точность со звуком vs когда клик молчит (Gap-Click или выключенные доли).
                  </div>
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="kpi-card">
                    <div className="kpi-label">Со звуком клика</div>
                    <div
                      className={`kpi-value ${rateClass(analytics.audibleStats.audible.hitRate)}`}
                      style={{ fontSize: 20 }}
                    >
                      {analytics.audibleStats.audible.hitRate.toFixed(0)}%
                    </div>
                    <div className="kpi-sub">
                      {fmtOffset(analytics.audibleStats.audible.meanOffsetMs)}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Без звука клика</div>
                    <div
                      className={`kpi-value ${rateClass(analytics.audibleStats.silent.hitRate)}`}
                      style={{ fontSize: 20 }}
                    >
                      {analytics.audibleStats.silent.hitRate.toFixed(0)}%
                    </div>
                    <div className="kpi-sub">
                      {fmtOffset(analytics.audibleStats.silent.meanOffsetMs)}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <div className="card">
        <div className="row-between" style={{ marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
          <div className="card-title" style={{ marginBottom: 0 }}>
            История тренировок (SQLite)
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="pill-group" style={{ gap: 6 }}>
              {(
                [
                  { id: "all", label: `Все (${sessions.length})` },
                  { id: "exam", label: `Экзамен (${examCount})` },
                  { id: "practice", label: `Практика (${practiceCount})` },
                  { id: "adaptive", label: `Адаптивный (${adaptiveCount})` },
                ] as { id: HistoryTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`pill ${activeTab === tab.id ? "active" : ""}`}
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {!confirmClear ? (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12, color: "#fca5a5" }}
                onClick={() => setConfirmClear(true)}
              >
                Очистить историю
              </button>
            ) : (
              <div className="row" style={{ gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 12, color: "#fca5a5" }}>
                  Удалить все {sessions.length}?
                </span>
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={() => {
                    setConfirmClear(false);
                    onClearAll();
                  }}
                >
                  Да, очистить
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: "4px 9px", fontSize: 12 }}
                  onClick={() => setConfirmClear(false)}
                >
                  Отмена
                </button>
              </div>
            )}
          </div>
        </div>

        {filteredSessions.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "12px 0" }}>
            В этой вкладке пока нет сохранённых сессий.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Дата</th>
                <th>Режим</th>
                <th>BPM</th>
                <th>Допуск</th>
                <th>Попадания</th>
                <th>Смещение</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.map((s) => {
                const dt = new Date(s.startedAt);
                const dateStr = isNaN(dt.getTime())
                  ? s.startedAt
                  : dt.toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    });
                const sign = s.meanOffsetMs !== null && s.meanOffsetMs > 0 ? "+" : "";
                const bpmStr = s.minBpm === s.maxBpm ? `${s.minBpm}` : `${s.minBpm}–${s.maxBpm}`;
                return (
                  <tr key={s.id} style={{ cursor: "pointer" }} onClick={() => onOpen(s.id)}>
                    <td className="mono">{dateStr}</td>
                    <td>
                      <span className={`mode-badge mode-${s.trainingMode}`}>
                        {trainingModeLabel(s.trainingMode)}
                      </span>
                    </td>
                    <td className="mono">{bpmStr}</td>
                    <td className="mono">±{s.toleranceMs} мс</td>
                    <td className="mono">
                      {s.hitRate.toFixed(1)}% ({s.totalBeats})
                      {isExamMode(s.trainingMode) && s.hitRate < 65 && (
                        <span className="bonk-pill-tag">BONK</span>
                      )}
                    </td>
                    <td className="mono">
                      {s.meanOffsetMs !== null ? `${sign}${s.meanOffsetMs.toFixed(1)} мс` : "—"}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: "4px 10px", fontSize: 12 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(s.id);
                        }}
                      >
                        Удалить
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
