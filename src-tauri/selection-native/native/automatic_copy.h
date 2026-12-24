#pragma once
// Stable gesture cursor values shared by the Rust worker and additive native ABI.
enum LabCursorKind { LabCursorUnknown = 0, LabCursorArrow = 1, LabCursorText = 2, LabCursorHand = 3 };
enum LabPointKind { LabPointUnknown = 0, LabPointText = 1, LabPointImage = 2, LabPointObject = 3 };
struct LabAutomaticCopyEvidence {
    int down_cursor = LabCursorUnknown, up_cursor = LabCursorUnknown;
    LabPointKind down_point = LabPointUnknown, up_point = LabPointUnknown;
};
inline bool lab_automatic_copy_allowed(const LabAutomaticCopyEvidence& evidence) {
    return evidence.down_cursor == LabCursorText && evidence.up_cursor == LabCursorText &&
        evidence.down_point == LabPointText && evidence.up_point == LabPointText;
}
// The provider proves direct physical-point hits belong to this still-current
// gesture/window. Never climb an image/unknown hit to a focused Document as proof.
template<class Provider>
bool lab_prove_automatic_copy(Provider& provider, int down_cursor, int up_cursor) {
    if (down_cursor != LabCursorText || up_cursor != LabCursorText || !provider.valid()) return false;
    LabAutomaticCopyEvidence evidence{down_cursor, up_cursor};
    evidence.down_point = provider.point(0);
    if (evidence.down_point != LabPointText || !provider.valid()) return false;
    evidence.up_point = provider.point(1);
    return provider.valid() && lab_automatic_copy_allowed(evidence);
}
