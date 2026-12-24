#pragma once
#include <cstdint>
// Production policy. Matching PID preserves the pre-existing behavior; cross-PID
// focus requires a nonzero nearest native HWND root matching the target root.
bool lab_focus_owner_allowed(uint32_t target_pid, uint32_t focus_pid, intptr_t target_root, intptr_t focus_root);
inline bool lab_password_read_allowed(int32_t hresult, bool is_password) { return hresult >= 0 && !is_password; }
