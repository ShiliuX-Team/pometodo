/** 右键统一顺序：文字编辑 → 落点相关选区 → 既有业务菜单 → 禁止网页默认菜单。 */
export interface ContextMenuInvocation {
  target: EventTarget | null;
  button?: number;
  clientX?: number;
  clientY?: number;
}

type SelectionOrigin = "pointer" | "keyboard" | "target";
const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "month", "time", "week"]);

/** 不依赖当前 window 的 instanceof，兼容 Text 落点及其他 document 的节点。 */
export function contextMenuTargetElement(target: EventTarget | null): Element | null {
  const node = target as Node | null;
  return node?.nodeType === 1 ? node as Element : node?.parentElement ?? null;
}

export function isTextEditingTarget(target: EventTarget | null): boolean {
  const element = contextMenuTargetElement(target);
  if (!element) return false;
  const tag = element.tagName.toLowerCase();
  if (tag === "textarea") return !(element as HTMLTextAreaElement).disabled;
  if (tag === "input") {
    const input = element as HTMLInputElement;
    return !input.disabled && TEXT_INPUT_TYPES.has(input.type || input.getAttribute("type")?.toLowerCase() || "text");
  }
  // 最近的有效枚举值决定继承，false 岛不能被更外层的 true 重新放行。
  for (let current: Element | null = element; current; current = current.parentElement) {
    const value = current.getAttribute("contenteditable")?.toLowerCase();
    if (value === "false") return false;
    if (value === "" || value === "true" || value === "plaintext-only") return true;
  }
  return false;
}

function nodeDocument(node: Node | null): Document | null {
  return node?.nodeType === 9 ? node as Document : node?.ownerDocument ?? null;
}

/** 鼠标按文字矩形命中；键盘按当前焦点；click 拖选保护只确认选区与落点节点相交。 */
export function hasRelatedTextSelection(
  event: ContextMenuInvocation,
  origin: SelectionOrigin = event.button === 2 ? "pointer" : "keyboard",
): boolean {
  const element = contextMenuTargetElement(event.target);
  const doc = element?.ownerDocument;
  if (!element || !doc) return false;
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount || !selection.toString().trim()) return false;
  if (nodeDocument(selection.anchorNode) !== doc || nodeDocument(selection.focusNode) !== doc) return false;
  const focus = doc.activeElement;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    if (nodeDocument(range.startContainer) !== doc || nodeDocument(range.endContainer) !== doc) continue;
    if (!range.intersectsNode(element)) continue;
    if (origin === "target") return true;
    if (origin === "keyboard") {
      if (focus && (focus === element || focus.contains(element) || element.contains(focus)) && range.intersectsNode(focus)) return true;
      continue;
    }
    if (event.clientX === undefined || event.clientY === undefined) continue;
    if (Array.from(range.getClientRects()).some(rect => rect.right > rect.left && rect.bottom > rect.top
      && event.clientX! >= rect.left && event.clientX! <= rect.right && event.clientY! >= rect.top && event.clientY! <= rect.bottom)) return true;
  }
  return false;
}

export function shouldUseNativeContextMenu(event: ContextMenuInvocation, origin?: SelectionOrigin): boolean {
  return isTextEditingTarget(event.target) || hasRelatedTextSelection(event, origin);
}

/** document 冒泡在 React root/Portal 业务处理之后运行，不接管任何底层按键。 */
export function installContextMenuFallback(doc: Document): () => void {
  const fallback = (event: MouseEvent) => {
    if (!event.defaultPrevented && !shouldUseNativeContextMenu(event)) event.preventDefault();
  };
  doc.addEventListener("contextmenu", fallback);
  return () => doc.removeEventListener("contextmenu", fallback);
}
