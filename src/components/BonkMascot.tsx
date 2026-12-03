import React, { useEffect, useState } from "react";

export type BonkMood = "bonk" | "watch" | "approved" | "idle";

interface BonkMascotProps {
  mood: BonkMood;
  hitRate?: number;
  meanOffsetMs?: number | null;
  missedRatio?: number;
  compact?: boolean;
  /** Increment or change this key to re-trigger the bonk animation */
  triggerKey?: string | number;
}

function getBonkMessage(
  mood: BonkMood,
  hitRate?: number,
  meanOffsetMs?: number | null,
  missedRatio?: number
): { title: string; subtitle: string } {
  const errPct = hitRate !== undefined ? Math.round(100 - hitRate) : 0;

  if (mood === "bonk") {
    if ((missedRatio ?? 0) > 0.25) {
      return {
        title: `BONK! Ошибок ${errPct}%`,
        subtitle: "Много пропущенных долей — проверь Noise Gate или бей чётче в сильную долю.",
      };
    }
    if (meanOffsetMs !== null && meanOffsetMs !== undefined && meanOffsetMs < -4) {
      return {
        title: `BONK! Ошибок ${errPct}%`,
        subtitle: `Ты стабильно спешишь (${meanOffsetMs.toFixed(1)} мс). Дыши глубже и не гони темп!`,
      };
    }
    if (meanOffsetMs !== null && meanOffsetMs !== undefined && meanOffsetMs > 4) {
      return {
        title: `BONK! Ошибок ${errPct}%`,
        subtitle: `Просыпайся, ты оттягиваешь (+${meanOffsetMs.toFixed(1)} мс). Бей прямо в центр клика!`,
      };
    }
    return {
      title: `BONK! Ошибок ${errPct}%`,
      subtitle: "Разброс выше нормы — сбавь BPM на 10–15 и закрепи пульс.",
    };
  }

  if (mood === "watch") {
    if (meanOffsetMs !== null && meanOffsetMs !== undefined && Math.abs(meanOffsetMs) > 4) {
      const dir = meanOffsetMs < 0 ? "чуть спешишь" : "чуть оттягиваешь";
      return {
        title: "Бита наготове...",
        subtitle: `Неплохо (${hitRate?.toFixed(0)}%), но ты ${dir}. Ещё чуть-чуть — и будет идеально.`,
      };
    }
    return {
      title: "Я слежу за твоим таймингом...",
      subtitle: `Результат ${hitRate?.toFixed(0)}% — почти в кармане, но расслабляться рано.`,
    };
  }

  if (mood === "approved") {
    return {
      title: "Никакого бонка сегодня!",
      subtitle: `${hitRate?.toFixed(0)}% в допуске — железный грув и стальной пульс.`,
    };
  }

  return {
    title: "Готов к проверке пульса?",
    subtitle: "Выбери темп и жми Space — за промахи будет BONK.",
  };
}

export const BonkMascot: React.FC<BonkMascotProps> = ({
  mood,
  hitRate,
  meanOffsetMs = null,
  missedRatio = 0,
  compact = false,
  triggerKey,
}) => {
  const [animNonce, setAnimNonce] = useState(0);

  useEffect(() => {
    if (mood === "bonk") {
      setAnimNonce((n) => n + 1);
    }
  }, [mood, triggerKey]);

  const msg = getBonkMessage(mood, hitRate, meanOffsetMs, missedRatio);
  const replayBonk = () => {
    if (mood === "bonk" || mood === "watch") {
      setAnimNonce((n) => n + 1);
    }
  };

  if (compact) {
    return (
      <div className={`bonk-mini-banner mood-${mood}`} onClick={replayBonk} title="Кликни для бонка">
        <BonkSvg mood={mood} animNonce={animNonce} size={64} />
        <div>
          <div className="bonk-title">{msg.title}</div>
          <div className="bonk-sub">{msg.subtitle}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      key={`card-${mood}-${animNonce}`}
      className={`bonk-banner mood-${mood} ${mood === "bonk" ? "bonk-shake" : ""}`}
    >
      <div className="bonk-stage" onClick={replayBonk} title="Нажми, чтобы повторить анимацию">
        <BonkSvg mood={mood} animNonce={animNonce} size={116} />
      </div>

      <div className="bonk-copy">
        <div className="bonk-badge">
          {mood === "bonk"
            ? "BONK ALERT"
            : mood === "watch"
            ? "ПОЧТИ РОВНО"
            : mood === "approved"
            ? "POCKET MASTER"
            : "BONK TRAINER"}
        </div>
        <div className="bonk-title">{msg.title}</div>
        <div className="bonk-sub">{msg.subtitle}</div>
      </div>

      {mood === "bonk" && (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "6px 12px", fontSize: 12, flexShrink: 0 }}
          onClick={replayBonk}
        >
          Ещё раз BONK
        </button>
      )}
    </div>
  );
};

const BonkSvg: React.FC<{ mood: BonkMood; animNonce: number; size: number }> = ({
  mood,
  animNonce,
  size,
}) => {
  const isBonk = mood === "bonk";
  const isWatch = mood === "watch";
  const isApproved = mood === "approved";

  return (
    <svg
      key={`${mood}-${animNonce}`}
      width={size}
      height={size}
      viewBox="0 0 140 140"
      className={`bonk-svg mood-${mood}`}
      aria-label="Bonk Shiba Mascot"
    >
      {/* Subtle aura behind Shiba */}
      <circle
        cx="62"
        cy="82"
        r="46"
        fill={
          isBonk
            ? "rgba(244, 63, 94, 0.14)"
            : isWatch
            ? "rgba(245, 158, 11, 0.13)"
            : "rgba(34, 197, 94, 0.13)"
        }
      />

      {/* Shiba body (Cheems sitting silhouette) */}
      <g className={isBonk ? "cheems-body-bonk" : ""}>
        {/* Torso */}
        <path
          d="M34 122 C30 100, 36 82, 54 78 L72 78 C90 82, 94 102, 90 122 Z"
          fill="#e2a856"
          stroke="#1b140d"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        {/* Cream belly */}
        <path
          d="M48 122 C47 106, 51 94, 62 94 C73 94, 77 106, 76 122 Z"
          fill="#f7e4c2"
        />
        {/* Paws */}
        <ellipse cx="47" cy="120" rx="8" ry="5" fill="#f7e4c2" stroke="#1b140d" strokeWidth="2.5" />
        <ellipse cx="77" cy="120" rx="8" ry="5" fill="#f7e4c2" stroke="#1b140d" strokeWidth="2.5" />

        {/* Head group (squashes on BONK impact!) */}
        <g className={isBonk ? "cheems-head-bonk" : isWatch ? "cheems-head-watch" : ""}>
          {/* Left ear */}
          <path
            d={isBonk ? "M34 62 L24 46 L46 50 Z" : "M38 56 L30 34 L52 46 Z"}
            fill="#d99442"
            stroke="#1b140d"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          {/* Right ear */}
          <path
            d={isBonk ? "M88 60 L98 44 L76 49 Z" : "M84 56 L92 34 L70 46 Z"}
            fill="#d99442"
            stroke="#1b140d"
            strokeWidth="3"
            strokeLinejoin="round"
          />

          {/* Main head */}
          <ellipse
            cx="62"
            cy="68"
            rx="30"
            ry="25"
            fill="#e8af5c"
            stroke="#1b140d"
            strokeWidth="3"
          />

          {/* Cream cheeks & snout */}
          <path
            d="M36 72 C36 62, 48 64, 62 64 C76 64, 88 62, 88 72 C88 86, 76 92, 62 92 C48 92, 36 86, 36 72 Z"
            fill="#f9e9cc"
          />

          {/* Eyes */}
          {isBonk ? (
            <>
              {/* Wincing > < eyes on impact */}
              <path
                d="M46 61 L53 65 L46 69"
                fill="none"
                stroke="#1b140d"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M78 61 L71 65 L78 69"
                fill="none"
                stroke="#1b140d"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : isApproved ? (
            <>
              {/* Cool sunglasses */}
              <rect x="40" y="57" width="19" height="11" rx="3" fill="#0f172a" stroke="#22c55e" strokeWidth="2" />
              <rect x="65" y="57" width="19" height="11" rx="3" fill="#0f172a" stroke="#22c55e" strokeWidth="2" />
              <line x1="59" y1="62" x2="65" y2="62" stroke="#22c55e" strokeWidth="2" />
              <line x1="43" y1="60" x2="48" y2="60" stroke="#4ade80" strokeWidth="1.5" opacity="0.8" />
              <line x1="68" y1="60" x2="73" y2="60" stroke="#4ade80" strokeWidth="1.5" opacity="0.8" />
            </>
          ) : isWatch ? (
            <>
              {/* Suspicious squinting eyes */}
              <ellipse cx="50" cy="64" rx="4" ry="3.2" fill="#1b140d" />
              <ellipse cx="74" cy="64" rx="4" ry="3.2" fill="#1b140d" />
              <line x1="44" y1="59" x2="56" y2="61" stroke="#1b140d" strokeWidth="2.8" strokeLinecap="round" />
              <line x1="80" y1="59" x2="68" y2="61" stroke="#1b140d" strokeWidth="2.8" strokeLinecap="round" />
            </>
          ) : (
            <>
              {/* Classic Cheems side-eye */}
              <circle cx="50" cy="64" r="3.6" fill="#1b140d" />
              <circle cx="74" cy="64" r="3.6" fill="#1b140d" />
              <circle cx="49" cy="63" r="1.2" fill="#ffffff" />
              <circle cx="73" cy="63" r="1.2" fill="#ffffff" />
            </>
          )}

          {/* Nose */}
          <ellipse cx="62" cy="73" rx="5.2" ry="3.6" fill="#1b140d" />

          {/* Mouth */}
          {isBonk ? (
            <path
              d="M56 82 Q62 77 68 82"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          ) : isApproved ? (
            <path
              d="M53 79 Q62 87 71 79"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          ) : (
            <path
              d="M55 80 Q62 83 69 79"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          )}

          {/* Red bump on head after bonk */}
          {isBonk && (
            <ellipse
              cx="62"
              cy="43"
              rx="8"
              ry="5"
              fill="#f43f5e"
              stroke="#1b140d"
              strokeWidth="2"
              className="bonk-bump"
            />
          )}
        </g>
      </g>

      {/* Baseball bat (swings in bonk, wags in watch, rests in idle, hidden in approved) */}
      {!isApproved && (
        <g className={isBonk ? "bonk-bat-swing" : isWatch ? "bonk-bat-watch" : "bonk-bat-idle"}>
          <path
            d="M116 14 C121 10, 127 14, 123 20 L95 60 L88 54 Z"
            fill="#d99b52"
            stroke="#1b140d"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          {/* Handle grip */}
          <path
            d="M95 60 L86 70 L81 66 L88 54 Z"
            fill="#573920"
            stroke="#1b140d"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <circle cx="82" cy="69" r="3" fill="#3a2513" stroke="#1b140d" strokeWidth="1.8" />
        </g>
      )}

      {/* Comic impact burst + BONK! text */}
      {isBonk && (
        <g className="bonk-impact-burst">
          <path
            d="M52 28 L57 38 L47 36 M74 26 L70 37 L80 35 M63 20 L63 32"
            fill="none"
            stroke="#f59e0b"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <text
            x="64"
            y="24"
            textAnchor="middle"
            fill="#f43f5e"
            stroke="#0c0d10"
            strokeWidth="3.5"
            paintOrder="stroke"
            fontFamily="Inter, sans-serif"
            fontWeight="900"
            fontSize="18"
            letterSpacing="0.06em"
          >
            BONK!
          </text>
        </g>
      )}
    </svg>
  );
};
