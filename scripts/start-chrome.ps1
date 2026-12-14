param([int]$Port=9222,[string]$ProfilePath)
$ErrorActionPreference='Stop'
if($Port -ne 9222){throw 'This release uses local CDP port 9222 only'}
$candidates=@($env:DMP_CHROME_PATH)
foreach($base in @($env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA)){if($base){$candidates+=Join-Path $base 'Google/Chrome/Application/chrome.exe'}}
$chrome=$candidates|Where-Object{$_ -and (Test-Path -LiteralPath $_)}|Select-Object -First 1
if(-not $chrome){throw 'Chrome not found. Install it before using the Skill, then rerun install.ps1.'}
if(-not $ProfilePath){$ProfilePath=Join-Path $env:LOCALAPPDATA 'DMP-AI-Workflow/ChromeProfile'}
$ProfilePath=[IO.Path]::GetFullPath($ProfilePath)
if($ProfilePath -match '["\r\n]'){throw 'Invalid profile path'}
try{$r=Invoke-WebRequest -Uri 'http://127.0.0.1:9222/json/version' -UseBasicParsing -TimeoutSec 2;Write-Output 'CDP already running. AI must verify the current account before reuse.';exit 0}catch{}
$arguments='--remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 --user-data-dir="'+$ProfilePath+'" "https://dmp.taobao.com/"'
Start-Process -FilePath $chrome -ArgumentList $arguments -WindowStyle Normal
Write-Output 'Log in to DMP in this Chrome. Complete verification, then return to your AI chat.'
