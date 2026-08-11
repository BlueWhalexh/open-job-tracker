param(
  [string]$InstallRoot = "$env:LOCALAPPDATA\Programs\OpenJobTracker",
  [switch]$RemoveData
)
$ErrorActionPreference = "Stop"
$hostName = "com.openjobtracker.native_host"
foreach ($key in @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$hostName"
)) {
  if (Test-Path $key) { Remove-Item -LiteralPath $key -Recurse -Force }
}
$target = [System.IO.Path]::GetFullPath($InstallRoot)
if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
if ($RemoveData) {
  $data = Join-Path $env:LOCALAPPDATA "OpenJobTracker"
  if (Test-Path -LiteralPath $data) { Remove-Item -LiteralPath $data -Recurse -Force }
  Write-Host "JobTracker was uninstalled and user data was removed." -ForegroundColor Green
} else {
  Write-Host "JobTracker was uninstalled; user configuration and queue data were preserved." -ForegroundColor Green
}
