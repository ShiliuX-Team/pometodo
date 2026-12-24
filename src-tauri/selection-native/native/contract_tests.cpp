#include "selection_core.h"
#include "copy_gate.h"
#include <windows.h>
#include <cassert>
#include <cstddef>
#include <iostream>
#include <thread>
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "ole32.lib")
int main() {
    {
        LabCopyGate held;
        assert(held.acquired());
        bool other_thread_acquired = true;
        std::thread other([&] { LabCopyGate gate; other_thread_acquired = gate.acquired(); });
        other.join();
        assert(!other_thread_acquired);
    }
    { LabCopyGate released; assert(released.acquired()); }
    static_assert(offsetof(LabResult, text) == 36);
    assert(lab_gesture_abi_version() == 1);
    static_assert(sizeof(LabResult) == 32808);
    static_assert(sizeof(LabDiagnostics) == 64);
    static_assert(offsetof(LabDiagnostics, target_pid) == 36);
    static_assert(offsetof(LabDiagnostics, hresult) == 60);
    static_assert(sizeof(LabUiaDiagnostics) == 88);
    static_assert(offsetof(LabUiaDiagnostics, last_pattern_hresult) == 80);
    static_assert(offsetof(LabUiaDiagnostics, last_text_hresult) == 84);
    static_assert(sizeof(LabSearchDiagnostics) == 144);
    static_assert(offsetof(LabSearchDiagnostics, min_width) == 88);
    static_assert(offsetof(LabSearchDiagnostics, geometry_rects_seen) == 120);
    static_assert(offsetof(LabSearchDiagnostics, walk_limit_hits) == 140);
    static_assert(sizeof(LabOwnershipDiagnostics) == 200);
    static_assert(offsetof(LabOwnershipDiagnostics, native_property_calls) == 40);
    static_assert(offsetof(LabOwnershipDiagnostics, last_unresolved_source) == 180);
    static_assert(offsetof(LabOwnershipDiagnostics, last_target_hresult) == 196);
    assert(lab_get_diagnostics(nullptr) == -1);
    LabDiagnostics diagnostics{};
    LabResult result{};
    assert(lab_capture(0, 88, &result) == -1);
    assert(lab_get_diagnostics(&diagnostics) == 1);
    assert(diagnostics.version == 1 && diagnostics.struct_size == 64);
    assert(diagnostics.request_id == 88 && diagnostics.reason == 2 && diagnostics.capture_status == -1);
    LabUiaDiagnostics uia{};
    assert(lab_get_uia_diagnostics(&uia) == 1);
    assert(uia.version == 1 && uia.struct_size == 88 && uia.request_id == 88);
    assert(uia.pattern_attempts == 0 && uia.gap_reason == 0);
    LabSearchDiagnostics search{};
    assert(lab_get_search_diagnostics(&search) == 1 && search.request_id == 88 && search.version == 1 && search.struct_size == 144);
    assert(lab_capture_at(0, 91, -100, 30, 40, 50, &result) == -1);
    assert(lab_capture_gesture(0, 91, -100, 30, 40, 50, 2, 2, &result) == -1);
    assert(lab_get_search_diagnostics(&search) == 1 && search.request_id == 91 && search.point_requests == 0);
    assert(lab_capture(0, 92, &result) == -1);
    assert(lab_get_search_diagnostics(&search) == 1 && search.request_id == 92 && search.point_requests == 0 && search.candidates == 0);
    LabOwnershipDiagnostics ownership{};
    assert(lab_get_ownership_diagnostics(&ownership) == 1 && ownership.request_id == 92 && ownership.version == 1 && ownership.struct_size == 200 && ownership.resolutions == 0);
    assert(lab_initialize() == 1);
    assert(lab_capture(0, 88, &result) == -2);
    assert(lab_get_diagnostics(&diagnostics) == 1);
    assert(diagnostics.reason == 4 && diagnostics.target_pid == 0 && diagnostics.stage == 2);
    assert(result.request_id == 88 && result.text_length == 0);
    // A valid hidden window belongs to this test, but is not the foreground window.
    HWND background = CreateWindowExW(0, L"STATIC", L"Synthetic fixture", WS_OVERLAPPEDWINDOW,
        0, 0, 200, 100, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
    assert(background != nullptr && background != GetForegroundWindow());
    assert(lab_capture(reinterpret_cast<int64_t>(background), 89, &result) == -2);
    assert(lab_get_diagnostics(&diagnostics) == 1);
    assert(diagnostics.reason == 5 && diagnostics.target_pid == GetCurrentProcessId());
    assert(diagnostics.foreground_pid != 0 && diagnostics.request_id == 89 && diagnostics.focused_pid == 0);
    DestroyWindow(background);
    assert(lab_capture(0, 90, nullptr) == -1);
    assert(lab_get_diagnostics(&diagnostics) == 1 && diagnostics.reason == 3);
    int wrong_thread = 0;
    std::thread worker([&] { wrong_thread = lab_capture(0, 99, &result); });
    worker.join();
    assert(wrong_thread == -1);
    lab_set_generation(100);
    assert(lab_capture_at(0, 99, 0, 0, 1, 1, &result) == -2);
    assert(result.text_length == 0);
    assert(lab_get_diagnostics(&diagnostics) == 1 && diagnostics.reason == LAB_REASON_FOREGROUND_CHANGED);
    lab_set_generation(102);
    lab_set_generation(101); // Publishers may arrive out of order across threads.
    assert(lab_capture_at(0, 101, 0, 0, 1, 1, &result) == -2);
    assert(result.text_length == 0);
    assert(lab_get_diagnostics(&diagnostics) == 1 && diagnostics.reason == LAB_REASON_FOREGROUND_CHANGED);
    lab_shutdown();
    std::thread sta_worker([] {
        assert(SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)));
        assert(lab_initialize() == -1);
        LabDiagnostics d{};
        assert(lab_get_diagnostics(&d) == 1);
        assert(d.reason == LAB_REASON_INITIALIZE_FAILED && d.stage == LAB_STAGE_INITIALIZE);
        assert(d.hresult == RPC_E_CHANGED_MODE);
        lab_shutdown();
        CoUninitialize();
    });
    sta_worker.join();
    std::cout << "PASS: C ABI layout, invalid target vs foreground mismatch, PID diagnostics, empty output, owner-thread rejection\n";
}
