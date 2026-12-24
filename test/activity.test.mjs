import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { root } from '../app/config.mjs';

test('overnight popup waits for fresh input on an unlocked desktop after 04:00 UTC+8', {
  skip: process.platform !== 'win32'
}, () => {
  // Dot-source only the decision function. No real tasks, display records or windows.
  const result = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `
    $ErrorActionPreference = 'Stop'
    . ./scripts/Wait-ForActivity.ps1
    $boundary = [DateTimeOffset]::Parse('2026-12-31T20:00:00Z').UtcDateTime
    $seen = @{ shownDays = @('2026-12-31') }
    Get-DailyPopupDecision ($boundary.AddSeconds(-1)) 0 $true $seen
    Get-DailyPopupDecision ($boundary.AddSeconds(10)) 11000 $true $seen
    Get-DailyPopupDecision ($boundary.AddSeconds(10)) 5000 $true $seen
    $morning = $boundary.AddHours(5)
    Get-DailyPopupDecision $morning 18000000 $true $seen
    Get-DailyPopupDecision $morning 100 $false $seen
    Get-DailyPopupDecision $morning -1 $true $seen
    Get-DailyPopupDecision $morning 100 $true $null
    Get-DailyPopupDecision $morning 100 $true $seen
    $seen.shownDays += '2027-01-01'
    Get-DailyPopupDecision $morning 100 $true $seen
    Get-DailyPopupDecision $morning 999999 $false $seen
  `], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.deepEqual(result.trim().split(/\s+/), [
    'done', 'wait', 'launch', 'wait', 'wait', 'wait', 'launch', 'launch', 'done', 'done'
  ]);
});
