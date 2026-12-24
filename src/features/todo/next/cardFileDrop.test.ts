import { describe, expect, it, vi } from "vitest";
import { createCardFileDropHandlers, type CardFileDropEvent } from "./cardFileDrop";

function event(types = ["Files"], files: File[] = [new File(["示例附件"], "说明.txt")]) {
  return {
    dataTransfer: { types, files, dropEffect: "none" } as unknown as DataTransfer,
    preventDefault: vi.fn(), stopPropagation: vi.fn(),
  } satisfies CardFileDropEvent;
}

function setup(onDropFiles: ((files: File[]) => Promise<void>) | undefined = vi.fn(async () => undefined)) {
  let busy = false;
  let active = false;
  const onPendingChange = vi.fn();
  const handlers = createCardFileDropHandlers({
    getOnDropFiles: () => onDropFiles, isBusy: () => busy,
    onActiveChange: value => { active = value; }, onPendingChange,
  });
  return { handlers, onDropFiles, onPendingChange, active: () => active, setBusy: (value: boolean) => { busy = value; } };
}

describe("共用卡片仅接收外部文件拖放", () => {
  it("Files 显示接收状态，丢下时立即捕获 File[] 并阻止冒泡和浏览器打开", async () => {
    const file = new File(["pdf-data"], "示例.pdf", { type: "application/pdf" });
    const files = [file];
    const drop = event(["Files"], files);
    const state = setup();
    state.handlers.onDragEnter(drop);
    state.handlers.onDragOver(drop);
    expect(state.active()).toBe(true);
    expect(drop.dataTransfer.dropEffect).toBe("copy");
    const promise = state.handlers.onDrop(drop);
    files.length = 0;
    expect(state.onDropFiles).toHaveBeenCalledWith([file]);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(drop.stopPropagation).toHaveBeenCalled();
    expect(state.active()).toBe(false);
    await promise;
  });

  it("纯文字与链接拖放完全忽略", async () => {
    const drop = event(["text/plain", "text/uri-list"]);
    const state = setup();
    state.handlers.onDragEnter(drop); state.handlers.onDragOver(drop); state.handlers.onDragLeave(drop);
    await state.handlers.onDrop(drop);
    expect(state.active()).toBe(false);
    expect(state.onDropFiles).not.toHaveBeenCalled();
    expect(drop.preventDefault).not.toHaveBeenCalled();
    expect(drop.stopPropagation).not.toHaveBeenCalled();
  });

  it("未提供接收回调时不接管系统拖放", async () => {
    const drop = event();
    const handlers = createCardFileDropHandlers({
      getOnDropFiles: () => undefined, isBusy: () => false,
      onActiveChange: vi.fn(), onPendingChange: vi.fn(),
    });
    handlers.onDragEnter(drop); handlers.onDragOver(drop); await handlers.onDrop(drop);
    expect(drop.preventDefault).not.toHaveBeenCalled();
  });

  it("从卡片移动到嵌套子元素再离开子元素，高亮不闪烁", () => {
    const state = setup();
    state.handlers.onDragEnter(event()); state.handlers.onDragEnter(event());
    state.handlers.onDragLeave(event());
    expect(state.active()).toBe(true);
    state.handlers.onDragLeave(event());
    expect(state.active()).toBe(false);
  });

  it("忙时仍吞下 Files 防导航，但不高亮或再次导入", async () => {
    const state = setup(); state.setBusy(true);
    const drop = event();
    state.handlers.onDragEnter(drop); state.handlers.onDragOver(drop); await state.handlers.onDrop(drop);
    expect(state.active()).toBe(false);
    expect(drop.dataTransfer.dropEffect).toBe("none");
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(drop.stopPropagation).toHaveBeenCalled();
    expect(state.onDropFiles).not.toHaveBeenCalled();
  });

  it("父层忙碌状态尚未重渲染时，本地锁也拒绝重复 drop", async () => {
    let finish!: () => void;
    const onDropFiles = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const state = setup(onDropFiles);
    const first = state.handlers.onDrop(event());
    const repeated = event();
    await state.handlers.onDrop(repeated);
    expect(onDropFiles).toHaveBeenCalledOnce();
    expect(state.onPendingChange).toHaveBeenCalledWith(true);
    expect(repeated.preventDefault).toHaveBeenCalled();
    finish(); await first;
    expect(state.onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("空 Files 不提交，且清除拖入状态", async () => {
    const state = setup(); state.handlers.onDragEnter(event());
    await state.handlers.onDrop(event(["Files"], []));
    expect(state.active()).toBe(false);
    expect(state.onDropFiles).not.toHaveBeenCalled();
    expect(state.onPendingChange).not.toHaveBeenCalled();
  });

  it("异步失败后释放本地锁，允许重试", async () => {
    const onDropFiles = vi.fn().mockRejectedValueOnce(new Error("示例失败")).mockResolvedValue(undefined);
    const state = setup(onDropFiles);
    await expect(state.handlers.onDrop(event())).rejects.toThrow("示例失败");
    expect(state.onPendingChange).toHaveBeenLastCalledWith(false);
    await state.handlers.onDrop(event());
    expect(onDropFiles).toHaveBeenCalledTimes(2);
  });
});
