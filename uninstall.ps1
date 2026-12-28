#Requires -Version 5.1
$ErrorActionPreference = "Stop"

$Uninstaller = Join-Path $env:LOCALAPPDATA "Buz IDE\uninstall.exe"
if (Test-Path $Uninstaller) {
    Write-Host "[buz] Running Buz IDE silent uninstaller..." -ForegroundColor Cyan
    Start-Process -FilePath $Uninstaller -ArgumentList "/S" -Wait
    Write-Host "[ok]  Buz IDE uninstalled." -ForegroundColor Green
} else {
    Write-Host "[info] Buz IDE uninstaller not found at $Uninstaller." -ForegroundColor Yellow
}

if ($env:BUZ_PURGE_DATA -eq "1") {
    $DataDir = Join-Path $env:USERPROFILE ".buz-ide"
    if (Test-Path $DataDir) {
        Remove-Item -Recurse -Force $DataDir
        Write-Host "[ok]  Purged $DataDir" -ForegroundColor Green
    }
}
