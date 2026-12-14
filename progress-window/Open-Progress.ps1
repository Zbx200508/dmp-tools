param([string]$TaskId,[string]$ProgressHome,[switch]$ValidateOnly)
$ErrorActionPreference='Stop'
if(-not $ProgressHome){$ProgressHome=if($env:AI_PROGRESS_HOME){$env:AI_PROGRESS_HOME}else{Join-Path $env:LOCALAPPDATA 'AI-Task-Progress'}}
$ProgressHome=[IO.Path]::GetFullPath($ProgressHome)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Web.Extensions
Add-Type -Path (Join-Path $PSScriptRoot 'ProgressWindow.cs') -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Web.Extensions,System.Core
if($ValidateOnly){Write-Output 'Native progress window compiled successfully';exit 0}
[System.Windows.Forms.Application]::EnableVisualStyles()
[AIProgress.Launcher]::Run($ProgressHome,$TaskId)
