. "$PSScriptRoot\common.ps1"

function Get-ProcessItem {
    param($Process)
    $path = $null
    $startTime = $null
    $cpu = $null
    try { $path = $Process.Path } catch { }
    try { $startTime = $Process.StartTime.ToString('o') } catch { }
    try { $cpu = [math]::Round([double]$Process.CPU, 1) } catch { }
    $title = ''
    try { $title = [string]$Process.MainWindowTitle } catch { }
    $responding = $null
    try { $responding = [bool]$Process.Responding } catch { }
    $threads = 0
    try { $threads = $Process.Threads.Count } catch { }
    $handles = 0
    try { $handles = $Process.HandleCount } catch { }

    return [ordered]@{
        pid           = [int]$Process.Id
        name          = [string]$Process.ProcessName
        memoryMB      = [math]::Round($Process.WorkingSet64 / 1MB, 1)
        cpuSeconds    = $cpu
        threads       = $threads
        handles       = $handles
        startTime     = $startTime
        title         = $title
        path          = $path
        responding    = $responding
    }
}

try {
    $action = [string](Get-Arg 'action' 'list')

    switch ($action) {
        'list' {
            $filter = [string](Get-Arg 'filter' '')
            $pidFilter = Get-IntArg 'pid' 0
            $sortBy = [string](Get-Arg 'sortBy' 'memory')
            $limit = Get-IntArg 'limit' 100
            if ($limit -lt 1) { $limit = 1 }
            if ($limit -gt 1000) { $limit = 1000 }

            $all = @(Get-Process -ErrorAction SilentlyContinue)
            $items = @()
            foreach ($p in $all) {
                if ($pidFilter -gt 0 -and $p.Id -ne $pidFilter) { continue }
                if ($filter) {
                    $name = [string]$p.ProcessName
                    if ($name.IndexOf($filter, [System.StringComparison]::OrdinalIgnoreCase) -lt 0 -and
                        ([string]$p.Id) -ne $filter) { continue }
                }
                $items += Get-ProcessItem $p
            }

            switch ($sortBy) {
                'cpu'   { $items = @($items | Sort-Object -Property @{ Expression = { if ($null -eq $_.cpuSeconds) { -1 } else { $_.cpuSeconds } } } -Descending) }
                'name'  { $items = @($items | Sort-Object -Property name) }
                'pid'   { $items = @($items | Sort-Object -Property pid) }
                'memory'{ $items = @($items | Sort-Object -Property memoryMB -Descending) }
                default { $items = @($items | Sort-Object -Property memoryMB -Descending) }
            }

            $total = $items.Count
            if ($items.Count -gt $limit) { $items = @($items[0..($limit - 1)]) }

            Complete ([ordered]@{
                total     = $total
                shown     = $items.Count
                sortBy    = $sortBy
                processes = $items
            })
        }

        'start' {
            $filePath = [string](Get-Arg 'filePath' '')
            if (-not $filePath) { Fail 'filePath 不能为空' }
            $workingDirectory = [string](Get-Arg 'workingDirectory' '')
            $waitMs = Get-IntArg 'waitMs' 0
            if ($waitMs -lt 0) { $waitMs = 0 }
            if ($waitMs -gt 600000) { $waitMs = 600000 }

            $rawArgs = Get-Arg 'args' $null
            $argList = $null
            if ($rawArgs -is [array]) {
                $quoted = @()
                foreach ($a in $rawArgs) {
                    $text = [string]$a
                    if ($text -match '[\s"]') {
                        $quoted += '"' + ($text -replace '"', '\"') + '"'
                    } else {
                        $quoted += $text
                    }
                }
                $argList = ($quoted -join ' ')
            } elseif ($null -ne $rawArgs -and "$rawArgs" -ne '') {
                $argList = [string]$rawArgs
            }

            $params = @{ FilePath = $filePath; PassThru = $true }
            if ($argList) { $params['ArgumentList'] = $argList }
            if ($workingDirectory) {
                if (-not (Test-Path -LiteralPath $workingDirectory)) { Fail "工作目录不存在: $workingDirectory" }
                $params['WorkingDirectory'] = $workingDirectory
            }

            try {
                $proc = Start-Process @params
            } catch {
                Fail ("启动失败: " + $_.Exception.Message)
            }

            $result = [ordered]@{
                pid         = [int]$proc.Id
                processName = [string]$proc.ProcessName
                filePath    = $filePath
                waiting     = ($waitMs -gt 0)
            }

            if ($waitMs -gt 0) {
                $exited = $proc.WaitForExit($waitMs)
                $result['hasExited'] = [bool]$exited
                if ($exited) {
                    $result['exitCode'] = [int]$proc.ExitCode
                } else {
                    $result['note'] = "进程在 $waitMs ms 内未退出，仍在后台运行"
                }
            }

            Complete $result
        }

        'kill' {
            $targetPid = Get-IntArg 'pid' 0
            $targetName = [string](Get-Arg 'name' '')
            $force = Get-BoolArg 'force' $true
            $serverPid = 0
            if ($env:ABU_SERVER_PID) { $serverPid = [int]$env:ABU_SERVER_PID }

            if ($targetPid -le 0 -and -not $targetName) {
                Fail '必须提供 pid 或 name'
            }

            $targets = @()
            if ($targetPid -gt 0) {
                if ($targetPid -eq $PID -or ($serverPid -gt 0 -and $targetPid -eq $serverPid)) {
                    Fail "拒绝结束当前 MCP 服务器自身进程（pid=$targetPid）"
                }
                $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
                if ($p) { $targets += $p }
            } else {
                $cleanName = $targetName
                if ($cleanName -match '\.exe$') { $cleanName = $cleanName.Substring(0, $cleanName.Length - 4) }
                $found = @(Get-Process -Name $cleanName -ErrorAction SilentlyContinue)
                foreach ($p in $found) {
                    if ($p.Id -eq $PID) { continue }
                    if ($serverPid -gt 0 -and $p.Id -eq $serverPid) { continue }
                    $targets += $p
                }
            }

            if ($targets.Count -eq 0) {
                Fail "未找到要结束的进程（pid=$targetPid name='$targetName'）"
            }

            $killed = @()
            $errors = @()
            foreach ($p in $targets) {
                $id = [int]$p.Id
                $pname = [string]$p.ProcessName
                try {
                    Stop-Process -Id $id -Force:$force -ErrorAction Stop
                    $killed += [ordered]@{ pid = $id; name = $pname }
                } catch {
                    $errors += [ordered]@{ pid = $id; name = $pname; error = $_.Exception.Message }
                }
            }

            Start-Sleep -Milliseconds 400
            $remaining = @()
            foreach ($item in $killed) {
                if (Get-Process -Id $item.pid -ErrorAction SilentlyContinue) {
                    $remaining += $item.pid
                }
            }

            $requested = "name=$targetName"
            if ($targetPid -gt 0) { $requested = "pid=$targetPid" }

            Complete ([ordered]@{
                requested = $requested
                killed    = $killed
                errors    = $errors
                remaining = $remaining
                allEnded  = ($remaining.Count -eq 0)
            })
        }

        default { Fail "未知 action: $action（list/start/kill）" }
    }
} catch {
    Fail $_.Exception.Message
}
