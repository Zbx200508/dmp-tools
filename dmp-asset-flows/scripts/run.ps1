param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Arguments)
$ErrorActionPreference='Stop'
& node (Join-Path $PSScriptRoot 'cli.mjs') @Arguments
exit $LASTEXITCODE
