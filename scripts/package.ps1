param([Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$destination=[IO.Path]::GetFullPath($OutputPath)
if([IO.Path]::GetExtension($destination) -ne '.zip'){throw 'OutputPath must be a .zip file'}
if(Test-Path -LiteralPath $destination){throw 'Output already exists; choose another path'}
$files=New-Object 'System.Collections.Generic.List[System.IO.FileInfo]'
function Add-File([string]$relative){$files.Add((Get-Item -LiteralPath (Join-Path $packageRoot $relative) -ErrorAction Stop))}
function Add-Tree([string]$relative){foreach($file in Get-ChildItem -LiteralPath (Join-Path $packageRoot $relative) -Recurse -File){if($file.FullName -notmatch '[\\/]node_modules[\\/]'){$files.Add($file)}}}

foreach($name in @('README.md','SKILL.md','package.json','package-lock.json','.gitignore')){Add-File $name}
foreach($dir in @('references','scripts','progress-window','tests')){Add-Tree $dir}
foreach($name in @('dmp-automation/README.md','dmp-automation/SKILL.md','dmp-automation/runtime/package.json','dmp-automation/runtime/package-lock.json','dmp-automation/runtime/.gitignore','dmp-automation/runtime/.env.example','dmp-automation/runtime/bot.config.example.json')){Add-File $name}
foreach($dir in @('dmp-automation/agents','dmp-automation/references','dmp-automation/scripts','dmp-automation/tests','dmp-automation/runtime/src','dmp-automation/runtime/scripts','dmp-automation/runtime/docs','dmp-automation/runtime/catalog/tags/live-2026-06-02')){Add-Tree $dir}
foreach($name in @('dmp-asset-flows/README.md','dmp-asset-flows/SKILL.md','dmp-asset-flows/TIME-PREFLIGHT.md','dmp-asset-flows/VALIDATION.md','dmp-asset-flows/package.json','dmp-asset-flows/package-lock.json','dmp-asset-flows/.gitignore')){Add-File $name}
foreach($dir in @('dmp-asset-flows/scripts','dmp-asset-flows/tests','dmp-asset-flows/examples')){Add-Tree $dir}
foreach($file in $files){
 if(-not $file.FullName.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'File escaped package root'}
 if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked files are not packaged'}
 if($file.Name -eq '.env' -or $file.FullName -match '[\\/](?:node_modules|jobs|workspace|profiles|reports|captures|state)[\\/]'){throw 'Runtime or private file entered source package'}
}
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))|Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
$archive=New-Object IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Create)
try{foreach($file in $files){$relative=$file.FullName.Substring($packageRoot.Length+1).Replace('\','/');[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,('dmp-tools/'+$relative),[IO.Compression.CompressionLevel]::Optimal)|Out-Null}}
finally{$archive.Dispose();$stream.Dispose()}
Write-Output ('Packaged '+$files.Count+' source files: '+$destination)
