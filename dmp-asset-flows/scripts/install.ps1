param([switch]$InstallSkill,[string]$SkillRoot)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$nodeCmd=Get-Command node -ErrorAction Stop
$major=& $nodeCmd.Source -p 'process.versions.node.split(".")[0]'
if([int]$major -lt 22){throw 'Node.js 22+ is required'}
$npmCmd=Get-Command npm.cmd -ErrorAction SilentlyContinue
if(-not $npmCmd){$npmCmd=Get-Command npm -ErrorAction SilentlyContinue}
if(-not $npmCmd){throw 'Install a complete Node.js distribution including npm, then run this installer again.'}
Push-Location $packageRoot
try{
 & $npmCmd.Source ci --ignore-scripts --no-audit --no-fund
 if($LASTEXITCODE -ne 0){throw 'Dependency installation failed'}
 & $nodeCmd.Source scripts/cli.mjs health --offline
 if($LASTEXITCODE -ne 0){throw 'Offline health check failed'}
 & $nodeCmd.Source --test tests/*.test.mjs
 if($LASTEXITCODE -ne 0){throw 'Offline tests failed'}
}finally{Pop-Location}
if($InstallSkill){
 if(-not $SkillRoot){if($env:CODEX_HOME){$SkillRoot=Join-Path $env:CODEX_HOME 'skills'}else{$SkillRoot=Join-Path $env:USERPROFILE '.codex/skills'}}
 $resolvedSkills=[IO.Path]::GetFullPath($SkillRoot)
 $target=[IO.Path]::GetFullPath((Join-Path $resolvedSkills 'dmp-asset-flows'))
 if([IO.Path]::GetDirectoryName($target) -ne $resolvedSkills.TrimEnd('\','/')){throw 'Skill target escaped requested directory'}
 if($target -eq $packageRoot){Write-Output 'Already installed in the requested Skill directory.';exit 0}
 if($target.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Skill target cannot be inside source package'}
 [IO.Directory]::CreateDirectory($resolvedSkills)|Out-Null
 if(Test-Path -LiteralPath $target){
  $backupRoot=Join-Path ([IO.Path]::GetDirectoryName($resolvedSkills)) 'skill-backups'
  [IO.Directory]::CreateDirectory($backupRoot)|Out-Null
  $backup=Join-Path $backupRoot ('dmp-asset-flows-'+[guid]::NewGuid().ToString('N'))
  Write-Output ('Backing up existing skill: '+$backup)
  Move-Item -LiteralPath $target -Destination $backup
 }
 [IO.Directory]::CreateDirectory($target)|Out-Null
 foreach($entry in @('README.md','SKILL.md','TIME-PREFLIGHT.md','VALIDATION.md','package.json','package-lock.json','scripts','tests','examples','node_modules')){Copy-Item -LiteralPath (Join-Path $packageRoot $entry) -Destination $target -Recurse}
 Write-Output ('Installed Skill: '+$target)
}
Write-Output 'Installation and offline validation completed. Login is a separate manual browser step.'
