import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "./app/AppShell";
import { FloatingBall } from "./app/FloatingBall";
import { ContextMenu } from "./app/ContextMenu";
import { installContextMenuFallback } from "./app/contextMenuPolicy";
import {SelectionCaptureWindow} from './features/selection-capture/SelectionCaptureWindow';

const root = document.getElementById("root");
if (!root) throw new Error("PomeTodo root element is missing");
const platform = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
document.documentElement.dataset.platform = /Macintosh|Mac OS X|MacIntel/.test(platform) ? "macos" : "other";
const windowKind = new URLSearchParams(location.search).get("window");
if (windowKind) document.documentElement.dataset.window = windowKind;
installContextMenuFallback(document);
createRoot(root).render(<StrictMode>{windowKind?.startsWith('selection-') ? <SelectionCaptureWindow/> : windowKind === "floating" ? <FloatingBall/> : windowKind === "context-menu" ? <ContextMenu/> : <AppShell />}</StrictMode>);
