$ErrorActionPreference = "Stop"

$startupDir = if ($env:JOBTRACKER_STARTUP_DIR) {
  $env:JOBTRACKER_STARTUP_DIR
} else {
  [Environment]::GetFolderPath("Startup")
}
$launcher = Join-Path $PSScriptRoot "jobtracker.cmd"
$shortcutPath = Join-Path $startupDir "Open Job Tracker.lnk"

New-Item -ItemType Directory -Force -Path $startupDir | Out-Null
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $launcher
$shortcut.Arguments = "start"
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Description = "Open Job Tracker local sync service"
$shortcut.Save()

Write-Host "Open Job Tracker was added to Windows Startup."
if ($env:JOBTRACKER_SKIP_START -ne "1") {
  Write-Host "Starting the service and opening setup..."
  Start-Process -FilePath $launcher -ArgumentList "setup" -WindowStyle Minimized
}
