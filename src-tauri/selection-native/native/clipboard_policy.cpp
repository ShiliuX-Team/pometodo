#include "clipboard_policy.h"
#include <windows.h>
#include <algorithm>
bool lab_formats_restorable(const std::vector<unsigned>& advertised, const std::vector<unsigned>& backed) {
    const auto has = [&](unsigned format) { return std::find(backed.begin(), backed.end(), format) != backed.end(); };
    for (const unsigned format : advertised) {
        if (has(format)) continue;
        switch (format) {
            case CF_TEXT: case CF_OEMTEXT: case CF_LOCALE:
                if (has(CF_UNICODETEXT)) continue;
                return false;
            case CF_BITMAP: case CF_PALETTE:
                if (has(CF_DIB) || has(CF_DIBV5)) continue;
                return false;
            case CF_METAFILEPICT:
                if (has(CF_ENHMETAFILE)) continue;
                return false;
            default: return false;
        }
    }
    return true;
}
