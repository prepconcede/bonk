import React from "react";
import { SessionSummary } from "../types";
import { BonkMascot } from "./BonkMascot";

interface HistoryViewProps {
  sessions: SessionSummary[];
  onOpen: (id: number) => void;
  onDelete: (id: number) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ sessions, onOpen, onDelete }) => {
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
  );
};
