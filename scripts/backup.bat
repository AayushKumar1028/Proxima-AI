@echo off
rem Create a safe, timestamped Proxima backup archive under backups\.
setlocal EnableExtensions

for %%I in ("%~dp0..") do set "ROOT=%%~fI"
set "STAMP="
for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "STAMP=%%I"
set "BACKUP_DIR=%ROOT%\backups"
if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"
set "ARCHIVE=%BACKUP_DIR%\proxima-backup-%STAMP%.zip"

powershell -NoProfile -ExecutionPolicy Bypass -Command "& { param([string]$Root,[string]$Archive); $ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $Root=(Get-Item -LiteralPath $Root).FullName; if($Root.EndsWith('\')){ $Root=$Root.Substring(0,$Root.Length-1) }; if(Test-Path -LiteralPath $Archive){ Remove-Item -LiteralPath $Archive -Force }; $excluded=@('.env','.venv','browser_profile','__pycache__','node_modules'); $candidates=@('backend\MEMORY.md','backend\templates.json','.agents\skills','.agents\mcp.json','output','outputs','generated','artifacts','backend\output','backend\outputs','backend\generated','backend\artifacts','backend\exports','exports'); $zip=[System.IO.Compression.ZipFile]::Open($Archive,[System.IO.Compression.ZipArchiveMode]::Create); $count=0; try { foreach($relative in $candidates){ $full=Join-Path $Root $relative; if(-not(Test-Path -LiteralPath $full)){ continue }; $item=Get-Item -LiteralPath $full; $files=@(); if($item.PSIsContainer){ $files=@(Get-ChildItem -LiteralPath $full -Recurse -File -Force) } else { $files=@($item) }; foreach($file in $files){ $rel=$file.FullName.Substring($Root.Length); while($rel.StartsWith('\') -or $rel.StartsWith('/')){ $rel=$rel.Substring(1) }; $parts=$rel -split '[\\/]'; $skip=$false; foreach($part in $parts){ if($excluded -contains $part -or $part -like '.env*'){ $skip=$true; break } }; if($skip){ continue }; $entryName=$rel.Replace('\','/'); [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file.FullName,$entryName,[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null; $count++ } }; } finally { $zip.Dispose() }; $size=(Get-Item -LiteralPath $Archive).Length; Write-Output ('Archive: ' + $Archive); Write-Output ('Files: ' + $count); Write-Output ('Size: ' + $size + ' bytes') }" "%ROOT%" "%ARCHIVE%"

if errorlevel 1 (
  echo Backup failed. 1>&2
  exit /b 1
)
endlocal
