param([string]$NodePath='node',[string]$NpmCliPath,[switch]$SkipSkillInstall,[switch]$ArchiveLegacySkills)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
try{$nodeExe=(Get-Command $NodePath -ErrorAction Stop).Source}catch{throw 'Install Node.js 22+ with npm, reopen the terminal, then run this installer again.'}
$versionText=& $nodeExe --version
if($LASTEXITCODE -ne 0){throw 'Node could not run'}
if(([Version]($versionText.TrimStart('v'))).Major -lt 22){throw 'Node.js 22+ is required.'}
if($NpmCliPath){$npmFile=[IO.Path]::GetFullPath($NpmCliPath);if(-not(Test-Path -LiteralPath $npmFile)){throw 'NpmCliPath not found'}}
else{try{$npmFile=(Get-Command npm.cmd -ErrorAction Stop).Source}catch{throw 'npm.cmd not found. Install the complete Node.js distribution including npm, or pass -NpmCliPath.'}}

function Invoke-NodeCheck([string]$directory,[string[]]$arguments){
 Push-Location -LiteralPath $directory
 try{& $nodeExe @arguments;if($LASTEXITCODE -ne 0){throw ('Check failed in '+$directory+': node '+($arguments -join ' '))}}
 finally{Pop-Location}
}
function Install-Dependencies([string]$directory){
 Push-Location -LiteralPath $directory
 try{
  if($NpmCliPath){& $nodeExe $npmFile ci --no-audit --no-fund --ignore-scripts}
  else{& $npmFile ci --no-audit --no-fund --ignore-scripts}
  if($LASTEXITCODE -ne 0){throw ('Dependency installation failed in '+$directory)}
 }finally{Pop-Location}
}

# One installer, three independently configured engines.
Install-Dependencies $packageRoot
Install-Dependencies (Join-Path $packageRoot 'dmp-automation/runtime')
Install-Dependencies (Join-Path $packageRoot 'dmp-asset-flows')
Invoke-NodeCheck $packageRoot @('scripts/cli.mjs','doctor','--install')
Invoke-NodeCheck (Join-Path $packageRoot 'dmp-automation') @('scripts/dmp.mjs','health','--offline')
Invoke-NodeCheck (Join-Path $packageRoot 'dmp-asset-flows') @('scripts/cli.mjs','health','--offline')
Invoke-NodeCheck (Join-Path $packageRoot 'dmp-automation') @('--test','tests/portrait.test.mjs')
Invoke-NodeCheck (Join-Path $packageRoot 'dmp-asset-flows') @('--test','tests/flows.test.mjs')

if(-not $SkipSkillInstall){
 $codexRoot=if($env:CODEX_HOME){[IO.Path]::GetFullPath($env:CODEX_HOME)}else{Join-Path ([Environment]::GetFolderPath('UserProfile')) '.codex'}
 $skillsRoot=[IO.Path]::GetFullPath((Join-Path $codexRoot 'skills'))
 $target=[IO.Path]::GetFullPath((Join-Path $skillsRoot 'dmp-tools'))
 if([IO.Path]::GetDirectoryName($target) -ne $skillsRoot.TrimEnd('\','/')){throw 'Skill target escaped skills directory'}
 if($target.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Skill target cannot be inside source package'}
 [IO.Directory]::CreateDirectory($skillsRoot)|Out-Null
 if(Test-Path -LiteralPath $target){
  $backupRoot=Join-Path $codexRoot 'skill-backups';[IO.Directory]::CreateDirectory($backupRoot)|Out-Null
  $backup=Join-Path $backupRoot ('dmp-tools-'+[guid]::NewGuid().ToString('N'))
  Move-Item -LiteralPath $target -Destination $backup
  Write-Output ('Backed up previous unified Skill to '+$backup)
 }
 [IO.Directory]::CreateDirectory($target)|Out-Null
 Copy-Item -LiteralPath (Join-Path $packageRoot 'SKILL.md') -Destination $target
 Copy-Item -LiteralPath (Join-Path $packageRoot 'references') -Destination $target -Recurse
 $pointer=@{packageRoot=$packageRoot;installedAt=(Get-Date).ToUniversalTime().ToString('o')}|ConvertTo-Json
 Set-Content -LiteralPath (Join-Path $target 'installation.local.json') -Value $pointer -Encoding UTF8
 Write-Output ('Installed unified Skill: '+$target)
 if($ArchiveLegacySkills){
  $backupRoot=Join-Path $codexRoot 'skill-backups';[IO.Directory]::CreateDirectory($backupRoot)|Out-Null
  foreach($name in @('dmp-ai-workflow','dmp-automation','dmp-asset-flows')){
   $old=[IO.Path]::GetFullPath((Join-Path $skillsRoot $name))
   if([IO.Path]::GetDirectoryName($old) -ne $skillsRoot.TrimEnd('\','/')){throw 'Legacy Skill target escaped skills directory'}
   if(Test-Path -LiteralPath $old){
    $backup=Join-Path $backupRoot ($name+'-'+[guid]::NewGuid().ToString('N'))
    Move-Item -LiteralPath $old -Destination $backup
    Write-Output ('Archived legacy Skill: '+$name+' -> '+$backup)
   }
  }
 }
}
Write-Output 'All three engines passed offline checks. Reload the AI client; use $dmp-tools. Online use still requires the user to log in.'
