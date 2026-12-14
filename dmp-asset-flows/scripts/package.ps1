param([Parameter(Mandatory=$true)][string]$OutputPath)
$ErrorActionPreference='Stop'
$packageRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$destination=[IO.Path]::GetFullPath($OutputPath)
if([IO.Path]::GetExtension($destination) -ne '.zip'){throw 'OutputPath must end in .zip'}
if(Test-Path -LiteralPath $destination){throw 'Choose a new output filename'}
$files=@()
foreach($name in @('README.md','SKILL.md','TIME-PREFLIGHT.md','VALIDATION.md','package.json','package-lock.json','.gitignore')){$files+=Get-Item -LiteralPath (Join-Path $packageRoot $name)}
foreach($dir in @('scripts','tests','examples')){$files+=Get-ChildItem -LiteralPath (Join-Path $packageRoot $dir) -Recurse -File}
foreach($f in $files){if($f.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked files cannot be packaged'};if(-not $f.FullName.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'File escaped source root'}}
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination))|Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
$archive=New-Object IO.Compression.ZipArchive($stream,[IO.Compression.ZipArchiveMode]::Create)
try{foreach($f in $files){$relative=$f.FullName.Substring($packageRoot.Length+1).Replace('\','/');[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$f.FullName,('dmp-asset-flows/'+$relative),[IO.Compression.CompressionLevel]::Optimal)|Out-Null}}
finally{$archive.Dispose();$stream.Dispose()}
Write-Output ('Packaged '+$files.Count+' source files: '+$destination)
