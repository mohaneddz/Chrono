param(
  [Parameter(Mandatory = $true)][ValidateSet('schedule', 'cancel', 'sync', 'list')][string]$Action,
  [Parameter(Mandatory = $true)][string]$Root,
  [string]$Id,
  [string]$DueMs,
  [string]$PlanFile
)

# Thin wrapper around Windows Task Scheduler. Each Chrono alert is one
# one-shot task under \Chrono\ that launches bin\fire.ps1 at the due time.

$ErrorActionPreference = 'Stop'
$taskPath = '\Chrono\'
$fireScript = Join-Path $Root 'bin\fire.ps1'

function Register-Alert([string]$alertId, [double]$dueMs) {
  $due = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$dueMs).LocalDateTime
  $arguments = '--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Root "{1}" -Id {2}' -f $fireScript, $Root, $alertId
  $taskAction = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arguments
  $trigger = New-ScheduledTaskTrigger -Once -At $due
  $trigger.EndBoundary = $due.AddDays(7).ToString('s')
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -DeleteExpiredTaskAfter (New-TimeSpan -Days 1)
  $principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName ('Chrono_' + $alertId) -TaskPath $taskPath -Action $taskAction -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
}

function Remove-Alert([string]$alertId) {
  Unregister-ScheduledTask -TaskName ('Chrono_' + $alertId) -TaskPath $taskPath -Confirm:$false -ErrorAction SilentlyContinue
}

function Get-Existing {
  $found = @{}
  $tasks = Get-ScheduledTask -TaskPath $taskPath -ErrorAction SilentlyContinue
  foreach ($task in @($tasks)) {
    if ($null -eq $task) { continue }
    if ($task.TaskName -notlike 'Chrono_*') { continue }
    $alertId = $task.TaskName.Substring(7)
    $start = $null
    $trigger = @($task.Triggers)[0]
    if ($trigger -and $trigger.StartBoundary) {
      $start = [DateTimeOffset]::Parse($trigger.StartBoundary).ToUnixTimeMilliseconds()
    }
    $found[$alertId] = $start
  }
  return $found
}

switch ($Action) {
  'schedule' {
    Register-Alert $Id ([double]$DueMs)
    Write-Output 'ok'
  }
  'cancel' {
    Remove-Alert $Id
    Write-Output 'ok'
  }
  'list' {
    $existing = Get-Existing
    $rows = @()
    foreach ($key in $existing.Keys) { $rows += [pscustomobject]@{ id = $key; dueMs = $existing[$key] } }
    ConvertTo-Json -InputObject @($rows) -Compress
  }
  'sync' {
    $plan = Get-Content -Raw -Encoding UTF8 -Path $PlanFile | ConvertFrom-Json
    $wanted = @{}
    foreach ($item in @($plan.items)) { $wanted[[string]$item.id] = [double]$item.dueMs }
    $keep = @{}
    foreach ($kept in @($plan.keep)) { if ($null -ne $kept) { $keep[[string]$kept] = $true } }
    $existing = Get-Existing
    $added = 0; $removed = 0; $fixed = 0
    foreach ($key in @($existing.Keys)) {
      if (-not $wanted.ContainsKey($key) -and -not $keep.ContainsKey($key)) { Remove-Alert $key; $removed++ }
    }
    foreach ($key in $wanted.Keys) {
      if (-not $existing.ContainsKey($key)) {
        Register-Alert $key $wanted[$key]; $added++
      } elseif ($null -eq $existing[$key] -or [Math]::Abs($existing[$key] - $wanted[$key]) -gt 1500) {
        Register-Alert $key $wanted[$key]; $fixed++
      }
    }
    Write-Output ('{{"added":{0},"removed":{1},"fixed":{2}}}' -f $added, $removed, $fixed)
  }
}
