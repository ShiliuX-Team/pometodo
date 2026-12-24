import type { SketchPalette } from "../contracts/settings";

/** 纯线稿独立五色；橙、绿用中等明度兼顾深浅桌面，不叠加轮廓或阴影。 */
export const sketchPalettes: readonly { id: SketchPalette; label: string; color: string; ink: string }[] = [
  { id: "black", label: "黑", color: "#242424", ink: "#ffffff" },
  { id: "white", label: "白", color: "#ffffff", ink: "#242424" },
  { id: "blue", label: "小沫蓝", color: "#5578e4", ink: "#ffffff" },
  { id: "orange", label: "橙", color: "#c17b31", ink: "#ffffff" },
  { id: "green", label: "绿", color: "#368e6b", ink: "#ffffff" },
];

export function sketchPaletteFor(value: unknown) {
  return sketchPalettes.find(palette => palette.id === value) ?? sketchPalettes[2];
}
