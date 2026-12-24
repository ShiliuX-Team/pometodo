/**
 * 状态显示设置：改名、隐藏、排序都只影响显示，不改变筛选语义与统计。
 *
 * 交互（照高保真的管理页，去掉模式切换）：
 *   · 名字直接改，改过才出现「恢复默认」；
 *   · 每行右侧常驻一个拖拽手柄（眼睛左边），按住即可上下拖，松手立即生效；
 *   · 眼睛图标切换该状态是否显示在侧栏。
 * 没有"调整顺序／完成"这类模式按钮——排序就是拖一下，不需要保存动作。
 */
import { useEffect, useLayoutEffect, useState, type ReactElement } from "react";
import { statusExitDraft } from "../../settings/settingsExitActivity";
import { DotsSixVertical, Eye, EyeSlash } from "./icons";
import { StatusIcon } from "./WorkspaceSidebar";
import { useRowDrag } from "./useRowDrag";
import { sameTodoTabLabels } from "../statusTabs";
import type {TodoServices} from '../../../contracts/todo';
import {WorkflowSettingsSection} from './WorkflowSettingsSection';
import type { WorkspaceView } from "./workspaceGroups";
import type {
  TodoTabKey,
  TodoTabLabelKey,
  TodoTabLabels,
  TodoTabSettingsPatch,
} from "../../../contracts/todoTabs";

/** 归档固定在已完成之前，可改名、可隐藏，但不参与排序。 */
const ORDERABLE: TodoTabKey[] = ["today", "pending", "in_progress", "completed"];
const VIEW_OF: Record<TodoTabLabelKey, WorkspaceView> = {
  today: "today",
  pending: "pending",
  in_progress: "in-progress",
  completed: "completed",
  archived: "stopped",
};
const DEFAULT_LABELS: Record<TodoTabLabelKey, string> = {
  today: "今日",
  pending: "未开始",
  in_progress: "进行中",
  completed: "已完成",
  archived: "已搁置",
};
export interface StatusManagerProps {
  workflowServices?:TodoServices;
  auxiliaryOnly?:boolean;
  onBusyChange?(busy:boolean):void;
  order: TodoTabKey[];
  labels: TodoTabLabels;
  hidden: TodoTabLabelKey[];
  saving: boolean;
  onSave(patch: TodoTabSettingsPatch): Promise<{ ok: true } | { ok: false; message: string }>;
  onError?(message: string): void;
  /** 操作成功的提示；统一走宿主页面的提示通道，组件内不再自己显示文字。 */
  onNotice?(text: string): void;
  onExitDraftChange?(dirty: boolean): void;
}

export function StatusManager(props:StatusManagerProps):ReactElement{
 const [flowDirty,setFlowDirty]=useState(false),[auxiliaryDirty,setAuxiliaryDirty]=useState(false);
 const hasWorkflow=!!(props.workflowServices?.getWorkflow&&props.workflowServices.setWorkflow);
 useLayoutEffect(()=>{if(hasWorkflow)props.onExitDraftChange?.(flowDirty||auxiliaryDirty);},[hasWorkflow,flowDirty,auxiliaryDirty,props.onExitDraftChange]);
 useEffect(()=>()=>props.onExitDraftChange?.(false),[props.onExitDraftChange]);
 if(hasWorkflow)return <WorkflowSettingsSection services={props.workflowServices!} onError={props.onError} onNotice={props.onNotice} onBusyChange={props.onBusyChange} onExitDraftChange={setFlowDirty}><LegacyStatusManager {...props} auxiliaryOnly onExitDraftChange={setAuxiliaryDirty}/></WorkflowSettingsSection>;
 return <LegacyStatusManager {...props}/>;
}
function LegacyStatusManager({ order, labels, hidden, saving, onSave, onError, onNotice, onExitDraftChange,auxiliaryOnly }: StatusManagerProps): ReactElement {
  const [draftOrder, setDraftOrder] = useState<TodoTabKey[]>(() => (order.length ? order : ORDERABLE));
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const merged: Record<string, string> = { ...DEFAULT_LABELS };
    for (const [key, value] of Object.entries(labels)) {
      if (typeof value === "string" && value) merged[key] = value;
    }
    return merged;
  });
  const exitDirty = statusExitDraft(drafts, labels, DEFAULT_LABELS, draftOrder, order.length ? order : ORDERABLE);
  useLayoutEffect(() => { onExitDraftChange?.(exitDirty); }, [exitDirty, onExitDraftChange]);
  useEffect(() => () => onExitDraftChange?.(false), [onExitDraftChange]);
  /** 保存并给出反馈：成功与失败都交给宿主的统一提示。 */
  async function persist(patch: TodoTabSettingsPatch, done: string) {
    try {
      const result = await onSave(patch);
      if (result.ok) {
        onNotice?.(done);
        return;
      }
      onError?.(result.message);
    } catch (thrown) {
      // onSave 意外抛错时也要报出来：错误彻底丢失时，看着就像"点了没反应"。
      onError?.(thrown instanceof Error ? thrown.message : String(thrown));
    }
  }

  /** 能拖的只有「未开始／进行中」：
      已完成恒定排在最后；「今日」在侧栏里是独立入口（按日期算，不属于状态），
      它排在状态列表之外，所以拖动改变它的位置也不会生效——干脆不给拖。 */
  const orderable: TodoTabKey[] = draftOrder.filter((key) => key !== "completed" && key !== "today");
  const rows: TodoTabLabelKey[] = auxiliaryOnly?["today","archived"]:["today", ...orderable, "archived", "completed"];

  // 拖拽逻辑与分类管理共用同一份实现（见 useRowDrag）。
  const { listRef, drag, beginDrag, shiftOf, offsetOf } = useRowDrag({
    count: orderable.length,
    onReorder: (from, to) => {
      const next = [...orderable];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      // 今日固定在首位写回：拖动只影响「未开始／进行中」的相对位置。
      const full: TodoTabKey[] = ["today", ...next, "completed"];
      setDraftOrder(full);
      void persist({ todoTabOrder: full }, "新位置已保存");
    },
  });

  /** 改名：只在失焦或回车时保存，边打字边写库没必要。
      没改过就什么都不做——点进去再点出来，却提示"名称已保存"，
      会让人以为自己动了什么，或者以为每次点开都会写一遍。 */
  function commitLabel(key: TodoTabLabelKey) {
    const value = (drafts[key] ?? "").trim();
    const next: TodoTabLabels = { ...labels };
    if (!value || value === DEFAULT_LABELS[key]) delete next[key];
    else next[key] = value;
    if (sameTodoTabLabels(next, labels)) return;
    void persist({ todoTabLabels: next }, "名称已保存");
  }

  function toggleHidden(key: TodoTabLabelKey) {
    const willShow = hidden.includes(key);
    const next = willShow ? hidden.filter((item) => item !== key) : [...hidden, key];
    void persist({ todoTabHidden: next }, `${willShow ? "已显示" : "已隐藏"}「${drafts[key] ?? DEFAULT_LABELS[key]}」`);
  }

  return (
    <div className="category-manager">
      <div className="category-list" ref={listRef}>
        {rows.map((key) => {
          const value = drafts[key] ?? DEFAULT_LABELS[key];
          // 拖拽坐标用 orderable 的序号：今日排在它前面，直接拿行号会整体错一位。
          const draggable = orderable.includes(key as TodoTabKey);
          const dragIndex = draggable ? orderable.indexOf(key as TodoTabKey) : -1;
          const dragOffset = draggable ? offsetOf(dragIndex) : null;
          const isDragging = dragOffset !== null;
          const shift = draggable ? shiftOf(dragIndex) : 0;
          const style = isDragging
            ? { transform: `translateY(${dragOffset}px)`, zIndex: 2 }
            : shift
              ? { transform: `translateY(${shift}px)` }
              : undefined;
          const resetControl=value!==DEFAULT_LABELS[key]?<button className="text-button managed-reset" type="button" onClick={()=>{
            setDrafts(current=>({...current,[key]:DEFAULT_LABELS[key]}));
            const next:TodoTabLabels={...labels};delete next[key];
            void persist({todoTabLabels:next},"已恢复默认名称");
          }}>恢复默认</button>:null;
          const visibilityControl=<button className="icon-action visibility-toggle" type="button" aria-label={hidden.includes(key)?`显示${value}`:`隐藏${value}`} aria-pressed={hidden.includes(key)} disabled={saving} onClick={()=>toggleHidden(key)}>{hidden.includes(key)?<EyeSlash size={17}/>:<Eye size={17}/>}</button>;
          const nameControl=<input aria-label={`${DEFAULT_LABELS[key]}名称`} value={value} maxLength={8} disabled={saving} onChange={event=>setDrafts(current=>({...current,[key]:event.target.value}))} onBlur={()=>commitLabel(key)} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>;
          return (
            <div className={`managed-category${isDragging ? " is-dragging" : ""}`} key={key} style={style}>
              <span className="managed-status-icon" aria-hidden="true">
                <StatusIcon status={VIEW_OF[key]} />
              </span>
              {auxiliaryOnly?<div className="workflow-auxiliary-name">{nameControl}</div>:nameControl}
              {!auxiliaryOnly&&resetControl}
              {/* 手柄常驻在眼睛左边：按住就拖，不需要先进入某个模式。 */}
              {draggable ? (
                <button
                  className="drag-handle"
                  type="button"
                  aria-label={`拖动排序${DEFAULT_LABELS[key]}`}
                  onPointerDown={(event) => beginDrag(event, dragIndex)}
                >
                  <DotsSixVertical size={18} />
                </button>
              ) : (
                <span className="status-manager-fixed" aria-hidden="true" />
              )}
              {auxiliaryOnly?<div className="workflow-auxiliary-actions">{resetControl}{visibilityControl}</div>:visibilityControl}
            </div>
          );
        })}
      </div>
    </div>
  );
}
