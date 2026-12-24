import { useEffect, useRef, useState, type FormEvent } from "react";
import { CountdownCircleTimer, type ColorFormat } from "react-countdown-circle-timer";
import { DEFAULT_FOCUS_MINUTES, FOCUS_STEPS, parseFocusInput, type PomodoroAwaiting } from "./pomodoro";
import { Pomodoro, X } from "../features/todo/next/icons";

// 所有浮球皮肤共用番茄钟球面：默认是已选定的蓝色底；选了浮球配色时，球底、数字和环都跟着那套配色走。

export type PomodoroTone = "focus" | "short" | "long";

/* 环的取值＝作者 09-26 在预览页挑定的「丙」：
   粗 6 像素、圆头、压在球边那一圈带上（size 54 → 中线半径 24，环占 21–27，外缘正好齐球边 27，
   仍在原生 34 DIP 命中圈内，原生一处不用改）；槽是同位置的 rgba(255,255,255,.18)，
   让人一眼看出"本来有多少"，不然弧走到后半段就成了悬空的一截。
   跑着的三种状态都带渐变（下→上：本色→白）；暂停压成单色——时间冻结了不该有光泽在走。 */
const RING_SIZE = 54;
const RING_WIDTH = 6;

interface RingScheme {
  /** 渐变 id 的后缀：同一页挂几颗不同配色的球时（预览、对照），各用各的渐变，不会被第一颗的同名定义顶掉。 */
  key: string;
  trail: ColorFormat;
  gradient: Record<PomodoroTone, [string, string]>;
  flat: Record<PomodoroTone, ColorFormat>;
}
/** 默认蓝球那一套（作者 09-26 定稿），不随配色改动。 */
const DEFAULT_RING: RingScheme = {
  key: "",
  trail: "rgba(255,255,255,.18)",
  gradient: { focus: ["#8fb4ff", "#ffffff"], short: ["#3fbe86", "#e8fff4"], long: ["#8b5fe8", "#f6ecff"] },
  flat: { focus: "#ffffff", short: "#7ce0b0", long: "#c9a6ff" },
};

/** 浮球配色只给两种颜色：球上的墨色和这套配色的强调色（都是 #rrggbb）。 */
export interface PomodoroPalette { ink: string; accent: string }

/* 浅底配色球（雾蓝、米白、淡粉、鼠尾草）：白环、白槽在浅底上看不见，蓝绿紫又和底色打架。
   专注用这套配色的强调色；休息不再用固定的绿和紫（鼠尾草本身就是绿，会和"休息"撞色），
   改用球上的墨色，安静、中性，和专注一眼分得开。槽是墨色 14%，暂停是墨色 45% 的单色。 */
export function ringSchemeFor(palette?: PomodoroPalette): RingScheme {
  if (!palette) return DEFAULT_RING;
  const { ink, accent } = palette;
  /** #rrggbb 后面接两位透明度，得到 #rrggbbaa。 */
  const alpha = (hex: string, aa: string) => `${hex}${aa}` as ColorFormat;
  const rest: [string, string] = [`${ink}8c`, ink];
  const paused = alpha(ink, "73");
  return {
    key: `-${accent.slice(1)}`,
    trail: alpha(ink, "24"),
    gradient: { focus: [`${accent}a6`, accent], short: rest, long: rest },
    flat: { focus: paused, short: paused, long: paused },
  };
}

/** 跑着＝指向那条渐变的 url，暂停＝单色。返回类型写成 ColorFormat，否则三元会被推成宽泛的 string。 */
function ringColor(scheme: RingScheme, tone: PomodoroTone, paused: boolean): ColorFormat {
  return paused ? scheme.flat[tone] : `url(#pome-ring-${tone}${scheme.key})`;
}
/** 组件自己数秒；和墙上时间错开超过这个秒数就重新挂一次对表。 */
const RESYNC_SECONDS = 1.5;
/** 两次喂数之间隔这么久，就说明帧钟停过（睡过点、被后台节流）——组件会停，我们的墙上时间不会。 */
const RESYNC_GAP_SECONDS = 2.5;

/** 该不该重新对表：① 隔了太久没喂（帧钟停过）；② 两次之间剩余量掉得比真实经过的时间多 1.5 秒以上。 */
export function ringNeedsResync(last: { at: number; remaining: number }, now: number, remaining: number): boolean {
  const gap = (now - last.at) / 1000;
  return gap > RESYNC_GAP_SECONDS || Math.abs(remaining - (last.remaining - gap)) > RESYNC_SECONDS;
}

/** 渐变定义：环的 colors 指向这里的 id，所以整颗球挂一次就够。 */
function RingGradients({ scheme }: { scheme: RingScheme }) {
  return <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
    <defs>{(Object.keys(scheme.gradient) as PomodoroTone[]).map(tone => {
      const [from, to] = scheme.gradient[tone];
      return <linearGradient key={tone} id={`pome-ring-${tone}${scheme.key}`} x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stopColor={from} /><stop offset="100%" stopColor={to} />
      </linearGradient>;
    })}</defs>
  </svg>;
}

/**
 * 进度环：交给 react-countdown-circle-timer 逐帧画（作者 09-26 看过并排演示，点名要这一颗的动效）。
 * 它自带时钟，所以这里守住两条：**数字和到点判定一律走我们的墙上时间**，环只是同一件事的另一种呈现；
 * 换段／暂停／继续都用 key 重挂一次，跑着的时候只要隔太久没喂数（帧钟被冻过）或剩余量突然跳变，
 * 就再重挂对表——不许它带着误差继续数。
 */
export function PomodoroRing(props: { remainingMs: number; totalMs: number; tone: PomodoroTone; paused: boolean; scheme?: RingScheme }) {
  const { remainingMs, totalMs, tone, paused, scheme = DEFAULT_RING } = props;
  const remaining = Math.max(0, remainingMs) / 1000;
  const duration = Math.max(1, Math.round(totalMs / 1000));
  const segmentKey = `${tone}-${paused ? "p" : "r"}-${duration}${scheme.key}`;
  const [epoch, setEpoch] = useState(0);
  const fed = useRef({ at: Date.now(), remaining });
  const seen = useRef<string | null>(null);

  useEffect(() => {
    const now = Date.now();
    // 第一次挂不上自己跟自己比；换段／暂停／继续都重挂，同一段里跑着才做漂移检查
    const switched = seen.current !== null && seen.current !== segmentKey;
    seen.current = segmentKey;
    const needs = switched || ringNeedsResync(fed.current, now, remaining);
    fed.current = { at: now, remaining };
    if (needs) setEpoch(value => value + 1);
  }, [remaining, segmentKey]);

  return <span className="pome-float-dial">
    <CountdownCircleTimer key={`${epoch}-${segmentKey}`} duration={duration} initialRemainingTime={remaining}
      isPlaying={!paused} size={RING_SIZE} strokeWidth={RING_WIDTH} strokeLinecap="round"
      trailColor={scheme.trail} colors={ringColor(scheme, tone, paused)}
      rotation="clockwise" updateInterval={prefersReducedMotion() ? 1 : 0}>{() => null}</CountdownCircleTimer>
  </span>;
}

/** 系统开了"减少动态效果"时，环改成每秒走一格，不再逐帧抹。 */
function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 计时中的整颗球：一颗静止的蓝圆 + 球心数字 + 外面那条环。
 * 作者 09-26 定：专注时它是仪器，不是活物——不呼吸、不漂移、鼠标压上去也不放大，
 * 会动的只有那条环。所以这一档不挂小沫表情引擎，一轮结束再把脸还回来。
 */
export function PomodoroBall(props: {
  minutes: number; remainingMs: number; totalMs: number; tone: PomodoroTone; paused: boolean; palette?: PomodoroPalette;
}) {
  const scheme = ringSchemeFor(props.palette);
  return <>
    <span className="pome-float-pomodoro-body" aria-hidden="true" />
    {/* 自定义时长可到三位数（如 480）：三位时字号收一档，才放得进环里。 */}
    <span className={`pome-float-pomodoro-count${props.minutes >= 100 ? " is-long" : ""}`} aria-hidden="true">{props.minutes}</span>
    <RingGradients scheme={scheme} />
    <PomodoroRing remainingMs={props.remainingMs} totalMs={props.totalMs} tone={props.tone} paused={props.paused} scheme={scheme} />
  </>;
}

/** 环按"在做什么"上色。暂停不改形态，只由外层把整颗球洗淡，颜色换成不渐变的单色。 */
export function toneOf(phase: "focus" | "break", breakKind: "short" | "long" | null): PomodoroTone {
  if (phase === "break") return breakKind === "long" ? "long" : "short";
  return "focus";
}

/**
 * 到点那一刻面板里的那一行：样式和位置全部沿用现成那条提醒行
 * （`pome-float-reminder` 那一套，作者 09-26 点名不许另做一套），只换文字和两个按钮。
 * due="break" 是专注到点（该歇了），due="focus" 是休息到点（该接着干了）。
 */
export function PomodoroDueCard(props: {
  due: Exclude<PomodoroAwaiting, null>;
  breakMinutes: number;
  onPrimary: () => void;
  onSecondary: () => void;
  onDismiss: () => void;
}) {
  const focusDone = props.due === "break";
  return <article className="pome-float-reminder" aria-label={`到点提醒：${focusDone ? "专注时间到了" : "休息时间到了"}`}>
    <div className="pome-float-task-heading">
      {/* 图标跟"是谁在说话"，不跟样式：番茄钟的卡一律番茄，提醒的卡才是铃铛（作者 09-26 定）。 */}
      <Pomodoro size={13} className="pome-float-reminder-mark" />
      <strong>{focusDone ? `专注时间到了，歇 ${props.breakMinutes} 分钟` : "休息完了，接着专注？"}</strong>
      <button type="button" className="pome-float-reminder-close" aria-label="先收起这条提醒，稍后可从右键菜单继续"
        onClick={props.onDismiss}><X size={13} /></button>
    </div>
    <div className="pome-float-reminder-actions">
      {/* 专注到点的主按钮只写「休息」：旁边就是「跳过休息」，两个词对着看最清楚（2026-10-09 作者）。 */}
      <button type="button" onClick={props.onPrimary}>{focusDone ? "休息" : "继续专注"}</button>
      <button type="button" onClick={props.onSecondary}>{focusDone ? "跳过休息" : "今天到这"}</button>
    </div>
  </article>;
}

/**
 * 点「开始专注」之后弹出来的那一行：一句话 + 12 档**平铺两行**。
 * 卡的外壳整条复用提醒行（`pome-float-reminder` 那一套），但**不用「…」二级菜单**——
 * 作者 09-26 实测：浮出面板外的小菜单落在原生那块矩形命中区之外，下面的几档根本点不动。
 * 摊平成两行、卡片自己变高，命中区跟着一起长，每一档都点得到。
 */
export function PomodoroTimePickCard(props: { onPick: (minutes: number) => void; onDismiss: () => void; onTypeStart?: () => void }) {
  // 12 档之外的时长（群友要 8 小时倒计时，2026-10-09）：点「自定义…」就地换成一个输入框，不另开窗口。
  const [custom, setCustom] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    const minutes = parseFocusInput(custom ?? "");
    if (minutes === null) { setInvalid(true); return; }
    props.onPick(minutes);
  };
  return <article className="pome-float-reminder" aria-label="选择专注时间">
    <div className="pome-float-task-heading">
      {/* 这一行是"挑一段专注"，不是提醒，所以用番茄钟那枚而不是铃铛（作者 09-26 指出）。 */}
      <Pomodoro size={13} className="pome-float-reminder-mark" />
      <strong>选择专注时间（分钟）</strong>
      <button type="button" className="pome-float-reminder-close" aria-label="先不开始番茄钟" onClick={props.onDismiss}><X size={13} /></button>
    </div>
    <div className="pome-float-pomodoro-steps">
      {FOCUS_STEPS.map(minutes => <button key={minutes} type="button"
        className={minutes === DEFAULT_FOCUS_MINUTES ? "is-default" : undefined}
        onClick={() => props.onPick(minutes)}>{minutes}</button>)}
      {custom === null
        ? <button type="button" className="pome-float-pomodoro-custom" onClick={() => { setCustom(""); props.onTypeStart?.(); }}>自定义…</button>
        : <form className="pome-float-pomodoro-custom-form" onSubmit={submitCustom}>
          <input autoFocus value={custom} aria-label="自定义专注时长" aria-invalid={invalid}
            placeholder="如 90 或 2小时" onChange={event => { setCustom(event.target.value); setInvalid(false); }} />
          <button type="submit">开始</button>
        </form>}
    </div>
    {invalid && <p className="pome-float-pomodoro-custom-hint" role="alert">填 1 分钟到 12 小时，如 90、2小时</p>}
  </article>;
}
