import React, { useEffect, useId, useState } from "react";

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
  const reactId = useId().replace(/:/g, "");
  const uid = `bonk-${mood}-${reactId}`;

  const isBonk = mood === "bonk";
  const isWatch = mood === "watch";
  const isApproved = mood === "approved";
  const isIdle = mood === "idle";

  const auraInner = isBonk
    ? "rgba(244, 63, 94, 0.28)"
    : isWatch
    ? "rgba(245, 158, 11, 0.24)"
    : isApproved
    ? "rgba(251, 191, 36, 0.28)"
    : "rgba(232, 175, 92, 0.2)";

  const auraMid = isBonk
    ? "rgba(244, 63, 94, 0.08)"
    : isWatch
    ? "rgba(245, 158, 11, 0.07)"
    : isApproved
    ? "rgba(34, 197, 94, 0.12)"
    : "rgba(232, 175, 92, 0.05)";

  return (
    <svg
      key={`${mood}-${animNonce}`}
      width={size}
      height={size}
      viewBox="0 0 140 140"
      className={`bonk-svg mood-${mood}`}
      aria-label="Bonk Shiba Mascot"
    >
      <defs>
        {/* Mood radial aura */}
        <radialGradient id={`${uid}-aura`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={auraInner} />
          <stop offset="55%" stopColor={auraMid} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>

        {/* Rich Shiba fur shading */}
        <linearGradient id={`${uid}-fur`} x1="20%" y1="5%" x2="80%" y2="95%">
          <stop offset="0%" stopColor="#f5c67a" />
          <stop offset="48%" stopColor="#e8a74e" />
          <stop offset="100%" stopColor="#c57d29" />
        </linearGradient>

        {/* Darker ear / tail shading */}
        <linearGradient id={`${uid}-fur-dark`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#e39d44" />
          <stop offset="100%" stopColor="#b56c20" />
        </linearGradient>

        {/* Soft cream belly & cheeks */}
        <radialGradient id={`${uid}-cream`} cx="50%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#fff8ea" />
          <stop offset="72%" stopColor="#f7e2be" />
          <stop offset="100%" stopColor="#e5c592" />
        </radialGradient>

        {/* Detailed wooden baseball bat gradient */}
        <linearGradient id={`${uid}-bat`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f5cb86" />
          <stop offset="42%" stopColor="#d89246" />
          <stop offset="82%" stopColor="#a86222" />
          <stop offset="100%" stopColor="#854815" />
        </linearGradient>

        {/* Bat motion blur trail */}
        <linearGradient id={`${uid}-trail`} x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#f43f5e" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
        </linearGradient>

        {/* Glossy red bonk bump */}
        <radialGradient id={`${uid}-bump`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fb7185" />
          <stop offset="60%" stopColor="#f43f5e" />
          <stop offset="100%" stopColor="#9f1239" />
        </radialGradient>

        {/* Sunglasses lens */}
        <linearGradient id={`${uid}-lens`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="55%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#052e16" />
        </linearGradient>

        {/* Golden halo gradient */}
        <linearGradient id={`${uid}-halo`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#f59e0b" />
          <stop offset="50%" stopColor="#fef08a" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>

      {/* Soft ambient aura behind Shiba */}
      <circle cx="62" cy="80" r="54" fill={`url(#${uid}-aura)`} />

      {/* Ground contact shadow */}
      <ellipse cx="62" cy="124" rx="34" ry="6.5" fill="rgba(0, 0, 0, 0.36)" />

      {/* Approved golden halo & twinkling sparkles */}
      {isApproved && (
        <g>
          <g className="bonk-halo-float">
            <ellipse
              cx="62"
              cy="24"
              rx="22"
              ry="5.8"
              fill="none"
              stroke="rgba(251, 191, 36, 0.35)"
              strokeWidth="6"
            />
            <ellipse
              cx="62"
              cy="24"
              rx="22"
              ry="5.8"
              fill="none"
              stroke={`url(#${uid}-halo)`}
              strokeWidth="2.8"
            />
          </g>
          <g className="bonk-sparkle-twinkle">
            <path
              d="M22 42 L24.2 47.2 L29.4 49.4 L24.2 51.6 L22 56.8 L19.8 51.6 L14.6 49.4 L19.8 47.2 Z"
              fill="#fef08a"
            />
            <path
              d="M108 36 L109.8 40.2 L114 42 L109.8 43.8 L108 48 L106.2 43.8 L102 42 L106.2 40.2 Z"
              fill="#4ade80"
            />
            <path
              d="M104 76 L105.4 79 L108.4 80.4 L105.4 81.8 L104 84.8 L102.6 81.8 L99.6 80.4 L102.6 79 Z"
              fill="#fde047"
            />
            <circle cx="28" cy="28" r="2" fill="#86efac" />
          </g>
        </g>
      )}

      {/* Shiba body (Cheems sitting silhouette with subtle idle breathing) */}
      <g className={isBonk ? "cheems-body-bonk" : isIdle || isWatch ? "cheems-idle-breathe" : ""}>
        {/* Curled Shiba tail peeking behind right hip */}
        <path
          d="M84 114 C99 112, 105 97, 96 89 C90 84, 83 89, 85 96"
          fill={`url(#${uid}-fur-dark)`}
          stroke="#1b140d"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Torso */}
        <path
          d="M33 122 C29 99, 36 81, 53 77 L71 77 C89 81, 95 101, 91 122 Z"
          fill={`url(#${uid}-fur)`}
          stroke="#1b140d"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        {/* Subtle shoulder highlight */}
        <path
          d="M39 95 C41 86, 48 82, 55 81"
          fill="none"
          stroke="#fde6b6"
          strokeWidth="1.8"
          strokeLinecap="round"
          opacity="0.45"
        />
        {/* Cream belly */}
        <path
          d="M47 122 C46 105, 51 92, 62 92 C73 92, 78 105, 77 122 Z"
          fill={`url(#${uid}-cream)`}
        />

        {/* Sculpted Paws with subtle toe marks */}
        <g>
          <ellipse cx="47" cy="120" rx="8.6" ry="5.2" fill={`url(#${uid}-cream)`} stroke="#1b140d" strokeWidth="2.4" />
          <line x1="44.5" y1="119" x2="44.5" y2="123" stroke="#1b140d" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
          <line x1="49.2" y1="119" x2="49.2" y2="123" stroke="#1b140d" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />

          <ellipse cx="77" cy="120" rx="8.6" ry="5.2" fill={`url(#${uid}-cream)`} stroke="#1b140d" strokeWidth="2.4" />
          <line x1="74.8" y1="119" x2="74.8" y2="123" stroke="#1b140d" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
          <line x1="79.5" y1="119" x2="79.5" y2="123" stroke="#1b140d" strokeWidth="1.3" strokeLinecap="round" opacity="0.65" />
        </g>

        {/* Head group (squashes on BONK impact!) */}
        <g className={isBonk ? "cheems-head-bonk" : isWatch ? "cheems-head-watch" : ""}>
          {/* Left ear + inner ear */}
          <path
            d={isBonk ? "M34 62 L22 46 L46 50 Z" : "M38 56 L29 33 L52 46 Z"}
            fill={`url(#${uid}-fur-dark)`}
            stroke="#1b140d"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <path
            d={isBonk ? "M35 58 L27 49 L42 52 Z" : "M39 52 L33 39 L47 47 Z"}
            fill="#a45c1c"
            opacity="0.72"
          />

          {/* Right ear + inner ear */}
          <path
            d={isBonk ? "M89 60 L101 44 L76 49 Z" : "M85 56 L94 33 L71 46 Z"}
            fill={`url(#${uid}-fur-dark)`}
            stroke="#1b140d"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <path
            d={isBonk ? "M88 57 L96 48 L80 51 Z" : "M84 52 L90 39 L76 47 Z"}
            fill="#a45c1c"
            opacity="0.72"
          />

          {/* Main head */}
          <ellipse
            cx="62"
            cy="68"
            rx="30.5"
            ry="25.5"
            fill={`url(#${uid}-fur)`}
            stroke="#1b140d"
            strokeWidth="2.8"
          />
          {/* Top forehead specular highlight */}
          <path
            d="M46 49 C53 45, 71 45, 78 49"
            fill="none"
            stroke="#fff1d0"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.45"
          />

          {/* Cream cheeks & snout */}
          <path
            d="M35.5 72 C35.5 61.5, 48 63.5, 62 63.5 C76 63.5, 88.5 61.5, 88.5 72 C88.5 86.5, 76 92.5, 62 92.5 C48 92.5, 35.5 86.5, 35.5 72 Z"
            fill={`url(#${uid}-cream)`}
          />

          {/* Soft rosy cheek blush */}
          <ellipse
            cx="43.5"
            cy="75"
            rx="4.8"
            ry="2.6"
            fill="#f43f5e"
            opacity={isBonk ? "0.32" : isApproved ? "0.26" : "0.18"}
          />
          <ellipse
            cx="80.5"
            cy="75"
            rx="4.8"
            ry="2.6"
            fill="#f43f5e"
            opacity={isBonk ? "0.32" : isApproved ? "0.26" : "0.18"}
          />

          {/* Eyes */}
          {isBonk ? (
            <>
              {/* Wincing > < eyes on impact */}
              <path
                d="M45 60.5 L53 65 L45 69.5"
                fill="none"
                stroke="#1b140d"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M79 60.5 L71 65 L79 69.5"
                fill="none"
                stroke="#1b140d"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : isApproved ? (
            <>
              {/* Sleek metallic-rimmed emerald sunglasses */}
              <rect
                x="39"
                y="56.5"
                width="20"
                height="11.5"
                rx="3.5"
                fill={`url(#${uid}-lens)`}
                stroke="#4ade80"
                strokeWidth="2"
              />
              <rect
                x="65"
                y="56.5"
                width="20"
                height="11.5"
                rx="3.5"
                fill={`url(#${uid}-lens)`}
                stroke="#4ade80"
                strokeWidth="2"
              />
              <path d="M59 61 Q62 59.5 65 61" fill="none" stroke="#4ade80" strokeWidth="2.2" />
              {/* Diagonal specular lens shine */}
              <path d="M42.5 58.2 L48.5 58.2 L45.2 66.2 L41.2 66.2 Z" fill="#ffffff" opacity="0.28" />
              <path d="M68.5 58.2 L74.5 58.2 L71.2 66.2 L67.2 66.2 Z" fill="#ffffff" opacity="0.28" />
            </>
          ) : isWatch ? (
            <>
              {/* Suspicious squinting eyes */}
              <g className="cheems-eye-blink">
                <ellipse cx="50" cy="64.5" rx="4.2" ry="3.2" fill="#1b140d" />
                <ellipse cx="74" cy="64.5" rx="4.2" ry="3.2" fill="#1b140d" />
                <circle cx="51.2" cy="63.5" r="1.1" fill="#ffffff" />
                <circle cx="75.2" cy="63.5" r="1.1" fill="#ffffff" />
              </g>
              <line x1="43.5" y1="59" x2="56.5" y2="61.5" stroke="#1b140d" strokeWidth="2.8" strokeLinecap="round" />
              <line x1="80.5" y1="59" x2="67.5" y2="61.5" stroke="#1b140d" strokeWidth="2.8" strokeLinecap="round" />
            </>
          ) : (
            <>
              {/* Classic Cheems side-eye with gentle blink */}
              <g className="cheems-eye-blink">
                <circle cx="50" cy="64" r="3.9" fill="#1b140d" />
                <circle cx="74" cy="64" r="3.9" fill="#1b140d" />
                <circle cx="48.8" cy="62.7" r="1.35" fill="#ffffff" />
                <circle cx="72.8" cy="62.7" r="1.35" fill="#ffffff" />
                <circle cx="51.1" cy="65.2" r="0.6" fill="#ffffff" opacity="0.65" />
                <circle cx="75.1" cy="65.2" r="0.6" fill="#ffffff" opacity="0.65" />
              </g>
              {/* Soft Shiba eyebrow dots */}
              <ellipse cx="49" cy="56.5" rx="3" ry="1.5" fill="#f7e4c2" opacity="0.7" />
              <ellipse cx="75" cy="56.5" rx="3" ry="1.5" fill="#f7e4c2" opacity="0.7" />
            </>
          )}

          {/* Glossy Nose */}
          <ellipse cx="62" cy="73" rx="5.5" ry="3.8" fill="#1b140d" />
          <ellipse cx="60.4" cy="71.8" rx="1.7" ry="0.9" fill="#ffffff" opacity="0.48" />

          {/* Mouth */}
          {isBonk ? (
            <path
              d="M55 83 Q58.5 78.5 62 82 Q65.5 78.5 69 83"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : isApproved ? (
            <path
              d="M52.5 79 Q62 88.5 71.5 79"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.7"
              strokeLinecap="round"
            />
          ) : (
            <path
              d="M55 80.5 Q58.5 84 62 80.5 Q65.5 84 69 80"
              fill="none"
              stroke="#1b140d"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Glossy red bump + dizzy stars after bonk */}
          {isBonk && (
            <g className="bonk-bump">
              <ellipse
                cx="62"
                cy="43"
                rx="8.5"
                ry="5.4"
                fill={`url(#${uid}-bump)`}
                stroke="#1b140d"
                strokeWidth="2.1"
              />
              <ellipse cx="59.2" cy="41.4" rx="2.8" ry="1.3" fill="#ffe4e6" opacity="0.82" />
              <g className="bonk-dizzy-stars">
                <polygon
                  points="46,37 47.4,40 50.6,40.4 48.2,42.5 48.9,45.6 46,44 43.1,45.6 43.8,42.5 41.4,40.4 44.6,40"
                  fill="#fde047"
                  stroke="#1b140d"
                  strokeWidth="0.8"
                />
                <polygon
                  points="79,38 80.1,40.4 82.8,40.7 80.8,42.4 81.4,45 79,43.7 76.6,45 77.2,42.4 75.2,40.7 77.9,40.4"
                  fill="#fbbf24"
                  stroke="#1b140d"
                  strokeWidth="0.8"
                />
              </g>
            </g>
          )}
        </g>
      </g>

      {/* Motion blur swing arc trail on BONK */}
      {isBonk && (
        <path
          d="M122 14 C112 4, 86 12, 66 36 C82 28, 104 26, 118 32 Z"
          fill={`url(#${uid}-trail)`}
          className="bonk-bat-trail"
        />
      )}

      {/* Detailed Wooden Baseball Bat with grip tape */}
      {!isApproved && (
        <g className={isBonk ? "bonk-bat-swing" : isWatch ? "bonk-bat-watch" : "bonk-bat-idle"}>
          {/* Bat barrel */}
          <path
            d="M116 13 C121 9, 128 13.5, 124 20 L95.5 60.5 L88 54.5 Z"
            fill={`url(#${uid}-bat)`}
            stroke="#1b140d"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          {/* Subtle barrel specular highlight & wood grain */}
          <line
            x1="118.5"
            y1="17"
            x2="96.5"
            y2="49"
            stroke="#fef3c7"
            strokeWidth="1.6"
            strokeLinecap="round"
            opacity="0.45"
          />
          <line
            x1="114"
            y1="28"
            x2="103"
            y2="44"
            stroke="#78350f"
            strokeWidth="1"
            strokeLinecap="round"
            opacity="0.45"
          />

          {/* Leather grip tape handle */}
          <path
            d="M95.5 60.5 L86.5 70.5 L80.8 66 L88 54.5 Z"
            fill="#472d19"
            stroke="#1b140d"
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          {/* Diagonal grip tape wrap bands */}
          <line x1="87.2" y1="56.8" x2="93.5" y2="61.5" stroke="#1b140d" strokeWidth="1.5" />
          <line x1="84.8" y1="60.6" x2="90.8" y2="65.2" stroke="#1b140d" strokeWidth="1.5" />
          <line x1="82.6" y1="64.2" x2="88.3" y2="68.5" stroke="#1b140d" strokeWidth="1.5" />

          {/* Pommel knob */}
          <circle cx="82" cy="69.5" r="3.4" fill="#2e1c0e" stroke="#1b140d" strokeWidth="1.8" />
          <circle cx="81.2" cy="68.6" r="1" fill="#a8764a" opacity="0.6" />
        </g>
      )}

      {/* Dynamic Comic Impact Burst + Sparks + BONK! */}
      {isBonk && (
        <g className="bonk-impact-burst">
          {/* Jagged comic starburst */}
          <polygon
            points="62,15 66,24 76,19 71,28 82,31 71,35 74,42 64,37 56,43 57,35 46,33 55,28 49,20 59,24"
            fill="#f59e0b"
            stroke="#1b140d"
            strokeWidth="1.6"
            strokeLinejoin="round"
            opacity="0.92"
          />
          <polygon
            points="62,21 64.5,27 71,24.5 67.5,30 74,32 67,34 68.5,38 62.5,34.5 57.5,38 58.5,33.5 52,32 58,29.5 54.5,24.5 60.2,27"
            fill="#fef08a"
          />
          {/* Impact sparks */}
          <line x1="40" y1="22" x2="46" y2="27" stroke="#fbbf24" strokeWidth="2.4" strokeLinecap="round" />
          <line x1="88" y1="22" x2="81" y2="27" stroke="#fbbf24" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="38" cy="34" r="2.2" fill="#f43f5e" />
          <circle cx="87" cy="36" r="1.9" fill="#fde047" />
          {/* Bold comic BONK! text */}
          <text
            x="64"
            y="24"
            textAnchor="middle"
            transform="rotate(-5 64 24)"
            fill="#f43f5e"
            stroke="#0b0c10"
            strokeWidth="4.2"
            paintOrder="stroke"
            fontFamily="Inter, sans-serif"
            fontWeight="900"
            fontSize="19"
            letterSpacing="0.06em"
          >
            BONK!
          </text>
        </g>
      )}
    </svg>
  );
};
