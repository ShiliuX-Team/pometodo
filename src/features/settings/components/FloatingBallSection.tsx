import type { ReactElement } from "react";
import { XiaoQiPet } from "../../../app/XiaoQiPet";
import "../../../app/classicFloatingBall.css";
import type { AppearancePalette, FloatingBallOpenOn, FloatingBallSkin, SketchPalette } from "../../../contracts/settings";
import { ballPaletteStyle, paletteFor } from "../../../app/appearancePalette";
import { sketchPalettes, sketchPaletteFor } from "../../../app/sketchPalette";
import PaletteChoices, { ColorChoices } from "./PaletteChoices";
import SettingsRow from "./SettingsRow";
import ToggleSwitch from "./ToggleSwitch";
import { TimePart } from "../../todo/next/TimePart";
import { modelStatusHint } from "../../todo/searchGuess";
import type { ModelPreparePhase } from "../../todo/searchGuess";

export interface FloatingBallSectionProps {
  enabled: boolean;
  skin: FloatingBallSkin;
  palette?: AppearancePalette;
  onPaletteChange?(value: AppearancePalette): void;
  sketch?: boolean;
  onSketchChange?(value: boolean): void;
  sketchPalette?: SketchPalette;
  onSketchPaletteChange?(value: SketchPalette): void;
  /** 贴边隐藏：拖到屏幕左右缘时缩成探头。 */
  edgeHide: boolean;
  /** 屏内与贴边共用的悬停展开偏好。 */
  openOn: FloatingBallOpenOn;
  /** 小沫会不会主动开口（头顶那句气泡与主动建议）。 */
  talk: boolean;
  /** 拖图成待办：小沫独有。关掉、或选经典，球都不接收拖放。 */
  drop: boolean;
  /** 双击浮球开合面板（主窗口）：开着收回托盘、没开就打开。两档球都有，与单击展开列表互不影响。 */
  doubleClick: boolean;
  taskLimit?: number;
  onTaskLimitChange?(value: number): void;
  /** 接管搜索框：小沫独有，存本机。经典浮球下这一栏整个不出现，功能也不生效。 */
  searchGuess: boolean;
  /** 原生明确提供语义能力才展示入口；缺省关闭，不修改已有偏好。 */
  semanticSearchAvailable?: boolean;
  /**
   * 本机语义模型的准备状态（首启后台下载）。给这一行的说明换成当前状态；
   * 没给（宿主还没读到／浏览器预览）就沿用原来那句能力说明。
   */
  searchGuessModelPhase?: ModelPreparePhase;
  busy: boolean;
  onEnabledChange(enabled: boolean): void;
  onSkinChange(skin: FloatingBallSkin): void;
  onEdgeHideChange(edgeHide: boolean): void;
  onOpenOnChange(openOn: FloatingBallOpenOn): void;
  onTalkChange(talk: boolean): void;
  onDropChange(drop: boolean): void;
  onDoubleClickChange(doubleClick: boolean): void;
  onSearchGuessChange(searchGuess: boolean): void;
  onResetPosition(): void;
}

/**
 * 两档的差别今天真的各自成立：经典球身上写着待办条数、没有表情、不冒任何气泡、也不接收拖放；
 * 小沫才有表情、说话、主动建议与拖图成待办。
 * 付费与权益相关的字一个都不写——那道闸还没接到权益上。
 */
const skinOptions: readonly { value: FloatingBallSkin; label: string; hint: string }[] = [
  { value: "classic", label: "经典", hint: "显示待办条数" },
  { value: "xiaomo", label: "小沫", hint: "有表情会说话" },
];

export default function FloatingBallSection({
  enabled,
  skin,
  palette,
  onPaletteChange,
  sketch = false,
  onSketchChange,
  sketchPalette,
  onSketchPaletteChange,
  edgeHide,
  openOn,
  talk,
  drop,
  doubleClick,
  taskLimit = 3,
  onTaskLimitChange,
  searchGuess,
  semanticSearchAvailable = false,
  searchGuessModelPhase,
  busy,
  onEnabledChange,
  onSkinChange,
  onEdgeHideChange,
  onOpenOnChange,
  onTalkChange,
  onDropChange,
  onDoubleClickChange,
  onSearchGuessChange,
  onResetPosition,
}: FloatingBallSectionProps): ReactElement {
  // 「接管搜索框」这一行的说明：模型已就绪（或宿主没给状态）就是原来那句能力说明；
  // 正在装／上次没装上就说当前状态。换的是文字，不加新的行、不加新的样式。
  const searchGuessHint = modelStatusHint(searchGuessModelPhase ?? "ready") ?? "让小沫猜一猜你要找啥";
  return (
    <>
      <SettingsRow
        title="启用浮球"
        hint="在桌面显示任务入口与到点提醒卡"
        control={(
          <ToggleSwitch
            label="启用浮球"
            checked={enabled}
            disabled={busy}
            onToggle={onEnabledChange}
          />
        )}
      />
      {/* 关了浮球，下面这些都是空谈，整块收掉（与「启动时最小化到托盘」同一套渐进披露）。 */}
      {enabled ? <>
        <SettingsRow stacked>
          <div className="floating-skin-options" role="radiogroup" aria-label="选择桌面上的球">
            {skinOptions.map((option) => {
              const selected = skin === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-skin={option.value}
                  className={`floating-skin-option${selected ? " selected" : ""}`}
                  disabled={busy}
                  onClick={() => onSkinChange(option.value)}
                >
                  <span className="floating-skin-label">{option.label}</span>
                  <span className={`floating-skin-preview ${option.value}`} aria-hidden="true">
                    {option.value === "classic"
                      ? <span className="floating-skin-classic pome-classic-ball" style={ballPaletteStyle(palette)}><strong>8</strong></span>
                      : <XiaoQiPet stateId="03" label="" keepAwake color={paletteFor(palette).ball?.body} eyeColor={paletteFor(palette).ball?.ink} outlineColor={sketchPaletteFor(sketchPalette).color} sketch={sketch} />}
                  </span>
                  <span className="floating-skin-copy">
                    <small>{option.hint}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingsRow>
        <SettingsRow
          title={skin === "xiaomo" && sketch ? "线框配色" : "浮球配色"}
          control={skin === "xiaomo" && sketch
            ? <ColorChoices label="线框配色" value={sketchPaletteFor(sketchPalette).id} options={sketchPalettes} busy={busy} onChange={onSketchPaletteChange} />
            : <PaletteChoices label="浮球配色" value={palette} busy={busy} floating onChange={onPaletteChange} />}
        />
        {skin === "xiaomo" ? <SettingsRow
          title="线框模式"
          xiaomoBadge
          control={<ToggleSwitch label="线框模式" checked={sketch} disabled={busy} onToggle={(next) => onSketchChange?.(next)} />}
        /> : null}
        <SettingsRow
          title="贴边隐藏"
          hint="拖到屏幕左右边缘或顶部时贴边收起"
          control={<ToggleSwitch label="贴边隐藏" checked={edgeHide} disabled={busy} onToggle={onEdgeHideChange} />}
        />
        <SettingsRow
          title="鼠标划过展开列表"
          hint="鼠标停在浮球上时展开待办列表"
          control={<ToggleSwitch label="鼠标划过展开列表" checked={openOn === "hover"} disabled={busy}
            onToggle={(hover) => onOpenOnChange(hover ? "hover" : "click")} />}
        />
        <SettingsRow
          title="菜单任务数量"
          hint="最多显示的任务条数，空间不足时可滚动查看"
          control={<TimePart compact width={84} value={`${taskLimit}条`} options={Array.from({ length: 10 }, (_, index) => `${index + 1}条`)}
            ariaLabel="菜单任务数量" disabled={busy} onChange={(next) => onTaskLimitChange?.(Number.parseInt(next, 10))} />}
        />
        <SettingsRow
          title="双击开合面板"
          hint="双击浮球打开面板，再次双击隐藏面板到托盘"
          control={<ToggleSwitch label="双击开合面板" checked={doubleClick} disabled={busy} onToggle={onDoubleClickChange} />}
        />
        <SettingsRow
          title="浮球位置"
          hint="把浮球放回屏幕右上角的默认位置"
          control={<button className="secondary-button compact" type="button" disabled={busy} onClick={onResetPosition}>放回原位</button>}
        />
        {skin === "xiaomo" ? <>
          <SettingsRow
            title="小沫互动话语"
            xiaomoBadge
            hint="关闭闲聊与操作趣语，处理进度和必要提醒照常"
            control={<ToggleSwitch label="小沫互动话语" checked={talk} disabled={busy} onToggle={onTalkChange} />}
          />
          <SettingsRow
            title="拖图成待办"
            xiaomoBadge
            hint="把图片或文件拖到球上，小沫帮你记成待办"
            control={<ToggleSwitch label="拖图成待办" checked={drop} disabled={busy} onToggle={onDropChange} />}
          />
          {semanticSearchAvailable === true ? <SettingsRow
            title="接管搜索框"
            xiaomoBadge
            hint={searchGuessHint}
            control={<ToggleSwitch label="接管搜索框" checked={searchGuess} disabled={busy} onToggle={onSearchGuessChange} />}
          /> : null}
        </> : null}
      </> : null}
    </>
  );
}
