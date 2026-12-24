#include "focus_policy.h"
#include <iostream>
int main() {
    if (lab_password_read_allowed(static_cast<int32_t>(0x80004005u), false) || lab_password_read_allowed(0, true) || !lab_password_read_allowed(0, false)) {
        std::cerr << "FAIL: unknown or password focus must reject capture\n"; return 1;
    }
    if (!lab_focus_owner_allowed(100, 200, 11, 11)) { std::cerr << "FAIL: embedded renderer with verified matching native window root rejected\n"; return 1; }
    if (lab_focus_owner_allowed(100, 200, 11, 22)) { std::cerr << "FAIL: other root accepted\n"; return 1; }
    if (lab_focus_owner_allowed(100, 200, 11, 0)) { std::cerr << "FAIL: unknown native root accepted\n"; return 1; }
    if (!lab_focus_owner_allowed(100, 100, 11, 0)) { std::cerr << "FAIL: same-PID behavior changed\n"; return 1; }
    std::cout << "PASS: production focus policy allows same root, rejects other/unknown root, preserves same PID\n";
}
