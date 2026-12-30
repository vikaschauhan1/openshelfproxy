# Builds dist-win\SmartProxy-Setup-<version>-x64.exe. NOT RUN: written on Linux, never executed on Windows.
# Prerequisites: Node 22 (x64) on PATH or NODE_EXE, Inno Setup 6 (ISCC.exe on PATH or INNO_ISCC).
# Optional signing: set WINDOWS_CERT_PFX (path) and WINDOWS_CERT_PASSWORD; signtool.exe must be on PATH. Skipped otherwise.
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path "$PSScriptRoot\..\..").Path
$NodeExe = if ($env:NODE_EXE) { $env:NODE_EXE } else { (Get-Command node.exe).Source }
$NodeVer = & $NodeExe -p "process.versions.node"
$NodeMajor = [int]($NodeVer.Split('.')[0])
if ($NodeMajor -lt 20) { throw "Bundled Node must be >= 20 (got $NodeVer). Set NODE_EXE." }
if ((& $NodeExe -p "process.arch") -ne 'x64') { throw "Only x64 is supported." }
$Version = & $NodeExe -p "require('$($Root -replace '\\','/')/package.json').version"
$Iscc = if ($env:INNO_ISCC) { $env:INNO_ISCC } else { (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source }
if (-not $Iscc) { throw "Inno Setup 6 (ISCC.exe) not found. Install it or set INNO_ISCC." }

$Stage = Join-Path $Root 'build\win-stage'
$Out = Join-Path $Root 'dist-win'
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force -Path "$Stage\bin", "$Stage\node", "$Stage\agent", "$Stage\dashboard", "$Stage\docs", $Out | Out-Null

Push-Location $Root
npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
Pop-Location

Copy-Item $NodeExe "$Stage\node\node.exe"
Copy-Item -Recurse "$Root\services\local-agent\dist" "$Stage\agent\dist"
Get-ChildItem "$Stage\agent\dist" -Recurse -Filter *.map | Remove-Item
& $NodeExe -e "const p=require('$($Root -replace '\\','/')/services/local-agent/package.json');require('fs').writeFileSync('$($Stage -replace '\\','/')/agent/package.json',JSON.stringify({name:p.name,version:p.version,type:'module',dependencies:p.dependencies},null,2))"
Push-Location "$Stage\agent"
npm install --omit=dev --no-audit --no-fund --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
Pop-Location
Copy-Item -Recurse "$Root\apps\dashboard\dist\*" "$Stage\dashboard"
foreach ($f in 'user-guide', 'installation-guide', 'troubleshooting', 'security') { Copy-Item "$Root\docs\$f.md" "$Stage\docs" }
Copy-Item "$PSScriptRoot\smartproxy.cmd", "$PSScriptRoot\smartproxy-hidden.vbs" "$Stage\bin"

& $Iscc "/DAppVersion=$Version" "/DStageDir=$Stage" "/DOutDir=$Out" "$PSScriptRoot\smart-proxy.iss"
if ($LASTEXITCODE -ne 0) { throw "ISCC failed" }
$Installer = Join-Path $Out "SmartProxy-Setup-$Version-x64.exe"

if ($env:WINDOWS_CERT_PFX -and $env:WINDOWS_CERT_PASSWORD) {
  signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f $env:WINDOWS_CERT_PFX /p $env:WINDOWS_CERT_PASSWORD $Installer
  if ($LASTEXITCODE -ne 0) { throw "signtool failed" }
} else {
  Write-Host "Signing skipped: WINDOWS_CERT_PFX / WINDOWS_CERT_PASSWORD not set. The installer is UNSIGNED and SmartScreen will warn."
}
$Hash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLower()
"$Hash  $(Split-Path $Installer -Leaf)" | Set-Content -Encoding ascii "$Installer.sha256"
Write-Host "Built $Installer"
