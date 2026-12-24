import { describe, expect, it } from "vitest";
import { appearancePalettes, paletteFor } from "./appearancePalette";

function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const c = hex.slice(1).match(/../g)!.map(v => parseInt(v, 16) / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return c[0] * .2126 + c[1] * .7152 + c[2] * .0722;
  };
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

describe("预设配色的阅读边界", () => {
  it("缺省和未知标识保持原观感，不把任意颜色写入样式", () => {
    expect(paletteFor(undefined).id).toBe("default");
    expect(paletteFor("#ff0000").id).toBe("default");
    expect(paletteFor("default").panel).toBeUndefined();
    expect(paletteFor("default").ball).toBeUndefined();
    expect(paletteFor("default").theme).toBeUndefined();
  });
  it("每款新预设的浅深外框及球上数字都有足够对比度", () => {
    expect(appearancePalettes).toHaveLength(5);
    for (const palette of appearancePalettes.slice(1)) {
      expect(contrast(palette.panel!.light, "#52565b")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.panel!.dark, "#babec3")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.ball!.start, palette.ball!.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(palette.ball!.end, palette.ball!.ink)).toBeGreaterThanOrEqual(4.5);
      const fadedInk = "#" + palette.ball!.end.slice(1).match(/../g)!
        .map((v, i) => Math.round(parseInt(palette.ball!.ink.slice(1 + i * 2, 3 + i * 2), 16) * .9 + parseInt(v, 16) * .1).toString(16).padStart(2, "0")).join("");
      expect(contrast(palette.ball!.end, fadedInk)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("新增浮球色是浅色配深色前景，并提供米白", () => {
    expect(paletteFor("apricot").ball?.label).toBe("米白");
    for (const palette of appearancePalettes.slice(1)) {
      expect(contrast(palette.ball!.body, "#ffffff")).toBeLessThan(1.8);
      expect(contrast(palette.ball!.body, palette.ball!.ink)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("主题强调色在浅深模式均支持按钮和选中态阅读", () => {
    for (const palette of appearancePalettes.slice(1)) {
      for (const mode of ["light", "dark"] as const) {
        const theme = palette.theme![mode];
        expect(contrast(theme.accent, theme.contrast)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.hover, theme.contrast)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.accent, theme.soft)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
