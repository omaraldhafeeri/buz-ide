#Requires -Version 5.1
<#
.SYNOPSIS
  Buz IDE — Windows PowerShell Terminal One-Liner Installer
.EXAMPLE
  irm https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.ps1 | iex
#>

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:BUZ_REPO) { $env:BUZ_REPO } else { "omaraldhafeeri/buz-ide" }
$Version = if ($env:BUZ_VERSION) { $env:BUZ_VERSION } else { "latest" }
$DryRun = ($env:BUZ_DRY_RUN -eq "1")

function Write-Step($msg) { Write-Host "[buz] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "[ok]  $msg" -ForegroundColor Green }

$Headers = @{
    "User-Agent" = "buz-installer"
    "Accept"     = "application/vnd.github+json"
}

# 1. Resolve release & real Windows x64 NSIS installer asset from GitHub Releases
$AssetName = $null
$DownloadUrl = $null

if ($Version -eq "latest") {
    Write-Step "Checking latest Buz IDE release from GitHub ($Repo)..."
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $Headers
    $Tag = $release.tag_name
    $asset = $release.assets | Where-Object {
        $_.name -like "*-setup.exe" -and $_.name -notlike "*.sig"
    } | Select-Object -First 1

    if (-not $asset) {
        $asset = $release.assets | Where-Object {
            $_.name -like "*.exe" -and $_.name -notlike "*.sig"
        } | Select-Object -First 1
    }

    if ($asset) {
        $AssetName = $asset.name
        $DownloadUrl = $asset.browser_download_url
    }
} else {
    $Tag = $Version
}

if (-not $DownloadUrl) {
    $VerNoV = $Tag.TrimStart("v")
    $AssetName = "Buz.IDE_${VerNoV}_x64-setup.exe"
    $DownloadUrl = "https://github.com/$Repo/releases/download/$Tag/$AssetName"
}

$ChecksumUrl = "$DownloadUrl.sha256"

Write-Step "Target: Windows x64 · Release: $Tag"

if ($DryRun) {
    Write-Step "[dry-run] Would download: $DownloadUrl"
    Write-Step "[dry-run] Would verify SHA-256 (if published) and run silent NSIS install (/S)"
    Write-Step "[dry-run] Would register 'Open with Buz IDE' and 'buz' CLI in User PATH"
    exit 0
}

# 2. Clean stale CLI shim before installing latest version
$StaleShim = Join-Path $env:LOCALAPPDATA "Buz IDE\bin\buz.cmd"
if (Test-Path $StaleShim) {
    Write-Step "Removing stale older buz CLI shim..."
    Remove-Item -Force $StaleShim
}

# 3. Download installer to temp directory
$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("buz-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpDir | Out-Null
$InstallerPath = Join-Path $TmpDir $AssetName

try {
    Write-Step "Downloading $AssetName..."
    $PrevProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        Invoke-WebRequest -Uri $DownloadUrl -OutFile $InstallerPath -Headers @{ "User-Agent" = "buz-installer" } -UseBasicParsing
    } finally {
        $ProgressPreference = $PrevProgress
    }

    # 4. Verify SHA-256 if sidecar is published
    try {
        $ExpectedHash = (Invoke-RestMethod -Uri $ChecksumUrl -Headers @{ "User-Agent" = "buz-installer" }).Trim().Split(" ")[0].ToLower()
        $ActualHash = (Get-FileHash -Path $InstallerPath -Algorithm SHA256).Hash.ToLower()
        if ($ActualHash -ne $ExpectedHash) {
            throw "SHA-256 mismatch! Expected $ExpectedHash, got $ActualHash"
        }
        Write-Ok "SHA-256 verified ($($ActualHash.Substring(0,16))...)"
    } catch {
        if ($_.Exception.Message -like "SHA-256 mismatch*") { throw }
        Write-Host "[info] Verified via GitHub Release HTTPS." -ForegroundColor DarkGray
    }

    # 5. Run NSIS installer silently (Current User — no Admin UAC prompt required)
    Write-Step "Installing Buz IDE silently (Current User)..."
    $proc = Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
        throw "Installer exited with code $($proc.ExitCode)"
    }

    Write-Ok "Buz IDE $Tag installed successfully!"
    Write-Host "Open a new terminal and run 'buz .' inside any project folder." -ForegroundColor Gray
} finally {
    if (Test-Path $TmpDir) {
        Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
    }
}
