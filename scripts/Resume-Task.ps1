[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Install','Remove')][string]$Operation
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
$launcher = Join-Path $root 'DailyPopup.vbs'
$jobs = @(
  @{
    Kind = 'Resume'
    Path = Join-Path $env:WINDIR 'System32\wscript.exe'
    Arguments = '"' + $launcher + '" startup'
  },
  @{
    Kind = 'Daily'
    Path = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $PSScriptRoot 'Wait-ForActivity.ps1') + '"'
  }
)
foreach ($job in $jobs) {
  $job.Name = 'DailyPopup-' + $job.Kind + '-' + $sid
  $job.Source = 'DailyPopup.' + $job.Kind
  try { $job.Existing = $folder.GetTask($job.Name) }
  catch { if ($_.Exception.HResult -ne -2147024894) { throw } } # ERROR_FILE_NOT_FOUND
  if (!$job.Existing) { continue }
  $old = $job.Existing.Definition
  # Allow reinstalling after a move, but remove only from the owning directory.
  if ($old.RegistrationInfo.Source -ne $job.Source -or
      ($Operation -eq 'Remove' -and $old.Actions.Item(1).Arguments -ne $job.Arguments)) {
    throw "Task $($job.Name) belongs to another installation; it was not changed."
  }
}

function Add-ResumeTriggers($task) {
  $task.RegistrationInfo.Description = 'DailyPopup: check the reading day after unlock or interactive wake.'
  $task.Settings.MultipleInstances = 2 # Ignore overlapping triggers
  $task.Settings.ExecutionTimeLimit = 'PT2M'
  $unlock = $task.Triggers.Create(11) # TASK_TRIGGER_SESSION_STATE_CHANGE
  $unlock.UserId = $sid
  $unlock.StateChange = 8 # TASK_SESSION_UNLOCK
  $unlock.Delay = 'PT5S'

  # S0 records many maintenance wakes. Select only lid, power button, keyboard or mouse.
  $wake = $task.Triggers.Create(0) # TASK_TRIGGER_EVENT
  $wake.Delay = 'PT10S'
  $wake.Subscription = @"
<QueryList><Query Id="0" Path="System">
<Select Path="System">*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and EventID=507] and EventData[Data[@Name='Reason']=15 or Data[@Name='Reason']=1 or Data[@Name='Reason']=31 or Data[@Name='Reason']=32]]</Select>
</Query></QueryList>
"@
}

function Add-DailyTrigger($task) {
  $task.RegistrationInfo.Description = 'DailyPopup: wait for desktop activity after 04:00 UTC+8.'
  $task.Settings.MultipleInstances = 3 # Replace a previous day's idle waiter
  $task.Settings.ExecutionTimeLimit = 'PT24H'
  $task.Settings.StartWhenAvailable = $true
  $daily = $task.Triggers.Create(2) # TASK_TRIGGER_DAILY
  $daily.DaysInterval = 1
  # 20:00 UTC is 04:00 in Beijing, independent of the Windows timezone.
  $daily.StartBoundary = [DateTime]::UtcNow.AddHours(4).Date.AddHours(20).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [cultureinfo]::InvariantCulture)
}

foreach ($job in $jobs) {
  if ($job.Existing -and $job.Kind -eq 'Daily') { $job.Existing.Stop(0) }
  if ($Operation -eq 'Remove') {
    if ($job.Existing) { $folder.DeleteTask($job.Name, 0) }
    continue
  }
  $task = $service.NewTask(0)
  $task.RegistrationInfo.Source = $job.Source
  $task.Principal.UserId = $sid
  $task.Principal.LogonType = 3 # Interactive token, no stored credentials
  $task.Principal.RunLevel = 0
  $task.Settings.DisallowStartIfOnBatteries = $false
  $task.Settings.StopIfGoingOnBatteries = $false
  $task.Settings.WakeToRun = $false
  if ($job.Kind -eq 'Daily') { Add-DailyTrigger $task } else { Add-ResumeTriggers $task }
  $action = $task.Actions.Create(0)
  $action.Path = $job.Path
  $action.Arguments = $job.Arguments
  $action.WorkingDirectory = $root
  $folder.RegisterTaskDefinition($job.Name, $task, 6, $sid, $null, 3, $null) | Out-Null
  Write-Output $job.Name
}
