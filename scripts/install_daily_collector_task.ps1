$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Runner = Join-Path $PSScriptRoot "ssi_supervisor.py"
$OhlcRunner = Join-Path $PSScriptRoot "daily_ohlc_worker.py"
$CatchupRunner = Join-Path $PSScriptRoot "ohlc_catchup_worker.py"
$Python = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$EnvFile = Join-Path $ProjectRoot ".env"
$TaskName = "Stock Liquidity Intelligence - SSI Collector"
$OhlcTaskName = "Stock Liquidity Intelligence - SSI Daily OHLC"
$CatchupTaskName = "Stock Liquidity Intelligence - SSI OHLC Catch-up"
$PowerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$Account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

if (-not (Test-Path -LiteralPath $Python)) { throw "Không tìm thấy .venv; tạo môi trường trước: $Python" }
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "Không tìm thấy .env; cần cấu hình SSI_API_KEY và SSI_API_SECRET." }
$EnvText = Get-Content -LiteralPath $EnvFile -Raw
foreach ($Variable in @("SSI_API_KEY", "SSI_API_SECRET")) {
    if ($EnvText -notmatch "(?m)^\s*$Variable\s*=\s*\S+") { throw "Thiếu $Variable trong .env. Giá trị không được in ra màn hình." }
}

$Action = New-ScheduledTaskAction -Execute $Python `
    -Argument ("-u `"{0}`"" -f $Runner) `
    -WorkingDirectory $ProjectRoot
$Triggers = @(
    (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "8:55AM")
)
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 5) -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew
$Principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers `
    -Settings $Settings -Principal $Principal -Description `
    "Supervisor chỉ chạy SSI FastConnect từ 08:55 đến 15:05 ngày làm việc; dừng graceful và xả hàng đợi/spool." -Force | Out-Null
if (-not (Test-Path -LiteralPath $OhlcRunner)) { throw "Không tìm thấy worker OHLC: $OhlcRunner" }
$OhlcAction = New-ScheduledTaskAction -Execute $Python `
    -Argument ("-u `"{0}`"" -f $OhlcRunner) `
    -WorkingDirectory $ProjectRoot
$OhlcTriggers = @(
    (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "3:10PM")
)
$OhlcSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 2 `
    -RestartInterval (New-TimeSpan -Minutes 10) -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $OhlcTaskName -Action $OhlcAction -Trigger $OhlcTriggers `
    -Settings $OhlcSettings -Principal $Principal -Description `
    "Đồng bộ OHLC ngày SSI sau 15:10; chỉ ghi sau khi collector dừng sạch và hàng đợi/spool rỗng." -Force | Out-Null
Write-Output "Đã đăng ký collector, OHLC sau phiên và OHLC catch-up cho tài khoản hiện tại."
Write-Output "Tác vụ chạy 08:55 thứ Hai–thứ Sáu; supervisor dừng sau 15:05 khi worker đã xả hoặc spool hóa batch còn lại."
Write-Output "Tác vụ OHLC bắt đầu 15:10; có khóa chống chạy trùng nếu supervisor đã khởi chạy worker này."
$CatchupAction = New-ScheduledTaskAction -Execute $Python `
    -Argument ("-u `"{0}`"" -f $CatchupRunner) `
    -WorkingDirectory $ProjectRoot
$CatchupTriggers = @(
    (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "2:00AM"),
    (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "3:30PM")
)
$CatchupSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 2 `
    -RestartInterval (New-TimeSpan -Minutes 10) -ExecutionTimeLimit ([TimeSpan]::FromHours(4)) `
    -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $CatchupTaskName -Action $CatchupAction -Trigger $CatchupTriggers `
    -Settings $CatchupSettings -Principal $Principal -Description `
    "Bù OHLC các phiên gần nhất trước giờ giao dịch; chỉ chạy khi collector dừng và spool rỗng." -Force | Out-Null
Write-Output "Tác vụ OHLC catch-up chạy lúc 02:00 để dashboard có OHLC phiên gần nhất trước phiên mới."
Write-Output "Tác vụ không lưu giá trị khóa trong Task Scheduler; worker đọc .env tại project."

