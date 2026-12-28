# Real Windows test of the installer: install silently, check files/autostart/agent, run the full smoke test against the
# INSTALLED copy, uninstall silently, check cleanup. Run on a disposable Windows machine (a CI runner or a VM).
#   powershell -File tests\platform\windows-installer-smoke.ps1
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
$script:fail = 0
function Check($name, $cond, $detail = '') { if ($cond) { Write-Host "  PASS  $name" } else { Write-Host "  FAIL  $name $detail"; $script:fail++ } }

$installer = Get-ChildItem "$Root\dist-win\SmartProxy-Setup-*-x64.exe" | Select-Object -First 1
if (-not $installer) { Write-Host "No installer in dist-win. Run packaging\windows\build-installer.ps1 first."; exit 2 }
$dir = Join-Path $env:LOCALAPPDATA 'Programs\SmartProxy'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$inet = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$before = Get-ItemProperty $inet | Select-Object ProxyEnable, ProxyServer, ProxyOverride, AutoConfigURL | ConvertTo-Json -Compress

Write-Host "== Install ($($installer.Name))"
$p = Start-Process -FilePath $installer.FullName -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/LOG=$env:TEMP\sp-install.log" -Wait -PassThru
Check 'installer exits 0 without an administrator prompt' ($p.ExitCode -eq 0) "exit $($p.ExitCode)"
if ($p.ExitCode -ne 0 -and (Test-Path "$env:TEMP\sp-install.log")) { Get-Content "$env:TEMP\sp-install.log" -Tail 30 }
Check 'installed under %LOCALAPPDATA%\Programs\SmartProxy' (Test-Path "$dir\bin\smartproxy.cmd")
Check 'bundled node.exe present' (Test-Path "$dir\node\node.exe")
Check 'agent and dashboard files present' ((Test-Path "$dir\agent\dist\cli\main.js") -and (Test-Path "$dir\dashboard\index.html"))
Check 'user guide shipped' (Test-Path "$dir\docs\user-guide.md")
$run = Get-ItemProperty $runKey -ErrorAction SilentlyContinue
Check 'autostart entries registered (agent and watchdog)' ($run -and ($null -ne $run.SmartProxyAgent) -and ($null -ne $run.SmartProxyWatchdog))
$startMenu = Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Filter 'Smart Proxy*' -ErrorAction SilentlyContinue
Check 'Start-menu shortcut exists' ($null -ne $startMenu)
$afterInstall = Get-ItemProperty $inet | Select-Object ProxyEnable, ProxyServer, ProxyOverride, AutoConfigURL | ConvertTo-Json -Compress
Check 'installing did not change any proxy setting' ($before -eq $afterInstall) "$before vs $afterInstall"

Write-Host "== The agent the installer started"
$healthy = $false
for ($i = 0; $i -lt 40 -and -not $healthy; $i++) {
  try { $healthy = (Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8765/api/v1/health' -TimeoutSec 2).StatusCode -eq 200 } catch { Start-Sleep -Milliseconds 500 }
}
Check 'agent is running right after install' $healthy
$status = & "$dir\bin\smartproxy.cmd" status
Check '`smartproxy status` says running' (($status -join ' ') -match 'running')
$url = & "$dir\bin\smartproxy.cmd" open --print-url
Check '`smartproxy open --print-url` prints a sign-in link' (($url -join ' ') -match '#code=')

Write-Host "== Full connect / crash / restore test against the INSTALLED copy"
# Stop the installer-started agent so the smoke test controls everything; the smoke test uses its own port and state.
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir\node\*" } | Stop-Process -Force
Start-Sleep -Seconds 2
$env:SMOKE_NODE = "$dir\node\node.exe"
$env:SMOKE_CLI = "$dir\agent\dist\cli\main.js"
$env:SMOKE_DASHBOARD_DIR = "$dir\dashboard"
& node "$Root\tests\platform\smoke.mjs"
Check 'smoke test passes on the installed copy' ($LASTEXITCODE -eq 0)

Write-Host "== Uninstall"
$un = Get-ChildItem "$dir\unins*.exe" | Select-Object -First 1
$p = Start-Process -FilePath $un.FullName -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
Check 'uninstaller exits 0' ($p.ExitCode -eq 0) "exit $($p.ExitCode)"
Start-Sleep -Seconds 3
Check 'program files removed' (-not (Test-Path "$dir\bin\smartproxy.cmd"))
$run = Get-ItemProperty $runKey -ErrorAction SilentlyContinue
Check 'autostart entries removed' ((-not $run) -or (($null -eq $run.SmartProxyAgent) -and ($null -eq $run.SmartProxyWatchdog)))
Check 'no Smart Proxy node process left running' (-not (Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$dir\node\*" }))

if ($script:fail -gt 0) { Write-Host "WINDOWS INSTALLER SMOKE: $script:fail check(s) FAILED"; if (Test-Path "$env:TEMP\sp-install.log") { Get-Content "$env:TEMP\sp-install.log" -Tail 40 }; exit 1 }
Write-Host "WINDOWS INSTALLER SMOKE: all checks passed"
