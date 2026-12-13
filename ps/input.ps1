. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()

function Assert-Coord {
    param([int]$Value, [string]$Name)
    if ($Value -lt -200000 -or $Value -gt 200000) {
        Fail "$Name 超出允许范围（-200000 到 200000）"
    }
}

function Get-VkMap {
    $map = @{
        'ctrl' = 0x11; 'control' = 0x11; 'alt' = 0x12; 'shift' = 0x10
        'win' = 0x5B; 'lwin' = 0x5B; 'rwin' = 0x5C
        'enter' = 0x0D; 'return' = 0x0D; 'esc' = 0x1B; 'escape' = 0x1B
        'tab' = 0x09; 'space' = 0x20; 'backspace' = 0x08; 'delete' = 0x2E; 'del' = 0x2E
        'insert' = 0x2D; 'home' = 0x24; 'end' = 0x23; 'pageup' = 0x21; 'pagedown' = 0x22
        'up' = 0x26; 'down' = 0x28; 'left' = 0x25; 'right' = 0x27
        'capslock' = 0x14; 'numlock' = 0x90; 'scrolllock' = 0x91
        'printscreen' = 0x2C; 'pause' = 0x13; 'menu' = 0x5D
        'minus' = 0xBD; 'equal' = 0xBB; 'comma' = 0xBC; 'period' = 0xBE
        'slash' = 0xBF; 'backslash' = 0xDC; 'semicolon' = 0xBA; 'quote' = 0xDE
        'bracketleft' = 0xDB; 'bracketright' = 0xDD; 'grave' = 0xC0
        'volumeup' = 0xAF; 'volumedown' = 0xAE; 'volumemute' = 0xAD
        'nexttrack' = 0xB0; 'prevtrack' = 0xB1; 'playpause' = 0xB3
    }
    return $map
}

function Resolve-Hotkey {
    param($Keys)
    $tokens = @()
    if ($Keys -is [array]) {
        foreach ($k in $Keys) { $tokens += ([string]$k).Trim().ToLowerInvariant() }
    } else {
        $text = [string]$Keys
        if (-not $text) { Fail 'keys 不能为空，例如 "ctrl+shift+s"' }
        $tokens = $text.Split('+') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ }
    }
    if ($tokens.Count -eq 0) { Fail 'keys 不能为空，例如 "ctrl+shift+s"' }

    $vkMap = Get-VkMap
    $modifiers = @()
    $mainKey = $null

    foreach ($token in $tokens) {
        if ($token -in @('ctrl', 'control')) { $modifiers += 0x11; continue }
        if ($token -eq 'alt') { $modifiers += 0x12; continue }
        if ($token -eq 'shift') { $modifiers += 0x10; continue }
        if ($token -in @('win', 'lwin')) { $modifiers += 0x5B; continue }

        if ($mainKey -ne $null) { Fail "只支持一个主按键，收到多余按键: $token" }

        if ($vkMap.ContainsKey($token)) {
            $mainKey = $vkMap[$token]
        } elseif ($token -match '^f([1-9]|1[0-9]|2[0-4])$') {
            $mainKey = 0x70 + ([int]$Matches[1] - 1)
        } elseif ($token -match '^[a-z]$') {
            $mainKey = [int][char]$token.ToUpperInvariant()
        } elseif ($token -match '^[0-9]$') {
            $mainKey = 0x30 + [int]$token
        } else {
            Fail "无法识别的按键: $token（支持 a-z、0-9、F1-F24、ctrl/alt/shift/win 及常见键名）"
        }
    }

    if ($null -eq $mainKey) { Fail '缺少主按键，例如 "ctrl+s" 中的 s' }
    return @{ modifiers = $modifiers; vk = $mainKey }
}

try {
    $action = [string](Get-Arg 'action' '')

    switch ($action) {
        'position' {
            $pos = [Abu.Win32]::GetCursorPosition()
            if ($null -eq $pos) { Fail '无法读取鼠标位置' }
            Complete ([ordered]@{ x = [int]$pos[0]; y = [int]$pos[1] })
        }

        'backgroundClick' {
            $window = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            Assert-Coord $x 'x'
            Assert-Coord $y 'y'
            $button = [string](Get-Arg 'button' 'left')
            if ($button -notin @('left', 'right', 'middle')) { Fail 'button 必须是 left / right / middle' }
            $count = Get-IntArg 'count' 1
            if ($count -lt 1 -or $count -gt 3) { Fail 'count 必须在 1-3 之间' }

            $result = [Abu.Win32]::PostMouseClick([long]$window.Handle, $x, $y, $button, $count)
            if (-not $result.Ok) { Fail $result.Error }
            Complete ([ordered]@{
                action      = 'backgroundClick'
                window      = (Convert-WinInfo $window)
                method      = 'PostMessage'
                activated   = $false
                cursorMoved = $false
                screen      = @{ x = $x; y = $y }
                client      = @{ x = [int]$result.ClientX; y = [int]$result.ClientY }
                target      = @{ handle = [long]$result.TargetHandle; className = [string]$result.TargetClass }
                button      = $button
                count       = $count
                note        = '使用 PostMessage 投递鼠标消息，不移动光标、不切换前台；部分 UWP/Chromium 或使用原始输入的窗口可能忽略该消息'
            })
        }

        'move' {
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            Assert-Coord $x 'x'
            Assert-Coord $y 'y'
            [Abu.Win32]::MoveMouse($x, $y)
            Complete ([ordered]@{ action = 'move'; x = $x; y = $y })
        }

        'click' {
            $hasX = $null -ne (Get-Arg 'x' $null)
            $hasY = $null -ne (Get-Arg 'y' $null)
            if ($hasX -ne $hasY) { Fail 'x 和 y 必须同时提供或同时省略' }
            $x = 0
            $y = 0
            if ($hasX) {
                $x = Get-IntArg 'x' 0
                $y = Get-IntArg 'y' 0
                Assert-Coord $x 'x'
                Assert-Coord $y 'y'
                [Abu.Win32]::MoveMouse($x, $y)
                Start-Sleep -Milliseconds 40
            }

            $button = [string](Get-Arg 'button' 'left')
            if ($button -notin @('left', 'right', 'middle')) { Fail 'button 必须是 left / right / middle' }
            $count = Get-IntArg 'count' 1
            if ($count -lt 1 -or $count -gt 3) { Fail 'count 必须在 1-3 之间' }
            $interval = Get-IntArg 'intervalMs' 120

            [Abu.Win32]::MouseClick($button, $count, $interval)
            $outX = $null
            $outY = $null
            if ($hasX) { $outX = $x; $outY = $y }
            Complete ([ordered]@{
                action = 'click'
                button = $button
                count  = $count
                x      = $outX
                y      = $outY
            })
        }

        'drag' {
            $fromX = Get-IntArg 'fromX' 0
            $fromY = Get-IntArg 'fromY' 0
            $toX = Get-IntArg 'toX' 0
            $toY = Get-IntArg 'toY' 0
            Assert-Coord $fromX 'fromX'
            Assert-Coord $fromY 'fromY'
            Assert-Coord $toX 'toX'
            Assert-Coord $toY 'toY'
            $button = [string](Get-Arg 'button' 'left')
            if ($button -notin @('left', 'right', 'middle')) { Fail 'button 必须是 left / right / middle' }
            $duration = Get-IntArg 'durationMs' 400
            if ($duration -lt 100) { $duration = 100 }
            if ($duration -gt 10000) { $duration = 10000 }

            [Abu.Win32]::MouseDrag($fromX, $fromY, $toX, $toY, $button, $duration)
            Complete ([ordered]@{
                action   = 'drag'
                from     = @{ x = $fromX; y = $fromY }
                to       = @{ x = $toX; y = $toY }
                button   = $button
                duration = $duration
            })
        }

        'scroll' {
            $delta = Get-IntArg 'delta' 0
            if ($delta -eq 0) { Fail 'delta 不能为 0（正数向上，负数向下，通常 ±120）' }
            if ($delta -lt -12000 -or $delta -gt 12000) { Fail 'delta 超出范围（-12000 到 12000）' }
            if ($null -ne (Get-Arg 'x' $null)) {
                $x = Get-IntArg 'x' 0
                $y = Get-IntArg 'y' 0
                Assert-Coord $x 'x'
                Assert-Coord $y 'y'
                [Abu.Win32]::MoveMouse($x, $y)
                Start-Sleep -Milliseconds 40
            }
            $axis = [string](Get-Arg 'axis' 'vertical')
            if ($axis -notin @('vertical', 'horizontal')) { Fail 'axis 必须是 vertical 或 horizontal' }
            $horizontal = ($axis -eq 'horizontal')
            [Abu.Win32]::MouseScroll($delta, $horizontal)
            Complete ([ordered]@{ action = 'scroll'; delta = $delta; axis = $axis })
        }

        'hover' {
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            Assert-Coord $x 'x'
            Assert-Coord $y 'y'
            $duration = Get-IntArg 'durationMs' 200
            if ($duration -lt 0) { $duration = 0 }
            if ($duration -gt 5000) { $duration = 5000 }
            [Abu.Win32]::MoveMouse($x, $y)
            if ($duration -gt 0) { Start-Sleep -Milliseconds $duration }
            Complete ([ordered]@{ action = 'hover'; x = $x; y = $y; durationMs = $duration })
        }

        'key' {
            $token = [string](Get-Arg 'key' '')
            $op = [string](Get-Arg 'op' 'press')
            if ($op -notin @('press', 'down', 'up')) { Fail 'op 必须是 press / down / up' }
            $hot = Resolve-Hotkey $token
            if ($null -eq $hot -or $null -eq $hot.vk) { Fail "无法识别的按键: $token" }
            if ($hot.modifiers -and @($hot.modifiers).Count -gt 0 -and $op -ne 'press') {
                Fail '带修饰键时只支持 op=press'
            }
            if ($op -eq 'down') { [Abu.Win32]::KeyEvent([int]$hot.vk, $true) }
            elseif ($op -eq 'up') { [Abu.Win32]::KeyEvent([int]$hot.vk, $false) }
            else {
                $hold = Get-IntArg 'holdMs' 0
                if ($hold -lt 0) { $hold = 0 }
                if ($hold -gt 3000) { $hold = 3000 }
                if ($hot.modifiers -and @($hot.modifiers).Count -gt 0) {
                    [Abu.Win32]::Hotkey([int[]]$hot.modifiers, [int]$hot.vk)
                } else {
                    [Abu.Win32]::KeyEvent([int]$hot.vk, $true)
                    if ($hold -gt 0) { Start-Sleep -Milliseconds $hold }
                    [Abu.Win32]::KeyEvent([int]$hot.vk, $false)
                }
            }
            Complete ([ordered]@{ action = 'key'; key = $token; op = $op })
        }

        'type' {
            $text = [string](Get-Arg 'text' '')
            if (-not $text) { Fail 'text 不能为空' }
            if ($text.Length -gt 20000) { Fail 'text 过长（最多 20000 字符）' }
            $interval = Get-IntArg 'intervalMs' 8
            if ($interval -lt 0) { $interval = 0 }
            if ($interval -gt 500) { $interval = 500 }
            [Abu.Win32]::TypeText($text, $interval)
            Complete ([ordered]@{ action = 'type'; length = $text.Length; intervalMs = $interval })
        }

        'hotkey' {
            $hotkey = Resolve-Hotkey (Get-Arg 'keys' '')
            [Abu.Win32]::Hotkey([int[]]$hotkey.modifiers, [int]$hotkey.vk)
            Complete ([ordered]@{
                action    = 'hotkey'
                modifiers = @($hotkey.modifiers)
                vk        = $hotkey.vk
            })
        }

        default { Fail "未知 action: $action（position/move/click/drag/scroll/hover/key/type/hotkey/backgroundClick）" }
    }
} catch {
    Fail $_.Exception.Message
}
