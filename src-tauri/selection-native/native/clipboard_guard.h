#pragma once
#include "lib/clipboard.h"
#include "copy_gate.h"
// Called only while the engine holds the Windows clipboard open.
bool lab_clipboard_backup_complete(const ClipboardBackup& backup);
bool lab_restore_clipboard(const ClipboardBackup& backup);
