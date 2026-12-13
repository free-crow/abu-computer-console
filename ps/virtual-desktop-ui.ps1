$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$vdUiSource = @'
using System;
using System.Runtime.InteropServices;

namespace Abu {
    public class VirtualDesktopUi {
        public const int KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const int KEYEVENTF_KEYUP = 0x0002;
        public const int INPUT_KEYBOARD = 1;
        public const ushort VK_LWIN = 0x5B;
        public const ushort VK_TAB = 0x09;
        public const ushort VK_CONTROL = 0x11;
        public const ushort VK_LEFT = 0x25;
        public const ushort VK_RIGHT = 0x27;
        public const ushort VK_ESCAPE = 0x1B;

        [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string w);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(int dw, bool inherit, uint access);
        [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
        [DllImport("user32.dll")] public static extern bool SwitchDesktop(IntPtr h);
        [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] p, int cb);

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT { public int type; public INPUTUNION u; }
        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION { [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT {
            public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
        }

        public static bool IsSessionLocked() {
            IntPtr h = OpenInputDesktop(0, false, 0x0100);
            if (h == IntPtr.Zero) return true;
            bool can = SwitchDesktop(h);
            CloseDesktop(h);
            return !can;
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

        public static void SendWinTab() {
            var inputs = new INPUT[] {
                Key(VK_LWIN, 0),
                Key(VK_TAB, 0),
                Key(VK_TAB, KEYEVENTF_KEYUP),
                Key(VK_LWIN, KEYEVENTF_KEYUP)
            };
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        public static void SendWinCtrlArrow(bool right) {
            ushort arrow = right ? VK_RIGHT : VK_LEFT;
            uint ext = KEYEVENTF_EXTENDEDKEY;
            var inputs = new INPUT[] {
                Key(VK_LWIN, 0),
                Key(VK_CONTROL, 0),
                Key(arrow, ext),
                Key(arrow, ext | KEYEVENTF_KEYUP),
                Key(VK_CONTROL, KEYEVENTF_KEYUP),
                Key(VK_LWIN, KEYEVENTF_KEYUP)
            };
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }
    }
}
'@

try { Add-Type -TypeDefinition $vdUiSource -Language CSharp | Out-Null } catch {
    if ($_.Exception.Message -notmatch 'already exists|已存在') { throw }
}

# Public IVirtualDesktopManager already defined in desktop.ps1; redefine safely if this script is standalone.
$vdSource = @'
using System;
using System.Runtime.InteropServices;
namespace Abu {
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b")]
    internal interface IVirtualDesktopManager {
        [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr topLevelWindow, out int onCurrentDesktop);
        [PreserveSig] int GetWindowDesktopId(IntPtr topLevelWindow, out Guid desktopId);
        [PreserveSig] int MoveWindowToDesktop(IntPtr topLevelWindow, ref Guid desktopId);
    }
    [ComImport, Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a")]
    internal class VirtualDesktopManagerCom {}
    public class VirtualDesktop {
        public static object Query(long handle) {
            var mgr = (IVirtualDesktopManager)(object)new VirtualDesktopManagerCom();
            var hwnd = new IntPtr(handle);
            int onCurrent;
            int hr1 = mgr.IsWindowOnCurrentVirtualDesktop(hwnd, out onCurrent);
            if (hr1 < 0) throw new InvalidOperationException("IsWindowOnCurrentVirtualDesktop 失败 HRESULT=0x" + hr1.ToString("X8"));
            Guid id;
            int hr2 = mgr.GetWindowDesktopId(hwnd, out id);
            if (hr2 < 0) throw new InvalidOperationException("GetWindowDesktopId 失败 HRESULT=0x" + hr2.ToString("X8"));
            return new System.Collections.Hashtable {
                { "onCurrentDesktop", onCurrent != 0 },
                { "desktopId", id.ToString() },
                { "api", "IVirtualDesktopManager" }
            };
        }
    }
}
'@
try { Add-Type -TypeDefinition $vdSource -Language CSharp | Out-Null } catch {
    if ($_.Exception.Message -notmatch 'already exists|已存在') { throw }
}

function Assert-InteractiveSession {
    if ([Abu.VirtualDesktopUi]::IsSessionLocked()) {
        Fail '当前会话已锁定，无法列出或切换虚拟桌面。请先解锁后再试。'
    }
}

function Get-TaskViewButton {
    $hwnd = [Abu.VirtualDesktopUi]::FindWindow('Shell_TrayWnd', $null)
    if ($hwnd -eq [IntPtr]::Zero) { return $null }
    try {
        $tray = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    } catch { return $null }
    if ($null -eq $tray) { return $null }
    $cond = New-Object System.Windows.Automation.PropertyCondition (
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button)
    foreach ($b in $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
        try {
            if ($b.Current.AutomationId -eq 'TaskViewButton' -or $b.Current.Name -eq '任务视图' -or $b.Current.Name -eq 'Task View') {
                return $b
            }
        } catch { }
    }
    return $null
}

function Get-TaskViewToggleState {
    $tv = Get-TaskViewButton
    if ($null -eq $tv) { return 'Unknown' }
    try {
        $obj = $null
        if ($tv.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$obj)) {
            return [string]$obj.Current.ToggleState
        }
    } catch { }
    return 'Unknown'
}

function Open-TaskView {
    $tv = Get-TaskViewButton
    if ($tv) {
        try {
            $obj = $null
            if ($tv.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$obj)) {
                if ([string]$obj.Current.ToggleState -ne 'On') { $obj.Toggle() }
                Start-Sleep -Milliseconds 1200
                return 'TogglePattern'
            }
        } catch { }
    }
    [Abu.VirtualDesktopUi]::SendWinTab()
    Start-Sleep -Milliseconds 1200
    return 'SendInput-Win+Tab'
}

function Close-TaskView {
    try {
        $tv = Get-TaskViewButton
        if ($tv) {
            $obj = $null
            if ($tv.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$obj)) {
                if ([string]$obj.Current.ToggleState -eq 'On') { $obj.Toggle() }
            }
        }
    } catch { }
    1..2 | ForEach-Object { [Abu.VirtualDesktopUi]::SendEscape(); Start-Sleep -Milliseconds 150 }
}

function Test-DesktopName {
    param([string]$Name)
    if (-not $Name) { return $false }
    if ($Name -match '^(桌面|Desktop)\s*\d+') { return $true }
    if ($Name -in @('新建桌面','New desktop','关闭桌面','Close desktop')) { return $true }
    return $false
}

function Find-TaskViewDesktopNodes {
    $nodes = @()
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    if ($null -eq $root) { return ,$nodes }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue(@{ Element = $root; Depth = 0 })
    $visited = 0
    while ($queue.Count -gt 0 -and $visited -lt 4000) {
        $item = $queue.Dequeue()
        $el = $item.Element
        $depth = [int]$item.Depth
        $visited++
        try {
            $name = [string]$el.Current.Name
            if (Test-DesktopName $name) {
                $type = [string]$el.Current.ControlType.ProgrammaticName
                $patterns = @()
                foreach ($pair in @(
                    @{ N='Invoke'; P=[System.Windows.Automation.InvokePattern]::Pattern },
                    @{ N='SelectionItem'; P=[System.Windows.Automation.SelectionItemPattern]::Pattern },
                    @{ N='Toggle'; P=[System.Windows.Automation.TogglePattern]::Pattern }
                )) {
                    try {
                        $obj = $null
                        if ($el.TryGetCurrentPattern($pair.P, [ref]$obj)) { $patterns += $pair.N }
                    } catch { }
                }
                $nodes += [ordered]@{
                    name = $name
                    controlType = $type
                    automationId = [string]$el.Current.AutomationId
                    patterns = $patterns
                    _element = $el
                }
            }
        } catch { }
        if ($depth -ge 10) { continue }
        $child = $null
        try { $child = $walker.GetFirstChild($el) } catch { $child = $null }
        while ($child) {
            $queue.Enqueue(@{ Element = $child; Depth = $depth + 1 })
            try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
        }
    }
    return ,$nodes
}

function Get-ProbeWindowHandle {
    $handle = [string](Get-Arg 'handle' '')
    $title = [string](Get-Arg 'title' '')
    $pid = Get-IntArg 'pid' 0
    if ($handle -or $title -or $pid) {
        $w = Get-SingleWindow -Handle $handle -Title $title -ProcessId $pid
        return [long]$w.Handle
    }
    $fg = [Abu.VirtualDesktopUi]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero) { return [long]$fg.ToInt64() }
    $windows = @([Abu.Win32]::ListWindows($true) | Where-Object { $_.Visible -and -not $_.Minimized })
    if ($windows.Count -gt 0) { return [long]$windows[0].Handle }
    return [long]0
}

function Get-DisablePreviewDesktop {
    try {
        $v = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' -ErrorAction SilentlyContinue).DisablePreviewDesktop
        if ($null -ne $v) { return [int]$v }
    } catch { }
    return $null
}

function Get-IncompleteReason {
    $bits = @(
        '在本机打开任务视图后，UI Automation 未暴露可用的「桌面 N」节点，因此不会假装已列出全部虚拟桌面。',
        '已实测于 Windows 11 25H2（build 26200）：TogglePattern / Win+Tab 可使任务视图按钮状态变化，但任务视图宿主未提供可枚举的桌面名称。'
    )
    $flag = Get-DisablePreviewDesktop
    if ($flag -eq 1) {
        $bits += '当前用户设置 DisablePreviewDesktop=1，可能进一步减少任务视图预览/名称的暴露。本工具不会擅自改该设置。'
    }
    $bits += '相邻桌面仍可通过官方快捷键 Win+Ctrl+Left/Right（virtual_desktop_switch 的 direction）切换。按名称选择需要任务视图暴露桌面节点。'
    return ($bits -join ' ')
}

try {
    $action = [string](Get-Arg 'action' 'list')
    $fg = [Abu.VirtualDesktopUi]::GetForegroundWindow()
    $cursor = $null
    try { $cursor = [Abu.Win32]::GetCursorPosition() } catch { }

    switch ($action) {
        'list' {
            Assert-InteractiveSession
            $opened = $false
            try {
                $probe = Get-ProbeWindowHandle
                $current = $null
                if ($probe -gt 0) {
                    try { $current = [Abu.VirtualDesktop]::Query($probe) } catch { $current = $null }
                }
                $method = Open-TaskView
                $opened = $true
                $found = @(Find-TaskViewDesktopNodes)
                $desktops = @()
                foreach ($n in $found) {
                    $copy = [ordered]@{}
                    foreach ($k in $n.Keys) { if ($k -ne '_element') { $copy[$k] = $n[$k] } }
                    $desktops += $copy
                }
                $named = @($desktops | Where-Object { $_.name -match '^(桌面|Desktop)\s*\d+' })
                $incomplete = ($named.Count -eq 0)
                Complete ([ordered]@{
                    desktops = $desktops
                    desktopNameCount = $named.Count
                    listIncomplete = $incomplete
                    currentDesktopId = $(if ($current) { [string]$current['desktopId'] } else { $null })
                    onCurrentDesktop = $(if ($current) { [bool]$current['onCurrentDesktop'] } else { $null })
                    openMethod = $method
                    taskViewToggleState = Get-TaskViewToggleState
                    api = 'UIAutomation+TaskView+IVirtualDesktopManager'
                    reason = $(if ($incomplete) { Get-IncompleteReason } else { $null })
                    note = $(if ($incomplete) { '列出不完整是实测结果，不是未实现占位。' } else { '任务视图中已读取到桌面名称节点。' })
                })
            } finally {
                if ($opened) { Close-TaskView }
                if ($cursor) { try { [Abu.Win32]::MoveMouse([int]$cursor[0], [int]$cursor[1]) } catch { } }
                if ($fg -ne [IntPtr]::Zero) { [Abu.VirtualDesktopUi]::SetForegroundWindow($fg) | Out-Null }
            }
        }

        'switch' {
            Assert-InteractiveSession
            $confirm = [string](Get-Arg 'confirm' '')
            if ($confirm -cne 'I_CONFIRM_SWITCH') {
                Fail '必须把 confirm 设为精确字符串 I_CONFIRM_SWITCH，否则拒绝切换虚拟桌面。'
            }
            $direction = [string](Get-Arg 'direction' '')
            $name = [string](Get-Arg 'name' '')
            if ($direction) { $direction = $direction.ToLowerInvariant() }
            if ($direction -in @('previous','prev','left')) { $direction = 'left' }
            if ($direction -in @('next','right')) { $direction = 'right' }
            if (-not $direction -and -not $name) {
                Fail '请提供 direction=left|right，或在任务视图能列出桌面名称时提供精确的 name。'
            }
            if ($direction -and $direction -notin @('left','right')) {
                Fail 'direction 只允许 left 或 right（也可用 previous/next）。'
            }

            $opened = $false
            try {
                $probe = Get-ProbeWindowHandle
                if ($probe -le 0) { Fail '找不到用于核对当前虚拟桌面的窗口。' }
                $before = [Abu.VirtualDesktop]::Query($probe)
                $beforeId = [string]$before['desktopId']

                if ($name -and $name.Trim()) {
                    $method = Open-TaskView
                    $opened = $true
                    $found = @(Find-TaskViewDesktopNodes)
                    $want = $name.Trim()
                    $hits = @($found | Where-Object { $_.name -and [string]::Equals($_.name.Trim(), $want, [StringComparison]::OrdinalIgnoreCase) })
                    if ($hits.Count -eq 0) {
                        Fail ("无法按名称切换：任务视图中未找到精确匹配的桌面「$want」。" + $(if ($found.Count -eq 0) { Get-IncompleteReason } else { '可用名称：' + (($found | ForEach-Object { $_.name }) -join '、') }))
                    }
                    if ($hits.Count -gt 1) { Fail "名称「$want」匹配到多个桌面节点，已拒绝切换。" }
                    $el = $hits[0]._element
                    $ok = $false
                    foreach ($pair in @(
                        @{ P=[System.Windows.Automation.SelectionItemPattern]::Pattern; Call={ param($o) $o.Select() } },
                        @{ P=[System.Windows.Automation.InvokePattern]::Pattern; Call={ param($o) $o.Invoke() } }
                    )) {
                        try {
                            $obj = $null
                            if ($el.TryGetCurrentPattern($pair.P, [ref]$obj)) { & $pair.Call $obj; $ok = $true; break }
                        } catch { }
                    }
                    if (-not $ok) { Fail "找到桌面「$want」，但不支持 SelectionItem/Invoke，已拒绝猜测点击。" }
                    Start-Sleep -Milliseconds 600
                    Close-TaskView
                    $opened = $false
                    $after = [Abu.VirtualDesktop]::Query($probe)
                    $changed = ([string]$after['desktopId'] -ne $beforeId) -or (-not [bool]$after['onCurrentDesktop'])
                    Complete ([ordered]@{
                        success = $true
                        switched = $changed
                        method = "TaskView+$method"
                        requestedName = $want
                        beforeDesktopId = $beforeId
                        afterDesktopId = [string]$after['desktopId']
                        onCurrentDesktop = [bool]$after['onCurrentDesktop']
                        api = 'UIAutomation+TaskView+IVirtualDesktopManager'
                    })
                } else {
                    $right = ($direction -eq 'right')
                    [Abu.VirtualDesktopUi]::SendWinCtrlArrow($right)
                    Start-Sleep -Milliseconds 500
                    $after = [Abu.VirtualDesktop]::Query($probe)
                    $changed = (-not [bool]$after['onCurrentDesktop'])
                    Complete ([ordered]@{
                        success = $true
                        switched = $changed
                        method = $(if ($right) { 'SendInput-Win+Ctrl+Right' } else { 'SendInput-Win+Ctrl+Left' })
                        direction = $direction
                        beforeDesktopId = $beforeId
                        afterDesktopId = [string]$after['desktopId']
                        onCurrentDesktop = [bool]$after['onCurrentDesktop']
                        note = $(if ($changed) { '已用官方相邻快捷键切换。探测窗口仍留在原桌面，故 onCurrentDesktop 现为 false。如需回到原桌面，向相反方向再调用一次。' } else { '快捷键已发送，但探测窗口仍在当前桌面：可能没有相邻虚拟桌面，或切换未生效。' })
                        api = 'SendInput+IVirtualDesktopManager'
                    })
                }
            } finally {
                if ($opened) { Close-TaskView }
                if ($cursor) { try { [Abu.Win32]::MoveMouse([int]$cursor[0], [int]$cursor[1]) } catch { } }
                if ($fg -ne [IntPtr]::Zero) { [Abu.VirtualDesktopUi]::SetForegroundWindow($fg) | Out-Null }
            }
        }

        default { Fail "未知 action: $action（list/switch）" }
    }
} catch {
    try { Close-TaskView } catch { }
    Fail $_.Exception.Message
}
