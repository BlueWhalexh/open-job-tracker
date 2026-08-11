$ErrorActionPreference = "Stop"

$startupDir = if ($env:JOBTRACKER_STARTUP_DIR) {
  $env:JOBTRACKER_STARTUP_DIR
} else {
  [Environment]::GetFolderPath("Startup")
}
$shortcutPath = Join-Path $startupDir "Open Job Tracker.lnk"
if (Test-Path -LiteralPath $shortcutPath) {
  Remove-Item -LiteralPath $shortcutPath -Force
}
Write-Host "Open Job Tracker was removed from Windows Startup."
