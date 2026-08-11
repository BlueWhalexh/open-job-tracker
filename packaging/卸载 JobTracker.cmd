@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall-native-host.ps1"
if errorlevel 1 (
  if /i not "%JOBTRACKER_NO_PAUSE%"=="1" pause
  exit /b 1
)
if /i not "%JOBTRACKER_NO_PAUSE%"=="1" pause
exit /b 0
