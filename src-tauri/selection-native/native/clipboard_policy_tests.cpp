#include "clipboard_policy.h"
#include <windows.h>
#include <cassert>
#include <iostream>
int main() {
    assert(lab_formats_restorable({}, {}));
    assert(lab_formats_restorable({CF_UNICODETEXT, CF_TEXT, CF_OEMTEXT, CF_LOCALE}, {CF_UNICODETEXT}));
    assert(lab_formats_restorable({CF_DIB, CF_BITMAP}, {CF_DIB}));
    assert(!lab_formats_restorable({CF_BITMAP}, {}));
    assert(!lab_formats_restorable({CF_PRIVATEFIRST}, {}));
    assert(!lab_formats_restorable({CF_UNICODETEXT, 0xc001}, {CF_UNICODETEXT}));
    assert(lab_formats_restorable({CF_UNICODETEXT, 0xc001}, {CF_UNICODETEXT, 0xc001}));
    std::cout << "PASS: clipboard text/image synthesis, private-format refusal, partial-backup refusal\n";
}
