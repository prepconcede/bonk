import React from "react";
import { GamificationSummary } from "../types";

interface StreakSplashProps {
  gamification: GamificationSummary;
  onClose: () => void;
}

function shortDay(ymd: string): string {
  const parts = ymd.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}` : ymd;
}

export const StreakSplash: React.FC<StreakSplashProps> = ({ gamification, onClose }) => {
  const { streak } = gamification;
  const last7 = streak.last14Days.slice(-7);

  const headline =
    streak.currentStreakDays >= 7
      ? `Огонь! ${streak.currentStreakDays} дн. подряд!`
      : streak.currentStreakDays >= 3
      ? `Красавчик! ${streak.currentStreakDays} дн. подряд`
      : streak.currentStreakDays > 0
      ? `Стрик держится: ${streak.currentStreakDays} дн.`
      : "С возвращением в BONK!";

  const subtitle = streak.practicedToday
    ? "Сегодняшний экзамен уже в зачёте — ты молодец!"
    : streak.currentStreakDays > 0
    ? "Молодец, что зашёл! Сдай сегодня экзамен, чтобы не потушить огонёк."
    : "Сдай один экзамен сегодня, чтобы зажечь свой первый огонёк!";

  return (
    <div className="modal-backdrop streak-splash-backdrop" onClick={onClose}>
      <div className="modal streak-splash-card" onClick={(e) => e.stopPropagation()}>
        <div className="streak-splash-flame-ring">
          <div className={`streak-splash-flame ${streak.currentStreakDays > 0 ? "lit" : ""}`}>
            🔥
          </div>
        </div>

        <div className="streak-splash-count mono">{streak.currentStreakDays}</div>

        <div style={{ textAlign: "center" }}>
          <h2 className="streak-splash-title">{headline}</h2>
          <p className="streak-splash-sub" style={{ marginTop: 4 }}>
            {subtitle}
          </p>
        </div>

        <div className="streak-splash-days">
          {last7.map((d) => (
            <div
              key={d.dateYmd}
              className={`streak-day ${d.examCount > 0 ? "done" : ""} ${d.isToday ? "today" : ""}`}
              style={{ flex: 1 }}
            >
              <span className="streak-day-dot" />
              <span className="streak-day-label mono">{shortDay(d.dateYmd)}</span>
            </div>
          ))}
        </div>

        {streak.bestStreakDays > 0 && (
          <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
            Рекорд: {streak.bestStreakDays} дн.
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary streak-splash-btn"
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            padding: "12px 18px",
            fontSize: 15,
            fontWeight: 700,
          }}
          onClick={onClose}
        >
          <img
            src="/bonk-icon.png"
            alt="Bonk"
            style={{ width: 24, height: 24, borderRadius: 6, objectFit: "cover" }}
          />
          УРА!
        </button>
      </div>
    </div>
  );
};
