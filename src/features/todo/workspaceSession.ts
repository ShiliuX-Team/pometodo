import type { TodoFilter } from "../../contracts/todo";
import type { DisplayMode } from "./workspaceMode";

export interface WorkspaceReturnContext {
  status: TodoFilter;
  search: string;
  scrollTop: number;
}

export interface WorkspaceSession {
  entryReason: "temporary-editor" | null;
  returnMode: "quick" | null;
  returnContext: WorkspaceReturnContext | null;
  latestIntent: DisplayMode | null;
}

export function createWorkspaceSession(): WorkspaceSession {
  return { entryReason: null, returnMode: null, returnContext: null, latestIntent: null };
}

export function beginTemporaryWorkbench(context: WorkspaceReturnContext): WorkspaceSession {
  return {
    entryReason: "temporary-editor",
    returnMode: "quick",
    returnContext: { ...context },
    latestIntent: null,
  };
}

export function recordWorkspaceIntent(
  session: WorkspaceSession,
  input: { source: "manual" | "auto-resize" | "temporary-editor" | "programmatic-resize"; nextMode: DisplayMode },
): WorkspaceSession {
  if (session.entryReason !== "temporary-editor") return session;
  if (input.source === "temporary-editor" || input.source === "programmatic-resize") return session;
  return { ...session, latestIntent: input.nextMode };
}

export function resolveWorkspaceEditorExit(
  session: WorkspaceSession,
  { exited }: { exited: boolean },
): { session: WorkspaceSession; targetMode: "quick" | null; returnContext: WorkspaceReturnContext | null } {
  if (!exited) return { session, targetMode: null, returnContext: null };
  const shouldReturn = session.entryReason === "temporary-editor" && session.latestIntent === null;
  return {
    session: createWorkspaceSession(),
    targetMode: shouldReturn ? session.returnMode : null,
    returnContext: shouldReturn && session.returnContext ? { ...session.returnContext } : null,
  };
}
