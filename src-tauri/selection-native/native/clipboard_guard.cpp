#include "clipboard_guard.h"
#include "clipboard_policy.h"
bool lab_clipboard_backup_complete(const ClipboardBackup& backup) {
    std::vector<unsigned> advertised, backed;
    UINT format = 0;
    SetLastError(ERROR_SUCCESS);
    while ((format = EnumClipboardFormats(format)) != 0) advertised.push_back(format);
    if (GetLastError() != ERROR_SUCCESS) return false;
    for (const auto& entry : backup.formats) backed.push_back(entry.format);
    return lab_formats_restorable(advertised, backed);
}
bool lab_restore_clipboard(const ClipboardBackup& backup) {
    if (backup.HasData()) return RestoreClipboard(backup);
    // A previously empty clipboard must also be restored to empty.
    if (!OpenClipboard(nullptr)) return false;
    const BOOL cleared = EmptyClipboard();
    CloseClipboard();
    return cleared != FALSE;
}
