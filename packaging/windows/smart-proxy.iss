; Smart Proxy per-user installer (Inno Setup 6). NOT RUN: written on Linux, never compiled or executed on Windows.
; Build with packaging\windows\build-installer.ps1, which stages the files and calls ISCC with /DAppVersion=...
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef StageDir
  #define StageDir "..\..\build\win-stage"
#endif
#ifndef OutDir
  #define OutDir "..\..\dist-win"
#endif

[Setup]
AppId={{8C1B7C34-5B54-4E32-9B0F-5A6C3A0D2B71}
AppName=Smart Proxy
AppVersion={#AppVersion}
AppPublisher=Smart Proxy
; Per-user install: no administrator elevation.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\SmartProxy
DefaultGroupName=Smart Proxy
DisableProgramGroupPage=yes
OutputDir={#OutDir}
OutputBaseFilename=SmartProxy-Setup-{#AppVersion}-x64
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
UninstallDisplayName=Smart Proxy
CloseApplications=no

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Smart Proxy"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\bin\smartproxy-hidden.vbs"" open"; WorkingDir: "{app}"

[Registry]
; Per-user autostart at login: the agent (restores first) and the watchdog.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SmartProxyAgent"; ValueData: """{sys}\wscript.exe"" ""{app}\bin\smartproxy-hidden.vbs"" start"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SmartProxyWatchdog"; ValueData: """{sys}\wscript.exe"" ""{app}\bin\smartproxy-hidden.vbs"" watchdog"; Flags: uninsdeletevalue

[Run]
; Restore first (undoes anything left behind), then start. Installing does not change any proxy setting.
Filename: "{app}\bin\smartproxy.cmd"; Parameters: "restore"; Flags: runhidden waituntilterminated; StatusMsg: "Checking proxy settings..."
Filename: "{sys}\wscript.exe"; Parameters: """{app}\bin\smartproxy-hidden.vbs"" start"; Flags: runhidden nowait
Filename: "{sys}\wscript.exe"; Parameters: """{app}\bin\smartproxy-hidden.vbs"" watchdog"; Flags: runhidden nowait

[UninstallRun]
; Stop the watchdog and agent from this install (the agent restores on graceful stop), then restore as a safety net.
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Get-Process node -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like '{app}\node\*' }} | Stop-Process -Force"""; Flags: runhidden waituntilterminated; RunOnceId: "StopSmartProxy"
Filename: "{app}\bin\smartproxy.cmd"; Parameters: "restore"; Flags: runhidden waituntilterminated; RunOnceId: "RestoreProxy"

[Code]
// Upgrades: stop the running copy first so files are not locked, then restore so the new version starts clean.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    ExpandConstant('-NoProfile -ExecutionPolicy Bypass -Command "Get-Process node -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -like ''{app}\node\*'' } | Stop-Process -Force"'),
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  if FileExists(ExpandConstant('{app}\bin\smartproxy.cmd')) then
    Exec(ExpandConstant('{app}\bin\smartproxy.cmd'), 'restore', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
