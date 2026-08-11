@echo off
setlocal
node --no-warnings=ExperimentalWarning "%~dp0cli.js" %*
