. "$PSScriptRoot\common.ps1"

try {
    $action = [string](Get-Arg 'action' '')

    switch ($action) {
        'envList' {
            $scope = [string](Get-Arg 'scope' 'process')
            $names = @()
            if ($scope -eq 'process') {
                $names = @([Environment]::GetEnvironmentVariables('Process').Keys)
            } elseif ($scope -eq 'user') {
                $names = @([Environment]::GetEnvironmentVariables('User').Keys)
            } elseif ($scope -eq 'machine') {
                $names = @([Environment]::GetEnvironmentVariables('Machine').Keys)
            } else { Fail 'scope 必须是 process / user / machine' }
            $names = @($names | Sort-Object)
            $limit = Get-IntArg 'limit' 200
            if ($limit -lt 1) { $limit = 1 }
            if ($limit -gt 2000) { $limit = 2000 }
            $truncated = $false
            if ($names.Count -gt $limit) { $names = $names[0..($limit-1)]; $truncated = $true }
            Complete ([ordered]@{ scope = $scope; count = $names.Count; truncated = $truncated; names = $names; note = '只返回变量名，不含值，避免把密钥写入结果' })
        }

        'envGet' {
            $name = [string](Get-Arg 'name' '')
            if (-not $name) { Fail 'name 不能为空' }
            $scope = [string](Get-Arg 'scope' 'process')
            $target = 'Process'
            if ($scope -eq 'user') { $target = 'User' }
            elseif ($scope -eq 'machine') { $target = 'Machine' }
            elseif ($scope -ne 'process') { Fail 'scope 必须是 process / user / machine' }
            $value = [Environment]::GetEnvironmentVariable($name, $target)
            $present = ($null -ne $value)
            if ($null -eq $value) { $value = '' }
            Complete ([ordered]@{ name = $name; scope = $scope; present = $present; length = $value.Length; value = [string]$value })
        }

        'ping' {
            $hostName = [string](Get-Arg 'host' '')
            if (-not $hostName) { Fail 'host 不能为空' }
            $count = Get-IntArg 'count' 2
            if ($count -lt 1) { $count = 1 }
            if ($count -gt 4) { $count = 4 }
            $timeout = Get-IntArg 'timeoutMs' 2000
            $r = Test-Connection -ComputerName $hostName -Count $count -ErrorAction SilentlyContinue
            $ok = $false
            $items = @()
            if ($r) {
                $ok = $true
                foreach ($item in @($r)) {
                    $items += [ordered]@{
                        address = [string]$item.Address
                        ipv4 = [string]$item.IPV4Address
                        latencyMs = [int]$item.ResponseTime
                    }
                }
            }
            Complete ([ordered]@{ host = $hostName; success = $ok; replies = $items })
        }

        'checkPort' {
            $hostName = [string](Get-Arg 'host' '')
            $port = Get-IntArg 'port' 0
            if (-not $hostName) { Fail 'host 不能为空' }
            if ($port -lt 1 -or $port -gt 65535) { Fail 'port 必须在 1-65535' }
            $timeout = Get-IntArg 'timeoutMs' 2000
            $client = New-Object System.Net.Sockets.TcpClient
            $ok = $false
            $errorText = ''
            try {
                $iar = $client.BeginConnect($hostName, $port, $null, $null)
                $wait = $iar.AsyncWaitHandle.WaitOne($timeout, $false)
                if ($wait -and $client.Connected) { $ok = $true }
                else { $errorText = '连接超时或被拒绝' }
            } catch {
                $errorText = $_.Exception.Message
            } finally {
                try { $client.Close() } catch { }
            }
            Complete ([ordered]@{ host = $hostName; port = $port; open = $ok; error = $errorText })
        }

        'serviceList' {
            $filter = [string](Get-Arg 'filter' '')
            $limit = Get-IntArg 'limit' 50
            if ($limit -lt 1) { $limit = 1 }
            if ($limit -gt 300) { $limit = 300 }
            $svcs = @(Get-Service -ErrorAction SilentlyContinue)
            if ($filter) {
                $svcs = @($svcs | Where-Object { $_.Name -like "*$filter*" -or $_.DisplayName -like "*$filter*" })
            }
            $total = $svcs.Count
            $svcs = $svcs | Select-Object -First $limit
            $items = @()
            foreach ($s in $svcs) {
                $items += [ordered]@{
                    name = [string]$s.Name
                    displayName = [string]$s.DisplayName
                    status = [string]$s.Status
                    startType = [string]$s.StartType
                }
            }
            Complete ([ordered]@{ count = $total; shown = $items.Count; services = $items })
        }

        'serviceControl' {
            $confirm = [string](Get-Arg 'confirm' '')
            if ($confirm -ne 'I_CONFIRM_WRITE') { Fail '控制服务需要 confirm 参数精确等于 "I_CONFIRM_WRITE"' }
            $name = [string](Get-Arg 'name' '')
            $op = [string](Get-Arg 'op' '')
            if (-not $name) { Fail 'name 不能为空' }
            if ($op -notin @('start','stop','restart')) { Fail 'op 必须是 start / stop / restart' }
            if ($op -eq 'start') { Start-Service -Name $name -ErrorAction Stop }
            elseif ($op -eq 'stop') { Stop-Service -Name $name -ErrorAction Stop }
            else { Restart-Service -Name $name -ErrorAction Stop }
            $after = Get-Service -Name $name
            Complete ([ordered]@{
                name = [string]$after.Name
                displayName = [string]$after.DisplayName
                status = [string]$after.Status
                op = $op
                note = '已按确认执行；自动测试不会携带确认词，因而不会改真实服务'
            })
        }

        'taskList' {
            $limit = Get-IntArg 'limit' 40
            if ($limit -lt 1) { $limit = 1 }
            if ($limit -gt 200) { $limit = 200 }
            $tasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue)
            $total = $tasks.Count
            $items = @()
            foreach ($t in ($tasks | Select-Object -First $limit)) {
                $info = $null
                try { $info = $t | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue } catch { }
                $items += [ordered]@{
                    taskName = [string]$t.TaskName
                    path = [string]$t.TaskPath
                    state = [string]$t.State
                    lastTaskResult = $(if ($info) { [int64]$info.LastTaskResult } else { $null })
                }
            }
            Complete ([ordered]@{ count = $total; shown = $items.Count; tasks = $items; note = '只读列出计划任务，不创建、不运行、不删除' })
        }

        'notify' {
            $title = [string](Get-Arg 'title' '阿布的电脑控制台')
            $text = [string](Get-Arg 'text' '')
            if (-not $text) { Fail 'text 不能为空' }
            Add-Type -AssemblyName System.Windows.Forms
            Add-Type -AssemblyName System.Drawing
            $notify = New-Object System.Windows.Forms.NotifyIcon
            $notify.Icon = [System.Drawing.SystemIcons]::Information
            $notify.Visible = $true
            $notify.BalloonTipTitle = $title
            $notify.BalloonTipText = $text
            $notify.ShowBalloonTip(3000)
            Start-Sleep -Milliseconds 400
            $notify.Visible = $false
            $notify.Dispose()
            Complete ([ordered]@{ success = $true; titleLength = $title.Length; textLength = $text.Length; api = 'NotifyIcon.ShowBalloonTip' })
        }

        'eventLog' {
            $log = [string](Get-Arg 'log' 'Application')
            if ($log -notin @('Application','System')) { Fail '为降低敏感度，log 只允许 Application 或 System' }
            $max = Get-IntArg 'maxEvents' 5
            if ($max -lt 1) { $max = 1 }
            if ($max -gt 20) { $max = 20 }
            $events = @(Get-WinEvent -LogName $log -MaxEvents $max -ErrorAction SilentlyContinue)
            $items = @()
            foreach ($e in $events) {
                $items += [ordered]@{
                    id = [int]$e.Id
                    level = [string]$e.LevelDisplayName
                    provider = [string]$e.ProviderName
                    timeCreated = $e.TimeCreated.ToString('o')
                    # 不返回消息正文，避免把可能的个人或敏感日志写入工具结果
                }
            }
            Complete ([ordered]@{ log = $log; count = $items.Count; events = $items; messagesIncluded = $false })
        }

        'beep' {
            $freq = Get-IntArg 'frequency' 800
            $dur = Get-IntArg 'durationMs' 200
            if ($freq -lt 37) { $freq = 37 }
            if ($freq -gt 32767) { $freq = 32767 }
            if ($dur -lt 50) { $dur = 50 }
            if ($dur -gt 1000) { $dur = 1000 }
            [Console]::Beep($freq, $dur)
            Complete ([ordered]@{ success = $true; frequency = $freq; durationMs = $dur })
        }

        'fsOpen' {
            $target = [string](Get-Arg 'path' '')
            if (-not $target) { Fail 'path 不能为空' }
            if (-not (Test-Path -LiteralPath $target)) { Fail "路径不存在: $target" }
            Start-Process -FilePath $target | Out-Null
            Complete ([ordered]@{ success = $true; path = $target; action = 'open' })
        }

        'fsReveal' {
            $target = [string](Get-Arg 'path' '')
            if (-not $target) { Fail 'path 不能为空' }
            if (-not (Test-Path -LiteralPath $target)) { Fail "路径不存在: $target" }
            $full = (Resolve-Path -LiteralPath $target).Path
            Start-Process -FilePath 'explorer.exe' -ArgumentList @('/select,', $full) | Out-Null
            Complete ([ordered]@{ success = $true; path = $full; action = 'reveal' })
        }

        default { Fail "未知 action: $action" }
    }
} catch {
    Fail $_.Exception.Message
}
