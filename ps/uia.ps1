. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Truncate-Str {
    param($Value, [int]$Max = 200)
    if ($null -eq $Value) { return '' }
    $text = ([string]$Value) -replace "`r|`n", ' '
    if ($text.Length -gt $Max) { return $text.Substring(0, $Max) + '…' }
    return $text
}

function Get-PatternNames {
    param($Element)
    $names = @()
    $checks = @(
        @{ Name = 'Invoke'; Pattern = [System.Windows.Automation.InvokePattern]::Pattern },
        @{ Name = 'Toggle'; Pattern = [System.Windows.Automation.TogglePattern]::Pattern },
        @{ Name = 'SelectionItem'; Pattern = [System.Windows.Automation.SelectionItemPattern]::Pattern },
        @{ Name = 'ExpandCollapse'; Pattern = [System.Windows.Automation.ExpandCollapsePattern]::Pattern },
        @{ Name = 'Value'; Pattern = [System.Windows.Automation.ValuePattern]::Pattern },
        @{ Name = 'ScrollItem'; Pattern = [System.Windows.Automation.ScrollItemPattern]::Pattern },
        @{ Name = 'Text'; Pattern = [System.Windows.Automation.TextPattern]::Pattern },
        @{ Name = 'Window'; Pattern = [System.Windows.Automation.WindowPattern]::Pattern }
    )
    foreach ($check in $checks) {
        try {
            $obj = $null
            if ($Element.TryGetCurrentPattern($check.Pattern, [ref]$obj)) {
                $names += $check.Name
            }
        } catch { }
    }
    return $names
}

function Get-ElementInfo {
    param($Element, [int]$Depth, [int]$Index, [bool]$IncludePatterns = $false)
    $info = [ordered]@{
        index               = $Index
        depth               = $Depth
        name                = ''
        automationId        = ''
        controlType         = ''
        className           = ''
        localizedControlType = ''
        isEnabled           = $null
        isOffscreen         = $null
        isKeyboardFocusable = $null
        hasKeyboardFocus    = $null
        isPassword          = $null
        bounds              = $null
        patterns            = @()
    }
    try {
        $current = $Element.Current
        $info.name = Truncate-Str $current.Name 240
        $info.automationId = Truncate-Str $current.AutomationId 200
        $info.controlType = [string]$current.ControlType.ProgrammaticName
        $info.className = Truncate-Str $current.ClassName 120
        $info.localizedControlType = Truncate-Str $current.LocalizedControlType 80
        $info.isEnabled = [bool]$current.IsEnabled
        $info.isOffscreen = [bool]$current.IsOffscreen
        $info.isKeyboardFocusable = [bool]$current.IsKeyboardFocusable
        $info.hasKeyboardFocus = [bool]$current.HasKeyboardFocus
        $info.isPassword = [bool]$current.IsPassword
        $rect = $current.BoundingRectangle
        if (-not [double]::IsInfinity($rect.Width)) {
            $info.bounds = [ordered]@{
                x      = [int]$rect.X
                y      = [int]$rect.Y
                width  = [int][math]::Max(0, $rect.Width)
                height = [int][math]::Max(0, $rect.Height)
            }
        }
    } catch { }

    if ($IncludePatterns) {
        $info.patterns = @(Get-PatternNames $Element)
    }
    return $info
}

# 按 BFS 遍历控件视图；Matcher 返回 true 时构建元素信息并加入结果。
function Find-UiaElements {
    param(
        $Root,
        [scriptblock]$Matcher,
        [int]$MaxDepth = 6,
        [int]$MaxResults = 200,
        [bool]$IncludeOffscreen = $true,
        [bool]$IncludePatterns = $false,
        [int]$MaxVisited = 6000
    )
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue(@{ Element = $Root; Depth = 0 })
    $results = New-Object System.Collections.ArrayList
    $index = 0

    while ($queue.Count -gt 0 -and $index -lt $MaxVisited) {
        $item = $queue.Dequeue()
        $element = $item.Element
        $depth = [int]$item.Depth
        $currentIndex = $index
        $index++

        $matched = $false
        try { $matched = [bool](& $Matcher $element) } catch { $matched = $false }

        if ($matched) {
            $isOffscreen = $false
            try { $isOffscreen = [bool]$element.Current.IsOffscreen } catch { }
            if ($IncludeOffscreen -or -not $isOffscreen) {
                [void]$results.Add([ordered]@{
                    element = $element
                    info    = (Get-ElementInfo $element $depth $currentIndex $IncludePatterns)
                })
                if ($results.Count -ge $MaxResults) { break }
            }
        }

        if ($depth -ge $MaxDepth) { continue }

        $child = $null
        try { $child = $walker.GetFirstChild($element) } catch { $child = $null }
        while ($child) {
            $queue.Enqueue(@{ Element = $child; Depth = $depth + 1 })
            try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
        }
    }

    return ,$results
}

function Get-TargetRoot {
    param($window)
    try {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle([System.IntPtr][long]$window.Handle)
    } catch {
        Fail ("无法通过 UI Automation 访问该窗口: " + $_.Exception.Message)
    }
    if ($null -eq $root) {
        Fail '该窗口没有可用的 UI Automation 根元素'
    }
    return $root
}

function Get-FilterMatcher {
    param($Name, $NameContains, $AutomationId, $ControlType, $ClassName)
    $wantedControl = $null
    if ($ControlType) { $wantedControl = ([string]$ControlType) -replace '^ControlType\.', '' }
    return {
        param($element)
        $current = $element.Current
        if ($Name -and -not [string]::Equals([string]$current.Name, [string]$Name, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
        if ($NameContains) {
            $nm = [string]$current.Name
            if ($nm.IndexOf([string]$NameContains, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
        }
        if ($AutomationId -and -not [string]::Equals([string]$current.AutomationId, [string]$AutomationId, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
        if ($wantedControl) {
            $actual = ([string]$current.ControlType.ProgrammaticName) -replace '^ControlType\.', ''
            if (-not $actual.Equals($wantedControl, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
        }
        if ($ClassName -and -not [string]::Equals([string]$current.ClassName, [string]$ClassName, [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
        return $true
    }.GetNewClosure()
}

try {
    $action = [string](Get-Arg 'action' 'tree')
    $handle = [string](Get-Arg 'handle' '')
    $title = [string](Get-Arg 'title' '')
    $pidFilter = Get-IntArg 'pid' 0

    if ($action -eq 'tree' -or $action -eq 'find' -or $action -eq 'click' -or $action -eq 'setValue' -or $action -eq 'focus') {
        $window = Get-SingleWindow -Handle $handle -Title $title -ProcessId $pidFilter
        $root = Get-TargetRoot $window
        $windowInfo = Convert-WinInfo $window
    }

    switch ($action) {
        'tree' {
            $maxDepth = Get-IntArg 'maxDepth' 4
            $maxNodes = Get-IntArg 'maxNodes' 250
            if ($maxDepth -lt 0) { $maxDepth = 0 }
            if ($maxDepth -gt 20) { $maxDepth = 20 }
            if ($maxNodes -lt 1) { $maxNodes = 1 }
            if ($maxNodes -gt 3000) { $maxNodes = 3000 }
            $includeOffscreen = Get-BoolArg 'includeOffscreen' $false
            $includePatterns = Get-BoolArg 'includePatterns' $false

            $matcher = { param($element) return $true }
            $found = Find-UiaElements -Root $root -Matcher $matcher -MaxDepth $maxDepth -MaxResults $maxNodes -IncludeOffscreen $includeOffscreen -IncludePatterns $includePatterns
            $nodes = @()
            foreach ($item in $found) { $nodes += $item.info }

            Complete ([ordered]@{
                window     = $windowInfo
                count      = $nodes.Count
                truncated  = ($nodes.Count -ge $maxNodes)
                maxDepth   = $maxDepth
                nodes      = $nodes
            })
        }

        'find' {
            $name = [string](Get-Arg 'name' '')
            $nameContains = [string](Get-Arg 'nameContains' '')
            $automationId = [string](Get-Arg 'automationId' '')
            $controlType = [string](Get-Arg 'controlType' '')
            $className = [string](Get-Arg 'className' '')
            if (-not $name -and -not $nameContains -and -not $automationId -and -not $controlType -and -not $className) {
                Fail '请至少提供一个筛选条件（name / nameContains / automationId / controlType / className）'
            }

            $maxResults = Get-IntArg 'maxResults' 20
            if ($maxResults -lt 1) { $maxResults = 1 }
            if ($maxResults -gt 500) { $maxResults = 500 }
            $maxDepth = Get-IntArg 'maxDepth' 12
            if ($maxDepth -gt 30) { $maxDepth = 30 }

            $matcher = Get-FilterMatcher -Name $name -NameContains $nameContains -AutomationId $automationId -ControlType $controlType -ClassName $className
            $found = Find-UiaElements -Root $root -Matcher $matcher -MaxDepth $maxDepth -MaxResults $maxResults -IncludeOffscreen $true -IncludePatterns $true

            $matches = @()
            foreach ($item in $found) { $matches += $item.info }

            Complete ([ordered]@{
                window    = $windowInfo
                count     = $matches.Count
                truncated = ($matches.Count -ge $maxResults)
                results   = $matches
            })
        }

        'click' {
            $name = [string](Get-Arg 'name' '')
            $nameContains = [string](Get-Arg 'nameContains' '')
            $automationId = [string](Get-Arg 'automationId' '')
            $controlType = [string](Get-Arg 'controlType' '')
            $className = [string](Get-Arg 'className' '')
            $targetIndex = Get-IntArg 'index' 0
            if (-not $name -and -not $nameContains -and -not $automationId -and -not $controlType -and -not $className) {
                Fail '请至少提供一个筛选条件（name / nameContains / automationId / controlType / className）'
            }

            $matcher = Get-FilterMatcher -Name $name -NameContains $nameContains -AutomationId $automationId -ControlType $controlType -ClassName $className
            $found = Find-UiaElements -Root $root -Matcher $matcher -MaxDepth 12 -MaxResults ([math]::Max(1, $targetIndex + 1)) -IncludeOffscreen $true -IncludePatterns $true
            if ($found.Count -le $targetIndex) {
                Fail "未找到匹配的 UI 元素（index=$targetIndex）。可先用 uia_find 查看可用元素。"
            }

            $entry = $found[$targetIndex]
            $element = $entry.element
            $info = $entry.info
            $method = $null
            $coords = $null

            try {
                $obj = $null
                if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$obj)) {
                    $obj.Invoke(); $method = 'InvokePattern'
                }
            } catch { }

            if (-not $method) {
                try {
                    $obj = $null
                    if ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$obj)) {
                        $obj.Toggle(); $method = 'TogglePattern'
                    }
                } catch { }
            }

            if (-not $method) {
                try {
                    $obj = $null
                    if ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$obj)) {
                        $obj.Select(); $method = 'SelectionItemPattern'
                    }
                } catch { }
            }

            if (-not $method) {
                try {
                    $obj = $null
                    if ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$obj)) {
                        $obj.Expand(); $method = 'ExpandCollapsePattern'
                    }
                } catch { }
            }

            if (-not $method) {
                $rect = $element.Current.BoundingRectangle
                if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0) {
                    Fail '该元素不支持可编程点击，且没有有效的屏幕坐标，无法回退为鼠标点击'
                }
                if ($element.Current.IsOffscreen) {
                    Fail '该元素不可见（IsOffscreen=true），无法点击'
                }
                $cx = [int]($rect.X + $rect.Width / 2)
                $cy = [int]($rect.Y + $rect.Height / 2)
                [Abu.Win32]::MoveMouse($cx, $cy)
                Start-Sleep -Milliseconds 60
                [Abu.Win32]::MouseClick('left', 1, 120)
                $method = 'MouseClick(fallback)'
                $coords = @{ x = $cx; y = $cy }
            }

            Start-Sleep -Milliseconds 150
            Complete ([ordered]@{
                window  = $windowInfo
                target  = $info
                method  = $method
                coords  = $coords
                risk    = '该操作可能触发程序中的真实动作（提交、删除等）'
            })
        }

        'setValue' {
            $value = [string](Get-Arg 'value' '')
            $name = [string](Get-Arg 'name' '')
            $nameContains = [string](Get-Arg 'nameContains' '')
            $automationId = [string](Get-Arg 'automationId' '')
            $controlType = [string](Get-Arg 'controlType' '')
            $className = [string](Get-Arg 'className' '')
            $targetIndex = Get-IntArg 'index' 0
            if (-not $name -and -not $nameContains -and -not $automationId -and -not $controlType -and -not $className) {
                Fail '请至少提供一个筛选条件（name / nameContains / automationId / controlType / className）'
            }

            $matcher = Get-FilterMatcher -Name $name -NameContains $nameContains -AutomationId $automationId -ControlType $controlType -ClassName $className
            $found = Find-UiaElements -Root $root -Matcher $matcher -MaxDepth 12 -MaxResults ([math]::Max(1, $targetIndex + 1)) -IncludeOffscreen $true -IncludePatterns $true
            if ($found.Count -le $targetIndex) {
                Fail "未找到匹配的 UI 元素（index=$targetIndex）"
            }

            $entry = $found[$targetIndex]
            $element = $entry.element
            $obj = $null
            if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$obj)) {
                Fail '该元素不支持 ValuePattern，无法直接写入文本（可改用 window_focus + keyboard_type）'
            }
            if ($obj.Current.IsReadOnly) { Fail '该元素的 ValuePattern 为只读' }
            $obj.SetValue($value)

            Start-Sleep -Milliseconds 120
            Complete ([ordered]@{
                window      = $windowInfo
                target      = $entry.info
                valueLength = $value.Length
                success     = $true
            })
        }

        'focus' {
            $name = [string](Get-Arg 'name' '')
            $nameContains = [string](Get-Arg 'nameContains' '')
            $automationId = [string](Get-Arg 'automationId' '')
            $controlType = [string](Get-Arg 'controlType' '')
            $className = [string](Get-Arg 'className' '')
            $targetIndex = Get-IntArg 'index' 0
            if (-not $name -and -not $nameContains -and -not $automationId -and -not $controlType -and -not $className) {
                Fail '请至少提供一个筛选条件（name / nameContains / automationId / controlType / className）'
            }

            $matcher = Get-FilterMatcher -Name $name -NameContains $nameContains -AutomationId $automationId -ControlType $controlType -ClassName $className
            $found = Find-UiaElements -Root $root -Matcher $matcher -MaxDepth 12 -MaxResults ([math]::Max(1, $targetIndex + 1)) -IncludeOffscreen $true -IncludePatterns $false
            if ($found.Count -le $targetIndex) {
                Fail "未找到匹配的 UI 元素（index=$targetIndex）"
            }

            $entry = $found[$targetIndex]
            $entry.element.SetFocus()
            Start-Sleep -Milliseconds 120
            $hasFocus = $false
            try { $hasFocus = [bool]$entry.element.Current.HasKeyboardFocus } catch { }
            Complete ([ordered]@{
                window            = $windowInfo
                target            = $entry.info
                success           = $true
                hasKeyboardFocus  = $hasFocus
            })
        }

        default { Fail "未知 action: $action（tree/find/click/setValue/focus）" }
    }
} catch {
    Fail $_.Exception.Message
}
