export type TodoRecognitionTrigger = "clipboard" | "attachment";

export type TodoRecognitionSource =
  | { kind: "clipboard" }
  | { kind: "attachment"; id: string };

export function getTodoRecognitionSource(
  trigger: TodoRecognitionTrigger,
  attachmentPaths: string[],
): TodoRecognitionSource {
  if (trigger === "clipboard") return { kind: "clipboard" };
  const id = attachmentPaths[attachmentPaths.length - 1];
  return id ? { kind: "attachment", id } : { kind: "clipboard" };
}
