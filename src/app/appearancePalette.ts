import type { CSSProperties } from "react";
import type { AppearancePalette } from "../contracts/settings";

interface ThemeColors { accent: string; hover: string; soft: string; contrast: string }
interface Palette {
  id: AppearancePalette;
  label: string;
  swatch: string;
  panel?: { light: string; dark: string };
  theme?: { light: ThemeColors; dark: ThemeColors };
  ball?: { start: string; end: string; body: string; ink: string; label?: string };
}

/** 局部装饰配色；默认不覆写既有样式及小沫状态色，业务语义色不参与换色。 */
export const appearancePalettes: readonly Palette[] = [
  { id: "default", label: "默认", swatch: "#e4e4e4" },
  { id: "blue", label: "雾蓝", swatch: "#c0d3e8", panel: { light: "#eaf1fa", dark: "#252d38" },
    theme: { light: { accent: "#426b9b", hover: "#385c85", soft: "#eef3f9", contrast: "#ffffff" },
      dark: { accent: "#a6bfdf", hover: "#b8cce6", soft: "#283544", contrast: "#1f242a" } },
    ball: { start: "#e4edf7", end: "#c6d7eb", body: "#dce6f2", ink: "#30343b" } },
  { id: "apricot", label: "暖杏", swatch: "#e6c9a9", panel: { light: "#f7eee3", dark: "#352e27" },
    theme: { light: { accent: "#906039", hover: "#7b512f", soft: "#f7efe7", contrast: "#ffffff" },
      dark: { accent: "#d7ac85", hover: "#e2bc99", soft: "#3b3028", contrast: "#1f242a" } },
    ball: { start: "#f5f2eb", end: "#dedbd4", body: "#efede6", ink: "#252525", label: "米白" } },
  { id: "pink", label: "淡粉", swatch: "#e3becf", panel: { light: "#f8eaf0", dark: "#352a30" },
    theme: { light: { accent: "#a05275", hover: "#894663", soft: "#f8edf2", contrast: "#ffffff" },
      dark: { accent: "#d5a4b9", hover: "#e1b7c8", soft: "#3c2d35", contrast: "#1f242a" } },
    ball: { start: "#f5e6ec", end: "#e5cbd6", body: "#eedce3", ink: "#393039" } },
  { id: "sage", label: "鼠尾草绿", swatch: "#bfd2bf", panel: { light: "#eaf1e9", dark: "#29312b" },
    theme: { light: { accent: "#4f725d", hover: "#425f4e", soft: "#edf3ed", contrast: "#ffffff" },
      dark: { accent: "#a5c1ab", hover: "#b9cfbe", soft: "#2c3830", contrast: "#1f242a" } },
    ball: { start: "#e9efe4", end: "#ccd8c8", body: "#dbe4d7", ink: "#303a32" } },
];

export function paletteFor(value: unknown): Palette {
  return appearancePalettes.find(palette => palette.id === value) ?? appearancePalettes[0];
}

export function applyPanelPalette(root: HTMLElement, value: unknown): void {
  const palette = paletteFor(value);
  root.dataset.panelPalette = palette.id;
  for (const mode of ["light", "dark"] as const) {
    const name = `--frame-bg-${mode}`;
    if (palette.panel) root.style.setProperty(name, palette.panel[mode]);
    else root.style.removeProperty(name);
    for (const token of ["accent", "hover", "soft", "contrast"] as const) {
      const variable = `--theme-${token}-${mode}`;
      if (palette.theme) root.style.setProperty(variable, palette.theme[mode][token]);
      else root.style.removeProperty(variable);
    }
  }
}

export function ballPaletteStyle(value: unknown): CSSProperties {
  const ball = paletteFor(value).ball;
  return ball ? { "--classic-ball-start": ball.start, "--classic-ball-end": ball.end, "--ball-ink": ball.ink } as CSSProperties : {};
}
