# One-shot setup for a PC that will use the PS3 Eye as its webcam and microphone.
#   1. installs Rexy (EyePlus) for the current user
#   2. installs the PS3 Eye driver (Bassquake 1.1.0, bundled and checksum-pinned)
#   3. adds firewall rules so neither can reach the network
#   4. makes the PS3 Eye the default microphone
# Plug the PS3 Eye in first. Run:  powershell -ExecutionPolicy Bypass -File install\install.ps1
# Webcam and mic only (no Rexy):     powershell -ExecutionPolicy Bypass -File install\install.ps1 -NoRexy
param(
  [string]$RexyInstaller = '',
  [switch]$NoRexy,
  [switch]$SkipDriver,
  [switch]$SkipMic
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$bq = Join-Path $root 'vendor\bassquake\PS3EyeCamera-Setup-1.1.0.exe'
$BQ_SHA256 = 'B1E08254C2C49A6CCCEF8442F1CC11FE0E2BE27FE8D9EB2FA851A0C997EC17F3'
function Step($m) { Write-Host "`n== $m" -ForegroundColor Cyan }

# ---------- 1. Rexy, per user (no admin) ----------
$rexyExe = Join-Path $env:LOCALAPPDATA 'Programs\eyeplus\EyePlus.exe'
if ($NoRexy) { Step 'Skipping Rexy (webcam and mic only)' } else {
Step 'Installing Rexy'
if (-not $RexyInstaller) {
  $RexyInstaller = Get-ChildItem -Path $root, (Join-Path $root 'dist'), $PSScriptRoot -Filter 'EyePlus Setup *.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $RexyInstaller -or -not (Test-Path $RexyInstaller)) {
  throw "Rexy installer not found. Download 'EyePlus Setup x.y.z.exe' from the repository's Releases into $root, or build it with 'npm ci; npm run dist'."
}
Get-Process EyePlus -ErrorAction SilentlyContinue | Stop-Process -Force
$p = Start-Process $RexyInstaller -ArgumentList '/S' -Wait -PassThru
if ($p.ExitCode) { throw "Rexy installer failed ($($p.ExitCode))" }
Write-Host "Rexy installed: $rexyExe"
}

# ---------- 2 + 3. driver and firewall (one admin prompt) ----------
Step 'Driver and firewall (Windows will ask for admin once)'
if ((Get-FileHash $bq -Algorithm SHA256).Hash -ne $BQ_SHA256) { throw 'Bundled PS3 Eye driver installer failed its checksum. Not running it.' }
$log = Join-Path $env:TEMP 'rexy-install-admin.log'
$admin = @"
`$ErrorActionPreference = 'Stop'
Start-Transcript -Path '$log' -Force | Out-Null
try {
  if ('$SkipDriver' -ne 'True') {
    if (-not (Get-PnpDevice -PresentOnly | Where-Object InstanceId -like 'USB\VID_1415&PID_2000*')) { Write-Warning 'PS3 Eye not plugged in: the driver installs now and finishes when you plug it in and run PS3 Eye Camera Settings > Install.' }
    `$p = Start-Process '$bq' -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-' -Wait -PassThru
    Write-Output "PS3 Eye driver installer exit code: `$(`$p.ExitCode)"
  }
  & '$PSScriptRoot\secure.ps1' -RexyExe '$rexyExe'
} finally { Stop-Transcript | Out-Null }
"@
$enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($admin))
$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $enc
Get-Content $log | Where-Object { $_ -notmatch '^\*{5,}|^Windows PowerShell transcript|^(Start|End) time|^Username|^RunAs|^Configuration|^Machine|^Host Application|^Process ID|^PSVersion|^PSEdition|^PSCompatible|^BuildVersion|^CLRVersion|^WSManStack|^PSRemoting|^SerializationVersion|^Transcript started' }
if ($p.ExitCode) { throw 'The admin part did not finish (see above).' }

# ---------- 4. default microphone ----------
if (-not $SkipMic) {
  Step 'Default microphone'
  Start-Sleep 3
  & "$PSScriptRoot\set-default-mic.ps1"
}

Step 'Done'
Write-Host '- Google Meet: Settings > Video > Camera > "PS3 Eye Camera (Windows Virtual Camera)". Meet remembers it.'
if (-not $NoRexy) {
  Write-Host "- Rexy starts with Windows. Open it from the tray (dino icon) > Rexy's eye to turn the camera on and calibrate."
  Write-Host '- Turn Rexy on or off from its Today page or the tray menu.'
  Start-Process $rexyExe
}
