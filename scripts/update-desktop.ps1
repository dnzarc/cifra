$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$exe = (Resolve-Path -LiteralPath (Join-Path $root 'target\debug\cifra-app.exe')).Path
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$path = Join-Path $desktop 'Cifra Vault.lnk'
$ws = New-Object -ComObject WScript.Shell
$shortcut = $ws.CreateShortcut($path)
if ($shortcut.TargetPath -and [IO.Path]::GetFileName($shortcut.TargetPath) -ne 'cifra-app.exe') {throw 'Unexpected shortcut target.'}
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = Split-Path $exe -Parent
$shortcut.IconLocation = "$exe,0"
$shortcut.Save()
if ($ws.CreateShortcut($path).TargetPath -ne $exe) {throw 'Could not verify the new shortcut.'}
Write-Output "Updated $path"
