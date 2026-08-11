@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-autostart.ps1"
if /i not "%JOBTRACKER_NO_PAUSE%"=="1" pause
