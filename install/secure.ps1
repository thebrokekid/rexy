# Windows Firewall rules that keep Rexy (EyePlus) and the PS3 Eye driver off the network.
# Run as administrator. Re-running replaces the rules; -Remove deletes them.
param(
  [string]$RexyExe = (Join-Path $env:LOCALAPPDATA 'Programs\eyeplus\EyePlus.exe'),
  [string[]]$ExtraProgram = @(),
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'
$group = 'Rexy privacy'

Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if ($Remove) { Write-Output 'Rexy privacy firewall rules removed.'; return }

$bq = Join-Path $env:ProgramFiles 'PS3EyeVCam'
$programs = @($RexyExe) + $ExtraProgram +
  @('PS3EyeSetup.exe', 'PS3EyeServer.exe', 'unins000.exe', 'installer\PS3EyeSetup.exe', 'installer\PS3EyeServer.exe' | ForEach-Object { Join-Path $bq $_ })

foreach ($p in $programs) {
  foreach ($dir in 'Outbound', 'Inbound') {
    New-NetFirewallRule -Group $group -DisplayName "Rexy privacy: block $dir $(Split-Path $p -Leaf)" `
      -Direction $dir -Program $p -Action Block -Profile Any | Out-Null
  }
}
# The PS3 Eye virtual camera DLL runs inside Windows' Camera Frame Server service. That service
# only moves frames between local apps, so it gets no network either. Apps you choose to give
# the camera to (Meet in your browser) are not affected: they send video because you are in a call.
New-NetFirewallRule -Group $group -DisplayName 'Rexy privacy: block Outbound FrameServer' `
  -Direction Outbound -Service FrameServer -Program '%SystemRoot%\system32\svchost.exe' -Action Block -Profile Any | Out-Null

$profiles = Get-NetFirewallProfile | Where-Object { -not $_.Enabled }
if ($profiles) { Write-Warning "Windows Firewall is OFF for: $($profiles.Name -join ', '). These rules only work while it is on." }
Write-Output "$(@(Get-NetFirewallRule -Group $group).Count) Rexy privacy firewall rules in place."
