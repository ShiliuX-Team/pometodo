import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { QuickDueSetting } from "../../../contracts/settings";
import QuickDueSection from "./QuickDueSection";

const options: QuickDueSetting[] = [
  { label: "A", days: 0 },
  { label: "B", days: 1 },
  { label: "C", days: 3 },
];

function renderSection(list: QuickDueSetting[], busy = false) {
  return renderToStaticMarkup(
    <QuickDueSection
      options={list}
      busy={busy}
      onEditorChange={() => undefined}
      onCommit={() => Promise.resolve({ ok: true })}
      onRemove={() => undefined}
      onError={() => undefined}
    />,
  );
}

/** 提取包含指定标记的整个标签开标签，避免依赖属性输出顺序。 */
function tag(html: string, marker: string, kind = "button"): string {
  const at = html.indexOf(marker);
  if (at < 0) return "";
  const start = html.lastIndexOf(`<${kind}`, at);
  const end = html.indexOf(">", at);
  return html.slice(start, end + 1);
}

describe("QuickDueSection 行式列表", () => {
  it("和分类管理共用同一套行结构", () => {
    const html = renderSection(options);

    expect(html).toContain("category-manager");
    expect(html).toContain("managed-category");
    expect(html).toContain("manager-actions");
  });

  it("名字和天数都是行内输入框，直接显示库里的值", () => {
    const html = renderSection(options);

    expect(tag(html, 'aria-label="A名称"', "input")).toContain('value="A"');
    expect(tag(html, 'aria-label="A天数"', "input")).toContain('value="0"');
    expect(tag(html, 'aria-label="C天数"', "input")).toContain('value="3"');
  });

  it("多于一个标签时可以删除，只剩一个时不允许删空", () => {
    expect(tag(renderSection(options), 'aria-label="移除B"')).not.toContain("disabled");
    expect(tag(renderSection([options[0]]), 'aria-label="移除A"')).toContain("disabled");
  });

  it("保存进行中禁用输入与删除，避免改到一半又提交一次", () => {
    const html = renderSection(options, true);

    expect(tag(html, 'aria-label="B名称"', "input")).toContain("disabled");
    expect(tag(html, 'aria-label="移除B"')).toContain("disabled");
  });

  it("不再用「先点标签再弹表单」那套旧交互", () => {
    const html = renderSection(options);

    expect(html).not.toContain("settings-chip");
    expect(html).not.toContain("settings-inline-editor");
  });
});
