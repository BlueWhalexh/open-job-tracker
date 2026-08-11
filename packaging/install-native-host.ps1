param([string]$InstallRoot = "$env:LOCALAPPDATA\Programs\OpenJobTracker")
$ErrorActionPreference = "Stop"
$hostName = "com.openjobtracker.native_host"
$extensionId = "ipjihlapbenhmknppokdojbnjpgeahma"
$source = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$target = [System.IO.Path]::GetFullPath($InstallRoot)

New-Item -ItemType Directory -Path $target -Force | Out-Null
if (-not [string]::Equals($source.TrimEnd('\'), $target.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) {
  foreach ($name in @("jobtracker-native-host.exe", "node.exe", "cli.js", "public", "lark-cli", "extension", "README.txt", "jobtracker.cmd", "uninstall-native-host.ps1")) {
    $item = Join-Path $source $name
    if (-not (Test-Path -LiteralPath $item)) { throw "Installer file is missing: $name" }
    Copy-Item -LiteralPath $item -Destination $target -Recurse -Force
  }
}

$manifestPath = Join-Path $target "$hostName.json"
$manifest = [ordered]@{
  name = $hostName
  description = "Open Job Tracker native assistant"
  path = (Join-Path $target "jobtracker-native-host.exe")
  type = "stdio"
  allowed_origins = @("chrome-extension://$extensionId/")
}
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))

foreach ($key in @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$hostName"
)) {
  New-Item -Path $key -Force | Out-Null
  Set-Item -Path $key -Value $manifestPath
}

Write-Host "JobTracker native assistant is registered for Chrome and Edge." -ForegroundColor Green
Write-Host "Extension directory: $(Join-Path $target 'extension')"
Write-Host "Extension ID: $extensionId"
Write-Host "Load the extension directory from chrome://extensions or edge://extensions."
Start-Process explorer.exe -ArgumentList "/select,`"$(Join-Path $target 'extension\manifest.json')`""
