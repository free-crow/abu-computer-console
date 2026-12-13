. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()

try {
    $action = [string](Get-Arg 'action' 'list')

    switch ($action) {
        'list' {
            $includeHidden = Get-BoolArg 'includeHidden' $false
            $filter = [string](Get-Arg 'filter' '')
            $pidFilter = Get-IntArg 'pid' 0
            $limit = Get-IntArg 'limit' 50
            if ($limit -lt 1) { $limit = 1 }
            if ($limit -gt 500) { $limit = 500 }

            $windows = @([Abu.Win32]::ListWindows([bool]$includeHidden))
            $regex = $null
            if ($filter) {
                try { $regex = New-Object System.Text.RegularExpressions.Regex($filter, 'IgnoreCase') } catch { $regex = $null }
            }

            $items = @()
            foreach ($w in $windows) {
                if ($pidFilter -gt 0 -and $w.Pid -ne $pidFilter) { continue }
                if ($filter) {
                    $title = [string]$w.Title
                    if ($regex) { if (-not $regex.IsMatch($title)) { continue } }
                    elseif ($title.IndexOf($filter, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
                }
                $items += Convert-WinInfo $w
            }

            $items = @($items | Sort-Object -Property @{ Expression = { if ($_.foreground) { 0 } else { 1 } } }, @{ Expression = { $_.title } })
            $total = $items.Count
            if ($items.Count -gt $limit) { $items = @($items[0..($limit - 1)]) }

            Complete ([ordered]@{
                count   = $total
                shown   = $items.Count
                windows = $items
            })
        }

        'focus' {
            $target = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $ok = [Abu.Win32]::Focus([long]$target.Handle)
            $after = [Abu.Win32]::Resolve([long]$target.Handle, '', 0, $true)
            $info = $null
            if ($after.Count -gt 0) { $info = Convert-WinInfo $after[0] }
            $note = $null
            if (-not $ok) { $note = '系统未把前台焦点交给该窗口（可能被前台锁定策略阻止）' }
            Complete ([ordered]@{
                focused = [bool]$ok
                window  = $info
                note    = $note
            })
        }

        'state' {
            $state = [string](Get-Arg 'state' '')
            if ($state -notin @('minimize', 'maximize', 'restore', 'close')) {
                Fail "state 必须是 minimize / maximize / restore / close 之一"
            }
            $target = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $handleNum = [long]$target.Handle
            $ok = [Abu.Win32]::SetWindowState($handleNum, $state)

            if ($state -eq 'close') {
                Start-Sleep -Milliseconds 600
                $closed = -not [Abu.Win32]::Exists($handleNum)
                $closeNote = $null
                if (-not $closed) { $closeNote = '已发送 WM_CLOSE，但窗口未关闭（可能正在询问保存或拒绝关闭）' }
                Complete ([ordered]@{
                    handle = $handleNum
                    action = $state
                    closed = [bool]$closed
                    note   = $closeNote
                })
            }

            Start-Sleep -Milliseconds 250
            $after = [Abu.Win32]::Resolve($handleNum, '', 0, $true)
            $info = if ($after.Count -gt 0) { Convert-WinInfo $after[0] } else { $null }
            Complete ([ordered]@{
                success = [bool]$ok
                action  = $state
                window  = $info
            })
        }

        'move' {
            $target = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $x = Get-IntArg 'x' $target.X
            $y = Get-IntArg 'y' $target.Y
            $width = Get-IntArg 'width' $target.Width
            $height = Get-IntArg 'height' $target.Height
            if ($width -le 0 -or $height -le 0) { Fail 'width 和 height 必须大于 0' }
            $ok = [Abu.Win32]::Move([long]$target.Handle, $x, $y, $width, $height)
            Start-Sleep -Milliseconds 200
            $after = [Abu.Win32]::Resolve([long]$target.Handle, '', 0, $true)
            $info = if ($after.Count -gt 0) { Convert-WinInfo $after[0] } else { $null }
            Complete ([ordered]@{
                success = [bool]$ok
                window  = $info
            })
        }

        default { Fail "未知 action: $action" }
    }
} catch {
    Fail $_.Exception.Message
}
