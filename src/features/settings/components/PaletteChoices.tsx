import type { CSSProperties } from "react";
import type { AppearancePalette } from "../../../contracts/settings";
import { appearancePalettes, paletteFor } from "../../../app/appearancePalette";

export default function PaletteChoices({ label, value, busy, floating = false, onChange }: {
  label: string;
  value?: AppearancePalette;
  busy: boolean;
  floating?: boolean;
  onChange?(value: AppearancePalette): void;
}) {
  const selected = paletteFor(value).id;
  return <ColorChoices label={label} value={selected} busy={busy} onChange={onChange}
    options={appearancePalettes.map(palette => ({
      id: palette.id,
      label: floating ? palette.ball?.label ?? palette.label : palette.label,
      title: palette.id === "default" ? "默认（恢复原色）" : undefined,
      color: floating ? palette.ball?.body ?? "#5578e4" : palette.swatch,
      ink: floating ? palette.ball?.ink ?? "#fff" : "#242424",
    }))} />;
}

/** 面板、实心球与线框共用一套色块交互；仅数据与保存字段独立。 */
export function ColorChoices<T extends string>({ label, value, busy, options, onChange }: {
  label: string;
  value: T;
  busy: boolean;
  options: readonly { id: T; label: string; color: string; ink: string; title?: string }[];
  onChange?(value: T): void;
}) {
  return <div className="palette-choices" role="group" aria-label={label}>
    {options.map(palette => <button
      key={palette.id}
      type="button"
      aria-label={palette.label}
      aria-pressed={value === palette.id}
      title={palette.title ?? palette.label}
      disabled={busy}
      style={{ "--palette-swatch": palette.color, "--palette-ink": palette.ink } as CSSProperties}
      onClick={() => { if (value !== palette.id) onChange?.(palette.id); }}
    ><span aria-hidden="true">{value === palette.id ? "✓" : ""}</span></button>)}
  </div>;
}
