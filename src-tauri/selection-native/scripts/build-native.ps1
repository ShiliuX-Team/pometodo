param([switch]$TestsOnly)
$ErrorActionPreference = 'Stop'
$PSDefaultParameterValues['Get-Content:Encoding'] = 'utf8'
function Replace-Required {
    param([string]$Text, [string]$Old, [string]$New, [int]$Expected = 1)
    $actual = [regex]::Matches($Text, [regex]::Escape($Old)).Count
    if ($actual -ne $Expected) { throw "Upstream adaptation anchor count $actual, expected $Expected : $Old" }
    return $Text.Replace($Old, $New)
}
$project = Split-Path $PSScriptRoot -Parent
$build = Join-Path $project ('target/native-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Force $build | Out-Null
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$command = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DUNICODE /D_UNICODE /DNOMINMAX /I`"$project/native`" `"$project/native/geometry_tests.cpp`" `"$project/native/geometry.cpp`" /Fe:`"$build/geometry_tests.exe`" && `"$build/geometry_tests.exe`""
Push-Location $build
try {
    cmd.exe /d /s /c $command
    if ($LASTEXITCODE -ne 0) { throw "Native geometry tests failed: $LASTEXITCODE" }
    $clipboardTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/clipboard_policy_tests.cpp`" `"$project/native/clipboard_policy.cpp`" /Fe:`"$build/clipboard_policy_tests.exe`" && `"$build/clipboard_policy_tests.exe`""
    cmd.exe /d /s /c $clipboardTest
    if ($LASTEXITCODE -ne 0) { throw "Native clipboard policy tests failed: $LASTEXITCODE" }
    $focusTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/focus_policy_tests.cpp`" `"$project/native/focus_policy.cpp`" /Fe:`"$build/focus_policy_tests.exe`" && `"$build/focus_policy_tests.exe`""
    cmd.exe /d /s /c $focusTest
    if ($LASTEXITCODE -ne 0) { throw "Native focus policy tests failed: $LASTEXITCODE" }
    $uiaTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/uia_state_tests.cpp`" `"$project/native/uia_state.cpp`" /Fe:`"$build/uia_state_tests.exe`" && `"$build/uia_state_tests.exe`""
    cmd.exe /d /s /c $uiaTest
    if ($LASTEXITCODE -ne 0) { throw "Native UIA diagnostics tests failed: $LASTEXITCODE" }
    $pointerTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/pointer_dispatch_tests.cpp`" /Fe:`"$build/pointer_dispatch_tests.exe`" && `"$build/pointer_dispatch_tests.exe`""
    cmd.exe /d /s /c $pointerTest
    if ($LASTEXITCODE -ne 0) { throw "Native pointer dispatcher tests failed: $LASTEXITCODE" }
    $rejectTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/geometry_rejection_tests.cpp`" `"$project/native/geometry.cpp`" /Fe:`"$build/geometry_rejection_tests.exe`" && `"$build/geometry_rejection_tests.exe`""
    cmd.exe /d /s /c $rejectTest
    if ($LASTEXITCODE -ne 0) { throw "Native geometry rejection tests failed: $LASTEXITCODE" }
    $searchTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/search_state_tests.cpp`" `"$project/native/search_state.cpp`" `"$project/native/geometry.cpp`" /Fe:`"$build/search_state_tests.exe`" && `"$build/search_state_tests.exe`""
    cmd.exe /d /s /c $searchTest
    if ($LASTEXITCODE -ne 0) { throw "Native search state tests failed: $LASTEXITCODE" }
    $ownerTest = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DNOMINMAX /I`"$project/native`" `"$project/native/ownership_dispatch_tests.cpp`" /Fe:`"$build/ownership_dispatch_tests.exe`" && `"$build/ownership_dispatch_tests.exe`""
    cmd.exe /d /s /c $ownerTest
    if ($LASTEXITCODE -ne 0) { throw "Native ownership resolver tests failed: $LASTEXITCODE" }
    if (!$TestsOnly) {
        $manifestPath = Join-Path $project 'vendor/selection-hook/SOURCE-MANIFEST.json'
        foreach ($entry in (Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json)) {
            $file = Join-Path $project ('vendor/selection-hook/' + $entry.path)
            # sha256 retains the exact upstream bytes; normalizedSha256 records
            # this repository's LF + one-final-newline text normalization.
            $expectedHash = if ($entry.normalizedSha256) { $entry.normalizedSha256 } else { $entry.sha256 }
            $sha = [System.Security.Cryptography.SHA256]::Create()
            try { $actualHash = ([BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($file)))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
            if ($actualHash -ne $expectedHash) { throw "Upstream hash mismatch: $($entry.path)" }
        }
        $vendor = Join-Path $project 'vendor/selection-hook/src/windows'
        $source = Get-Content -Raw -LiteralPath (Join-Path $vendor 'core/engine.cc')
        $source = Replace-Required $source '#include "engine.h"' ('#include "core/engine.h"' + "`n" + '#include "geometry.h"' + "`n" + '#include "clipboard_guard.h"' + "`n" + '#include "uia_diagnostics.h"' + "`n" + '#include "pointer_search.h"' + "`n" + 'bool lab_target_valid();' + "`n" + 'bool lab_pointer_copy_allowed();' + "`n" + 'void lab_note_engine_stage(int);')
        $source = Replace-Required $source 'if (!config_ || !config_->clipboardEnabled)' 'if (!lab_pointer_copy_allowed() || !config_ || !config_->clipboardEnabled)'
        $source = Replace-Required $source 'reinterpret_cast<void **>(&textPattern));' ('reinterpret_cast<void **>(&textPattern));' + "`n    " + 'lab_uia_pattern_result(hr, textPattern != nullptr);')
        $source = Replace-Required $source 'hr = textPattern->GetSelection(&ranges);' ('hr = textPattern->GetSelection(&ranges);' + "`n        " + 'lab_uia_selection_result(hr, ranges != nullptr);')
        $source = Replace-Required $source 'hr = ranges->get_Length(&count);' ('hr = ranges->get_Length(&count);' + "`n            " + 'lab_uia_range_access(hr, SUCCEEDED(hr) && count >= 0);' + "`n            " + 'if (SUCCEEDED(hr)) lab_uia_range_count(count);')
        $source = Replace-Required $source 'hr = ranges->GetElement(i, &range);' ('hr = ranges->GetElement(i, &range);' + "`n                    " + 'lab_uia_range_access(hr, range != nullptr);')
        $source = Replace-Required $source 'hr = range->GetText(-1, &text);' ('hr = range->GetText(-1, &text);' + "`n                        " + 'lab_uia_text_result(hr, text && SysStringLen(text) > 0);')
        $source = Replace-Required $source 'if (result != TextRetrievalResult::TextFound && legacyResult == TextRetrievalResult::NonTextSelection)' ('#include "engine_pointer.inc"' + "`n    " + 'if (result != TextRetrievalResult::TextFound && legacyResult == TextRetrievalResult::NonTextSelection)')
        $source = Replace-Required $source '#include "../lib/' '#include "lib/' 3
        if ([regex]::Matches($source, [regex]::Escape('bool SelectionEngine::SetTextRangeCoordinates(')).Count -ne 1) { throw 'Upstream geometry definition anchor is not unique' }
        $start = $source.IndexOf('bool SelectionEngine::SetTextRangeCoordinates(')
        $end = $source.IndexOf('/**', $start)
        if ($start -lt 0 -or $end -lt 0) { throw 'Upstream geometry patch anchor missing' }
        $source = $source.Substring(0, $start) + (Get-Content -Raw -LiteralPath (Join-Path $project 'native/engine_union.inc')) + "`n`n" + $source.Substring($end)
        # Never treat an active document as selected text. Preserve UIA selection,
        # ancestor traversal, MSAA, and the protected clipboard fallback.
        $source = Replace-Required $source 'TryGetTextViaTextPattern(focusedElement, selectionInfo, true)' 'TryGetTextViaTextPattern(focusedElement, selectionInfo, false)'
        $source = Replace-Required $source 'return stopToken_ && stopToken_->load(std::memory_order_acquire);' 'return !lab_target_valid() || (stopToken_ && stopToken_->load(std::memory_order_acquire));'
        $source = Replace-Required $source 'BackupClipboard(clipboardBackup, true);' 'if (!BackupClipboard(clipboardBackup, true) || !lab_clipboard_backup_complete(clipboardBackup)) { CloseClipboard(); return false; }'
        $source = Replace-Required $source '// Clipboard extraction is one indivisible save/copy/read/restore transaction.' ('LabCopyGate copyGate;' + "`n    " + 'if (!copyGate.acquired()) return false;' + "`n    " + '// Clipboard extraction is one indivisible save/copy/read/restore transaction.')
        $source = Replace-Required $source 'if (clipboardBackup.HasData())' 'if (true)'
        $source = Replace-Required $source 'RestoreClipboard(clipboardBackup);' 'lab_restore_clipboard(clipboardBackup);'
        $source = Replace-Required $source 'AccessibleObjectFromWindow(hwnd, OBJID_CLIENT,' 'AccessibleObjectFromWindow(hwnd, static_cast<DWORD>(OBJID_CLIENT),'
        $source = Replace-Required $source "if (stage_)`n" "lab_note_engine_stage(static_cast<int>(stage));`n    if (stage_)`n"
        $source | Set-Content -LiteralPath (Join-Path $build 'engine_lab.cc') -Encoding utf8
        & (Join-Path $PSScriptRoot 'test-automatic-copy.ps1') -OutputDirectory (Join-Path $build 'automatic-copy') -EngineSource (Join-Path $build 'engine_lab.cc')
        $sources = @("$project/native/selection_core.cpp", "$project/native/focus_policy.cpp", "$project/native/uia_state.cpp", "$project/native/pointer_search.cpp", "$project/native/ownership.cpp", "$project/native/search_state.cpp", "$project/native/geometry.cpp", "$project/native/clipboard_policy.cpp", "$project/native/clipboard_guard.cpp", "$build/engine_lab.cc", "$vendor/lib/clipboard.cc", "$vendor/lib/utils.cc", "$vendor/lib/string_pool.cc")
        $quoted = ($sources | ForEach-Object { '"' + $_ + '"' }) -join ' '
        $compile = "`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DUNICODE /D_UNICODE /DNOMINMAX /I`"$project/native`" /I`"$vendor`" /LD $quoted /Fe:`"$build/selection_core.dll`" /link user32.lib ole32.lib oleaut32.lib oleacc.lib uiautomationcore.lib gdi32.lib && cl /nologo /std:c++17 /EHsc /MT /DUNICODE /D_UNICODE /I`"$project/native`" `"$project/native/contract_tests.cpp`" `"$build/selection_core.lib`" /Fe:`"$build/contract_tests.exe`" && `"$build/contract_tests.exe`""
        cmd.exe /d /s /c $compile
        if ($LASTEXITCODE -ne 0) { throw "Native bridge build/tests failed: $LASTEXITCODE" }
        # Never replace a DLL that a previous host may still be using.
        $build | Set-Content -LiteralPath (Join-Path $project 'target/native-latest.txt') -Encoding utf8
        Write-Output "NATIVE_OUTPUT=$build"
    }
} finally { Pop-Location }
