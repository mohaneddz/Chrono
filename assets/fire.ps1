param(
  [Parameter(Mandatory = $true)][string]$Root,
  [Parameter(Mandatory = $true)][string]$Id,
  [string]$Task
)

# Runs from Windows Task Scheduler when a Chrono timer or reminder is due.
# It does not depend on Raycast being open.

$ErrorActionPreference = 'Stop'
$aumid = 'Chrono.Time'
$logDir = Join-Path $Root 'logs'
$log = Join-Path $logDir 'fire.log'

function Write-Log([string]$message) {
  try {
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    if ((Test-Path $log) -and ((Get-Item $log).Length -gt 200KB)) { Remove-Item $log -Force }
    Add-Content -Path $log -Value ('{0} {1}' -f (Get-Date).ToString('o'), $message) -Encoding UTF8
  } catch { }
}

function Remove-OwnTask {
  try {
    $name = if ($Task) { $Task } else { 'Chrono_' + $Id }
    & schtasks.exe /Delete /TN ('\Chrono\' + $name) /F 2>&1 | Out-Null
  } catch { }
}

function Read-Job([string]$file) {
  # The extension rewrites job files atomically, but retry anyway in case a read lands mid replace.
  for ($attempt = 0; $attempt -lt 4; $attempt++) {
    try {
      return Get-Content -Raw -Encoding UTF8 -Path $file | ConvertFrom-Json
    } catch {
      Start-Sleep -Milliseconds 150
    }
  }
  throw "could not read job file $file"
}

function Register-Aumid([string]$iconPath) {
  $key = "HKCU:\Software\Classes\AppUserModelId\$aumid"
  if (-not (Test-Path $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -Path $key -Name 'DisplayName' -Value 'Chrono' -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $key -Name 'ShowInSettings' -Value 1 -PropertyType DWord -Force | Out-Null
  if ($iconPath -and (Test-Path $iconPath)) {
    New-ItemProperty -Path $key -Name 'IconUri' -Value $iconPath -PropertyType ExpandString -Force | Out-Null
    New-ItemProperty -Path $key -Name 'IconBackgroundColor' -Value '00FFFFFF' -PropertyType String -Force | Out-Null
  }
}

function Escape-Xml([string]$value) {
  if ($null -eq $value) { return '' }
  return [System.Security.SecurityElement]::Escape($value)
}

try {
  $jobFile = Join-Path $Root ("jobs\{0}.json" -f $Id)
  if (-not (Test-Path $jobFile)) {
    Write-Log "skip $Id (no job file, probably cancelled)"
    Remove-OwnTask
    exit 0
  }

  $job = Read-Job $jobFile
  $iconPath = Join-Path $Root 'bin\icon.png'
  Register-Aumid $iconPath

  $dueMs = [double]$job.dueMs
  $nowMs = [double][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $lateMs = $nowMs - $dueMs
  $title = [string]$job.title
  $body = [string]$job.body
  $recurring = [bool]$job.recurring
  if ($lateMs -gt 120000 -and -not $recurring) {
    $dueLocal = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$dueMs).LocalDateTime
    $missed = 'Missed at ' + $dueLocal.ToString('t')
    if ($body) { $body = "$body`n$missed" } else { $body = $missed }
  }

  $style = [string]$job.style
  $scenario = ''
  $audio = '<audio src="ms-winsoundevent:Notification.Reminder"/>'
  switch ($style) {
    'persistent' { $scenario = ' scenario="reminder"' }
    'alarm' {
      $scenario = ' scenario="alarm"'
      $audio = '<audio src="ms-winsoundevent:Notification.Looping.Alarm2" loop="true"/>'
    }
    'silent' { $audio = '<audio silent="true"/>' }
    default { $audio = '<audio src="ms-winsoundevent:Notification.Default"/>' }
  }

  $logo = ''
  if (Test-Path $iconPath) {
    $logo = '<image placement="appLogoOverride" hint-crop="circle" src="' + (Escape-Xml $iconPath) + '"/>'
  }

  $actions = ''
  if ($scenario -ne '') {
    $actions = '<actions>' +
      '<input id="snoozeTime" type="selection" defaultInput="5">' +
      '<selection id="1" content="1 minute"/><selection id="5" content="5 minutes"/>' +
      '<selection id="10" content="10 minutes"/><selection id="30" content="30 minutes"/>' +
      '<selection id="60" content="1 hour"/></input>' +
      '<action content="Snooze" activationType="system" arguments="snooze" hint-inputId="snoozeTime"/>' +
      '<action content="Dismiss" activationType="system" arguments="dismiss"/>' +
      '</actions>'
  }

  $bodyXml = ''
  foreach ($line in ($body -split "`n")) {
    if ($line.Trim().Length -gt 0) { $bodyXml += '<text>' + (Escape-Xml $line) + '</text>' }
  }

  $xml = '<toast' + $scenario + '><visual><binding template="ToastGeneric">' + $logo +
    '<text>' + (Escape-Xml $title) + '</text>' + $bodyXml +
    '</binding></visual>' + $actions + $audio + '</toast>'

  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
  [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
  $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
  $doc.LoadXml($xml)
  $toast = New-Object Windows.UI.Notifications.ToastNotification $doc
  $toast.Tag = $Id.Substring(0, [Math]::Min(16, $Id.Length))
  $toast.Group = 'Chrono'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($toast)

  Write-Log ("fired {0} late={1}ms style={2} recurring={3}" -f $Id, [int]$lateMs, $style, $recurring)
  if (-not $recurring) {
    # One off alerts clean up after themselves. Recurring ones stay for the next run.
    Remove-Item -Path $jobFile -Force -ErrorAction SilentlyContinue
    Remove-OwnTask
  }
  if ($style -eq 'alarm') { Start-Sleep -Seconds 2 }
} catch {
  Write-Log ("error {0}: {1}" -f $Id, $_.Exception.Message)
  exit 1
}
