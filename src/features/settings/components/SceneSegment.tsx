import { useEffect, useRef, useState, type ReactNode } from "react";

/** 分段控件：选中指示器在选项之间平滑滑动。 */
export default function SceneSegment({ label, choices, value, disabled, onChange }: {
  label: string;
  choices: readonly string[];
  value: string;
  disabled?: boolean;
  onChange(value: string): void;
}): ReactNode {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  const index = choices.indexOf(value);
  useEffect(() => {
    const el = refs.current[index];
    if (el) setThumb({ left: el.offsetLeft, width: el.offsetWidth });
  }, [index, choices]);
  return (
    <div className="settings-segment sliding-segment" role="group" aria-label={label}>
      {thumb && <span className="sliding-segment-thumb" style={{ left: thumb.left, width: thumb.width }} aria-hidden="true" />}
      {choices.map((choice, i) => (
        <button
          key={choice}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          aria-pressed={value === choice}
          disabled={disabled}
          onClick={() => onChange(choice)}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}
