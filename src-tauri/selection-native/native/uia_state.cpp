#include "uia_state.h"
void lab_uia_record_pattern(LabUiaDiagnostics& d, int32_t hr, bool present) {
    ++d.pattern_attempts; d.last_pattern_hresult = hr;
    if (hr >= 0 && present) ++d.pattern_successes;
}
void lab_uia_record_selection(LabUiaDiagnostics& d, int32_t hr, bool present) {
    ++d.selection_calls;
    if (d.gap_reason != 10) d.last_selection_hresult = hr;
    if (hr >= 0 && present) ++d.selection_successes;
}
void lab_uia_record_range_access(LabUiaDiagnostics& d, int32_t hr, bool available) {
    if (hr < 0 || !available) {
        // Keep a shallower access failure only until a bounding operation provides
        // more specific evidence. Do not erase deeper geometry diagnostics.
        if (d.bounding_calls == 0) d.gap_reason = 10;
        d.last_selection_hresult = hr;
    }
}
void lab_uia_record_text(LabUiaDiagnostics& d, int32_t hr, bool nonempty) {
    d.last_text_hresult = hr;
    if (hr >= 0 && nonempty) ++d.nonempty_ranges;
}
void lab_uia_record_bounds(LabUiaDiagnostics& d, int32_t hr, uint32_t values, uint32_t total, uint32_t accepted, int gap) {
    ++d.bounding_calls; d.bounding_last_hresult = hr;
    d.array_values += values; d.rect_total += total;
    d.rect_accepted += accepted; d.rect_rejected += total - accepted;
    d.gap_reason = gap;
}
int lab_uia_gap_reason(const LabUiaDiagnostics& d) {
    if (d.rect_accepted > 0) return 8;
    if (d.bounding_calls > 0) return d.gap_reason;
    if (d.gap_reason == 10) return 10;
    if (d.pattern_attempts == 0) return 0;
    if (d.pattern_successes == 0) return 1;
    if (d.selection_successes == 0) return 2;
    if (d.range_count == 0) return 3;
    return 4;
}
