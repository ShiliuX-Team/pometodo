#define LAB_BUILD
#include "selection_core.h"
#include "core/engine.h"
#include "focus_policy.h"
#include "uia_diagnostics.h"
#include "uia_state.h"
#include "pointer_search.h"
#include "search_state.h"
#include "ownership.h"
#include "automatic_copy.h"
#include <algorithm>
#include <memory>
#include <cstring>
#include <atomic>
bool lab_target_valid();

namespace {
std::atomic<uint64_t> current_generation{0};
std::atomic<bool> generation_enabled{false};
thread_local IUIAutomation* automation = nullptr;
thread_local std::unique_ptr<SelectionEngine> engine;
thread_local HWND target = nullptr;
thread_local bool apartment_owned = false;
thread_local LabDiagnostics diagnostics{};
thread_local LabUiaDiagnostics uia_diagnostics{};
thread_local int target_rejection_reason = 0;
thread_local LabSearchState search_state;
thread_local bool pointer_enabled = false;
thread_local POINT pointer_points[2]{};
thread_local int pointer_cursors[2]{};
thread_local LabOwnershipDiagnostics ownership_diagnostics{};
thread_local std::unique_ptr<LabOwnershipResolver> ownership;
HWND root(HWND hwnd) { return hwnd ? GetAncestor(hwnd, GA_ROOT) : nullptr; }
void reset_diagnostics(uint64_t request_id) {
    ownership.reset();
    diagnostics = {};
    diagnostics.request_id = request_id;
    diagnostics.version = 1;
    diagnostics.struct_size = sizeof(LabDiagnostics);
    uia_diagnostics = {};
    uia_diagnostics.request_id = request_id;
    uia_diagnostics.version = 1;
    uia_diagnostics.struct_size = sizeof(LabUiaDiagnostics);
    target_rejection_reason = 0;
    search_state.reset(request_id);
    ownership_diagnostics = {};
    ownership_diagnostics.request_id = request_id;
    ownership_diagnostics.version = 1;
    ownership_diagnostics.struct_size = sizeof(LabOwnershipDiagnostics);
}
int finish(int reason, int status) {
    diagnostics.reason = reason;
    diagnostics.capture_status = status;
    target = nullptr;
    ownership.reset();
    return status;
}
}

namespace {
HCURSOR lab_cursor_handle(int kind) {
    if (kind == LabCursorText) return LoadCursorW(nullptr, IDC_IBEAM);
    if (kind == LabCursorArrow) return LoadCursorW(nullptr, IDC_ARROW);
    if (kind == LabCursorHand) return LoadCursorW(nullptr, IDC_HAND);
    return nullptr;
}
struct AutomaticCopyProvider {
    bool valid() { return lab_target_valid(); }
    LabPointKind point(unsigned index) {
        Microsoft::WRL::ComPtr<IUIAutomationElement> element;
        if (!automation || !ownership || !valid() ||
            FAILED(automation->ElementFromPoint(pointer_points[index], element.GetAddressOf())) || !element) return LabPointUnknown;
        // Reuse the same password/native-root/target-identity resolver as real
        // selection reads. A control type or matching PID alone is not ownership.
        if (ownership->resolve(element.Get(), index == 0 ? 2 : 5).proof == LabOwnershipNone || !valid()) return LabPointUnknown;
        CONTROLTYPEID type = 0;
        if (FAILED(element->get_CurrentControlType(&type))) return LabPointUnknown;
        if (type == UIA_TextControlTypeId || type == UIA_EditControlTypeId) return LabPointText;
        return type == UIA_ImageControlTypeId ? LabPointImage : LabPointObject;
    }
};
}
// Called only at the clipboard fallback boundary, after UIA and MSAA failed.
// Explicit lab_capture has no automatic gesture and keeps its compatibility path.
bool lab_pointer_copy_allowed() {
    if (!pointer_enabled) return true;
    AutomaticCopyProvider provider;
    return lab_prove_automatic_copy(provider, pointer_cursors[0], pointer_cursors[1]);
}

bool lab_try_pointer_selection(IUIAutomation* client, HWND hwnd, bool primary_found,
    bool primary_exact, const std::function<bool(IUIAutomationElement*)>& selected) {
    if (primary_found) search_state.value.result_source = 1;
    if (!primary_exact && !pointer_enabled) { ++search_state.value.point_calls_skipped; return false; }
    return lab_run_pointer_search(client, hwnd, pointer_points, search_state.value, primary_exact,
        [](IUIAutomationElement* element, int source) {
            return ownership ? ownership->resolve(element, source) : LabOwnershipResult{};
        },
        [] { return lab_target_valid(); }, selected);
}
void lab_search_geometry_rect(const double* rect) { search_state.record_rect(rect); }
void lab_search_array_invalid() { ++search_state.value.array_invalid; }

extern "C" int lab_get_search_diagnostics(LabSearchDiagnostics* out) {
    if (!out) return -1;
    if (search_state.value.version == 0) search_state.reset(0);
    *out = search_state.value;
    return 1;
}
extern "C" int lab_get_ownership_diagnostics(LabOwnershipDiagnostics* out) {
    if (!out) return -1;
    if (ownership_diagnostics.version == 0) {
        ownership_diagnostics.version = 1;
        ownership_diagnostics.struct_size = sizeof(LabOwnershipDiagnostics);
    }
    *out = ownership_diagnostics;
    return 1;
}

extern "C" int lab_get_diagnostics(LabDiagnostics* out) {
    if (!out) return -1;
    if (diagnostics.version == 0) reset_diagnostics(0);
    *out = diagnostics;
    return 1;
}
extern "C" int lab_get_uia_diagnostics(LabUiaDiagnostics* out) {
    if (!out) return -1;
    if (uia_diagnostics.version == 0) reset_diagnostics(0);
    *out = uia_diagnostics;
    out->gap_reason = lab_uia_gap_reason(*out);
    return 1;
}

void lab_uia_pattern_result(int32_t hr, bool has_pattern) {
    lab_uia_record_pattern(uia_diagnostics, hr, has_pattern);
}
void lab_uia_selection_result(int32_t hr, bool has_ranges) {
    lab_uia_record_selection(uia_diagnostics, hr, has_ranges);
}
void lab_uia_range_count(int count) { if (count > 0) uia_diagnostics.range_count += count; }
void lab_uia_range_access(int32_t hr, bool available) { lab_uia_record_range_access(uia_diagnostics, hr, available); }
void lab_uia_text_result(int32_t hr, bool nonempty) {
    lab_uia_record_text(uia_diagnostics, hr, nonempty);
}
void lab_uia_bounds_result(int32_t hr, uint32_t values, uint32_t total, uint32_t accepted, int gap) {
    lab_uia_record_bounds(uia_diagnostics, hr, values, total, accepted, gap);
}

void lab_note_engine_stage(int stage) {
    diagnostics.retrieval_stage = stage;
    if (stage > 0 && stage < 6) {
        diagnostics.last_retrieval_stage = stage;
        diagnostics.attempted_mask |= 1u << stage;
    }
}

// Used by the adapted engine before accessibility work and every clipboard stage.
extern "C" void lab_set_generation(uint64_t generation) {
    auto current = current_generation.load(std::memory_order_acquire);
    while (current < generation && !current_generation.compare_exchange_weak(
        current, generation, std::memory_order_acq_rel, std::memory_order_acquire)) {}
    generation_enabled.store(true, std::memory_order_release);
}
bool lab_target_valid() {
    if (generation_enabled.load(std::memory_order_acquire) && current_generation.load(std::memory_order_acquire) != diagnostics.request_id) {
        diagnostics.reason = LAB_REASON_FOREGROUND_CHANGED;
        target_rejection_reason = diagnostics.reason;
        return false;
    }
    DWORD foreground_pid = 0;
    const HWND foreground = GetForegroundWindow();
    GetWindowThreadProcessId(foreground, &foreground_pid);
    diagnostics.foreground_pid = foreground_pid;
    // Once a request becomes stale, later engine checks must not replace its first
    // verified rejection with a different observation or resurrect the request.
    if (target_rejection_reason) { diagnostics.reason = target_rejection_reason; return false; }
    if (!target || !IsWindow(target)) {
        diagnostics.reason = LAB_REASON_INVALID_TARGET;
        target_rejection_reason = diagnostics.reason;
        return false;
    }
    DWORD target_pid = 0;
    GetWindowThreadProcessId(target, &target_pid);
    diagnostics.target_pid = target_pid;
    if (root(foreground) != root(target)) {
        diagnostics.reason = LAB_REASON_FOREGROUND_CHANGED;
        target_rejection_reason = diagnostics.reason;
        return false;
    }
    return true;
}

extern "C" int lab_initialize() {
    reset_diagnostics(0);
    diagnostics.stage = LAB_STAGE_INITIALIZE;
    if (engine) return finish(LAB_REASON_INITIALIZED, 1);
    const HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr)) { diagnostics.hresult = hr; return finish(LAB_REASON_INITIALIZE_FAILED, -1); }
    apartment_owned = true;
    HRESULT created = CoCreateInstance(CLSID_CUIAutomation, nullptr, CLSCTX_INPROC_SERVER,
        IID_PPV_ARGS(&automation));
    if (FAILED(created)) { CoUninitialize(); apartment_owned = false; diagnostics.hresult = created; return finish(LAB_REASON_INITIALIZE_FAILED, -1); }
    engine = std::make_unique<SelectionEngine>(automation);
    return finish(LAB_REASON_INITIALIZED, 1);
}

extern "C" void lab_shutdown() {
    target = nullptr;
    ownership.reset();
    engine.reset();
    if (automation) automation->Release();
    automation = nullptr;
    if (apartment_owned) CoUninitialize();
    apartment_owned = false;
    diagnostics.stage = LAB_STAGE_SHUTDOWN;
    finish(LAB_REASON_SHUTDOWN, 0);
}

static int capture_impl(int64_t hwnd_value, uint64_t request_id, LabResult* out) {
    reset_diagnostics(request_id);
    diagnostics.stage = LAB_STAGE_TARGET;
    if (!out) return finish(LAB_REASON_INVALID_ARGUMENT, -1);
    std::memset(out, 0, sizeof(*out));
    out->request_id = request_id;
    if (!engine || !automation) return finish(LAB_REASON_NOT_INITIALIZED, -1);
    target = reinterpret_cast<HWND>(static_cast<intptr_t>(hwnd_value));
    if (!lab_target_valid()) return finish(diagnostics.reason, -2);
    try {
        ownership = std::make_unique<LabOwnershipResolver>(automation, target, ownership_diagnostics, [] { return lab_target_valid(); });
        DWORD expected_pid = 0;
        GetWindowThreadProcessId(target, &expected_pid);
        diagnostics.stage = LAB_STAGE_WIN32_PASSWORD;
        GUITHREADINFO gui{}; gui.cbSize = sizeof(gui);
        const DWORD target_thread = GetWindowThreadProcessId(target, nullptr);
        if (GetGUIThreadInfo(target_thread, &gui) && gui.hwndFocus) {
            wchar_t class_name[128]{};
            GetClassNameW(gui.hwndFocus, class_name, 128);
            if ((_wcsicmp(class_name, L"Edit") == 0) && (GetWindowLongPtrW(gui.hwndFocus, GWL_STYLE) & ES_PASSWORD)) {
                return finish(LAB_REASON_PASSWORD, -3);
            }
        }
        IUIAutomationElement* focused = nullptr;
        diagnostics.stage = LAB_STAGE_FOCUS;
        HRESULT focus_hr = automation->GetFocusedElement(&focused);
        if (SUCCEEDED(focus_hr) && focused) {
            int focused_pid = 0;
            BOOL is_password = FALSE;
            const HRESULT pid_hr = focused->get_CurrentProcessId(&focused_pid);
            if (FAILED(pid_hr)) diagnostics.hresult = pid_hr;
            diagnostics.focused_pid = focused_pid > 0 ? static_cast<uint32_t>(focused_pid) : 0;
            const HRESULT password_hr = focused->get_CurrentIsPassword(&is_password);
            if (!lab_password_read_allowed(password_hr, is_password != FALSE)) { focused->Release(); return finish(LAB_REASON_PASSWORD, -3); }
            bool owner_allowed = lab_focus_owner_allowed(expected_pid, diagnostics.focused_pid,
                reinterpret_cast<intptr_t>(root(target)), 0);
            LabOwnershipResult owner_result{};
            if (focused_pid == static_cast<int>(expected_pid)) uia_diagnostics.focus_root_proof = 1;
            else {
                const uint32_t previous_steps = ownership_diagnostics.raw_steps + ownership_diagnostics.control_steps;
                owner_result = ownership->resolve(focused, 1);
                uia_diagnostics.focus_ancestor_steps += ownership_diagnostics.raw_steps + ownership_diagnostics.control_steps - previous_steps;
                owner_allowed = owner_result.proof != LabOwnershipNone;
                uia_diagnostics.focus_root_proof = owner_allowed ? 2 : (owner_result.reason == LabOwnerForeignRoot ? 3 : 4);
            }
            focused->Release();
            if (!owner_allowed && (owner_result.reason == LabOwnerPassword || owner_result.reason == LabOwnerPasswordFailed)) return finish(LAB_REASON_PASSWORD, -3);
            if (!owner_allowed && owner_result.reason == LabOwnerStale) return finish(diagnostics.reason, -2);
            if (!owner_allowed) return finish(LAB_REASON_FOCUS_PID_MISMATCH, -2);
        } else if (FAILED(focus_hr)) {
            diagnostics.hresult = focus_hr;
        }
        if (!lab_target_valid()) return finish(diagnostics.reason, -2);
        SelectionConfigSnapshot config;
        config.triggeredByUser = !pointer_enabled;
        config.mouseDownCursor = lab_cursor_handle(pointer_cursors[0]);
        config.mouseUpCursor = lab_cursor_handle(pointer_cursors[1]);
        config.clipboardSequence = GetClipboardSequenceNumber();
        config.includeClipboardDelayRead = {"acrobat", "acrord32"};
        TextSelectionInfo selection;
        diagnostics.stage = LAB_STAGE_RETRIEVAL;
        const bool found = engine->GetSelectedText(target, selection, config, ClipboardLockMode::TryOnly, nullptr);
        if (!lab_target_valid()) return finish(diagnostics.reason, -2);
        diagnostics.stage = LAB_STAGE_RESULT;
        if (!found || selection.text.empty()) return finish(LAB_REASON_NO_TEXT, 0);
        size_t length = std::min(selection.text.size(), size_t(16384));
        if (length && selection.text[length - 1] >= 0xd800 && selection.text[length - 1] <= 0xdbff) --length;
        out->text_length = static_cast<int32_t>(length);
        std::memcpy(out->text, selection.text.data(), length * sizeof(uint16_t));
        out->method = static_cast<int32_t>(selection.method);
        diagnostics.method = out->method;
        if (selection.posLevel == SelectionPositionLevel::Full) {
            out->pos_level = 2;
            out->left = selection.startTop.x; out->top = selection.startTop.y;
            out->right = selection.endBottom.x; out->bottom = selection.endBottom.y;
        }
        diagnostics.pos_level = out->pos_level;
        return finish(out->pos_level == 2 ? LAB_REASON_SUCCESS : LAB_REASON_TEXT_NO_GEOMETRY, 1);
    } catch (...) {
        target = nullptr;
        std::memset(out, 0, sizeof(*out)); out->request_id = request_id;
        return finish(LAB_REASON_EXCEPTION, -4);
    }
}

extern "C" int lab_capture(int64_t hwnd, uint64_t request_id, LabResult* out) {
    pointer_enabled = false;
    pointer_points[0] = pointer_points[1] = {};
    pointer_cursors[0] = pointer_cursors[1] = LabCursorUnknown;
    return capture_impl(hwnd, request_id, out);
}
extern "C" int lab_capture_at(int64_t hwnd, uint64_t request_id, int32_t down_x, int32_t down_y,
    int32_t up_x, int32_t up_y, LabResult* out) {
    pointer_enabled = true;
    pointer_points[0] = {down_x, down_y}; pointer_points[1] = {up_x, up_y};
    // Older automatic callers cannot prove their cursor snapshots. UIA/MSAA
    // selection reads still work; automatic copy must remain disabled.
    pointer_cursors[0] = pointer_cursors[1] = LabCursorUnknown;
    return capture_impl(hwnd, request_id, out);
}
extern "C" uint32_t lab_gesture_abi_version() { return 1; }
extern "C" int lab_capture_gesture(int64_t hwnd, uint64_t request_id, int32_t down_x, int32_t down_y,
    int32_t up_x, int32_t up_y, int32_t down_cursor, int32_t up_cursor, LabResult* out) {
    pointer_enabled = true;
    pointer_points[0] = {down_x, down_y}; pointer_points[1] = {up_x, up_y};
    pointer_cursors[0] = down_cursor; pointer_cursors[1] = up_cursor;
    return capture_impl(hwnd, request_id, out);
}
