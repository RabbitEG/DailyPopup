[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Install','Remove')][string]$Operation
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = 'DailyPopup-Resume-' + $sid
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
$existing = $null
try { $existing = $folder.GetTask($name) }
catch { if ($_.Exception.HResult -ne -2147024894) { throw } } # ERROR_FILE_NOT_FOUND
$launcher = Join-Path $root 'DailyPopup.vbs'
$arguments = '"' + $launcher + '" startup'
$source = 'DailyPopup.Resume'
# Reinstalling after a move can retarget our own task. Removal must match this directory.
if ($existing -and $existing.Definition.Actions.Item(1).Arguments -ne $arguments -and
    ($Operation -eq 'Remove' -or $existing.Definition.RegistrationInfo.Source -ne $source)) {
  throw 'The resume task belongs to another installation; it was not changed.'
}
if ($Operation -eq 'Remove') {
  if ($existing) { $folder.DeleteTask($name, 0) }
  return
}

$task = $service.NewTask(0)
$task.RegistrationInfo.Source = $source
$task.RegistrationInfo.Description = 'DailyPopup: check the reading day after unlock or interactive wake.'
$task.Principal.UserId = $sid
$task.Principal.LogonType = 3 # Interactive token, no stored credentials
$task.Principal.RunLevel = 0
$task.Settings.DisallowStartIfOnBatteries = $false
$task.Settings.StopIfGoingOnBatteries = $false
$task.Settings.WakeToRun = $false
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
$action = $task.Actions.Create(0)
$action.Path = Join-Path $env:WINDIR 'System32\wscript.exe'
$action.Arguments = $arguments
$action.WorkingDirectory = $root
$folder.RegisterTaskDefinition($name, $task, 6, $sid, $null, 3, $null) | Out-Null
Write-Output $name
