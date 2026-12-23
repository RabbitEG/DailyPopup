[CmdletBinding()]
param([switch]$StopServer)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'DailyPopup.lnk'
if (Test-Path -LiteralPath $startupShortcut) {
  $shortcutShell = New-Object -ComObject WScript.Shell
  $shortcut = $shortcutShell.CreateShortcut($startupShortcut)
  $expectedLauncher = Join-Path $projectRoot 'DailyPopup.vbs'
  if ($shortcut.Arguments -notlike ('*"' + $expectedLauncher + '"*')) {
    throw 'The Startup shortcut belongs to another installation; it was not changed.'
  }
}
& (Join-Path $PSScriptRoot 'Resume-Task.ps1') -Operation Remove
if (Test-Path -LiteralPath $startupShortcut) { Remove-Item -LiteralPath $startupShortcut }
if ($StopServer) {
  $settings = Get-Content -LiteralPath (Join-Path $projectRoot 'config.json') -Raw | ConvertFrom-Json
  $baseUrl = 'http://127.0.0.1:' + $settings.port
  try {
    $health = Invoke-RestMethod -Uri ($baseUrl + '/api/health') -TimeoutSec 3
    if ($health.application -eq 'DailyPopup' -and $health.root -eq $projectRoot) {
      Invoke-RestMethod -Uri ($baseUrl + '/api/shutdown') -Method Post -ContentType 'application/json' -Headers @{ 'X-DailyPopup-Request' = '1' } -Body '{}' -TimeoutSec 5 | Out-Null
    }
  } catch { Write-Warning $_.Exception.Message }
}
Write-Output 'DailyPopup automatic startup is disabled. Manual launch and saved briefings are retained.'
