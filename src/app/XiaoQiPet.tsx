import { useEffect, useRef } from "react";

type Props = {
  stateId: string; label: string; mirrored?: boolean | null; facing?: "left" | "right";
  nudge?: number; keepAwake?: boolean; color?: string; eyeColor?: string;
  outlineColor?: string; sketch?: boolean;
};
const asleep = new Set(["01", "06", "09", "26", "27"]);

// Independent temporary community artwork: a tiny square reminder lamp.
export function XiaoQiPet({ stateId, label, mirrored, facing, nudge, color = "#6282a6",
  eyeColor = "#fff", outlineColor = "#394554", sketch = false }: Props) {
  const mark = useRef<SVGGElement>(null);
  const previousNudge = useRef(nudge);
  useEffect(() => {
    const changed = nudge && nudge !== previousNudge.current;
    previousNudge.current = nudge;
    if (!changed || !mark.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const movement = mark.current.animate([
      { transform: "translateY(0)" }, { transform: "translateY(-12%)" },
      { transform: "translateY(0)" },
    ], { duration: 210, easing: "ease-out" });
    return () => movement.cancel();
  }, [nudge]);
  const off = asleep.has(stateId);
  const left = mirrored ?? (facing === "left");
  return <span className="pome-xiaoqi" data-state={stateId} aria-hidden="true">
    <svg viewBox="0 0 32 32" aria-label={label} focusable="false">
      <g ref={mark}>
        <rect x="5" y="6" width="22" height="20" rx="4" fill={sketch ? "none" : color}
          stroke={sketch ? outlineColor : "none"} strokeWidth="2" />
        <rect x={left ? "9" : "17"} y={off ? "16" : "12"} width="6" height={off ? "2" : "8"}
          rx="1" fill={sketch ? outlineColor : eyeColor} />
        <path d="M12 29h8" stroke={sketch ? outlineColor : color} strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  </span>;
}
