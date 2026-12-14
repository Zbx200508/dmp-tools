param([string]$NodePath='node',[string]$NpmCliPath,[switch]$SkipSkillInstall)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
try{$nodeExe=(Get-Command $NodePath -ErrorAction Stop).Source}catch{throw 'Install Node.js 22+ with npm from https://nodejs.org/en/download, reopen terminal, then run this installer again.'}
$versionText=& $nodeExe --version
if($LASTEXITCODE -ne 0){throw 'Node could not run'}
$major=([Version]($versionText.TrimStart('v'))).Major
if($major -lt 22){throw 'Node.js 22+ is required. Use a supported LTS release.'}
if($NpmCliPath){$npmFile=[IO.Path]::GetFullPath($NpmCliPath);if(-not(Test-Path -LiteralPath $npmFile)){throw 'NpmCliPath not found'}}
else{try{$npmFile=(Get-Command npm.cmd -ErrorAction Stop).Source}catch{throw 'npm.cmd not found. Install the official Node.js distribution including npm, or pass -NpmCliPath.'}}
Push-Location -LiteralPath $packageRoot
try{
 if($NpmCliPath){& $nodeExe $npmFile ci --no-audit --no-fund --ignore-scripts}else{& $npmFile ci --no-audit --no-fund --ignore-scripts}
 if($LASTEXITCODE -ne 0){throw 'Dependency installation failed. Check network/registry access; do not start a DMP task.'}
 & $nodeExe (Join-Path $PSScriptRoot 'cli.mjs') doctor --install
 if($LASTEXITCODE -ne 0){throw 'Installation checks failed. Install Chrome or resolve the reported dependency first.'}
 if(-not $SkipSkillInstall){
  $codexRoot=if($env:CODEX_HOME){$env:CODEX_HOME}else{Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex'}
  $target=Join-Path $codexRoot 'skills/dmp-ai-workflow'
  if(Test-Path -LiteralPath $target){
   if([IO.Path]::GetFullPath($target) -ne $packageRoot){throw 'Skill already exists. Back it up outside the skill folder before updating; no files were overwritten.'}
  }else{
   New-Item -ItemType Directory -Path $target -Force | Out-Null
   Copy-Item -LiteralPath (Join-Path $packageRoot 'SKILL.md') -Destination $target
   Copy-Item -LiteralPath (Join-Path $packageRoot 'references') -Destination $target -Recurse
   $pointer=@{packageRoot=$packageRoot;installedAt=(Get-Date).ToUniversalTime().ToString('o')}|ConvertTo-Json
   Set-Content -LiteralPath (Join-Path $target 'installation.local.json') -Value $pointer -Encoding UTF8
  }
 }
 Write-Output 'Installation and offline checks passed. Reload the AI client to discover the Skill. Run: node scripts/cli.mjs demo --open'
}finally{Pop-Location}
