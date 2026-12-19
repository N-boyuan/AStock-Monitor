# Run in Windows PowerShell. The task runs under the current user on this PC.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [ValidateSet('hourly','daily','weekly','off')]
    [string]$Frequency
)
$ErrorActionPreference = 'Stop'
$name = 'AStock-PE-Website'
if ($Frequency -eq 'off') {
    if ($PSCmdlet.ShouldProcess($name, 'Remove local update task')) {
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
    return
}
$python = (Get-Command pythonw.exe -CommandType Application | Select-Object -First 1).Source
$action = New-ScheduledTaskAction -Execute $python -WorkingDirectory $PSScriptRoot -Argument 'update.py --log'
$when = switch ($Frequency) {
    'hourly' {
        New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 1)
    }
    'daily'  { New-ScheduledTaskTrigger -Daily -At '18:23' }
    'weekly' { New-ScheduledTaskTrigger -Weekly -DaysOfWeek Friday -At '18:43' }
}
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
if ($PSCmdlet.ShouldProcess($name, "Set $Frequency update in $PSScriptRoot")) {
    Register-ScheduledTask -TaskName $name -Description 'Refresh A-share PE website data' -Action $action -Trigger $when -Settings $settings -RunLevel Limited -Force
}
