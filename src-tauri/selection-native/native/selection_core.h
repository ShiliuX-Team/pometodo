#pragma once
#include <stdint.h>
#ifdef LAB_BUILD
#define LAB_API __declspec(dllexport)
#else
#define LAB_API __declspec(dllimport)
#endif
// Physical desktop pixels. pos_level: 0=no trusted position, 1=approximate, 2=all-line UIA union.
// method: selection-hook API values 1=UIA, 3=MSAA, 99=clipboard.
typedef struct LabResult {
    uint64_t request_id;
    int32_t method, pos_level;
    int32_t left, top, right, bottom;
    int32_t text_length;
    uint16_t text[16385];
} LabResult;
// Additive diagnostics API. Read on the same owner thread immediately after capture.
typedef struct LabDiagnostics {
    uint64_t request_id;
    uint32_t version, struct_size;
    int32_t stage, reason, capture_status, method, pos_level;
    uint32_t target_pid, foreground_pid, focused_pid;
    int32_t retrieval_stage, last_retrieval_stage;
    uint32_t attempted_mask;
    int32_t hresult;
} LabDiagnostics;
enum LabDiagnosticStage {
    LAB_STAGE_NONE = 0, LAB_STAGE_INITIALIZE = 1, LAB_STAGE_TARGET = 2,
    LAB_STAGE_WIN32_PASSWORD = 3, LAB_STAGE_FOCUS = 4, LAB_STAGE_RETRIEVAL = 5,
    LAB_STAGE_RESULT = 6, LAB_STAGE_SHUTDOWN = 7
};
enum LabDiagnosticReason {
    LAB_REASON_NONE = 0, LAB_REASON_INITIALIZED = 1, LAB_REASON_NOT_INITIALIZED = 2,
    LAB_REASON_INVALID_ARGUMENT = 3, LAB_REASON_INVALID_TARGET = 4,
    LAB_REASON_FOREGROUND_CHANGED = 5, LAB_REASON_FOCUS_PID_MISMATCH = 6,
    LAB_REASON_PASSWORD = 7, LAB_REASON_NO_TEXT = 8, LAB_REASON_TEXT_NO_GEOMETRY = 9,
    LAB_REASON_SUCCESS = 10, LAB_REASON_EXCEPTION = 11, LAB_REASON_INITIALIZE_FAILED = 12,
    LAB_REASON_SHUTDOWN = 13
};
typedef struct LabUiaDiagnostics {
    uint64_t request_id;
    uint32_t version, struct_size;
    uint32_t pattern_attempts, pattern_successes;
    uint32_t selection_calls, selection_successes, range_count, nonempty_ranges;
    uint32_t bounding_calls;
    int32_t bounding_last_hresult;
    uint32_t array_values, rect_total, rect_accepted, rect_rejected;
    int32_t gap_reason, focus_root_proof;
    uint32_t focus_ancestor_steps;
    int32_t last_selection_hresult, last_pattern_hresult, last_text_hresult;
} LabUiaDiagnostics;
typedef struct LabSearchDiagnostics {
    uint64_t request_id;
    uint32_t version, struct_size, point_requests, point_hit_successes, candidates;
    uint32_t native_root_rejected, password_rejected, ancestry_unresolved, selection_attempts, point_successes;
    int32_t result_source, last_point_hresult;
    uint32_t raw_ancestor_steps, control_ancestor_steps;
    uint32_t rect_nonfinite, rect_width_le_one, rect_height_nonpositive, rect_height_ge_100, rect_int_range, array_invalid;
    double min_width, max_width, min_height, max_height;
    uint32_t geometry_rects_seen, point_calls_skipped, stale_rejected;
    int32_t last_candidate_hresult;
    uint32_t candidate_duplicates, walk_limit_hits;
} LabSearchDiagnostics;
typedef struct LabOwnershipDiagnostics {
    uint64_t request_id;
    uint32_t version, struct_size, resolutions;
    int32_t last_candidate_source, last_control_type, last_proof, last_reason, last_hresult;
    uint32_t native_property_calls, native_property_failures, native_absent, native_invalid, native_same_root, native_foreign_root;
    uint32_t target_element_calls, target_element_failures, compare_calls, compare_failures, identity_matches;
    uint32_t raw_walker_calls, raw_walker_failures, control_walker_calls, control_walker_failures;
    uint32_t raw_parent_calls, raw_parent_failures, control_parent_calls, control_parent_failures;
    uint32_t reached_top, depth_limits, unresolved;
    int32_t last_native_hresult, last_compare_hresult, last_walker_hresult, last_parent_hresult;
    uint32_t raw_steps, control_steps, password_checks, password_rejections, password_property_failures;
    int32_t last_password_hresult;
    uint32_t stale_rejections, control_type_failures;
    int32_t last_control_type_hresult, last_unresolved_source, last_unresolved_control_type, last_unresolved_reason, last_unresolved_hresult, last_target_hresult;
} LabOwnershipDiagnostics;
#ifdef __cplusplus
extern "C" {
#endif
LAB_API int lab_initialize(void);
LAB_API void lab_shutdown(void);
// Thread-safe generation publication. It cancels future stages without skipping restoration.
LAB_API void lab_set_generation(uint64_t generation);
// 1=found, 0=empty, -1=arguments/thread/init, -2=target mismatch, -3=password, -4=exception.
LAB_API int lab_capture(int64_t hwnd, uint64_t request_id, LabResult* out);
LAB_API int lab_capture_at(int64_t hwnd, uint64_t request_id, int32_t down_x, int32_t down_y, int32_t up_x, int32_t up_y, LabResult* out);
// Additive ABI v1: physical points and cursor kinds from one worker gesture.
// Cursor: 0 unknown, 1 arrow, 2 I-beam, 3 hand. Unknown never enables automatic copy.
LAB_API uint32_t lab_gesture_abi_version(void);
LAB_API int lab_capture_gesture(int64_t hwnd, uint64_t request_id, int32_t down_x, int32_t down_y,
    int32_t up_x, int32_t up_y, int32_t down_cursor, int32_t up_cursor, LabResult* out);
LAB_API int lab_get_diagnostics(LabDiagnostics* out);
LAB_API int lab_get_uia_diagnostics(LabUiaDiagnostics* out);
LAB_API int lab_get_search_diagnostics(LabSearchDiagnostics* out);
LAB_API int lab_get_ownership_diagnostics(LabOwnershipDiagnostics* out);
#ifdef __cplusplus
}
#endif
