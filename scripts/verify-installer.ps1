<#
.SYNOPSIS
    Verifies Cifra NSIS installer hooks, release binaries, extension layout,
    and native messaging host registration/unregistration.

.PARAMETER DryRun
    Validates hook commands, paths, extension layout, and the native messaging
    host manifest template without modifying HKCU registry entries.
    If release binaries have not been built yet, logs a warning and continues
    validating all static/template checks.

.PARAMETER ReleaseDir
    Optional path to the release target directory. Defaults to <repo>\target\release.
#>
param(
    [switch]$DryRun,
    [string]$ReleaseDir
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path $PSScriptRoot -Parent
if (-not $ReleaseDir) {
    $ReleaseDir = Join-Path $repoRoot 'target\release'
}

$script:failures = 0

function Write-CheckPass {
    param([string]$Message)
    Write-Host "[PASS] $Message" -ForegroundColor Green
}

function Write-CheckWarn {
    param([string]$Message)
    Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

function Write-CheckFail {
    param([string]$Message)
    Write-Host "[FAIL] $Message" -ForegroundColor Red
    $script:failures++
}

function Get-ChromeExtensionId {
    param([string]$Base64PublicKey)
    $keyBytes = [Convert]::FromBase64String($Base64PublicKey)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($keyBytes)
    } finally {
        $sha.Dispose()
    }
    $chars = foreach ($byte in $hash[0..15]) {
        [char](97 + ($byte -shr 4))
        [char](97 + ($byte -band 15))
    }
    return (-join $chars)
}

function New-NativeHostManifest {
    param(
        [string]$HostExePath,
        [string]$ExtensionId
    )
    return [ordered]@{
        name            = 'dev.cifra.host'
        description     = 'Cifra local vault'
        path            = $HostExePath
        type            = 'stdio'
        allowed_origins = @("chrome-extension://$ExtensionId/")
    }
}

Write-Host "=== Cifra Installer Verification (DryRun=$DryRun) ==="
Write-Host "Repo root  : $repoRoot"
Write-Host "Release dir: $ReleaseDir"

# 1. Verify NSIS hooks (crates/app/installer-hooks.nsh) and tauri.conf.json
$hooksPath = Join-Path $repoRoot 'crates\app\installer-hooks.nsh'
if (-not (Test-Path -LiteralPath $hooksPath)) {
    Write-CheckFail "Missing NSIS hooks file: $hooksPath"
} else {
    $hooksContent = Get-Content -Raw -LiteralPath $hooksPath
    if ($hooksContent -match '(?s)!macro\s+NSIS_HOOK_POSTINSTALL\b(.*?)!macroend') {
        $postBlock = $Matches[1]
        if ($postBlock -match 'nsExec::ExecToLog\s+''"\$INSTDIR\\cifra-host\.exe"\s+--register''') {
            Write-CheckPass 'NSIS_HOOK_POSTINSTALL registers "$INSTDIR\cifra-host.exe" --register'
        } else {
            Write-CheckFail 'NSIS_HOOK_POSTINSTALL must invoke nsExec::ExecToLog ''"$INSTDIR\cifra-host.exe" --register'''
        }
    } else {
        Write-CheckFail 'Missing !macro NSIS_HOOK_POSTINSTALL ... !macroend in installer-hooks.nsh'
    }

    if ($hooksContent -match '(?s)!macro\s+NSIS_HOOK_PREUNINSTALL\b(.*?)!macroend') {
        $preBlock = $Matches[1]
        if ($preBlock -match 'nsExec::ExecToLog\s+''"\$INSTDIR\\cifra-host\.exe"\s+--unregister''') {
            Write-CheckPass 'NSIS_HOOK_PREUNINSTALL unregisters "$INSTDIR\cifra-host.exe" --unregister'
        } else {
            Write-CheckFail 'NSIS_HOOK_PREUNINSTALL must invoke nsExec::ExecToLog ''"$INSTDIR\cifra-host.exe" --unregister'''
        }
    } else {
        Write-CheckFail 'Missing !macro NSIS_HOOK_PREUNINSTALL ... !macroend in installer-hooks.nsh'
    }
}

$tauriConfPath = Join-Path $repoRoot 'crates\app\tauri.conf.json'
if (-not (Test-Path -LiteralPath $tauriConfPath)) {
    Write-CheckFail "Missing Tauri config: $tauriConfPath"
} else {
    $tauriConf = Get-Content -Raw -LiteralPath $tauriConfPath | ConvertFrom-Json
    $configuredHooks = $tauriConf.bundle.windows.nsis.installerHooks
    if ($configuredHooks -eq './installer-hooks.nsh' -or $configuredHooks -eq 'installer-hooks.nsh') {
        Write-CheckPass "tauri.conf.json references installerHooks: $configuredHooks"
    } else {
        Write-CheckFail "tauri.conf.json installerHooks unexpected: '$configuredHooks'"
    }

    $resources = $tauriConf.bundle.resources
    $requiredMappings = @{
        '../../target/release/cifra-host.exe' = 'cifra-host.exe'
        '../../target/release/cifra.exe'      = 'cifra.exe'
        '../../extension'                     = 'extension'
    }
    foreach ($src in $requiredMappings.Keys) {
        $expectedDest = $requiredMappings[$src]
        $actualDest = $resources.$src
        if ($actualDest -eq $expectedDest) {
            Write-CheckPass "tauri.conf.json resource mapping: $src -> $actualDest"
        } else {
            Write-CheckFail "tauri.conf.json missing or mismatched resource mapping for $src (expected '$expectedDest', got '$actualDest')"
        }
    }
}

# 2. Verify extension/ layout and manifest.json
$extDir = Join-Path $repoRoot 'extension'
$extManifestPath = Join-Path $extDir 'manifest.json'
$extensionId = $null

if (-not (Test-Path -LiteralPath $extDir -PathType Container)) {
    Write-CheckFail "Missing extension directory: $extDir"
} elseif (-not (Test-Path -LiteralPath $extManifestPath -PathType Leaf)) {
    Write-CheckFail "Missing extension manifest: $extManifestPath"
} else {
    try {
        $extManifest = Get-Content -Raw -LiteralPath $extManifestPath | ConvertFrom-Json
        if ($extManifest.manifest_version -ne 3) {
            Write-CheckFail "extension/manifest.json manifest_version must be 3 (got $($extManifest.manifest_version))"
        } else {
            Write-CheckPass 'extension/manifest.json has manifest_version 3'
        }

        if ($extManifest.permissions -contains 'nativeMessaging') {
            Write-CheckPass 'extension/manifest.json includes nativeMessaging permission'
        } else {
            Write-CheckFail 'extension/manifest.json missing nativeMessaging permission'
        }

        $referencedFiles = New-Object System.Collections.Generic.List[string]
        if ($extManifest.background -and $extManifest.background.service_worker) {
            $referencedFiles.Add([string]$extManifest.background.service_worker)
        } else {
            Write-CheckFail 'extension/manifest.json missing background.service_worker'
        }

        if ($extManifest.action -and $extManifest.action.default_popup) {
            $referencedFiles.Add([string]$extManifest.action.default_popup)
        } else {
            Write-CheckFail 'extension/manifest.json missing action.default_popup'
        }

        if ($extManifest.icons) {
            foreach ($prop in $extManifest.icons.PSObject.Properties) {
                $referencedFiles.Add([string]$prop.Value)
            }
        }
        if ($extManifest.action -and $extManifest.action.default_icon) {
            foreach ($prop in $extManifest.action.default_icon.PSObject.Properties) {
                $referencedFiles.Add([string]$prop.Value)
            }
        }

        $uniqueFiles = $referencedFiles | Select-Object -Unique
        foreach ($relFile in $uniqueFiles) {
            $fullFile = Join-Path $extDir $relFile
            if (Test-Path -LiteralPath $fullFile -PathType Leaf) {
                Write-CheckPass "extension asset exists: $relFile"
            } else {
                Write-CheckFail "Missing extension asset referenced by manifest.json: $relFile"
            }
        }

        if (-not $extManifest.key) {
            Write-CheckFail 'extension/manifest.json missing public key'
        } else {
            $extensionId = Get-ChromeExtensionId -Base64PublicKey ([string]$extManifest.key)
            if ($extensionId -match '^[a-p]{32}$') {
                Write-CheckPass "Derived Chrome extension ID: $extensionId"
            } else {
                Write-CheckFail "Derived Chrome extension ID has invalid format: $extensionId"
            }
        }
    } catch {
        Write-CheckFail "Failed to parse extension/manifest.json: $_"
    }
}

# 3. Verify required release binaries
$requiredBinaries = @('cifra-app.exe', 'cifra-host.exe', 'cifra.exe')
$hostExePath = Join-Path $ReleaseDir 'cifra-host.exe'
$allBinariesPresent = $true

foreach ($bin in $requiredBinaries) {
    $binPath = Join-Path $ReleaseDir $bin
    if (Test-Path -LiteralPath $binPath -PathType Leaf) {
        $size = (Get-Item -LiteralPath $binPath).Length
        if ($size -gt 0) {
            Write-CheckPass "Release binary present: $bin ($size bytes)"
        } else {
            Write-CheckFail "Release binary is empty: $binPath"
            $allBinariesPresent = $false
        }
    } else {
        $allBinariesPresent = $false
        if ($DryRun) {
            Write-CheckWarn "Release binary not found (skipped in -DryRun): $binPath"
        } else {
            Write-CheckFail "Missing required release binary: $binPath"
        }
    }
}

if (-not $DryRun) {
    $nsisDir = Join-Path $ReleaseDir 'bundle\nsis'
    $nsisInstallers = @()
    if (Test-Path -LiteralPath $nsisDir -PathType Container) {
        $nsisInstallers = @(Get-ChildItem -LiteralPath $nsisDir -Filter '*-setup.exe' -File)
    }
    if ($nsisInstallers.Count -gt 0) {
        foreach ($inst in $nsisInstallers) {
            Write-CheckPass "NSIS installer present: $($inst.Name) ($($inst.Length) bytes)"
        }
    } else {
        Write-CheckFail "Missing NSIS installer (*-setup.exe) in $nsisDir"
    }
}

# 4. Verify native messaging host manifest template & --register / --unregister
$regKeyPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\dev.cifra.host'

if ($DryRun) {
    if (-not $extensionId) {
        Write-CheckFail 'Cannot validate native host manifest template without a valid extension ID'
    } else {
        $sampleHostPath = if (Test-Path -LiteralPath $hostExePath) {
            (Resolve-Path -LiteralPath $hostExePath).Path
        } else {
            $hostExePath
        }
        $manifestObj = New-NativeHostManifest -HostExePath $sampleHostPath -ExtensionId $extensionId
        $manifestJson = $manifestObj | ConvertTo-Json -Depth 4
        $parsed = $manifestJson | ConvertFrom-Json

        if ($parsed.name -eq 'dev.cifra.host' -and
            $parsed.type -eq 'stdio' -and
            $parsed.path -eq $sampleHostPath -and
            ($parsed.allowed_origins -contains "chrome-extension://$extensionId/")) {
            Write-CheckPass "Manifest template valid for $regKeyPath (HKCU untouched in -DryRun)"
        } else {
            Write-CheckFail 'Native host manifest template validation failed'
        }
    }
} else {
    if (-not (Test-Path -LiteralPath $hostExePath -PathType Leaf)) {
        Write-CheckFail "Cannot test --register / --unregister: missing $hostExePath"
    } else {
        $tempDir = Join-Path ([IO.Path]::GetTempPath()) ("cifra-verify-" + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Force -Path $tempDir | Out-Null

        $hadExistingKey = Test-Path -LiteralPath $regKeyPath
        $previousRegValue = $null
        if ($hadExistingKey) {
            $previousRegValue = (Get-Item -LiteralPath $regKeyPath).GetValue('')
        }

        try {
            $tempHost = Join-Path $tempDir 'cifra-host.exe'
            Copy-Item -LiteralPath $hostExePath -Destination $tempHost -Force
            $expectedManifestFile = Join-Path $tempDir 'dev.cifra.host.json'

            & $tempHost --register
            if ($LASTEXITCODE -ne 0) {
                throw "cifra-host.exe --register exited with code $LASTEXITCODE"
            }

            if (-not (Test-Path -LiteralPath $expectedManifestFile -PathType Leaf)) {
                throw "Manifest file was not created at $expectedManifestFile"
            }
            $createdManifest = Get-Content -Raw -LiteralPath $expectedManifestFile | ConvertFrom-Json
            if ($createdManifest.name -ne 'dev.cifra.host' -or
                $createdManifest.type -ne 'stdio' -or
                $createdManifest.path -ne $tempHost -or
                -not ($createdManifest.allowed_origins -contains "chrome-extension://$extensionId/")) {
                throw "Created manifest content mismatch in $expectedManifestFile"
            }
            Write-CheckPass "cifra-host.exe --register created valid manifest at $expectedManifestFile"

            if (-not (Test-Path -LiteralPath $regKeyPath)) {
                throw "HKCU registry key not created: $regKeyPath"
            }
            $regValue = (Get-Item -LiteralPath $regKeyPath).GetValue('')
            if ($regValue -ne $expectedManifestFile) {
                throw "HKCU registry value mismatch: expected '$expectedManifestFile', got '$regValue'"
            }
            Write-CheckPass "HKCU registry key points to $regValue"

            & $tempHost --unregister
            if ($LASTEXITCODE -ne 0) {
                throw "cifra-host.exe --unregister exited with code $LASTEXITCODE"
            }

            if (Test-Path -LiteralPath $expectedManifestFile) {
                throw "Manifest file was not removed by --unregister: $expectedManifestFile"
            }
            if (Test-Path -LiteralPath $regKeyPath) {
                throw "HKCU registry key was not removed by --unregister: $regKeyPath"
            }
            Write-CheckPass 'cifra-host.exe --unregister removed manifest file and HKCU registry key'
        } catch {
            Write-CheckFail "Native host registration test failed: $_"
        } finally {
            if ($hadExistingKey) {
                if (-not (Test-Path -LiteralPath $regKeyPath)) {
                    New-Item -Path $regKeyPath -Force | Out-Null
                }
                if ($null -ne $previousRegValue) {
                    Set-Item -LiteralPath $regKeyPath -Value $previousRegValue
                }
            } elseif (Test-Path -LiteralPath $regKeyPath) {
                Remove-Item -LiteralPath $regKeyPath -Force -ErrorAction SilentlyContinue
            }
            if (Test-Path -LiteralPath $tempDir) {
                Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

if ($script:failures -gt 0) {
    Write-Host "`nVerification FAILED with $($script:failures) error(s)." -ForegroundColor Red
    exit 1
}

Write-Host "`nVerification PASSED." -ForegroundColor Green
exit 0
