@echo off
rem Relocatable launcher: finds the bundled Node.js next to itself.
setlocal
set "DIR=%~dp0.."
if "%SMARTPROXY_DASHBOARD_DIR%"=="" set "SMARTPROXY_DASHBOARD_DIR=%DIR%\dashboard"
"%DIR%\node\node.exe" "%DIR%\agent\dist\cli\main.js" %*
exit /b %ERRORLEVEL%
