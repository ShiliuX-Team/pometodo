import { describe, expect, it } from "vitest";
import {
  captureShortcutFromCode,
  captureShortcutKeyDown,
  captureShortcutKeyUp,
  createShortcutCaptureState,
  formatShortcutDisplay,
  getShortcutValidation,
  normalizeShortcutValue,
} from "./shortcutCapture";

describe("快速整理快捷键与 PomeType 保持同一套录入规则", () => {
  it("Mac 使用 Command／Option 普通组合，保留 Windows 的 Win 限制", () => {
    expect(getShortcutValidation("MetaLeft+AltRight+KeyK", "macos").kind).toBe("ok");
    expect(getShortcutValidation("MetaLeft+KeyK", "windows").kind).toBe("system_reserved");
    expect(formatShortcutDisplay("MetaLeft+AltRight+KeyK", "macos")).toBe("Option + Command + K");
    for (const value of ["right_alt", "MetaLeft", "ShiftLeft+KeyK", "MButton", "ControlLeft+BrowserBack"]) {
      expect(getShortcutValidation(value, "macos").kind).not.toBe("ok");
    }
    for (const value of ["MetaLeft+KeyC", "MetaLeft+Space", "MetaLeft+ShiftLeft+Digit4", "MetaLeft+AltLeft+Escape"]) {
      expect(getShortcutValidation(value, "macos").kind).toBe("system_reserved");
    }
  });
  it("保留左右实体修饰键，并按主键完成录入", () => {
    const control = captureShortcutKeyDown(createShortcutCaptureState(), {
      code: "ControlRight", key: "Control", location: 2,
      ctrlKey: true, altKey: false, shiftKey: false, metaKey: false,
    });
    const shortcut = captureShortcutKeyDown(control.state, {
      code: "KeyG", key: "g", location: 0,
      ctrlKey: true, altKey: false, shiftKey: false, metaKey: false,
    });
    expect(shortcut.kind).toBe("complete");
    expect(shortcut.candidate).toBe("ControlRight+KeyG");
    expect(normalizeShortcutValue(shortcut.candidate!)).toBe("ControlRight+KeyG");
  });

  it("像 PomeType 一样把单独右 Alt 录制为专用快捷键", () => {
    const down = captureShortcutKeyDown(createShortcutCaptureState(), {
      code: "AltRight", key: "Alt", location: 2,
      ctrlKey: false, altKey: true, shiftKey: false, metaKey: false,
    });
    expect(captureShortcutKeyUp(down.state, "AltRight").candidate).toBe("right_alt");
    expect(captureShortcutFromCode("right_alt")).toBe("right_alt");
    expect(formatShortcutDisplay("right_alt")).toBe("Right-Alt");
  });

  it("支持 PomeType 的鼠标中键、侧键、菜单键和浏览器前进后退键", () => {
    for (const code of ["MButton", "XButton1", "XButton2", "ContextMenu", "BrowserBack", "BrowserForward"]) {
      expect(captureShortcutFromCode(code)).toBe(code);
      expect(getShortcutValidation(code).kind).toBe("ok");
    }
    expect(formatShortcutDisplay("MButton")).toBe("Mouse-Middle");
    expect(formatShortcutDisplay("XButton1")).toBe("Mouse-1");
    expect(formatShortcutDisplay("BrowserBack")).toBe("Browser-Back");
  });

  it("接受 PomeType 支持的键盘主键范围，包括单键功能键与纯修饰键组合", () => {
    for (const code of ["F24", "ArrowLeft", "CapsLock", "Pause", "ScrollLock", "NumLock", "Insert", "Delete", "Home", "End", "PageUp", "PageDown", "Space"]) {
      expect(getShortcutValidation(code).kind).toBe("ok");
    }
    expect(getShortcutValidation("ControlLeft+AltRight").kind).toBe("ok");
  });
});
