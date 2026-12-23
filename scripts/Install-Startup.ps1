[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
$gitPath = (Get-Command git.exe -ErrorAction Stop).Source
$nodeMajor = [int]((& $nodePath --version).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 22) { throw 'DailyPopup requires Node.js 22 or newer.' }
$runtimeDirectory = Join-Path $projectRoot '.local'
New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $runtimeDirectory 'node-path.txt'), $nodePath, [Text.Encoding]::Unicode)
$runtime = @{ nodePath = $nodePath; gitPath = $gitPath; installedAt = [DateTimeOffset]::Now.ToString('o') }
$runtime | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtimeDirectory 'runtime.json') -Encoding UTF8
$startupDirectory = [Environment]::GetFolderPath('Startup')
if (-not $startupDirectory) { throw 'The current user Startup directory is unavailable.' }
$launcher = Join-Path $projectRoot 'DailyPopup.vbs'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
$shortcutShell = New-Object -ComObject WScript.Shell
foreach ($entry in @(
  @{ Path = (Join-Path $startupDirectory 'DailyPopup.lnk'); Mode = 'startup'; Description = 'DailyPopup: show the AI briefing once per reading day at sign-in.' },
  @{ Path = (Join-Path $projectRoot 'DailyPopup.lnk'); Mode = 'open'; Description = 'Open DailyPopup AI briefing.' }
)) {
  $shortcut = $shortcutShell.CreateShortcut($entry.Path)
  $shortcut.TargetPath = $wscript
  $shortcut.Arguments = '"' + $launcher + '" ' + $entry.Mode
  $shortcut.WorkingDirectory = $projectRoot
  $shortcut.WindowStyle = 7
  $shortcut.Description = $entry.Description
  $edgeIcon = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
  if (Test-Path -LiteralPath $edgeIcon) { $shortcut.IconLocation = $edgeIcon + ',0' }
  $shortcut.Save()
}
$resumeTask = & (Join-Path $PSScriptRoot 'Resume-Task.ps1') -Operation Install
[PSCustomObject]@{
  StartupShortcut = (Join-Path $startupDirectory 'DailyPopup.lnk')
  ResumeTask = $resumeTask
  ManualShortcut = (Join-Path $projectRoot 'DailyPopup.lnk')
  Node = $nodePath
  Git = $gitPath
  DayBoundary = 'UTC+8 04:00 through next day 03:59:59'
} | Format-List
