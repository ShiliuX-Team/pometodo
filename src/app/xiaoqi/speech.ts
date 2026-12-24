/**
 * 球"说话"的唯一规矩：头顶那一格是它说话的地方，一次只挂一句。
 *
 * 分成三层是因为这三类话的分量完全不同：
 * - reply：你刚做了动作（启动待办、定提醒），它在答你——不说就等于没反应；
 * - scene：你达成了一件事（今日清空、深夜记事、标了加急、旧任务压着），它替你高兴或安抚你；
 * - hover：你把鼠标停在它上面问它，它报一句现状或情绪。
 *
 * 规矩（作者 2026-09-24 定）：高一层顶掉正在说的；同一层后来者顶掉前者；
 * 低一层来了不打断，也不排队补说——不留"待说的话"这种看不见的账。
 * 说话本身是小沫的能力：经典那一档不冒任何气泡（它也不接收拖放，所以没有回执要说）。
 */
export type SpeechLayer = "reply" | "scene" | "hover";

export type SpeechPurpose = "interaction" | "progress" | "error" | "instruction";

/** 互动开关只关闲聊与趣味回执，不能隐藏处理进度、失败或必要操作说明。 */
export function speechAllowed(talk: boolean, purpose: SpeechPurpose): boolean {
  return talk || purpose !== "interaction";
}

export const SPEECH_RANK: Record<SpeechLayer, number> = { reply: 3, scene: 2, hover: 1 };

/** 这句能不能开口：当前没人说、或者来者不低于在说的那句。 */
export function speechWins(current: SpeechLayer | null, incoming: SpeechLayer): boolean {
  return current === null || SPEECH_RANK[incoming] >= SPEECH_RANK[current];
}
