import React, { useId } from "react";
import { TrophyRarity } from "../types";

interface TrophyIconProps {
  id: string;
  unlocked: boolean;
  size?: number;
  rarity?: TrophyRarity;
}

const DEFAULT_RARITY_BY_ID: Record<string, TrophyRarity> = {
  first_exam: "common",
  first_bonk: "common",
  no_bonk: "common",
  pocket_doge: "rare",
  pyramid_pharaoh: "rare",
  metronome_zen: "rare",
  streak_3: "rare",
  sniper_shiba: "epic",
  shred_doge: "epic",
  streak_7: "epic",
  swole_doge: "legendary",
  veteran_1000: "legendary",
};

interface RimPalette {
  rim1: string;
  rim2: string;
  rim3: string;
  rim4: string;
  bgInner: string;
  bgOuter: string;
  accent: string;
  ringDash: string;
}

function getRimPalette(rarity: TrophyRarity, unlocked: boolean): RimPalette {
  if (!unlocked) {
    return {
      rim1: "#495066",
      rim2: "#2a2f3e",
      rim3: "#191c26",
      rim4: "#3a4054",
      bgInner: "#212531",
      bgOuter: "#12141c",
      accent: "#555d75",
      ringDash: "rgba(148, 163, 184, 0.16)",
    };
  }

  switch (rarity) {
    case "common":
      return {
        rim1: "#86efac",
        rim2: "#22c55e",
        rim3: "#14532d",
        rim4: "#4ade80",
        bgInner: "#173025",
        bgOuter: "#0c1613",
        accent: "#22c55e",
        ringDash: "rgba(74, 222, 128, 0.34)",
      };
    case "rare":
      return {
        rim1: "#bae6fd",
        rim2: "#38bdf8",
        rim3: "#0c4a6e",
        rim4: "#7dd3fc",
        bgInner: "#13293d",
        bgOuter: "#0b141f",
        accent: "#38bdf8",
        ringDash: "rgba(125, 211, 252, 0.38)",
      };
    case "epic":
      return {
        rim1: "#e9d5ff",
        rim2: "#a855f7",
        rim3: "#4c1d95",
        rim4: "#c084fc",
        bgInner: "#27183c",
        bgOuter: "#110c1c",
        accent: "#c084fc",
        ringDash: "rgba(216, 180, 254, 0.38)",
      };
    case "legendary":
      return {
        rim1: "#fef08a",
        rim2: "#f59e0b",
        rim3: "#78350f",
        rim4: "#fbbf24",
        bgInner: "#352611",
        bgOuter: "#161009",
        accent: "#fbbf24",
        ringDash: "rgba(253, 224, 71, 0.48)",
      };
  }
}

/**
 * Collectible Shiba Inu / Doge / Cheems metallic-enamel medallion badges for all 12 Exam trophies.
 */
export const TrophyIcon: React.FC<TrophyIconProps> = ({
  id,
  unlocked,
  size = 54,
  rarity,
}) => {
  const reactId = useId().replace(/:/g, "");
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
  const uid = `tr-${safeId}-${reactId}`;

  const resolvedRarity = rarity ?? DEFAULT_RARITY_BY_ID[id] ?? "common";
  const pal = getRimPalette(resolvedRarity, unlocked);

  const ink = unlocked ? "#1a130d" : "#11131a";
  const strokeMain = unlocked ? "#1a130d" : "#4d556b";
  const furFill = `url(#${uid}-fur)`;
  const creamFill = `url(#${uid}-cream)`;
  const earInnerFill = unlocked ? "#b96e2a" : "#1c202b";

  // Classic expressive Shiba eyes with dual catchlights
  const normalEyes = unlocked ? (
    <>
      <circle cx="31.5" cy="40.5" r="2.7" fill={ink} />
      <circle cx="48.5" cy="40.5" r="2.7" fill={ink} />
      <circle cx="30.6" cy="39.5" r="0.95" fill="#ffffff" />
      <circle cx="47.6" cy="39.5" r="0.95" fill="#ffffff" />
      <circle cx="32.4" cy="41.4" r="0.45" fill="#ffffff" opacity="0.65" />
      <circle cx="49.4" cy="41.4" r="0.45" fill="#ffffff" opacity="0.65" />
    </>
  ) : (
    <>
      <circle cx="31.5" cy="40.5" r="2.3" fill="#4f576d" />
      <circle cx="48.5" cy="40.5" r="2.3" fill="#4f576d" />
    </>
  );

  // Subtle backdrop elements rendered behind the Shiba head
  let backdropFx: React.ReactNode = null;
  // Foreground eyes, expressions & signature props
  let overlay: React.ReactNode = normalEyes;

  switch (id) {
    case "first_exam":
      backdropFx = unlocked ? (
        <g opacity="0.5">
          <circle cx="20" cy="24" r="1.2" fill="#86efac" />
          <circle cx="60" cy="22" r="1.5" fill="#4ade80" />
          <path d="M58 29 L59.2 31.2 L61.5 32.3 L59.2 33.4 L58 35.6 L56.8 33.4 L54.5 32.3 L56.8 31.2 Z" fill="#bbf7d0" />
        </g>
      ) : null;
      overlay = (
        <>
          {normalEyes}
          {/* Enameled rookie ribbon & star badge */}
          <g transform="translate(56, 54)">
            <path
              d="M-4 4 L-7 13 L-2 10.5 L0 13.5 L2 10.5 L7 13 L4 4 Z"
              fill={unlocked ? "#16a34a" : "#2f3545"}
              stroke={strokeMain}
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <circle
              cx="0"
              cy="0"
              r="9.2"
              fill={unlocked ? `url(#${uid}-accent)` : "#252a38"}
              stroke={strokeMain}
              strokeWidth="1.5"
            />
            <polygon
              points="0,-5.8 1.7,-1.9 5.9,-1.5 2.7,1.3 3.7,5.4 0,3.2 -3.7,5.4 -2.7,1.3 -5.9,-1.5 -1.7,-1.9"
              fill={unlocked ? "#fef08a" : "#5a637a"}
              stroke={unlocked ? "#713f12" : "#181b24"}
              strokeWidth="0.7"
              strokeLinejoin="round"
            />
          </g>
        </>
      );
      break;

    case "first_bonk":
      backdropFx = unlocked ? (
        <g opacity="0.65">
          <path d="M16 25 L23 29 M14 34 L21 35 M61 28 L67 24" stroke="#f43f5e" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null;
      overlay = (
        <>
          {/* Wincing > < eyes */}
          <path
            d="M27.5 38 L33.5 41 L27.5 43.8"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M52.5 38 L46.5 41 L52.5 43.8"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Glossy comic red bump */}
          <ellipse
            cx="40"
            cy="24.5"
            rx="7"
            ry="4.6"
            fill={unlocked ? `url(#${uid}-rose)` : "#353b4d"}
            stroke={strokeMain}
            strokeWidth="1.7"
          />
          {unlocked && (
            <ellipse cx="37.8" cy="23.1" rx="2.3" ry="1.1" fill="#fecdd3" opacity="0.85" />
          )}
          {/* Detailed wooden baseball bat */}
          <g transform="translate(56, 21) rotate(32)">
            <path
              d="M-2.2 -13 C-2.2 -15.5, 2.2 -15.5, 2.2 -13 L3.6 3 L1.8 11 L-1.8 11 L-3.6 3 Z"
              fill={unlocked ? `url(#${uid}-wood)` : "#353b4c"}
              stroke={strokeMain}
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <rect
              x="-1.9"
              y="4.5"
              width="3.8"
              height="6.2"
              rx="0.8"
              fill={unlocked ? "#573920" : "#222633"}
            />
            <circle cx="0" cy="11.5" r="2.1" fill={unlocked ? "#3b2312" : "#1a1e29"} stroke={strokeMain} strokeWidth="1" />
          </g>
          {/* Mini comic spark */}
          <path
            d="M45 14 L46.8 18.2 L51 17.4 L47.6 20.4 L49.4 24.2 L45.4 21.8 L42.4 24.6 L43.4 20.5 L40.2 18.5 L44.2 18.2 Z"
            fill={unlocked ? "#fbbf24" : "#4f566b"}
            stroke={strokeMain}
            strokeWidth="0.9"
          />
        </>
      );
      break;

    case "no_bonk":
      backdropFx = unlocked ? (
        <ellipse cx="40" cy="17" rx="17" ry="6.5" fill="rgba(74, 222, 128, 0.22)" />
      ) : null;
      overlay = (
        <>
          {/* Blissful happy curved eyes */}
          <path
            d="M27.5 41 Q31.5 36.5 35.5 41"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M44.5 41 Q48.5 36.5 52.5 41"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          {/* Floating emerald-gold halo */}
          <ellipse
            cx="40"
            cy="16.5"
            rx="13.5"
            ry="3.8"
            fill="none"
            stroke={unlocked ? "#fef08a" : "#5a6278"}
            strokeWidth="3.4"
          />
          <ellipse
            cx="40"
            cy="16.5"
            rx="13.5"
            ry="3.8"
            fill="none"
            stroke={unlocked ? "#22c55e" : "#3a4054"}
            strokeWidth="1.4"
          />
          {unlocked && (
            <>
              <path d="M19 20 L20.2 22.5 L22.7 23.7 L20.2 24.9 L19 27.4 L17.8 24.9 L15.3 23.7 L17.8 22.5 Z" fill="#fef08a" />
              <circle cx="60" cy="21" r="1.4" fill="#86efac" />
            </>
          )}
        </>
      );
      break;

    case "pocket_doge":
      overlay = (
        <>
          {/* Sleek aviator/wayfarer sunglasses */}
          <g>
            <path
              d="M22.5 36.5 L37.5 36.5 L36.6 44.2 C36.2 46.2, 24.2 46.2, 23.4 44.2 Z"
              fill={unlocked ? `url(#${uid}-lens)` : "#1b1f2b"}
              stroke={unlocked ? "#7dd3fc" : "#525b72"}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M42.5 36.5 L57.5 36.5 L56.6 44.2 C55.8 46.2, 43.8 46.2, 43.4 44.2 Z"
              fill={unlocked ? `url(#${uid}-lens)` : "#1b1f2b"}
              stroke={unlocked ? "#7dd3fc" : "#525b72"}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M37.5 38.5 Q40 37 42.5 38.5" fill="none" stroke={unlocked ? "#bae6fd" : "#525b72"} strokeWidth="2" />
            {/* Diagonal glass shine */}
            <path d="M25.5 38.2 L30.2 38.2 L27.6 43.4 L24.8 43.4 Z" fill={unlocked ? "#ffffff" : "#64748b"} opacity={unlocked ? "0.35" : "0.2"} />
            <path d="M45.5 38.2 L50.2 38.2 L47.6 43.4 L44.8 43.4 Z" fill={unlocked ? "#ffffff" : "#64748b"} opacity={unlocked ? "0.35" : "0.2"} />
          </g>
        </>
      );
      break;

    case "pyramid_pharaoh":
      backdropFx = unlocked ? (
        <g opacity="0.28">
          <polygon points="40,12 16,62 64,62" fill="none" stroke="#fbbf24" strokeWidth="1.1" />
        </g>
      ) : null;
      overlay = (
        <>
          {normalEyes}
          {/* Nemes pharaoh headdress flaps + golden pyramid crest */}
          <path
            d="M24 28 L40 10 L56 28 Z"
            fill={unlocked ? `url(#${uid}-gold)` : "#353b4d"}
            stroke={strokeMain}
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          {/* Lapis-lazuli pharaoh stripes */}
          <line x1="30.5" y1="21" x2="49.5" y2="21" stroke={unlocked ? "#0284c7" : "#1e222e"} strokeWidth="2.1" />
          <line x1="27.2" y1="25" x2="52.8" y2="25" stroke={unlocked ? "#0284c7" : "#1e222e"} strokeWidth="2.1" />
          {/* Center ruby/gold uraeus jewel */}
          <polygon
            points="40,15.5 42.6,19.5 40,23.5 37.4,19.5"
            fill={unlocked ? "#38bdf8" : "#5a637a"}
            stroke={strokeMain}
            strokeWidth="1"
          />
        </>
      );
      break;

    case "metronome_zen":
      backdropFx = (
        <g opacity={unlocked ? "0.5" : "0.25"}>
          {/* Concentric zen aura & subtle metronome arc */}
          <circle cx="40" cy="42" r="24.5" fill="none" stroke={unlocked ? "#38bdf8" : "#4b5368"} strokeWidth="1" strokeDasharray="3 3" />
          <path d="M23 20 Q40 12 57 20" fill="none" stroke={unlocked ? "#7dd3fc" : "#4b5368"} strokeWidth="1.3" strokeLinecap="round" />
          <line x1="40" y1="30" x2="49" y2="14" stroke={unlocked ? "#38bdf8" : "#4b5368"} strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="47.2" cy="17.2" r="2.2" fill={unlocked ? "#bae6fd" : "#5a637a"} />
        </g>
      );
      overlay = (
        <>
          {/* Peaceful closed zen eyes */}
          <path
            d="M27 41.2 Q31.5 44.6 36 41.2"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M44 41.2 Q48.5 44.6 53 41.2"
            fill="none"
            stroke={unlocked ? ink : "#5e677f"}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* Glowing cyan zen third-eye dot */}
          <circle
            cx="40"
            cy="32"
            r="3.2"
            fill={unlocked ? "#38bdf8" : "#4d556b"}
            stroke={unlocked ? "#e0f2fe" : "#252a38"}
            strokeWidth="1.1"
          />
        </>
      );
      break;

    case "streak_3":
      backdropFx = unlocked ? (
        <g opacity="0.6">
          <circle cx="21" cy="24" r="1.3" fill="#fb923c" />
          <circle cx="59" cy="26" r="1.6" fill="#fde047" />
          <circle cx="54" cy="16" r="1.1" fill="#f97316" />
        </g>
      ) : null;
      overlay = (
        <>
          {/* Slightly hyped eyebrows */}
          <line x1="27.5" y1="35.5" x2="34.5" y2="37" stroke={unlocked ? ink : "#5a6278"} strokeWidth="1.8" strokeLinecap="round" />
          <line x1="52.5" y1="35.5" x2="45.5" y2="37" stroke={unlocked ? ink : "#5a6278"} strokeWidth="1.8" strokeLinecap="round" />
          {normalEyes}
          {/* Layered multi-tone flame crest */}
          <path
            d="M40 7.5 C46 15, 51 18, 47.2 26.2 C44.6 29.8, 35.4 29.8, 32.8 26.2 C29 18, 34 15, 40 7.5 Z"
            fill={unlocked ? `url(#${uid}-flame)` : "#353b4d"}
            stroke={strokeMain}
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M40 14.5 C43 18.8, 44.5 21.4, 42.4 25.2 C41.2 27.1, 38.8 27.1, 37.6 25.2 C35.5 21.4, 37 18.8, 40 14.5 Z"
            fill={unlocked ? "#fef08a" : "#565f76"}
          />
        </>
      );
      break;

    case "sniper_shiba":
      backdropFx = (
        <g opacity={unlocked ? "0.4" : "0.2"}>
          {/* Subtle sniper crosshair reticle */}
          <circle cx="40" cy="40" r="24" fill="none" stroke={unlocked ? "#f43f5e" : "#4b5368"} strokeWidth="1" />
          <line x1="40" y1="12" x2="40" y2="20" stroke={unlocked ? "#f43f5e" : "#4b5368"} strokeWidth="1.2" />
          <line x1="40" y1="60" x2="40" y2="68" stroke={unlocked ? "#f43f5e" : "#4b5368"} strokeWidth="1.2" />
          <line x1="12" y1="40" x2="20" y2="40" stroke={unlocked ? "#f43f5e" : "#4b5368"} strokeWidth="1.2" />
          <line x1="60" y1="40" x2="68" y2="40" stroke={unlocked ? "#f43f5e" : "#4b5368"} strokeWidth="1.2" />
        </g>
      );
      overlay = (
        <>
          {/* Determined brow */}
          <line x1="27" y1="36" x2="35" y2="38" stroke={unlocked ? ink : "#5a6278"} strokeWidth="2" strokeLinecap="round" />
          <line x1="53" y1="36" x2="45" y2="38" stroke={unlocked ? ink : "#5a6278"} strokeWidth="2" strokeLinecap="round" />
          {/* Laser eyes glow + beams */}
          {unlocked && (
            <>
              <circle cx="31.5" cy="40.5" r="5.5" fill="rgba(244, 63, 94, 0.35)" />
              <circle cx="48.5" cy="40.5" r="5.5" fill="rgba(244, 63, 94, 0.35)" />
            </>
          )}
          <line x1="31.5" y1="40.5" x2="10" y2="36.5" stroke={unlocked ? "#f43f5e" : "#555d75"} strokeWidth="3.4" strokeLinecap="round" />
          <line x1="48.5" y1="40.5" x2="70" y2="36.5" stroke={unlocked ? "#f43f5e" : "#555d75"} strokeWidth="3.4" strokeLinecap="round" />
          {unlocked && (
            <>
              <line x1="31.5" y1="40.5" x2="11" y2="36.7" stroke="#ffe4e6" strokeWidth="1.2" strokeLinecap="round" />
              <line x1="48.5" y1="40.5" x2="69" y2="36.7" stroke="#ffe4e6" strokeWidth="1.2" strokeLinecap="round" />
            </>
          )}
          <circle cx="31.5" cy="40.5" r="3" fill={unlocked ? "#fb7185" : "#555d75"} />
          <circle cx="48.5" cy="40.5" r="3" fill={unlocked ? "#fb7185" : "#555d75"} />
          {unlocked && (
            <>
              <circle cx="31.5" cy="40.5" r="1.2" fill="#ffffff" />
              <circle cx="48.5" cy="40.5" r="1.2" fill="#ffffff" />
            </>
          )}
        </>
      );
      break;

    case "shred_doge":
      backdropFx = unlocked ? (
        <g opacity="0.5">
          <path d="M16 19 L21 26 L18 26 L22 33" fill="none" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ) : null;
      overlay = (
        <>
          <line x1="27.5" y1="36" x2="34.5" y2="37.5" stroke={unlocked ? ink : "#5a6278"} strokeWidth="1.9" strokeLinecap="round" />
          <line x1="52.5" y1="36" x2="45.5" y2="37.5" stroke={unlocked ? ink : "#5a6278"} strokeWidth="1.9" strokeLinecap="round" />
          {normalEyes}
          {/* Electric violet/cyan lightning bolt */}
          <polygon
            points="62.5,18 53,35.5 59.5,35.5 54.5,52 67.5,32 60.8,32"
            fill={unlocked ? `url(#${uid}-bolt)` : "#3a4054"}
            stroke={strokeMain}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          {unlocked && (
            <polygon points="61.5,22 55.8,34 60.2,34 57.5,45 64.5,33.5 60.2,33.5" fill="#f5d0fe" opacity="0.55" />
          )}
        </>
      );
      break;

    case "streak_7":
      overlay = (
        <>
          {normalEyes}
          {/* Officer patrol cap */}
          <path
            d="M21.5 29.5 L25.5 16.5 C32 14, 48 14, 54.5 16.5 L58.5 29.5 Z"
            fill={unlocked ? `url(#${uid}-navy)` : "#2c3242"}
            stroke={strokeMain}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Gold hatband */}
          <rect x="23" y="26.2" width="34" height="3" fill={unlocked ? "#fbbf24" : "#4f576d"} />
          {/* Glossy visor */}
          <path
            d="M19 29.5 Q40 34 61 29.5 Q59 27 40 28.2 Q21 27 19 29.5 Z"
            fill={unlocked ? "#0f172a" : "#181b24"}
            stroke={strokeMain}
            strokeWidth="1.4"
          />
          {/* Gold officer star emblem */}
          <polygon
            points="40,17.2 41.3,20.2 44.5,20.5 42,22.5 42.8,25.6 40,24 37.2,25.6 38,22.5 35.5,20.5 38.7,20.2"
            fill={unlocked ? "#fde047" : "#5f6880"}
            stroke={unlocked ? "#78350f" : "#181b24"}
            strokeWidth="0.7"
          />
        </>
      );
      break;

    case "swole_doge":
      backdropFx = unlocked ? (
        <g opacity="0.35">
          {/* Golden power aura rays */}
          <line x1="40" y1="9" x2="40" y2="17" stroke="#fde047" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="20" y1="15" x2="25" y2="21" stroke="#fbbf24" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="60" y1="15" x2="55" y2="21" stroke="#fbbf24" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      ) : null;
      overlay = (
        <>
          {/* Fierce determined eyebrows */}
          <line x1="26.5" y1="35.5" x2="35" y2="38.2" stroke={unlocked ? ink : "#5e677f"} strokeWidth="2.4" strokeLinecap="round" />
          <line x1="53.5" y1="35.5" x2="45" y2="38.2" stroke={unlocked ? ink : "#5e677f"} strokeWidth="2.4" strokeLinecap="round" />
          {normalEyes}
          {/* Sculpted flexed muscular arms */}
          <path
            d="M17.5 55 C8.5 54, 8 41.5, 14.5 38.5 C16.8 37.5, 19.2 39.2, 18.6 41.8"
            fill="none"
            stroke={strokeMain}
            strokeWidth="8.2"
            strokeLinecap="round"
          />
          <path
            d="M17.5 55 C8.5 54, 8 41.5, 14.5 38.5 C16.8 37.5, 19.2 39.2, 18.6 41.8"
            fill="none"
            stroke={furFill}
            strokeWidth="5.2"
            strokeLinecap="round"
          />
          <path
            d="M62.5 55 C71.5 54, 72 41.5, 65.5 38.5 C63.2 37.5, 60.8 39.2, 61.4 41.8"
            fill="none"
            stroke={strokeMain}
            strokeWidth="8.2"
            strokeLinecap="round"
          />
          <path
            d="M62.5 55 C71.5 54, 72 41.5, 65.5 38.5 C63.2 37.5, 60.8 39.2, 61.4 41.8"
            fill="none"
            stroke={furFill}
            strokeWidth="5.2"
            strokeLinecap="round"
          />
        </>
      );
      break;

    case "veteran_1000":
      backdropFx = unlocked ? (
        <g opacity="0.75">
          <path d="M17 20 L18.2 22.8 L21 24 L18.2 25.2 L17 28 L15.8 25.2 L13 24 L15.8 22.8 Z" fill="#fef08a" />
          <path d="M63 19 L64 21.3 L66.3 22.3 L64 23.3 L63 25.6 L62 23.3 L59.7 22.3 L62 21.3 Z" fill="#fde047" />
        </g>
      ) : null;
      overlay = (
        <>
          {normalEyes}
          {/* Ornate royal gold crown with velvet & jewels */}
          <path
            d="M23 28 L25 14.5 L33 21.5 L40 10.5 L47 21.5 L55 14.5 L57 28 Z"
            fill={unlocked ? `url(#${uid}-gold)` : "#353b4d"}
            stroke={strokeMain}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          {/* Crown base band */}
          <rect
            x="23"
            y="25.2"
            width="34"
            height="4"
            rx="1.5"
            fill={unlocked ? "#d97706" : "#262b38"}
            stroke={strokeMain}
            strokeWidth="1.3"
          />
          {/* Jewels */}
          <circle cx="40" cy="21.5" r="2.6" fill={unlocked ? "#f43f5e" : "#5a637a"} stroke={strokeMain} strokeWidth="0.9" />
          <circle cx="31" cy="27.2" r="1.4" fill={unlocked ? "#38bdf8" : "#5a637a"} />
          <circle cx="49" cy="27.2" r="1.4" fill={unlocked ? "#38bdf8" : "#5a637a"} />
          <circle cx="40" cy="10.2" r="1.9" fill={unlocked ? "#fef08a" : "#5a637a"} stroke={strokeMain} strokeWidth="0.8" />
        </>
      );
      break;
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      style={{
        flexShrink: 0,
        filter: unlocked
          ? `drop-shadow(0 3px 6px rgba(0, 0, 0, 0.45))`
          : "drop-shadow(0 2px 4px rgba(0, 0, 0, 0.35))",
      }}
      aria-label={id}
    >
      <defs>
        {/* Metallic outer rim gradient */}
        <linearGradient id={`${uid}-rim`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={pal.rim1} />
          <stop offset="38%" stopColor={pal.rim2} />
          <stop offset="72%" stopColor={pal.rim3} />
          <stop offset="100%" stopColor={pal.rim4} />
        </linearGradient>

        {/* Enamel interior radial backdrop */}
        <radialGradient id={`${uid}-bg`} cx="50%" cy="38%" r="62%">
          <stop offset="0%" stopColor={pal.bgInner} />
          <stop offset="100%" stopColor={pal.bgOuter} />
        </radialGradient>

        {/* Shiba fur gradient */}
        <linearGradient id={`${uid}-fur`} x1="25%" y1="10%" x2="75%" y2="95%">
          {unlocked ? (
            <>
              <stop offset="0%" stopColor="#f5c578" />
              <stop offset="52%" stopColor="#e8a74c" />
              <stop offset="100%" stopColor="#c77e2a" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#343a4c" />
              <stop offset="55%" stopColor="#262b38" />
              <stop offset="100%" stopColor="#1b1f2b" />
            </>
          )}
        </linearGradient>

        {/* Cream cheeks/snout gradient */}
        <radialGradient id={`${uid}-cream`} cx="50%" cy="35%" r="65%">
          {unlocked ? (
            <>
              <stop offset="0%" stopColor="#fff7e8" />
              <stop offset="75%" stopColor="#f6e0ba" />
              <stop offset="100%" stopColor="#e6c491" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#3c4357" />
              <stop offset="100%" stopColor="#262b39" />
            </>
          )}
        </radialGradient>

        {/* Reusable rich prop gradients */}
        <linearGradient id={`${uid}-gold`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="45%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
        <linearGradient id={`${uid}-accent`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#15803d" />
        </linearGradient>
        <linearGradient id={`${uid}-rose`} x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#fb7185" />
          <stop offset="100%" stopColor="#be123c" />
        </linearGradient>
        <linearGradient id={`${uid}-wood`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#f1be78" />
          <stop offset="55%" stopColor="#d48c40" />
          <stop offset="100%" stopColor="#9a591e" />
        </linearGradient>
        <linearGradient id={`${uid}-lens`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#090d16" />
        </linearGradient>
        <linearGradient id={`${uid}-flame`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="45%" stopColor="#f97316" />
          <stop offset="100%" stopColor="#dc2626" />
        </linearGradient>
        <linearGradient id={`${uid}-bolt`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#e879f9" />
          <stop offset="50%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id={`${uid}-navy`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="55%" stopColor="#1d4ed8" />
          <stop offset="100%" stopColor="#1e3a8a" />
        </linearGradient>

        {/* Top glossy enamel specular highlight */}
        <linearGradient id={`${uid}-gloss`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity={unlocked ? "0.28" : "0.11"} />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>

        <clipPath id={`${uid}-inner-clip`}>
          <circle cx="40" cy="40" r="32.8" />
        </clipPath>
      </defs>

      {/* Outer Metallic Medallion Rim */}
      <circle cx="40" cy="40" r="37.5" fill={`url(#${uid}-rim)`} stroke="#0b0c10" strokeWidth="1.5" />
      {/* Inner dark bevel groove */}
      <circle cx="40" cy="40" r="33.8" fill="#0d0f15" />
      {/* Enamel medallion interior */}
      <circle cx="40" cy="40" r="32.8" fill={`url(#${uid}-bg)`} />
      {/* Subtle decorative filigree ring */}
      <circle
        cx="40"
        cy="40"
        r="30.2"
        fill="none"
        stroke={pal.ringDash}
        strokeWidth="0.9"
        strokeDasharray="2.2 2.8"
      />

      {/* Clipped interior scene (enamel backdrop + Shiba + props) */}
      <g clipPath={`url(#${uid}-inner-clip)`}>
        {backdropFx}

        {/* Shiba Inu Base Portrait */}
        <g>
          {/* Subtle neck/shoulders grounded at bottom */}
          <path
            d="M21 74 C22 61, 29 56, 40 56 C51 56, 58 61, 59 74 Z"
            fill={furFill}
            stroke={strokeMain}
            strokeWidth="1.8"
          />
          <path
            d="M31 74 C31 64, 34 60, 40 60 C46 60, 49 64, 49 74 Z"
            fill={creamFill}
          />

          {/* Left & right Shiba ears */}
          <path
            d="M20.5 36.5 L16 17.5 L33 27 Z"
            fill={furFill}
            stroke={strokeMain}
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path d="M22.2 32.5 L19.2 21.5 L29.5 27.5 Z" fill={earInnerFill} />

          <path
            d="M59.5 36.5 L64 17.5 L47 27 Z"
            fill={furFill}
            stroke={strokeMain}
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path d="M57.8 32.5 L60.8 21.5 L50.5 27.5 Z" fill={earInnerFill} />

          {/* Main Shiba Head */}
          <ellipse
            cx="40"
            cy="44"
            rx="21.5"
            ry="19"
            fill={furFill}
            stroke={strokeMain}
            strokeWidth="1.9"
          />

          {/* Cream cheek mask & snout */}
          <path
            d="M21.2 47 C21.2 39.5, 30.2 41, 40 41 C49.8 41, 58.8 39.5, 58.8 47 C58.8 57.5, 50.2 62.5, 40 62.5 C29.8 62.5, 21.2 57.5, 21.2 47 Z"
            fill={creamFill}
          />

          {/* Warm cheek blushes */}
          {unlocked && (
            <>
              <ellipse cx="27.2" cy="48.5" rx="3.4" ry="1.9" fill="#f43f5e" opacity="0.22" />
              <ellipse cx="52.8" cy="48.5" rx="3.4" ry="1.9" fill="#f43f5e" opacity="0.22" />
            </>
          )}

          {/* Sculpted glossy nose */}
          <ellipse cx="40" cy="47.8" rx="4" ry="2.8" fill={unlocked ? ink : "#4b5368"} />
          {unlocked && <ellipse cx="38.8" cy="46.9" rx="1.2" ry="0.6" fill="#ffffff" opacity="0.55" />}

          {/* Cute Shiba smile */}
          <path
            d="M35.5 52.5 Q37.8 55 40 52.2 Q42.2 55 44.5 52.5"
            fill="none"
            stroke={unlocked ? ink : "#4f576d"}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Subtle whisker dots */}
          <circle cx="31.5" cy="51.2" r="0.65" fill={unlocked ? ink : "#4f576d"} opacity="0.5" />
          <circle cx="48.5" cy="51.2" r="0.65" fill={unlocked ? ink : "#4f576d"} opacity="0.5" />
        </g>

        {/* Trophy-specific eyes & high-craft props */}
        {overlay}

        {/* Glossy top dome specular highlight */}
        <path
          d="M12 24 C20 11, 60 11, 68 24 C59 30, 21 30, 12 24 Z"
          fill={`url(#${uid}-gloss)`}
          pointerEvents="none"
        />
      </g>

      {/* Crisp inner metallic rim highlight */}
      <circle
        cx="40"
        cy="40"
        r="34.5"
        fill="none"
        stroke="#ffffff"
        strokeOpacity={unlocked ? "0.18" : "0.08"}
        strokeWidth="0.8"
      />
    </svg>
  );
};
