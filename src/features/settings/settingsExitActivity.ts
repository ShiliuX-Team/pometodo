export interface SettingsExitActivity { draftOpen: boolean; busy: boolean }

/** 只汇总是否有未提交内容，不读取或传递任何草稿正文。 */
export function settingsExitActivity(input: {
  keyDraft?: string; quickDueEditor?: unknown; categoryDraft?: boolean; statusDraft?: boolean;
  directoryPreview?: unknown; importPreview?: unknown; confirm?: unknown;
  opacityDraft?: number | null; savedOpacity?: number; opacityPending?: boolean; saving?: boolean; selectionBusy?: boolean;
  feedback?: SettingsExitActivity;
}): SettingsExitActivity {
  return {
    draftOpen: Boolean(input.keyDraft || input.quickDueEditor || input.categoryDraft || input.statusDraft || input.directoryPreview || input.importPreview || input.confirm || input.feedback?.draftOpen || (input.opacityDraft != null && input.opacityDraft !== input.savedOpacity)),
    busy: Boolean(input.saving || input.selectionBusy || input.opacityPending || input.feedback?.busy),
  };
}

export function categoryExitDraft(categories: { originalName: string; displayName: string }[], drafts: Record<string, string>, adding: boolean, localOrder: string[] | null) {
  return adding || categories.some(row => (drafts[row.originalName] ?? row.displayName) !== row.displayName) || (localOrder !== null && localOrder.join("\0") !== categories.map(row => row.originalName).join("\0"));
}

export function statusExitDraft(drafts: Record<string, string>, labels: Record<string, unknown>, defaults: Record<string, string>, draftOrder: string[], order: string[]) {
  return Object.keys(defaults).some(key => drafts[key] !== (labels[key] || defaults[key])) || draftOrder.join("\0") !== order.join("\0");
}

export function feedbackExitActivity(state: { draft: string; images: unknown[]; sending: boolean; preparingImages: boolean }): SettingsExitActivity {
  return { draftOpen: Boolean(state.draft || state.images.length), busy: state.sending || state.preparingImages };
}
