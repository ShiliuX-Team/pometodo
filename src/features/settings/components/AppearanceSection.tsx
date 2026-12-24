import type { CSSProperties, ReactNode } from "react";
import type { AppearancePalette, SettingsTheme } from "../../../contracts/settings";
import PaletteChoices from "./PaletteChoices";
import SettingsRow from "./SettingsRow";
import SceneSegment from "./SceneSegment";
import ToggleSwitch from "./ToggleSwitch";
import { settingsTexts } from "../settingsTexts";
import { TimePart } from "../../todo/next/TimePart";

export const themeOptions = [
  { value: "system", label: settingsTexts.themeSystem },
  { value: "light", label: settingsTexts.themeLight },
  { value: "dark", label: settingsTexts.themeDark },
] as const;

export interface AppearanceScaleControl {
  percent: number;
  busy?: boolean;
  onChange(percent: number): void;
}

interface AppearanceSectionProps {
  /** 用户选的主题偏好；"system" 时实际深浅色由系统决定。 */
  themePreference: SettingsTheme;
  panelPalette?: AppearancePalette;
  onPanelPaletteChange?(value: AppearancePalette): void;
  appearanceScale?: AppearanceScaleControl;
  /** 面板底色不透明度 50–100。 */
  panelOpacity: number;
  pinnedToDesktop: boolean;
  busy: boolean;
  onThemeChange(value: SettingsTheme): void;
  /** 拖动中只更新显示值，松手或失焦才落盘。 */
  onOpacityDraft(value: number): void;
  onOpacityCommit(): void;
  onPinnedToDesktop(value: boolean): void;
}

/** 外观设置：主题、面板透明度、贴在桌面。独立置顶由顶栏控制。 */
export default function AppearanceSection({
  themePreference, panelPalette, onPanelPaletteChange, appearanceScale, panelOpacity, pinnedToDesktop, busy,
  onThemeChange, onOpacityDraft, onOpacityCommit, onPinnedToDesktop,
}: AppearanceSectionProps): ReactNode {
  const scaleBusy = busy || appearanceScale?.busy === true;
  return (
    <>
      <SettingsRow
        title={settingsTexts.themeTitle}
        hint="跟随系统会随 Windows 的深浅色自动切换"
        control={
          <SceneSegment
            label={settingsTexts.themeTitle}
            choices={themeOptions.map((option) => option.label)}
            value={themeOptions.find((option) => option.value === themePreference)?.label ?? themeOptions[0].label}
            disabled={busy}
            onChange={(label) => {
              const picked = themeOptions.find((option) => option.label === label);
              if (picked) onThemeChange(picked.value);
            }}
          />
        }
      />
      <SettingsRow
        title="主题配色"
        control={<PaletteChoices label="主题配色" value={panelPalette} busy={busy} onChange={onPanelPaletteChange} />}
      />
      {appearanceScale && <SettingsRow
        title="界面大小"
        hint="两种形态一起等比例缩放"
        control={
          <div className="appearance-scale-control">
            <TimePart
              value={`${appearanceScale.percent}%`}
              options={["50%", "60%", "70%", "80%", "90%", "100%"]}
              ariaLabel="界面大小"
              disabled={scaleBusy}
              onChange={(next) => appearanceScale.onChange(Number.parseInt(next, 10))}
            />
            <button
              type="button"
              className="settings-line-action"
              disabled={scaleBusy || appearanceScale.percent === 100}
              onClick={() => appearanceScale.onChange(100)}
            >恢复100%</button>
          </div>
        }
      />}
      <SettingsRow
        title="面板透明度"
        hint="整块面板一起变淡，透出后面的桌面（弹层菜单不受影响）"
        control={
          <div className="appearance-opacity-control">
            <input
              className="appearance-opacity-slider"
              type="range"
              min={50}
              max={100}
              step={1}
              value={panelOpacity}
              aria-label="面板透明度"
              style={{ "--fill": (panelOpacity - 50) * 2 } as CSSProperties}
              onChange={(event) => onOpacityDraft(Number(event.target.value))}
              onPointerUp={onOpacityCommit}
              onKeyUp={onOpacityCommit}
              onBlur={onOpacityCommit}
            />
            <span className="appearance-opacity-value">{panelOpacity}%</span>
          </div>
        }
      />
      <SettingsRow
        title="贴在桌面"
        hint="像狗皮膏药一样贴在屏幕最前：点不着、别的窗口盖不住，Win+D 也拿他没办法。按住 Ctrl可以操作，或从浮球／托盘菜单取消。"
        control={
          <ToggleSwitch
            checked={pinnedToDesktop}
            disabled={busy}
            label="贴在桌面"
            onToggle={onPinnedToDesktop}
          />
        }
      />
      {/* 透明度与「贴在桌面」的实时示意：底色按当前不透明度着色，贴桌面时描一圈品牌蓝。 */}
      <div className="appearance-preview" aria-hidden="true">
        <div className="appearance-preview-stage">
          <div
            className={`appearance-preview-card${pinnedToDesktop ? " is-pinned" : ""}`}
            style={{ "--panel-opacity": panelOpacity / 100 } as CSSProperties}
          >
            <strong>给张姐回报价</strong>
            <span>今天下班前 · 加急</span>
          </div>
        </div>
      </div>
    </>
  );
}
