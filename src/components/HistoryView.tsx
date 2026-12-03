import React from "react";
import { HistoryAnalytics, SessionSummary, WeakSpotRecommendation } from "../types";
import { BonkMascot } from "./BonkMascot";

interface HistoryViewProps {
  sessions: SessionSummary[];
  analytics: HistoryAnalytics | null;
  onOpen: (id: number) => void;
  onDelete: (id: number) => void;
  onTrainWeakSpot: (weak: WeakSpotRecommendation) => void;
}

function fmtOffset(ms: number | null): string {
  if (ms === null) return "—";
  const sign = ms > 0 ? "+" : "";
  return `${sign}${ms.toFixed(1)} мс`;
}

function rateClass(rate: number): string {
  return rate >= 80 ? "text-good" : rate >= 55 ? "text-warn" : "text-bad";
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
        const color = p.hitRate >= 80 ? "#22c55e" : p.hitRate >= 65 ? "#f59e0b" : "#f43f5e";
        return (
          <circle key={p.sessionId} cx={cx} cy={cy} r={3.6} fill={color}>
            <title>{`Сессия #${p.sessionId}: ${p.hitRate.toFixed(1)}% (${fmtOffset(p.meanOffsetMs)})`}</title>
          </circle>
        );
      })}
      <text
        x={padL + plotW / 2}
        y={h - 4}
        textAnchor="middle"
        fill="#8e93a6"
        fontSize="10"
      >
        Прогресс попаданий за последние {pts.length} сессий (красная линия — порог BONK 65%)
      </text>
    </svg>
  );
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  sessions,
  analytics,
  onOpen,
  onDelete,
  onTrainWeakSpot,
}) => {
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {analytics && analytics.totalBeats > 0 && (
        <>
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

          <div className="grid-2">
            {analytics.byBeatInBar.length > 0 && (
              <div className="card">
                <div className="card-title" style={{ marginBottom: 4 }}>
                  Карта долей такта
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 10 }}>
                  На какой доле чаще промахи: минус (−) — спешишь, плюс (+) — оттягиваешь.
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

            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <div className="card-title" style={{ marginBottom: 4 }}>
                  Дрейф темпа и игра в тишине
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  Сравнение начала блока (такты 1–2) с концом (5+): если к концу смещение уходит в
                  минус — ты разгоняешься.
                </div>
              </div>
              {analytics.barDrift ? (
                <div className="grid-2" style={{ gap: 10 }}>
                  <div className="kpi-card">
                    <div className="kpi-label">Начало блока (такты 1–2)</div>
                    <div
                      className={`kpi-value ${rateClass(analytics.barDrift.earlyBars.hitRate)}`}
                      style={{ fontSize: 20 }}
                    >
                      {analytics.barDrift.earlyBars.hitRate.toFixed(0)}%
                    </div>
                    <div className="kpi-sub">{fmtOffset(analytics.barDrift.earlyBars.meanOffsetMs)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Конец блока (такты 5+)</div>
                    <div
                      className={`kpi-value ${rateClass(analytics.barDrift.lateBars.hitRate)}`}
                      style={{ fontSize: 20 }}
                    >
                      {analytics.barDrift.lateBars.hitRate.toFixed(0)}%
                    </div>
                    <div className="kpi-sub">{fmtOffset(analytics.barDrift.lateBars.meanOffsetMs)}</div>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  Для оценки дрейфа нужно чуть больше тактов в блоках.
                </div>
              )}

              {analytics.audibleStats && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
                    Насколько ровно держишь пульс, когда клик замолкает (Gap-Click / выключенные
                    доли):
                  </div>
                  <div className="grid-2" style={{ gap: 10 }}>
                    <div className="kpi-card">
                      <div className="kpi-label">Слышимый клик</div>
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
                      <div className="kpi-label">В тишине</div>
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
          </div>
        </>
      )}

      <div className="card">
        <div className="card-title">История тренировок (SQLite)</div>
        <table>
          <thead>
            <tr>
              <th>Дата</th>
              <th>BPM</th>
              <th>Допуск</th>
              <th>Попадания</th>
              <th>Смещение</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => {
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
              return (
                <tr key={s.id} style={{ cursor: "pointer" }} onClick={() => onOpen(s.id)}>
                  <td className="mono">{dateStr}</td>
                  <td className="mono">
                    {s.minBpm}–{s.maxBpm}
                  </td>
                  <td className="mono">±{s.toleranceMs} мс</td>
                  <td className="mono">
                    {s.hitRate.toFixed(1)}% ({s.totalBeats})
                    {s.hitRate < 65 && <span className="bonk-pill-tag">BONK</span>}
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
      </div>
    </div>
  );
};
