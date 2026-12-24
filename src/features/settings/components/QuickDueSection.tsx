import { useState, type KeyboardEvent } from "react";
import type { QuickDueSetting } from "../../../contracts/settings";
import { QUICK_DUE_MAX_LABEL_LENGTH } from "../settingsModel";
import { settingsTexts } from "../settingsTexts";
import { PlusMark } from "../../todo/next/workspaceIcons";
import { Trash } from "../../todo/next/icons";

export interface QuickDueEditorState {
  /** null 表示添加新标签。 */
  index: number | null;
  /** 进入编辑时该位置的标签名；保存时用于确认目标未变，防止数组变化后下标错位。 */
  originalLabel: string;
}

interface QuickDueSectionProps {
  options: QuickDueSetting[];
  busy: boolean;
  onEditorChange(editor: QuickDueEditorState | null): void;
  /** 校验通过后提交全量数组；失败返回 message。 */
  onCommit(label: string, daysText: string, index: number | null): Promise<{ ok: true } | { ok: false; message: string }>;
  onRemove(index: number): void;
  /** 保存失败走设置页统一的提示通道，不在行内另起一行文字。 */
  onError(message: string): void;
}

/** 一行正在编辑的内容。 */
interface Draft {
  label: string;
  days: string;
}

const toDraft = (item: QuickDueSetting): Draft => ({ label: item.label, days: `${item.days}` });

/**
 * 日期标签：与「分类管理」「状态管理」同一套行式列表——名字和天数直接在行里改，
 * 失焦或回车即保存，行尾删除，右下角新增。
 */
export default function QuickDueSection({
  options,
  busy,
  onEditorChange,
  onCommit,
  onRemove,
  onError,
}: QuickDueSectionProps) {
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() => {
    const initial: Record<number, Draft> = {};
    options.forEach((item, index) => {
      initial[index] = toDraft(item);
    });
    return initial;
  });
  const [adding, setAdding] = useState<Draft | null>(null);
  const canRemove = options.length > 1;
  const locked = busy || adding !== null;

  function patch(index: number, next: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [index]: { ...toDraft(options[index]), ...current[index], ...next } }));
  }

  async function save(index: number | null, value: Draft) {
    const original = index === null ? undefined : options[index];
    const label = value.label.trim();
    const days = value.days.trim();
    // 一个字都没改就不写库，也不弹"已保存"。
    if (original && label === original.label && days === `${original.days}`) return;
    const result = await onCommit(label, days, index);
    if (result.ok) {
      if (index === null) setAdding(null);
      else setDrafts((current) => ({ ...current, [index]: { label, days } }));
      return;
    }
    onError(result.message);
    // 失败退回库里真正的值，界面上不留没生效的假名字。
    if (original && index !== null) setDrafts((current) => ({ ...current, [index]: toDraft(original) }));
  }

  function leaveRow(index: number) {
    onEditorChange(null);
    void save(index, drafts[index] ?? toDraft(options[index]));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && adding) {
      event.preventDefault();
      setAdding(null);
      return;
    }
    if (event.key === "Enter") event.currentTarget.blur();
  }

  return (
    <div className="category-manager quick-due-manager">
      <div className="category-list">
        {options.map((item, index) => {
          const draft = drafts[index] ?? toDraft(item);
          return (
            <div className="managed-category" key={`${item.label}-${index}`}>
              <input
                aria-label={`${item.label}名称`}
                value={draft.label}
                maxLength={QUICK_DUE_MAX_LABEL_LENGTH + 4}
                disabled={locked}
                onFocus={() => onEditorChange({ index, originalLabel: item.label })}
                onChange={(event) => patch(index, { label: event.target.value })}
                onBlur={leaveRow.bind(null, index)}
                onKeyDown={handleKeyDown}
              />
              <label className="quick-due-days">
                <input
                  className="quick-due-days-input"
                  aria-label={`${item.label}天数`}
                  value={draft.days}
                  inputMode="numeric"
                  disabled={locked}
                  onFocus={() => onEditorChange({ index, originalLabel: item.label })}
                  onChange={(event) => patch(index, { days: event.target.value })}
                  onBlur={leaveRow.bind(null, index)}
                  onKeyDown={handleKeyDown}
                />
                <span className="quick-due-days-unit">{settingsTexts.quickDueDaysUnit}</span>
              </label>
              <button
                className="icon-action quick-due-remove"
                type="button"
                aria-label={`${settingsTexts.remove}${item.label}`}
                title={canRemove ? settingsTexts.remove : settingsTexts.quickDueRemoveDenied}
                disabled={busy || !canRemove || locked}
                onClick={() => onRemove(index)}
              >
                <Trash size={17} />
              </button>
            </div>
          );
        })}
        {adding && (
          <div className="managed-category">
            <input
              aria-label="新日期标签名称"
              placeholder="标签名称"
              value={adding.label}
              maxLength={QUICK_DUE_MAX_LABEL_LENGTH + 4}
              autoFocus
              disabled={busy}
              onChange={(event) => setAdding({ ...adding, label: event.target.value })}
              onBlur={() => void save(null, adding)}
              onKeyDown={handleKeyDown}
            />
            <label className="quick-due-days">
              <input
                className="quick-due-days-input"
                aria-label="新日期标签天数"
                value={adding.days}
                inputMode="numeric"
                disabled={busy}
                onChange={(event) => setAdding({ ...adding, days: event.target.value })}
                onKeyDown={handleKeyDown}
              />
              <span className="quick-due-days-unit">{settingsTexts.quickDueDaysUnit}</span>
            </label>
          </div>
        )}
      </div>
      <div className="manager-actions">
        <button
          className="secondary-button add-category-button"
          type="button"
          disabled={locked}
          onClick={() => setAdding({ label: "", days: "1" })}
        >
          <PlusMark size={18} />
          {settingsTexts.quickDueAddButton}
        </button>
      </div>
    </div>
  );
}
