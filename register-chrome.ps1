param([switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$candidate = Join-Path $PSScriptRoot 'cifra-host.exe'
if (!(Test-Path -LiteralPath $candidate)) { $candidate = Join-Path $PSScriptRoot 'target\release\cifra-host.exe' }
if (!(Test-Path -LiteralPath $candidate)) { $candidate = Join-Path $PSScriptRoot 'target\debug\cifra-host.exe' }
$exe = (Resolve-Path -LiteralPath $candidate).Path
$publicKey = (Get-Content -Raw -LiteralPath "$PSScriptRoot\extension\manifest.json" | ConvertFrom-Json).key
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $hash = $sha.ComputeHash([Convert]::FromBase64String($publicKey))
} finally { $sha.Dispose() }
$id = -join @(foreach ($byte in $hash[0..15]) {
    [char](97 + ($byte -shr 4))
    [char](97 + ($byte -band 15))
})
$file = Join-Path (Split-Path $exe) 'dev.cifra.host.json'
$manifest = @{
    name = 'dev.cifra.host'
    description = 'Cifra local vault'
    path = $exe
    type = 'stdio'
    allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json
Write-Output "Cifra extension ID $id"
if ($PrepareOnly) {
    $previewDir = Join-Path $PSScriptRoot 'target'
    if (!(Test-Path -LiteralPath $previewDir)) { $previewDir = $PSScriptRoot }
    $preview = Join-Path $previewDir 'host-preview.json'
    [IO.File]::WriteAllText($preview, $manifest, [Text.UTF8Encoding]::new($false))
    return
}
$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\dev.cifra.host'
if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
$current = (Get-Item -LiteralPath $key).GetValue('')
if ($current -and $current -ne $file) { throw 'Another Cifra installation is registered.' }
[IO.File]::WriteAllText($file, $manifest, [Text.UTF8Encoding]::new($false))
Set-Item -LiteralPath $key -Value $file
if ((Get-Item -LiteralPath $key).GetValue('') -ne $file) { throw 'Registration failed.' }
Write-Output "Registered $file"
