$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$trayNative = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Abu {
    public class TrayNative {
        public const int KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const int KEYEVENTF_KEYUP = 0x0002;
        public const int INPUT_KEYBOARD = 1;
        public const byte VK_ESCAPE = 0x1B;
        public const uint DESKTOP_SWITCHDESKTOP = 0x0100;

        public delegate bool EnumProc(IntPtr h, IntPtr l);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr FindWindow(string className, string windowName);
        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumProc lp, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")]
        public static extern IntPtr OpenInputDesktop(int dw, bool inherit, uint access);
        [DllImport("user32.dll")]
        public static extern bool CloseDesktop(IntPtr h);
        [DllImport("user32.dll")]
        public static extern bool SwitchDesktop(IntPtr h);
        [DllImport("user32.dll")]
        public static extern uint SendInput(uint n, INPUT[] p, int cb);

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT {
            public int type;
            public INPUTUNION u;
        }
        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION {
            [FieldOffset(0)] public KEYBDINPUT ki;
        }
        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        public static bool IsSessionLocked() {
            IntPtr h = OpenInputDesktop(0, false, DESKTOP_SWITCHDESKTOP);
            if (h == IntPtr.Zero) return true;
            bool can = SwitchDesktop(h);
            CloseDesktop(h);
            return !can;
        }

        public static List<long> FindVisibleWindowsByClass(string className) {
            var list = new List<long>();
            EnumWindows((h, l) => {
                var cls = new StringBuilder(256);
                GetClassName(h, cls, 256);
                if (string.Equals(cls.ToString(), className, StringComparison.OrdinalIgnoreCase) && IsWindowVisible(h)) {
                    list.Add(h.ToInt64());
                }
                return true;
            }, IntPtr.Zero);
            return list;
        }

        static INPUT Key(ushort vk, uint flags) {
            var i = new INPUT();
            i.type = INPUT_KEYBOARD;
            i.u.ki.wVk = vk;
            i.u.ki.dwFlags = flags;
            return i;
        }

        public static void SendEscape() {
            var inputs = new INPUT[] { Key(VK_ESCAPE, 0), Key(VK_ESCAPE, KEYEVENTF_KEYUP) };
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }
    }
}
'@

try { Add-Type -TypeDefinition $trayNative -Language CSharp | Out-Null } catch {
    if ($_.Exception.Message -notmatch 'already exists|已存在') { throw }
}

function Assert-InteractiveSession {
    if ([Abu.TrayNative]::IsSessionLocked()) {
        Fail '当前会话已锁定，无法操作托盘或任务视图。请先解锁后再试。'
    }
}

function Get-PatternList {
    param($Element)
    $names = @()
    $checks = @(
        @{ Name = 'Invoke'; Pattern = [System.Windows.Automation.InvokePattern]::Pattern },
        @{ Name = 'Toggle'; Pattern = [System.Windows.Automation.TogglePattern]::Pattern },
        @{ Name = 'ExpandCollapse'; Pattern = [System.Windows.Automation.ExpandCollapsePattern]::Pattern },
        @{ Name = 'SelectionItem'; Pattern = [System.Windows.Automation.SelectionItemPattern]::Pattern }
    )
    foreach ($check in $checks) {
        try {
            $obj = $null
            if ($Element.TryGetCurrentPattern($check.Pattern, [ref]$obj)) { $names += $check.Name }
        } catch { }
    }
    return ,$names
}

function Convert-TrayItem {
    param($Element, [string]$Area, [int]$Index)
    $info = [ordered]@{
        index        = $Index
        name         = ''
        automationId = ''
        controlType  = ''
        className    = ''
        area         = $Area
        role         = 'icon'
        enabled      = $null
        offscreen    = $null
        bounds       = $null
        patterns     = @()
        clickable    = $false
    }
    try {
        $c = $Element.Current
        $info.name = [string]$c.Name
        $info.automationId = [string]$c.AutomationId
        $info.controlType = [string]$c.ControlType.ProgrammaticName
        $info.className = [string]$c.ClassName
        $info.enabled = [bool]$c.IsEnabled
        $info.offscreen = [bool]$c.IsOffscreen
        $rect = $c.BoundingRectangle
        if (-not [double]::IsInfinity($rect.Width) -and $rect.Width -gt 0 -and $rect.Height -gt 0) {
            $info.bounds = [ordered]@{
                x = [int]$rect.X; y = [int]$rect.Y
                width = [int]$rect.Width; height = [int]$rect.Height
            }
        }
        $info.patterns = @(Get-PatternList $Element)
        if ($info.name -and $info.name.Trim().Length -gt 0 -and ($info.patterns.Count -gt 0 -or $info.bounds)) {
            $info.clickable = $true
        }
    } catch { }
    $chrome = @(
        '任务视图','开始','搜索','显示隐藏的图标','显示桌面','小组件','聊天','任务栏',
        '通知中心','时间和日期','声音','网络','电源','安全中心','输入指示器',
        'Task View','Start','Search','Show hidden icons','Show desktop','Widgets',
        'Chat','Notification Center','Date and time','Volume','Network','Power','Meet Now'
    )
    foreach ($n in $chrome) {
        if ($info.name -and [string]::Equals($info.name, $n, [StringComparison]::OrdinalIgnoreCase)) {
            $info.role = 'chrome'
            break
        }
    }
    if ($info.automationId -eq 'TaskViewButton' -or $info.automationId -match 'SystemTrayChevron|NotificationChevron') {
        $info.role = 'chrome'
    }
    if (-not $info.name -or $info.name.Trim().Length -eq 0) {
        $info.role = 'unnamed'
        $info.clickable = $false
    }
    return $info
}

function Get-TrayRoots {
    $roots = @()
    foreach ($cls in @('Shell_TrayWnd','Shell_SecondaryTrayWnd')) {
        $hwnd = [Abu.TrayNative]::FindWindow($cls, $null)
        if ($hwnd -eq [IntPtr]::Zero) { continue }
        try {
            $el = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
            if ($el) { $roots += $el }
        } catch { }
    }
    return ,$roots
}

function Get-OverflowRoots {
    $roots = @()
    foreach ($cls in @('TopLevelWindowForOverflowXamlIsland','NotifyIconOverflowWindow','NotifyIconOverflowWindowClass')) {
        foreach ($h in [Abu.TrayNative]::FindVisibleWindowsByClass($cls)) {
            try {
                $el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h)
                if ($el) { $roots += $el }
            } catch { }
        }
    }
    return ,$roots
}

function Collect-TrayElements {
    param($Root, [string]$Area)
    $items = New-Object System.Collections.ArrayList
    if ($null -eq $Root) { return ,$items }
    $types = @(
        [System.Windows.Automation.ControlType]::Button,
        [System.Windows.Automation.ControlType]::MenuItem,
        [System.Windows.Automation.ControlType]::Image,
        [System.Windows.Automation.ControlType]::Custom,
        [System.Windows.Automation.ControlType]::ListItem
    )
    foreach ($t in $types) {
        try {
            $cond = New-Object System.Windows.Automation.PropertyCondition (
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $t)
            $found = $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
            foreach ($el in $found) {
                [void]$items.Add($el)
            }
        } catch { }
    }
    return ,$items
}

function Get-OverflowChevron {
    foreach ($tray in @(Get-TrayRoots)) {
        $els = @(Collect-TrayElements -Root $tray -Area 'taskbar')
        foreach ($el in $els) {
            try {
                $name = [string]$el.Current.Name
                $auto = [string]$el.Current.AutomationId
                if ($name -eq '显示隐藏的图标' -or $name -eq 'Show hidden icons' -or
                    $auto -match 'Chevron|Overflow|NotifyButton') {
                    return $el
                }
            } catch { }
        }
    }
    return $null
}

function Invoke-UiaElement {
    param($Element)
    $method = $null
    try {
        $obj = $null
        if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$obj)) {
            $obj.Invoke(); $method = 'InvokePattern'
        }
    } catch { }
    if (-not $method) {
        try {
            $obj = $null
            if ($Element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$obj)) {
                $obj.Toggle(); $method = 'TogglePattern'
            }
        } catch { }
    }
    if (-not $method) {
        try {
            $obj = $null
            if ($Element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$obj)) {
                $obj.Expand(); $method = 'ExpandCollapsePattern'
            }
        } catch { }
    }
    if (-not $method) {
        $rect = $Element.Current.BoundingRectangle
        if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0 -or $Element.Current.IsOffscreen) {
            return $null
        }
        $cx = [int]($rect.X + $rect.Width / 2)
        $cy = [int]($rect.Y + $rect.Height / 2)
        [Abu.Win32]::MoveMouse($cx, $cy)
        Start-Sleep -Milliseconds 60
        [Abu.Win32]::MouseClick('left', 1, 80)
        $method = 'MouseClick(named-bounds)'
    }
    return $method
}

function Open-TrayOverflow {
    $already = @(Get-OverflowRoots)
    if ($already.Count -gt 0) { return $false }
    $chevron = Get-OverflowChevron
    if ($null -eq $chevron) { return $false }
    $null = Invoke-UiaElement $chevron
    Start-Sleep -Milliseconds 500
    return $true
}

function Close-TrayOverflow {
    1..3 | ForEach-Object {
        [Abu.TrayNative]::SendEscape()
        Start-Sleep -Milliseconds 120
    }
}

function Get-AllNamedAndUnnamedTrayItems {
    param([bool]$IncludeOverflow = $true)
    $opened = $false
    if ($IncludeOverflow) {
        try { $opened = Open-TrayOverflow } catch { $opened = $false }
    }
    $result = New-Object System.Collections.ArrayList
    $index = 0
    foreach ($root in @(Get-TrayRoots)) {
        foreach ($el in @(Collect-TrayElements -Root $root -Area 'taskbar')) {
            $info = Convert-TrayItem -Element $el -Area 'taskbar' -Index $index
            $info._element = $el
            [void]$result.Add($info)
            $index++
        }
    }
    foreach ($root in @(Get-OverflowRoots)) {
        foreach ($el in @(Collect-TrayElements -Root $root -Area 'overflow')) {
            $info = Convert-TrayItem -Element $el -Area 'overflow' -Index $index
            $info._element = $el
            [void]$result.Add($info)
            $index++
        }
    }
    return @{ items = $result; openedOverflow = $opened }
}

function Find-ExactNamedTray {
    param([string]$Name, [bool]$KeepOverflowOpen = $false)
    if (-not $Name -or -not $Name.Trim()) {
        Fail '必须提供非空的精确名称。不会点击未命名托盘图标。'
    }
    $wanted = $Name.Trim()
    $pack = Get-AllNamedAndUnnamedTrayItems -IncludeOverflow $true
    $matches = @()
    foreach ($item in $pack.items) {
        if ($item.name -and [string]::Equals($item.name.Trim(), $wanted, [StringComparison]::OrdinalIgnoreCase)) {
            $matches += $item
        }
    }
    if (-not $KeepOverflowOpen -and $pack.openedOverflow -and $matches.Count -eq 0) {
        Close-TrayOverflow
    }
    if ($matches.Count -eq 0) {
        Fail "未找到名称精确匹配的托盘按钮：「$wanted」。不会对未命名图标进行猜测点击。"
    }
    if ($matches.Count -gt 1) {
        if (-not $KeepOverflowOpen -and $pack.openedOverflow) { Close-TrayOverflow }
        Fail ("名称「$wanted」匹配到 $($matches.Count) 个托盘按钮，已拒绝操作。请改用更精确的唯一名称。")
    }
    $hit = $matches[0]
    if ($hit.role -eq 'unnamed' -or -not $hit.name) {
        if (-not $KeepOverflowOpen -and $pack.openedOverflow) { Close-TrayOverflow }
        Fail '目标图标没有可用名称，已拒绝点击。'
    }
    return @{ item = $hit; openedOverflow = $pack.openedOverflow }
}

try {
    $action = [string](Get-Arg 'action' 'list')
    $fg = [Abu.TrayNative]::GetForegroundWindow()
    $cursor = $null
    try { $cursor = [Abu.Win32]::GetCursorPosition() } catch { }

    switch ($action) {
        'list' {
            Assert-InteractiveSession
            $opened = $false
            try {
                $pack = Get-AllNamedAndUnnamedTrayItems -IncludeOverflow $true
                $opened = $pack.openedOverflow
                $items = @()
                foreach ($it in $pack.items) {
                    $copy = [ordered]@{}
                    foreach ($k in $it.Keys) {
                        if ($k -eq '_element') { continue }
                        $copy[$k] = $it[$k]
                    }
                    $items += $copy
                }
                Complete ([ordered]@{
                    count = $items.Count
                    namedCount = @($items | Where-Object { $_.name -and $_.name.Trim() }).Count
                    items = $items
                    overflowOpened = [bool]$opened
                    api = 'UIAutomation'
                    note = '列出任务栏通知区域与（如需）Win11 溢出窗口中的按钮。clickable=true 仅表示该图标有名称且可通过 UIA 或已命名边界操作；未命名图标不会被点击。tray_list 仍是登记项只读接口。'
                })
            } finally {
                if ($opened) { Close-TrayOverflow }
                if ($cursor) { [Abu.Win32]::MoveMouse([int]$cursor[0], [int]$cursor[1]) }
                if ($fg -ne [IntPtr]::Zero) { [Abu.TrayNative]::SetForegroundWindow($fg) | Out-Null }
            }
        }

        'invoke' {
            Assert-InteractiveSession
            $confirm = [string](Get-Arg 'confirm' '')
            if ($confirm -cne 'I_CONFIRM_UI') {
                Fail '必须把 confirm 设为精确字符串 I_CONFIRM_UI，否则拒绝点击托盘图标。'
            }
            $name = [string](Get-Arg 'name' '')
            $opened = $false
            try {
                $found = Find-ExactNamedTray -Name $name -KeepOverflowOpen $true
                $opened = $found.openedOverflow
                $el = $found.item._element
                if ($null -eq $el) { Fail '已匹配到名称，但 UI 元素已失效。' }
                $method = Invoke-UiaElement $el
                if (-not $method) {
                    Fail '该已命名图标不支持 Invoke/Toggle/Expand，且没有有效屏幕坐标，已拒绝猜测点击。'
                }
                Start-Sleep -Milliseconds 200
                $info = Convert-TrayItem -Element $el -Area $found.item.area -Index $found.item.index
                Complete ([ordered]@{
                    success = $true
                    method = $method
                    target = [ordered]@{
                        name = $info.name
                        automationId = $info.automationId
                        area = $info.area
                        role = $info.role
                        bounds = $info.bounds
                        patterns = $info.patterns
                    }
                    api = 'UIAutomation'
                })
            } finally {
                Close-TrayOverflow
                if ($cursor) { [Abu.Win32]::MoveMouse([int]$cursor[0], [int]$cursor[1]) }
                if ($fg -ne [IntPtr]::Zero) { [Abu.TrayNative]::SetForegroundWindow($fg) | Out-Null }
            }
        }

        'menu' {
            Assert-InteractiveSession
            $confirm = [string](Get-Arg 'confirm' '')
            if ($confirm -cne 'I_CONFIRM_UI') {
                Fail '必须把 confirm 设为精确字符串 I_CONFIRM_UI，否则拒绝打开托盘菜单。'
            }
            $name = [string](Get-Arg 'name' '')
            $menuItem = [string](Get-Arg 'menuItem' '')
            $opened = $false
            try {
                $found = Find-ExactNamedTray -Name $name -KeepOverflowOpen $true
                $opened = $found.openedOverflow
                $el = $found.item._element
                $rect = $el.Current.BoundingRectangle
                if ($rect.IsEmpty -or $rect.Width -le 0 -or $rect.Height -le 0) {
                    Fail '该已命名图标没有有效屏幕坐标，无法打开菜单。'
                }
                $cx = [int]($rect.X + $rect.Width / 2)
                $cy = [int]($rect.Y + $rect.Height / 2)
                [Abu.Win32]::MoveMouse($cx, $cy)
                Start-Sleep -Milliseconds 80
                [Abu.Win32]::MouseClick('right', 1, 80)
                Start-Sleep -Milliseconds 400

                $menuItems = @()
                $menuRoots = @()
                foreach ($cls in @('#32768','ContextMenu','Popup','Windows.UI.Core.CoreWindow','SysShadow')) {
                    foreach ($h in [Abu.TrayNative]::FindVisibleWindowsByClass($cls)) {
                        try { $menuRoots += [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$h) } catch { }
                    }
                }
                $desktop = [System.Windows.Automation.AutomationElement]::RootElement
                if ($desktop) { $menuRoots += $desktop }
                $seen = New-Object 'System.Collections.Generic.HashSet[string]'
                foreach ($root in $menuRoots) {
                    try {
                        $cond = New-Object System.Windows.Automation.PropertyCondition (
                            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                            [System.Windows.Automation.ControlType]::MenuItem)
                        foreach ($mi in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
                            $mn = [string]$mi.Current.Name
                            if (-not $mn -or -not $seen.Add($mn)) { continue }
                            $menuItems += [ordered]@{ name = $mn; automationId = [string]$mi.Current.AutomationId }
                        }
                    } catch { }
                }

                $clicked = $null
                $method = 'RightClick'
                if ($menuItem -and $menuItem.Trim()) {
                    $want = $menuItem.Trim()
                    $hitEl = $null
                    foreach ($root in $menuRoots) {
                        try {
                            $cond = New-Object System.Windows.Automation.PropertyCondition (
                                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                                [System.Windows.Automation.ControlType]::MenuItem)
                            foreach ($mi in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
                                if ([string]::Equals([string]$mi.Current.Name, $want, [StringComparison]::OrdinalIgnoreCase)) {
                                    $hitEl = $mi; break
                                }
                            }
                            if ($hitEl) { break }
                        } catch { }
                    }
                    if ($null -eq $hitEl) {
                        Fail "已打开托盘菜单，但未找到精确匹配的菜单项：「$want」。已取消选择。"
                    }
                    $clicked = Invoke-UiaElement $hitEl
                    if (-not $clicked) { Fail "找到菜单项「$want」，但无法通过受支持的 UIA 模式选择。" }
                    $method = "RightClick+$clicked"
                }

                Complete ([ordered]@{
                    success = $true
                    method = $method
                    targetName = $found.item.name
                    area = $found.item.area
                    menuItems = $menuItems
                    selectedMenuItem = $(if ($menuItem) { $menuItem.Trim() } else { $null })
                    api = 'UIAutomation'
                })
            } finally {
                Close-TrayOverflow
                if ($cursor) { try { [Abu.Win32]::MoveMouse([int]$cursor[0], [int]$cursor[1]) } catch { } }
                if ($fg -ne [IntPtr]::Zero) { [Abu.TrayNative]::SetForegroundWindow($fg) | Out-Null }
            }
        }

        default { Fail "未知 action: $action（list/invoke/menu）" }
    }
} catch {
    try { Close-TrayOverflow } catch { }
    Fail $_.Exception.Message
}
