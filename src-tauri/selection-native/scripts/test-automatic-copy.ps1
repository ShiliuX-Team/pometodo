param([Parameter(Mandatory=$true)][string]$OutputDirectory,[string]$EngineSource,[string]$BridgeFixture)
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot -Parent
New-Item -ItemType Directory -Path $OutputDirectory -Force|Out-Null
function Extract-Function([string]$Source,[string]$Marker) {
 $start=$Source.IndexOf($Marker);if($start -lt 0){throw "Missing source anchor: $Marker"}
 $open=$Source.IndexOf('{',$start);$depth=1;$end=$open+1
 while($depth -gt 0 -and $end -lt $Source.Length){if($Source[$end] -eq '{'){$depth++}elseif($Source[$end] -eq '}'){$depth--};$end++}
 if($depth){throw 'Unbalanced source function'}
 return $Source.Substring($start,$end-$start)
}
$engineFile=if($EngineSource){$EngineSource}else{Join-Path $project 'vendor/selection-hook/src/windows/core/engine.cc'}
$engine=Get-Content -LiteralPath $engineFile -Raw -Encoding UTF8
$bridge=Get-Content -LiteralPath (Join-Path $project 'native/selection_core.cpp') -Raw -Encoding UTF8
$start=$bridge.IndexOf('        SelectionConfigSnapshot config;');$end=$bridge.IndexOf('        TextSelectionInfo selection;',$start)
if($start -lt 0 -or $end -le $start){throw 'Bridge config anchor changed'}
if($BridgeFixture){Copy-Item -LiteralPath $BridgeFixture -Destination (Join-Path $OutputDirectory 'bridge_config_fixture.h')}else{
 ('static SelectionConfigSnapshot bridge_config() {'+"`n"+$bridge.Substring($start,$end-$start)+"`nreturn config;`n}")|Set-Content (Join-Path $OutputDirectory 'bridge_config_fixture.h') -Encoding UTF8
}
@('bool SelectionEngine::GetSelectedText(','bool SelectionEngine::ShouldProcessViaClipboard(', 'bool SelectionEngine::GetTextViaClipboard(', 'void SelectionEngine::SendCopyKey(', 'bool SelectionEngine::ShouldKeyInterruptViaClipboard(')|ForEach-Object {Extract-Function $engine $_}|Set-Content (Join-Path $OutputDirectory 'pipeline_fixture.inc') -Encoding UTF8
$policy=if(Test-Path (Join-Path $project 'native/automatic_copy.h')){' /DLAB_AUTOMATIC_COPY_POLICY'}else{''}
$vcvars='C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$command="`"$vcvars`" >nul && cl /nologo /std:c++17 /EHsc /W4 /MT /DUNICODE /D_UNICODE /DNOMINMAX$policy /I`"$project/native`" /I`"$project/vendor/selection-hook/src/windows`" /I`"$OutputDirectory`" `"$project/native/automatic_copy_tests.cpp`" /Fe:`"$OutputDirectory/automatic_copy_tests.exe`" && `"$OutputDirectory/automatic_copy_tests.exe`""
Push-Location $OutputDirectory
try {cmd.exe /d /s /c $command; if($LASTEXITCODE -ne 0){throw "Automatic copy regression failed: $LASTEXITCODE"}} finally {Pop-Location}
