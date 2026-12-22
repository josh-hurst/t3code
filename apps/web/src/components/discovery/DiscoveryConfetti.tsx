import { useState } from "react";

import { cn } from "../../lib/utils";

const COLORS = ["bg-amber-400", "bg-orange-500", "bg-fuchsia-500", "bg-sky-400", "bg-emerald-400"];
/** Spread like a throw of dice, but the same one each time. */
const scatter = (index: number, salt: number) => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453;
  return value - Math.floor(value);
};
const PIECES = Array.from({ length: 56 }, (_, index) => ({
  color: COLORS[index % COLORS.length],
  round: index % 3 === 0,
  style: {
    left: `${4 + scatter(index, 1) * 92}%`,
    animationDelay: `${scatter(index, 2) * 260}ms`,
    "--confetti-x": `${(scatter(index, 3) - 0.5) * 220}px`,
    "--confetti-y": `${220 + scatter(index, 4) * 320}px`,
    "--confetti-turn": `${(scatter(index, 5) - 0.5) * 1_400}deg`,
  },
}));

/** Thrown once over what it lies on and then gone. Mount it anew for the next big moment. */
export function DiscoveryConfetti({
  contained = false,
}: {
  /** Stays inside the card it is thrown in, where reaching out would change what scrolls. */
  readonly contained?: boolean;
}) {
  const [left, setLeft] = useState(PIECES.length);
  if (left === 0) return null;
  return (
    <div
      aria-hidden="true"
      onAnimationEnd={() => setLeft((count) => count - 1)}
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-20 hidden overflow-hidden motion-safe:block",
        contained ? "h-full rounded-xl" : "h-[36rem]",
      )}
    >
      {PIECES.map(({ color, round, style }) => (
        <span
          key={style.left}
          style={style}
          className={cn(
            "absolute top-0 block animate-confetti",
            color,
            round ? "size-2 rounded-full" : "h-3 w-1.5 rounded-xs",
          )}
        />
      ))}
    </div>
  );
}
