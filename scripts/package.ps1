param([Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$destination=[IO.Path]::GetFullPath($OutputPath)
if([IO.Path]::GetExtension($destination) -ne '.zip'){throw 'OutputPath must be a .zip file'}
if(Test-Path -LiteralPath $destination){throw 'Output already exists; choose another path'}
$files=@()
foreach($name in @('README.md','SKILL.md','package.json','package-lock.json','.gitignore')){$files+=Get-Item -LiteralPath (Join-Path $packageRoot $name)}
foreach($dir in @('references','scripts','progress-window','tests')){$files+=Get-ChildItem -LiteralPath (Join-Path $packageRoot $dir) -Recurse -File}
foreach($file in $files){if(-not $file.FullName.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'File escaped package root'};if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked files are not packaged'}}
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))|Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
$archive=New-Object IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Create)
try{foreach($file in $files){$relative=$file.FullName.Substring($packageRoot.Length+1).Replace('\','/');[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,('dmp-ai-workflow/'+$relative),[IO.Compression.CompressionLevel]::Optimal)|Out-Null}}
finally{$archive.Dispose();$stream.Dispose()}
Write-Output ('Packaged '+$files.Count+' source files: '+$destination)
