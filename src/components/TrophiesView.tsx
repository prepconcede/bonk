import React from "react";
import { GamificationSummary, TrophyRarity } from "../types";
import { TrophyIcon } from "./TrophyIcon";

export interface ReminderSettings {
  enabled: boolean;
  time: string; // "HH:MM"
}

interface TrophiesViewProps {
  gamification: GamificationSummary | null;
  onStartExam: () => void;
}

const RARITY_LABELS: Record<TrophyRarity, string> = {
  common: "Обычный",
  rare: "Редкий",
  epic: "Эпический",
  legendary: "Легендарный",
};

function shortDayLabel(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  return `${parts[2]}.${parts[1]}`;
}

export const TrophiesView: React.FC<TrophiesViewProps> = ({ gamification, onStartExam }) => {
  if (!gamification) {
    return (
      <div className="card" style={{ padding: 22, color: "var(--muted)", fontSize: 13 }}>
        Загрузка трофеев и стриков...
      </div>
    );
  }

  const { streak, trophies, unlockedCount, totalCount } = gamification;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Daily Exam Streak Hero */}
      <div className="card streak-hero-card">
        <div className="row-between" style={{ flexWrap: "wrap", gap: 14 }}>
          <div className="row" style={{ gap: 14 }}>
            <div className={`streak-flame-box ${streak.currentStreakDays > 0 ? "lit" : ""}`}>
              <span style={{ fontSize: 28, lineHeight: 1 }}>🔥</span>
              <span className="mono" style={{ fontSize: 22, fontWeight: 800 }}>
                {streak.currentStreakDays}
              </span>
            </div>
            <div>
              <div className="card-title" style={{ marginBottom: 3 }}>
                Ежедневный стрик (только Экзамен)
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>
                {streak.practicedToday
                  ? "Сегодня экзамен сдан — стрик в безопасности!"
                  : streak.currentStreakDays > 0
                  ? "Пройди один экзамен сегодня, чтобы не потерять стрик!"
                  : "Сдай первый экзамен сегодня, чтобы запустить стрик!"}
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                Рекорд: <span className="mono">{streak.bestStreakDays} дн.</span> · Экзаменов:{" "}
                <span className="mono">{streak.examSessionsCount}</span> · Точных попаданий:{" "}
                <span className="mono">{streak.examTotalHits}</span>
              </div>
            </div>
          </div>

          {!streak.practicedToday && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: "8px 14px", fontSize: 13 }}
              onClick={onStartExam}
            >
              На экзамен
            </button>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <div className="row-between" style={{ marginBottom: 6 }}>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              Активность экзаменов за последние 14 дней (минимум 16 долей за сессию)
            </span>
            <span className="mono" style={{ fontSize: 11, color: "var(--shiba)" }}>
              Открыто трофеев: {unlockedCount} / {totalCount}
            </span>
          </div>
          <div className="streak-calendar">
            {streak.last14Days.map((day) => (
              <div
                key={day.dateYmd}
                className={`streak-day ${day.examCount > 0 ? "done" : ""} ${
                  day.isToday ? "today" : ""
                }`}
                title={`${day.dateYmd}: ${
                  day.examCount > 0 ? `${day.examCount} экзамен(ов)` : "пропуск"
                }`}
              >
                <span className="streak-day-dot" />
                <span className="streak-day-label mono">{shortDayLabel(day.dateYmd)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 12 Shiba/Doge Meme Trophies Grid */}
      <div className="card">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <div className="card-title" style={{ marginBottom: 0 }}>
            Зал славы Сиба-ину (только режим Экзамен)
          </div>
          <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
            {unlockedCount} из {totalCount}
          </span>
        </div>

        <div className="trophy-grid">
          {trophies.map((t) => (
            <div
              key={t.id}
              className={`trophy-card rarity-${t.rarity} ${t.unlocked ? "unlocked" : "locked"}`}
            >
              <TrophyIcon id={t.id} unlocked={t.unlocked} size={52} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row-between" style={{ gap: 6, alignItems: "flex-start" }}>
                  <div className="trophy-title">{t.title}</div>
                  <span className={`rarity-pill rarity-${t.rarity}`}>
                    {RARITY_LABELS[t.rarity]}
                  </span>
                </div>
                <div className="trophy-meme-tag">{t.memeTag}</div>
                <div className="trophy-desc">{t.description}</div>

                <div className="trophy-progress-row">
                  <div className="trophy-progress-track">
                    <div
                      className="trophy-progress-fill"
                      style={{ width: `${Math.round(t.progress * 100)}%` }}
                    />
                  </div>
                  <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>
                    {t.progressText}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
