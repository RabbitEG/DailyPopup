# Run once per reading day in the signed-in user's interactive session.
function Get-DailyPopupDecision([datetime]$UtcNow, [long]$IdleMs, [bool]$DesktopReady, $State) {
  $local = $UtcNow.AddHours(4) # shifted so 04:00 UTC+8 falls at midnight
  $day = $local.ToString('yyyy-MM-dd', [cultureinfo]::InvariantCulture)
  if ($State.shownDays -contains $day) { return 'done' }
  if (!$DesktopReady -or $IdleMs -lt 0 -or $IdleMs -gt 90000) { return 'wait' }
  # Even a keystroke at 03:59:59 belongs to the previous reading day.
  if ($IdleMs -gt $local.TimeOfDay.TotalMilliseconds) { return 'wait' }
  return 'launch'
}

if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DailyPopupDesktop {
    [StructLayout(LayoutKind.Sequential)]
    struct InputInfo { public uint Size, Tick; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref InputInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);

    public static long IdleMs() {
        InputInfo info = new InputInfo { Size = (uint)Marshal.SizeOf(typeof(InputInfo)) };
        if (!GetLastInputInfo(ref info)) return -1;
        return unchecked((uint)Environment.TickCount - info.Tick);
    }

    public static bool Ready() {
        if (GetForegroundWindow() == IntPtr.Zero) return false;
        // A normal user cannot open the secure lock screen for DESKTOP_SWITCHDESKTOP.
        IntPtr desktop = OpenInputDesktop(0, false, 0x0100);
        if (desktop == IntPtr.Zero) return false;
        CloseDesktop(desktop);
        return true;
    }
}
'@

$data = if ($env:DAILYPOPUP_DATA_DIR) { $env:DAILYPOPUP_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'DailyPopup' }
$file = Join-Path $data 'display-state.json'
$launcher = Join-Path (Split-Path -Parent $PSScriptRoot) 'DailyPopup.vbs'
while ($true) {
  $state = $null
  if (Test-Path -LiteralPath $file) {
    try { $state = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { Start-Sleep -Seconds 15; continue }
  }
  $now = [DateTime]::UtcNow
  $decision = Get-DailyPopupDecision $now ([DailyPopupDesktop]::IdleMs()) ([DailyPopupDesktop]::Ready()) $state
  if ($decision -eq 'done') { return }
  if ($decision -eq 'launch') {
    # The same server-side gate handles concurrent unlock, wake and login events.
    & "$env:WINDIR\System32\wscript.exe" $launcher startup
    return
  }
  Start-Sleep -Seconds 15
}
