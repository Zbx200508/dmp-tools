param([int]$Port=9222,[string]$ProfilePath,[switch]$PrintCmd)
$ErrorActionPreference='Stop'
if($Port -lt 1024 -or $Port -gt 65535){throw 'Invalid CDP port'}
$chromeCandidates=@((Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),(Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Google\Chrome\Application\chrome.exe'),(Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'))
$chromeExe=$chromeCandidates | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1
if(-not $chromeExe){throw 'Google Chrome not found'}
if(-not $ProfilePath){$ProfilePath=Join-Path $env:LOCALAPPDATA 'DMP-Codex\ChromeProfile'}
$ProfilePath=[IO.Path]::GetFullPath($ProfilePath)
if($ProfilePath -match '["\r\n]'){throw 'Invalid profile path'}
$launchArgs='--remote-debugging-address=127.0.0.1 --remote-debugging-port='+$Port+' --user-data-dir="'+$ProfilePath+'" "https://dmp.taobao.com/"'
if($PrintCmd){Write-Output ('"'+$chromeExe+'" '+$launchArgs);exit 0}
try { $localRequest=[System.Net.HttpWebRequest]::Create('http://127.0.0.1:'+$Port+'/json/version');$localRequest.Proxy=$null;$localRequest.Timeout=2500;$localResponse=$localRequest.GetResponse();$localResponse.Close();Write-Output 'CDP is already running; use the existing browser and verify its account.';exit 0 } catch {}
Start-Process -FilePath $chromeExe -ArgumentList $launchArgs -WindowStyle Hidden
Write-Output 'Chrome started with a separate local profile. Log in to DMP, then return to Codex.'
