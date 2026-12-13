. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()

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
    internal class VirtualDesktopManagerCom {
    }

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

        public static object Move(long handle, string desktopId) {
            Guid id;
            if (!Guid.TryParse(desktopId, out id)) throw new ArgumentException("desktopId 不是有效的 GUID");
            var mgr = (IVirtualDesktopManager)(object)new VirtualDesktopManagerCom();
            var hwnd = new IntPtr(handle);
            int hr = mgr.MoveWindowToDesktop(hwnd, ref id);
            if (hr < 0) throw new InvalidOperationException("MoveWindowToDesktop 失败 HRESULT=0x" + hr.ToString("X8"));
            return Query(handle);
        }
    }
}
'@

try { Add-Type -TypeDefinition $vdSource -Language CSharp | Out-Null } catch {
    if ($_.Exception.Message -notmatch 'already exists|已存在') { throw }
}

try {
    $action = [string](Get-Arg 'action' '')

    switch ($action) {
        'foreground' {
            $windows = @([Abu.Win32]::ListWindows($true))
            $fg = $windows | Where-Object { $_.Foreground } | Select-Object -First 1
            if ($null -eq $fg) { Fail '无法获取前台窗口' }
            Complete ([ordered]@{ window = (Convert-WinInfo $fg) })
        }

        'showDesktop' {
            $shell = New-Object -ComObject Shell.Application
            $shell.ToggleDesktop()
            Complete ([ordered]@{ action = 'showDesktop'; toggled = $true; note = '调用的是公开的 IShellDispatch.ToggleDesktop，会显示或还原桌面' })
        }

        'virtualDesktopQuery' {
            $window = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $data = [Abu.VirtualDesktop]::Query([long]$window.Handle)
            Complete ([ordered]@{
                window = (Convert-WinInfo $window)
                onCurrentDesktop = [bool]$data['onCurrentDesktop']
                desktopId = [string]$data['desktopId']
                api = 'IVirtualDesktopManager'
                note = '公开 API 只能查询窗口所属桌面或把窗口移到已知 GUID；不能列出或切换虚拟桌面'
            })
        }

        'virtualDesktopMove' {
            $window = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            $desktopId = [string](Get-Arg 'desktopId' '')
            if (-not $desktopId) { Fail '必须提供 desktopId（来自 virtual_desktop_query）' }
            $data = [Abu.VirtualDesktop]::Move([long]$window.Handle, $desktopId)
            Complete ([ordered]@{
                window = (Convert-WinInfo $window)
                onCurrentDesktop = [bool]$data['onCurrentDesktop']
                desktopId = [string]$data['desktopId']
                moved = $true
                api = 'IVirtualDesktopManager'
            })
        }

        'trayList' {
            $root = 'HKCU:\Control Panel\NotifyIconSettings'
            $items = @()
            if (Test-Path -LiteralPath $root) {
                $keys = Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue
                $limit = Get-IntArg 'limit' 80
                if ($limit -lt 1) { $limit = 1 }
                if ($limit -gt 300) { $limit = 300 }
                foreach ($k in $keys) {
                    if ($items.Count -ge $limit) { break }
                    $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
                    if ($null -eq $p) { continue }
                    $items += [ordered]@{
                        id = $k.PSChildName
                        executablePath = [string]$p.ExecutablePath
                        initialTooltip = [string]$p.InitialTooltip
                        publisher = [string]$p.Publisher
                        isPromoted = [int]$p.IsPromoted
                        iconGuid = [string]$p.IconGuid
                    }
                }
            }
            Complete ([ordered]@{
                count = $items.Count
                items = $items
                source = 'HKCU\Control Panel\NotifyIconSettings'
                clickSupported = $false
                note = '这是当前用户通知区域设置里的登记项，不是可点击的实时托盘按钮。Windows 没有公开 API 用于枚举或点击其他程序的托盘图标。'
            })
        }

        default { Fail "未知 action: $action" }
    }
} catch {
    Fail $_.Exception.Message
}
