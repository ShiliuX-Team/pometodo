#pragma once
#include <windows.h>
// Hold the shared lock only during clipboard fallback, never during UIA/COM.
class LabCopyGate {
    HANDLE handle_ = nullptr;
    bool acquired_ = false;
public:
    LabCopyGate() {
        handle_ = CreateMutexW(nullptr, FALSE, L"Local\\PomeTodo.SelectionCopy.v1");
        if (handle_) {
            const DWORD result = WaitForSingleObject(handle_, 0);
            acquired_ = result == WAIT_OBJECT_0 || result == WAIT_ABANDONED;
        }
    }
    ~LabCopyGate() { if (acquired_) ReleaseMutex(handle_); if (handle_) CloseHandle(handle_); }
    bool acquired() const { return acquired_; }
    LabCopyGate(const LabCopyGate&) = delete;
    LabCopyGate& operator=(const LabCopyGate&) = delete;
};
