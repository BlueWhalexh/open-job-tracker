@echo off
setlocal
start "Open Job Tracker 服务" /min cmd.exe /k """%~dp0jobtracker.cmd"" setup"
