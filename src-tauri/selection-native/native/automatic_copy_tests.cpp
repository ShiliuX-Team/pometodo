// Runs the real bridge configuration and upstream retrieval dispatcher with fake
// accessibility/clipboard boundaries. No window, input, COM or clipboard APIs run.
#include "core/engine.h"
#include "lib/clipboard.h"
#include <iostream>
#include <mutex>
#include <vector>
#ifdef LAB_AUTOMATIC_COPY_POLICY
#include "automatic_copy.h"
#endif
static bool pointer_enabled = true;
static TextRetrievalResult uia_result = TextRetrievalResult::Unavailable;
static TextRetrievalResult msaa_result = TextRetrievalResult::Unavailable;
static CONTROLTYPEID focus_type = UIA_DocumentControlTypeId;
static int copies = 0, writes = 0;
static DWORD fake_sequence = 10;
static bool fake_ctrl_down = false, fake_backup_complete = true, fake_target_copies = true;
static std::wstring fake_clipboard = L"synthetic original clipboard";
static std::mutex g_clipboard_mutex;
static HCURSOR FixtureLoadCursorW(HINSTANCE, LPCWSTR resource) { return reinterpret_cast<HCURSOR>(const_cast<wchar_t*>(resource)); }
static DWORD FixtureClipboardSequence() { return fake_sequence; }
static BOOL FixtureOpenClipboard(HWND) { return TRUE; }
static BOOL FixtureCloseClipboard() { return TRUE; }
static BOOL FixtureEmptyClipboard() { ++writes; ++fake_sequence; fake_clipboard.clear(); return TRUE; }
static SHORT FixtureAsyncKeyState(int key) { return fake_ctrl_down && key == VK_CONTROL ? static_cast<SHORT>(0x8000) : 0; }
static void FixtureSleep(DWORD) {}
static UINT FixtureSendInput(UINT count, INPUT*, int) {
    ++copies;
    if (fake_target_copies) { ++writes; ++fake_sequence; fake_clipboard = L"synthetic copied text"; }
    return count;
}
#define LoadCursorW FixtureLoadCursorW
#define GetClipboardSequenceNumber FixtureClipboardSequence
#define OpenClipboard FixtureOpenClipboard
#define CloseClipboard FixtureCloseClipboard
#define EmptyClipboard FixtureEmptyClipboard
#define GetAsyncKeyState FixtureAsyncKeyState
#define Sleep FixtureSleep
#define SendInput FixtureSendInput
struct LabCopyGate { bool acquired() { return true; } };
bool BackupClipboard(ClipboardBackup& backup, bool) { backup.isEmpty = false; backup.formats.push_back({CF_UNICODETEXT, {}, 0}); return true; }
bool ReadClipboard(std::wstring& text, bool) { text = fake_clipboard; return !text.empty(); }
bool RestoreClipboard(const ClipboardBackup&) { ++writes; ++fake_sequence; fake_clipboard = L"synthetic original clipboard"; return true; }
bool lab_restore_clipboard(const ClipboardBackup& backup) { return RestoreClipboard(backup); }
bool lab_clipboard_backup_complete(const ClipboardBackup&) { return fake_backup_complete; }
#ifdef LAB_AUTOMATIC_COPY_POLICY
static LabAutomaticCopyEvidence fixture_evidence{};
static bool provider_current = true, invalidate_after_first = false;
static int point_reads = 0;
static int pointer_cursors[2]{};
static HCURSOR lab_cursor_handle(int kind) {
    if (kind == LabCursorText) return FixtureLoadCursorW(nullptr, IDC_IBEAM);
    if (kind == LabCursorArrow) return FixtureLoadCursorW(nullptr, IDC_ARROW);
    if (kind == LabCursorHand) return FixtureLoadCursorW(nullptr, IDC_HAND);
    return nullptr;
}
struct FakePointProvider {
    bool valid() { return provider_current; }
    LabPointKind point(unsigned index) {
        ++point_reads;
        if (invalidate_after_first && index == 0) provider_current = false;
        return index ? fixture_evidence.up_point : fixture_evidence.down_point;
    }
};
static bool lab_pointer_copy_allowed() {
    if (!pointer_enabled) return true;
    FakePointProvider provider;
    return lab_prove_automatic_copy(provider, fixture_evidence.down_cursor, fixture_evidence.up_cursor);
}
#endif
#include "bridge_config_fixture.h"
bool GetProgramNameFromHwnd(HWND, std::wstring& name) { name = L"synthetic"; return true; }
SelectionEngine::SelectionEngine(IUIAutomation* client) : automation_(client) {}
bool SelectionEngine::IsStopping() const { return false; }
void SelectionEngine::SetStage(RetrievalStage) const {}
bool SelectionEngine::IsInFilterList(const std::wstring&, const std::vector<std::string>&) const { return false; }
TextRetrievalResult SelectionEngine::GetTextViaUIAutomation(HWND, TextSelectionInfo& info) {
    controlType_ = focus_type;
    if (uia_result == TextRetrievalResult::TextFound) info.text = L"synthetic UIA text";
    return uia_result;
}
TextRetrievalResult SelectionEngine::GetTextViaAccessible(HWND, TextSelectionInfo& info) {
    if (msaa_result == TextRetrievalResult::TextFound) info.text = L"synthetic MSAA text";
    return msaa_result;
}
bool SelectionEngine::SleepInterruptibly(DWORD) const { return true; }
#include "pipeline_fixture.inc"
int main() {
    int failures = 0;
    const auto check = [&](const char* label, bool expected_found, int expected_copies, int expected_point_reads = -1, int expected_writes = -1) {
        copies = writes = 0; fake_clipboard = L"synthetic original clipboard";
#ifdef LAB_AUTOMATIC_COPY_POLICY
        point_reads = 0;
        pointer_cursors[0] = fixture_evidence.down_cursor; pointer_cursors[1] = fixture_evidence.up_cursor;
#endif
        SelectionEngine engine(reinterpret_cast<IUIAutomation*>(1));
        TextSelectionInfo info;
        const bool found = engine.GetSelectedText(reinterpret_cast<HWND>(1), info, bridge_config(), ClipboardLockMode::TryOnly, nullptr);
        // An allowed transaction clears, receives the target's copy, then restores.
        bool passed = found == expected_found && copies == expected_copies && writes == (expected_writes < 0 ? expected_copies * 3 : expected_writes) &&
            fake_clipboard == L"synthetic original clipboard";
#ifdef LAB_AUTOMATIC_COPY_POLICY
        passed = passed && (expected_point_reads < 0 || point_reads == expected_point_reads);
#endif
        std::cout << (passed ? "PASS " : "FAIL ") << label << " copies=" << copies << " writes=" << writes << '\n';
        if (!passed) ++failures;
    };
    check("automatic unknown object", false, 0);
#ifdef LAB_AUTOMATIC_COPY_POLICY
    fixture_evidence = {LabCursorArrow, LabCursorArrow, LabPointImage, LabPointImage};
#endif
    check("automatic image drag with Document focus", false, 0);
#ifdef LAB_AUTOMATIC_COPY_POLICY
    fixture_evidence = {LabCursorText, LabCursorText, LabPointImage, LabPointText};
#endif
    check("image start even with text cursor", false, 0);
#ifdef LAB_AUTOMATIC_COPY_POLICY
    fixture_evidence = {LabCursorText, LabCursorText, LabPointText, LabPointUnknown};
#endif
    check("unverified end", false, 0);
    uia_result = TextRetrievalResult::TextFound;
    check("UIA text needs no injected copy or point probe", true, 0, 0);
    uia_result = TextRetrievalResult::Unavailable;
    msaa_result = TextRetrievalResult::TextFound;
    check("MSAA text needs no injected copy or point probe", true, 0, 0);
    msaa_result = TextRetrievalResult::NonTextSelection;
    check("explicit object selection", false, 0);
    msaa_result = TextRetrievalResult::Unavailable;
#ifdef LAB_AUTOMATIC_COPY_POLICY
    fixture_evidence = {LabCursorText, LabCursorText, LabPointText, LabPointText};
    provider_current = false;
    check("expired target generation", false, 0, 0);
    provider_current = true; invalidate_after_first = true;
    check("generation changed while probing down point", false, 0, 1);
    provider_current = true; invalidate_after_first = false;
    fixture_evidence.down_point = LabPointUnknown;
    check("failed point provider", false, 0, 1);
    fixture_evidence.down_point = LabPointText;
#endif
    check("proven legacy text fallback", true, 1, 2);
    fake_ctrl_down = true;
    check("user Ctrl action blocks automatic copy", false, 0, 2);
    fake_ctrl_down = false; fake_backup_complete = false;
    check("incomplete clipboard backup blocks automatic copy", false, 0, 2);
    fake_backup_complete = true; fake_target_copies = false;
    check("unhandled copy shortcuts restore original content", false, 2, 2, 2);
    fake_target_copies = true;
    pointer_enabled = false;
    check("explicit capture compatibility", true, 1, 0);
    return failures ? 1 : 0;
}
