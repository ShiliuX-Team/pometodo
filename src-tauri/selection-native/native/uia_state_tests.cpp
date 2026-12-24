#include "uia_state.h"
#include <iostream>
#define CHECK(condition, message) do { if (!(condition)) { std::cerr << "FAIL: " << message << '\n'; return 1; } } while (0)
int main() {
    LabUiaDiagnostics d{};
    lab_uia_record_pattern(d, 0, false);
    CHECK(d.pattern_attempts == 1 && d.pattern_successes == 0 && d.last_pattern_hresult == 0, "S_OK plus null pattern must not count success");
    CHECK(lab_uia_gap_reason(d) == 1, "null pattern must report pattern gap");
    lab_uia_record_pattern(d, 0, true);
    lab_uia_record_selection(d, 0, false);
    CHECK(d.selection_calls == 1 && d.selection_successes == 0, "S_OK plus null range array must not count success");
    lab_uia_record_selection(d, 0, true);
    d.range_count = 1;
    lab_uia_record_text(d, static_cast<int32_t>(0x80004005u), false);
    CHECK(lab_uia_gap_reason(d) == 4 && d.last_text_hresult == static_cast<int32_t>(0x80004005u), "text failure is retained separately from empty selection");
    lab_uia_record_text(d, 0, true);
    lab_uia_record_bounds(d, static_cast<int32_t>(0x80004005u), 0, 0, 0, 5);
    lab_uia_record_pattern(d, static_cast<int32_t>(0x80004002u), false);
    CHECK(lab_uia_gap_reason(d) == 5 && d.bounding_calls == 1 && d.bounding_last_hresult == static_cast<int32_t>(0x80004005u), "later ancestor without pattern must not hide bounding failure");
    lab_uia_record_bounds(d, 0, 8, 2, 0, 7);
    CHECK(lab_uia_gap_reason(d) == 7 && d.array_values == 8 && d.rect_total == 2 && d.rect_rejected == 2, "all-filtered rectangles must remain identifiable");
    lab_uia_record_bounds(d, 0, 4, 1, 1, 8);
    CHECK(lab_uia_gap_reason(d) == 8 && d.rect_accepted == 1 && d.nonempty_ranges == 1, "usable geometry wins over prior failed ancestor evidence");
    LabUiaDiagnostics access{};
    lab_uia_record_pattern(access, 0, true);
    lab_uia_record_selection(access, 0, true);
    lab_uia_record_range_access(access, static_cast<int32_t>(0x80004005u), false);
    CHECK(lab_uia_gap_reason(access) == 10 && access.last_selection_hresult == static_cast<int32_t>(0x80004005u), "failed range length/access must not masquerade as empty selection");
    lab_uia_record_selection(access, 0, true);
    lab_uia_record_pattern(access, static_cast<int32_t>(0x80004002u), false);
    CHECK(lab_uia_gap_reason(access) == 10 && access.last_selection_hresult == static_cast<int32_t>(0x80004005u), "later ancestor success/failure must preserve range-access evidence");
    lab_uia_record_bounds(access, 0, 0, 0, 0, 6);
    CHECK(lab_uia_gap_reason(access) == 6, "deeper bounding evidence takes precedence over earlier range-access failure");
    std::cout << "PASS: actual UIA accumulation preserves deep geometry gaps, filtered counts, null-object failures, and HRESULTs\n";
}
