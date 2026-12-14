param([Parameter(ValueFromRemainingArguments=$true)][string[]]$ToolArgs)
$ErrorActionPreference='Stop'
$nodeCommand=Get-Command node -ErrorAction SilentlyContinue
$nodeExe=$null
if($nodeCommand){$nodeExe=$nodeCommand.Source}
if(-not $nodeExe){
 $bundledNode=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
 if(Test-Path -LiteralPath $bundledNode){$nodeExe=$bundledNode}
}
if(-not $nodeExe){throw 'Node.js 20+ is required. Install Node.js LTS or use the Codex bundled runtime.'}
$unifiedCommands=@('health','prepare','execute','flows','portraits','resume','pause','list','status','rebuild')
if($ToolArgs.Count -gt 0 -and $unifiedCommands -contains $ToolArgs[0]){
 & $nodeExe (Join-Path $PSScriptRoot 'dmp.mjs') @ToolArgs
}else{
 & $nodeExe (Join-Path $PSScriptRoot 'workflow.mjs') @ToolArgs
}
exit $LASTEXITCODE
