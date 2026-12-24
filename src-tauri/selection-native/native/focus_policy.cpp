#include "focus_policy.h"
bool lab_focus_owner_allowed(uint32_t target_pid, uint32_t focus_pid, intptr_t target_root, intptr_t focus_root) {
    if (!target_pid || !focus_pid) return false;
    if (target_pid == focus_pid) return true;
    return target_root != 0 && focus_root != 0 && target_root == focus_root;
}
