"use client";

import { badgeText, homeMessages } from "@/lib/home-messages";
import type { LearnerGarden } from "@/lib/home-types";
import type { Locale } from "@/lib/messages";
import type { BadgeCode } from "@/lib/reward-rules";

const badgeArt: Record<BadgeCode, { emoji: string; tone: string }> = {
  SHARP_EYES: { emoji: "🎯", tone: "tint-sun" },
  FIRST_PAPER: { emoji: "🌱", tone: "tint-leaf" },
  FIVE_DAYS: { emoji: "🔥", tone: "tint-berry" },
  NEVER_GIVE_UP: { emoji: "🦋", tone: "tint-sky" },
  WORD_MASTER: { emoji: "📚", tone: "tint-plum" },
  CALM: { emoji: "⏱️", tone: "tint-sun" },
  CLIMBER: { emoji: "🏔️", tone: "tint-sky" },
  RAINBOW: { emoji: "🌈", tone: "tint-leaf" },
};

/** The scene draws up to these many; the totals are always shown in full. */
const maxFlowers = 18;
const maxButterflies = 6;
const flowerColors = ["#D4436A", "#FFC23D", "#7357D1", "#3A8AD6", "#fff"];
const butterflySpots = [[560, 150], [330, 120], [700, 180], [450, 90], [800, 140], [380, 190]];

function GardenScene({ flowers, butterflies }: { flowers: number; butterflies: number }) {
  const drawn = Math.min(flowers, maxFlowers);
  // A dashed circle marks where the next flower will grow.
  const spots = Math.min(flowers + 1, maxFlowers);
  // Centre the row so that a few flowers stay in view when narrow screens crop the sides.
  const left = 500 - (spots - 1) * 22 - 8;
  return (
    <svg viewBox="0 0 1000 340" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <circle cx="880" cy="70" r="36" fill="#FFC23D" />
      <g fill="#fff" opacity=".9">
        <ellipse cx="200" cy="70" rx="50" ry="16" />
        <ellipse cx="236" cy="60" rx="30" ry="16" />
        <ellipse cx="620" cy="100" rx="44" ry="14" />
      </g>
      {Array.from({ length: drawn }, (_, i) => {
        const x = left + i * 44 + (i % 3) * 8;
        const y = 250 + (i % 4) * 16;
        const top = y - (40 + ((i * 7) % 30)) + 60;
        const color = flowerColors[i % flowerColors.length];
        return (
          <g key={i}>
            <path d={`M${x} ${y + 60}V${top}`} stroke="#2E7D4F" strokeWidth="3" />
            <path d={`M${x} ${y + 40}c10-8 18-4 18 2-8 4-14 2-18-2z`} fill="#3D9A5F" />
            {[0, 72, 144, 216, 288].map((angle) => (
              <circle key={angle} cx={Math.round(x + 9 * Math.cos((angle * Math.PI) / 180))}
                cy={Math.round(top + 9 * Math.sin((angle * Math.PI) / 180))} r="7" fill={color}
                stroke={color === "#fff" ? "#ddd" : "none"} />
            ))}
            <circle cx={x} cy={top} r="5" fill="#FFE08A" />
          </g>
        );
      })}
      {drawn < maxFlowers && (
        <g opacity=".35">
          <circle cx={left + drawn * 44 + 8} cy="290" r="18" fill="none" stroke="#136A43" strokeWidth="3" strokeDasharray="4 5" />
          <text x={left + drawn * 44 - 4} y="296" fontSize="18" fill="#136A43">+</text>
        </g>
      )}
      {butterflySpots.slice(0, Math.min(butterflies, maxButterflies)).map(([x, y], i) => (
        <path key={x} fill={i % 2 ? "#D4436A" : "#7357D1"}
          d={`M${x} ${y}c-10-14-24-6-16 6l16 4zM${x} ${y}c10-14 24-6 16 6l-16 4z`} />
      ))}
    </svg>
  );
}

export function ChildGarden({ garden, name, locale }: { garden: LearnerGarden; name: string; locale: Locale }) {
  const hm = homeMessages[locale];
  const earned = garden.badges.filter((badge) => badge.earnedAt !== null).length;

  return (
    <>
      <div className="home-top">
        <div>
          <h1>{hm.gardenTitle(name)}</h1>
          <p>{hm.gardenIntro}</p>
        </div>
      </div>

      <div className="garden-scene">
        <GardenScene flowers={garden.flowers} butterflies={garden.butterflies} />
        <div className="garden-stat">
          <span>{hm.totalStars}</span>
          <strong>{garden.stars} ★</strong>
          <span>{hm.gardenTotals(garden.flowers, garden.butterflies)}</span>
        </div>
      </div>

      <section aria-labelledby="garden-badges-title">
        <div className="home-section-head garden-badges-head">
          <h2 id="garden-badges-title">{hm.badgesTitle}</h2>
          <span>{earned} / {garden.badges.length}</span>
        </div>
        <ul className="garden-badges">
          {garden.badges.map((badge) => {
            const locked = badge.earnedAt === null;
            const text = badgeText[locale][badge.code];
            return (
              <li key={badge.code} className={locked ? "locked" : undefined}>
                <span className={`garden-medal ${badgeArt[badge.code].tone}`} aria-hidden="true">
                  {badgeArt[badge.code].emoji}
                </span>
                <strong>{text.name}</strong>
                <span>{text.description}</span>
                <span className="sr-only">{locked ? hm.badgeLocked : hm.badgeEarned}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
