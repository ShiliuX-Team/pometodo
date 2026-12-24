// 按作者授权直接复制自 PomeType/src/lib/shortcutKeys.ts，保持 PomeType 的快捷键录入与校验规则。
export const RIGHT_ALT_SHORTCUT = "right_alt";
export type ShortcutPlatform = "windows" | "macos";

export function shortcutPlatform(): ShortcutPlatform {
  return typeof document !== "undefined" && document.documentElement.dataset.platform === "macos" ? "macos" : "windows";
}

export type ShortcutValidationKind =
  | "ok"
  | "empty"
  | "unsupported"
  | "invalid_format"
  | "system_reserved";

export type ShortcutValidation = {
  kind: ShortcutValidationKind;
  normalized: string;
  message: string;
};

type KeyboardLikeEvent = Pick<KeyboardEvent, "key" | "code" | "location" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">;

export type ShortcutCaptureState = {
  pressedModifiers: string[];
  capturedModifiers: string[];
  mainKeyAttempted: boolean;
};

export type ShortcutCaptureKeyDownResult = {
  kind: "pending" | "complete" | "unsupported";
  state: ShortcutCaptureState;
  candidate: string | null;
};

export type ShortcutCaptureKeyUpResult = {
  kind: "pending" | "complete" | "reset";
  state: ShortcutCaptureState;
  candidate: string | null;
};

const MODIFIER_CODES = [
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
] as const;

const MODIFIER_RANK = new Map<string, number>(MODIFIER_CODES.map((code, index) => [code, index]));
const MODIFIER_FAMILY = new Map<string, string>([
  ["ControlLeft", "Control"],
  ["ControlRight", "Control"],
  ["ShiftLeft", "Shift"],
  ["ShiftRight", "Shift"],
  ["AltLeft", "Alt"],
  ["AltRight", "Alt"],
  ["MetaLeft", "Meta"],
  ["MetaRight", "Meta"],
]);

const CODE_ALIASES = new Map<string, string>([
  ["rightalt", "AltRight"],
  ["right_alt", "AltRight"],
  ["ralt", "AltRight"],
  ["control", "ControlLeft"],
  ["ctrl", "ControlLeft"],
  ["controlleft", "ControlLeft"],
  ["ctrlleft", "ControlLeft"],
  ["controlright", "ControlRight"],
  ["ctrlright", "ControlRight"],
  ["shift", "ShiftLeft"],
  ["shiftleft", "ShiftLeft"],
  ["shiftright", "ShiftRight"],
  ["alt", "AltLeft"],
  ["option", "AltLeft"],
  ["altleft", "AltLeft"],
  ["altright", "AltRight"],
  ["meta", "MetaLeft"],
  ["super", "MetaLeft"],
  ["cmd", "MetaLeft"],
  ["command", "MetaLeft"],
  ["metaleft", "MetaLeft"],
  ["superleft", "MetaLeft"],
  ["cmdleft", "MetaLeft"],
  ["metaright", "MetaRight"],
  ["superright", "MetaRight"],
  ["cmdright", "MetaRight"],
  ["space", "Space"],
  [" ", "Space"],
  ["arrowup", "ArrowUp"],
  ["up", "ArrowUp"],
  ["arrowdown", "ArrowDown"],
  ["down", "ArrowDown"],
  ["arrowleft", "ArrowLeft"],
  ["left", "ArrowLeft"],
  ["arrowright", "ArrowRight"],
  ["right", "ArrowRight"],
  ["esc", "Escape"],
  ["escape", "Escape"],
  ["return", "Enter"],
  ["backspace", "Backspace"],
  ["tab", "Tab"],
  ["capslock", "CapsLock"],
  ["contextmenu", "ContextMenu"],
  ["pause", "Pause"],
  ["pausebreak", "Pause"],
  ["scrolllock", "ScrollLock"],
  ["numlock", "NumLock"],
  ["insert", "Insert"],
  ["delete", "Delete"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["xbutton1", "XButton1"],
  ["xbutton2", "XButton2"],
  ["mbutton", "MButton"],
  ["audiovolumedown", "AudioVolumeDown"],
  ["audiovolumeup", "AudioVolumeUp"],
  ["audiovolumemute", "AudioVolumeMute"],
  ["mediaplay", "MediaPlay"],
  ["mediapause", "MediaPause"],
  ["mediaplaypause", "MediaPlayPause"],
  ["mediastop", "MediaStop"],
  ["mediatracknext", "MediaTrackNext"],
  ["mediatrackprevious", "MediaTrackPrevious"],
  ["browserback", "BrowserBack"],
  ["browserforward", "BrowserForward"],
  ["browserrefresh", "BrowserRefresh"],
  ["browserhome", "BrowserHome"],
  ["browsersearch", "BrowserSearch"],
  ["browserfavorites", "BrowserFavorites"],
  ["browserstop", "BrowserStop"],
  ["fn", "Fn"],
]);

const SUPPORTED_MAIN_CODES = new Set<string>([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "Delete",
  "CapsLock",
  "Pause",
  "ScrollLock",
  "NumLock",
  "ContextMenu",
  "XButton1",
  "XButton2",
  "MButton",
  "BrowserBack",
  "BrowserForward",
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
  ...Array.from({ length: 26 }, (_, index) => `Key${String.fromCharCode(65 + index)}`),
  ...Array.from({ length: 10 }, (_, index) => `Digit${index}`),
  "Space",
  "Escape",
  "Tab",
  "Enter",
  "Backspace",
]);

const UNSUPPORTED_MAIN_CODES = new Set<string>([
  "AudioVolumeDown",
  "AudioVolumeUp",
  "AudioVolumeMute",
  "MediaPlay",
  "MediaPause",
  "MediaPlayPause",
  "MediaStop",
  "MediaTrackNext",
  "MediaTrackPrevious",
  "BrowserRefresh",
  "BrowserHome",
  "BrowserSearch",
  "BrowserFavorites",
  "BrowserStop",
  "Fn",
  ...Array.from({ length: 10 }, (_, index) => `Numpad${index}`),
  "NumpadAdd",
  "NumpadSubtract",
  "NumpadMultiply",
  "NumpadDivide",
  "NumpadDecimal",
  "NumpadEnter",
]);

const NATIVE_ONLY_SINGLE_CODES = new Set([
  "ContextMenu",
  "XButton1",
  "XButton2",
  "MButton",
  "BrowserBack",
  "BrowserForward",
]);

function canonicalCode(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  const alias = CODE_ALIASES.get(lower);
  if (alias) return alias;
  if (/^[a-z]$/i.test(trimmed)) return `Key${trimmed.toUpperCase()}`;
  if (/^[0-9]$/.test(trimmed)) return `Digit${trimmed}`;
  if (/^key[a-z]$/i.test(trimmed)) return `Key${trimmed.slice(3).toUpperCase()}`;
  if (/^digit[0-9]$/i.test(trimmed)) return `Digit${trimmed.slice(5)}`;
  if (/^f(?:[1-9]|1[0-9]|2[0-4])$/i.test(trimmed)) return trimmed.toUpperCase();
  if (UNSUPPORTED_MAIN_CODES.has(trimmed)) return trimmed;
  if (/^(?:numpad(?:[0-9]|add|subtract|multiply|divide|decimal|enter))$/i.test(trimmed)) {
    return trimmed[0].toUpperCase() + trimmed.slice(1);
  }
  return trimmed;
}

function rawShortcutTokens(value: string): string[] {
  return value
    .trim()
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .split("+");
}

function splitShortcut(value: string): string[] {
  return rawShortcutTokens(value).filter(Boolean);
}

function sortModifiers(modifiers: string[]): string[] {
  return [...modifiers].sort((left, right) =>
    (MODIFIER_RANK.get(left) ?? Number.MAX_SAFE_INTEGER) - (MODIFIER_RANK.get(right) ?? Number.MAX_SAFE_INTEGER),
  );
}

export function isModifierCode(code: string): boolean {
  return MODIFIER_FAMILY.has(code);
}

export function normalizeShortcutValue(value: string): string {
  const tokens = splitShortcut(value).map(canonicalCode).filter(Boolean);
  if (tokens.length === 1 && tokens[0] === "AltRight") return RIGHT_ALT_SHORTCUT;
  const modifiers = sortModifiers(tokens.filter(isModifierCode));
  const mainKeys = tokens.filter((token) => !isModifierCode(token));
  return [...modifiers, ...mainKeys].join("+");
}

export function isNativeOnlySingleShortcut(value: string): boolean {
  const normalized = normalizeShortcutValue(value);
  return !normalized.includes("+") && NATIVE_ONLY_SINGLE_CODES.has(normalized);
}

export function keyboardCodeFromEvent(event: Pick<KeyboardEvent, "code" | "key">): string | null {
  const code = event.code?.trim();
  if (code) {
    const canonical = canonicalCode(code);
    if (canonical && (SUPPORTED_MAIN_CODES.has(canonical) || isModifierCode(canonical) || UNSUPPORTED_MAIN_CODES.has(canonical))) {
      return canonical;
    }
  }
  return null;
}

function modifierCodeForEvent(
  event: KeyboardLikeEvent,
  family: "Control" | "Shift" | "Alt" | "Meta",
  pressedModifiers: readonly string[] = [],
): string {
  const eventCode = keyboardCodeFromEvent(event);
  if (eventCode && MODIFIER_FAMILY.get(eventCode) === family) return eventCode;
  const pressed = pressedModifiers.find((code) => MODIFIER_FAMILY.get(code) === family);
  if (pressed) return pressed;
  return `${family}Left`;
}

function activeModifierCodesForEvent(
  event: KeyboardLikeEvent,
  family: "Control" | "Shift" | "Alt" | "Meta",
  pressedModifiers: readonly string[],
): string[] {
  if (!({ Control: event.ctrlKey, Shift: event.shiftKey, Alt: event.altKey, Meta: event.metaKey }[family])) {
    return [];
  }
  const pressed = pressedModifiers.filter((code) => MODIFIER_FAMILY.get(code) === family);
  return pressed.length > 0 ? pressed : [modifierCodeForEvent(event, family, pressedModifiers)];
}

export function shortcutFromKeyboardEvent(
  event: KeyboardLikeEvent,
  pressedModifiers: readonly string[] = [],
): string | null {
  const eventCode = keyboardCodeFromEvent(event);
  if (!eventCode) return null;
  if (eventCode === "AltRight" && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
    return RIGHT_ALT_SHORTCUT;
  }
  const modifiers = [
    ...activeModifierCodesForEvent(event, "Control", pressedModifiers),
    ...activeModifierCodesForEvent(event, "Shift", pressedModifiers),
    ...activeModifierCodesForEvent(event, "Alt", pressedModifiers),
    ...activeModifierCodesForEvent(event, "Meta", pressedModifiers),
  ];
  if (isModifierCode(eventCode)) {
    if (!modifiers.includes(eventCode)) modifiers.push(eventCode);
    return normalizeShortcutValue(modifiers.join("+"));
  }
  return normalizeShortcutValue([...modifiers, eventCode].join("+"));
}

export function captureShortcutFromEvent(
  event: KeyboardLikeEvent,
  pressedModifiers: readonly string[] = [],
): string | null {
  return shortcutFromKeyboardEvent(event, pressedModifiers);
}

export function createShortcutCaptureState(): ShortcutCaptureState {
  return {
    pressedModifiers: [],
    capturedModifiers: [],
    mainKeyAttempted: false,
  };
}

function copyShortcutCaptureState(state: ShortcutCaptureState): ShortcutCaptureState {
  return {
    pressedModifiers: [...state.pressedModifiers],
    capturedModifiers: [...state.capturedModifiers],
    mainKeyAttempted: state.mainKeyAttempted,
  };
}

/**
 * 修饰键按下只是快捷键录入的开始，不能在这里提交。
 * 只有普通主键到来后，才把当前按住的修饰键和主键组成完整快捷键。
 */
export function captureShortcutKeyDown(
  state: ShortcutCaptureState,
  event: KeyboardLikeEvent,
): ShortcutCaptureKeyDownResult {
  const next = copyShortcutCaptureState(state);
  const code = keyboardCodeFromEvent(event);
  if (code && isModifierCode(code)) {
    if (!next.pressedModifiers.includes(code)) next.pressedModifiers.push(code);
    if (!next.capturedModifiers.includes(code)) next.capturedModifiers.push(code);
    return {
      kind: "pending",
      state: next,
      candidate: normalizeShortcutValue(next.capturedModifiers.join("+")),
    };
  }

  next.mainKeyAttempted = true;
  const candidate = captureShortcutFromEvent(event, next.pressedModifiers);
  if (!candidate) {
    return { kind: "unsupported", state: next, candidate: null };
  }
  return { kind: "complete", state: next, candidate };
}

/**
 * 修饰键全部松开时，才提交纯修饰键快捷键（例如 Ctrl 或 Ctrl+Alt）。
 * 如果此前试过无效主键，则清掉本轮候选，避免错误回退成单独 Ctrl。
 */
export function captureShortcutKeyUp(
  state: ShortcutCaptureState,
  code: string | null,
): ShortcutCaptureKeyUpResult {
  const next = copyShortcutCaptureState(state);
  if (!code || !isModifierCode(code)) {
    return { kind: "pending", state: next, candidate: null };
  }

  next.pressedModifiers = next.pressedModifiers.filter((pressed) => pressed !== code);
  if (next.pressedModifiers.length > 0 || next.capturedModifiers.length === 0) {
    return { kind: "pending", state: next, candidate: null };
  }

  if (next.mainKeyAttempted) {
    return { kind: "reset", state: createShortcutCaptureState(), candidate: null };
  }

  const candidate = normalizeShortcutValue(next.capturedModifiers.join("+"));
  return {
    kind: "complete",
    state: createShortcutCaptureState(),
    candidate: candidate || null,
  };
}

export function captureShortcutFromCode(
  code: string,
  pressedModifiers: readonly string[] = [],
): string | null {
  const normalizedCode = normalizeShortcutValue(code);
  if (!normalizedCode) return null;
  return normalizeShortcutValue([...pressedModifiers, normalizedCode].join("+"));
}

function isLegacyShift(value: string): boolean {
  const tokens = splitShortcut(value);
  return tokens.length === 1 && tokens[0].toLowerCase() === "shift";
}

function hasDuplicateModifierFamily(modifiers: string[]): boolean {
  const families = modifiers.map((modifier) => MODIFIER_FAMILY.get(modifier));
  return new Set(families).size !== families.length;
}

function hasSystemReservedCombination(modifiers: string[], mainKeys: string[]): boolean {
  const families = new Set(modifiers.map((modifier) => MODIFIER_FAMILY.get(modifier)));
  // 纯修饰键组合（例如 Ctrl+Win）可以保留，但带普通主键的 Win
  // 组合交给 Windows Shell，不能作为语音触发键。
  if (families.has("Meta") && mainKeys.length > 0) return true;
  if (mainKeys.length !== 1) return false;
  const main = mainKeys[0];
  if (families.has("Control") && families.has("Alt") && main === "Delete") return true;
  if (families.has("Control") && main === "Escape") return true;
  if (families.has("Alt") && ["F4", "Tab", "Escape", "Space"].includes(main)) return true;
  return false;
}

function invalidFormatMessage(): string {
  return "快捷键格式无效：只能包含修饰键和一个主键";
}

export function getShortcutValidation(value: string, platform: ShortcutPlatform = "windows"): ShortcutValidation {
  const rawTokens = rawShortcutTokens(value);
  if (value.trim().length === 0 || rawTokens.every((token) => token.length === 0)) {
    return { kind: "empty", normalized: "", message: "快捷键不能为空" };
  }
  if (rawTokens.some((token) => token.length === 0)) {
    return {
      kind: "invalid_format",
      normalized: normalizeShortcutValue(value),
      message: invalidFormatMessage(),
    };
  }
  const normalized = normalizeShortcutValue(value);
  if (!normalized) {
    return { kind: "empty", normalized, message: "快捷键不能为空" };
  }
  if (normalized === RIGHT_ALT_SHORTCUT && platform !== "macos") {
    return { kind: "ok", normalized, message: "" };
  }

  const tokens = normalized.split("+");
  const modifiers = tokens.filter(isModifierCode);
  const mainKeys = tokens.filter((token) => !isModifierCode(token));
  if (hasDuplicateModifierFamily(modifiers) || mainKeys.length > 1) {
    return { kind: "invalid_format", normalized, message: invalidFormatMessage() };
  }
  if (mainKeys.some((key) => !SUPPORTED_MAIN_CODES.has(key))) {
    return { kind: "unsupported", normalized, message: "暂不支持此按键" };
  }
  if (platform === "macos") {
    const families = new Set(modifiers.map((modifier) => MODIFIER_FAMILY.get(modifier)));
    if (mainKeys.length !== 1 || !["Meta", "Control", "Alt"].some((family) => families.has(family))
      || ["XButton1", "XButton2", "MButton", "BrowserBack", "BrowserForward", "ContextMenu", "CapsLock", "NumLock", "ScrollLock", "Pause", "Insert"].includes(mainKeys[0])) {
      return { kind: "unsupported", normalized, message: "Mac 请使用 Command、Option 或 Control 搭配一个普通按键" };
    }
    const main = mainKeys[0];
    const command = families.has("Meta");
    const option = families.has("Alt");
    const reserved = command && (
      ["Space", "Tab"].includes(main)
      || (!option && !families.has("Control") && ["KeyA", "KeyC", "KeyV", "KeyX", "KeyZ", "KeyQ", "KeyW", "KeyM", "KeyH"].includes(main))
      || (families.has("Shift") && ["Digit3", "Digit4", "Digit5"].includes(main))
      || (option && main === "Escape")
    );
    return reserved ? { kind: "system_reserved", normalized, message: "该快捷键是系统保留组合，无法使用" } : { kind: "ok", normalized, message: "" };
  }
  if (hasSystemReservedCombination(modifiers, mainKeys)) {
    return { kind: "system_reserved", normalized, message: "该快捷键是系统保留组合，无法使用" };
  }
  if (mainKeys.length === 0) {
    if (modifiers.length === 1) {
      if (isLegacyShift(value)) {
        return { kind: "ok", normalized, message: "" };
      }
      if (["ControlLeft", "ControlRight", "AltLeft", "AltRight"].includes(modifiers[0])) {
        return { kind: "ok", normalized, message: "" };
      }
      return { kind: "system_reserved", normalized, message: "单独修饰键无法作为新的快捷键" };
    }
    return { kind: "ok", normalized, message: "" };
  }
  if (modifiers.length > 0 && ["XButton1", "XButton2", "MButton"].includes(mainKeys[0])) {
    return {
      kind: "invalid_format",
      normalized,
      message: "鼠标按键只能单独使用，不能和键盘修饰键组合",
    };
  }
  if (modifiers.length === 0 && ["KeyA", "KeyB", "KeyC", "KeyD", "KeyE", "KeyF", "KeyG", "KeyH", "KeyI", "KeyJ", "KeyK", "KeyL", "KeyM", "KeyN", "KeyO", "KeyP", "KeyQ", "KeyR", "KeyS", "KeyT", "KeyU", "KeyV", "KeyW", "KeyX", "KeyY", "KeyZ", "Digit0", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Enter", "Tab", "Backspace", "Escape"].includes(mainKeys[0])) {
    return { kind: "invalid_format", normalized, message: "字母、数字和输入键需要搭配修饰键" };
  }
  return { kind: "ok", normalized, message: "" };
}

export function getShortcutWarning(value: string): string | null {
  const normalized = normalizeShortcutValue(value);
  if (normalized === "ShiftLeft") {
    return "兼容旧版 Shift 快捷键，建议改为组合键";
  }
  return null;
}

export function shortcutsEquivalent(left: string, right: string): boolean {
  return normalizeShortcutValue(left) === normalizeShortcutValue(right);
}

const DISPLAY_NAMES = new Map<string, string>([
  [RIGHT_ALT_SHORTCUT, "Right-Alt"],
  ["ControlLeft", "Left-Ctrl"],
  ["ControlRight", "Right-Ctrl"],
  ["ShiftLeft", "Left-Shift"],
  ["ShiftRight", "Right-Shift"],
  ["AltLeft", "Left-Alt"],
  ["AltRight", "Right-Alt"],
  ["MetaLeft", "Left-Win"],
  ["MetaRight", "Right-Win"],
  ["Space", "Space"],
  ["ContextMenu", "Menu"],
  ["XButton1", "Mouse-1"],
  ["XButton2", "Mouse-2"],
  ["MButton", "Mouse-Middle"],
  ["BrowserBack", "Browser-Back"],
  ["BrowserForward", "Browser-Forward"],
  ["ArrowUp", "Up"],
  ["ArrowDown", "Down"],
  ["ArrowLeft", "Left"],
  ["ArrowRight", "Right"],
]);

function displayName(code: string): string {
  const named = DISPLAY_NAMES.get(code);
  if (named) return named;
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

export function formatShortcutDisplay(value: string, platform: ShortcutPlatform = "windows"): string {
  return normalizeShortcutValue(value)
    .split("+")
    .filter(Boolean)
    .map((code) => platform === "macos"
      ? ({ MetaLeft: "Command", MetaRight: "Command", AltLeft: "Option", AltRight: "Option", right_alt: "Option", ControlLeft: "Control", ControlRight: "Control", ShiftLeft: "Shift", ShiftRight: "Shift" } as Record<string, string>)[code] ?? displayName(code)
      : displayName(code))
    .join(" + ");
}
