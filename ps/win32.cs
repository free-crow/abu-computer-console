using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace Abu
{
    public class WinInfo
    {
        public long Handle { get; set; }
        public int Pid { get; set; }
        public string ProcessName { get; set; }
        public string Title { get; set; }
        public string ClassName { get; set; }
        public int X { get; set; }
        public int Y { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public bool Minimized { get; set; }
        public bool Maximized { get; set; }
        public bool Visible { get; set; }
        public bool Foreground { get; set; }
    }

    public class BgClickResult
    {
        public bool Ok { get; set; }
        public string Error { get; set; }
        public int ScreenX { get; set; }
        public int ScreenY { get; set; }
        public int ClientX { get; set; }
        public int ClientY { get; set; }
        public bool InsideClient { get; set; }
        public bool Posted { get; set; }
        public int Count { get; set; }
        public string Button { get; set; }
        public long TargetHandle { get; set; }
        public string TargetClass { get; set; }
    }

    public static class Win32
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint Type;
            public InputUnion Data;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT Mouse;
            [FieldOffset(0)] public KEYBDINPUT Keyboard;
            [FieldOffset(0)] public HARDWAREINPUT Hardware;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int Dx;
            public int Dy;
            public uint MouseData;
            public uint Flags;
            public uint Time;
            public IntPtr ExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort Vk;
            public ushort Scan;
            public uint Flags;
            public uint Time;
            public IntPtr ExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint Msg;
            public ushort ParamL;
            public ushort ParamH;
        }

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder name, int maxCount);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int index);
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int command);
        [DllImport("user32.dll")]
        private static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);
        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")]
        private static extern IntPtr SetFocus(IntPtr hWnd);
        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT point);
        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
        [DllImport("user32.dll")]
        private static extern bool ScreenToClient(IntPtr hWnd, ref POINT point);
        [DllImport("user32.dll")]
        private static extern IntPtr WindowFromPoint(POINT point);
        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
        [DllImport("user32.dll")]
        private static extern bool IsChild(IntPtr parent, IntPtr child);
        [DllImport("user32.dll")]
        private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);
        [DllImport("user32.dll")]
        private static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extraInfo);
        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")]
        public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();
        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

        private const int GWL_EXSTYLE = -20;
        private const uint GA_ROOT = 2;
        private const int WS_EX_TOOLWINDOW = 0x00000080;
        private const int DWMWA_CLOAKED = 14;
        private const uint WM_CLOSE = 0x0010;
        private const uint WM_MOUSEMOVE = 0x0200;
        private const uint WM_LBUTTONDOWN = 0x0201;
        private const uint WM_LBUTTONUP = 0x0202;
        private const uint WM_RBUTTONDOWN = 0x0204;
        private const uint WM_RBUTTONUP = 0x0205;
        private const uint WM_MBUTTONDOWN = 0x0207;
        private const uint WM_MBUTTONUP = 0x0208;
        private const int MK_LBUTTON = 0x0001;
        private const int MK_RBUTTON = 0x0002;
        private const int MK_MBUTTON = 0x0010;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint MOUSEEVENTF_HWHEEL = 0x1000;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;

        private static bool IsCloaked(IntPtr hWnd)
        {
            try
            {
                int cloaked;
                if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0)
                {
                    return cloaked != 0;
                }
            }
            catch
            {
            }
            return false;
        }

        public static List<WinInfo> ListWindows(bool includeHidden)
        {
            IntPtr foreground = GetForegroundWindow();
            var results = new List<WinInfo>();
            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindow(hWnd)) return true;

                bool visible = IsWindowVisible(hWnd);
                if (!visible && !includeHidden) return true;

                int exStyle = GetWindowLong(hWnd, GWL_EXSTYLE);
                if (!includeHidden && (exStyle & WS_EX_TOOLWINDOW) != 0) return true;

                int titleLength = GetWindowTextLength(hWnd);
                if (titleLength == 0 && !includeHidden) return true;

                if (!includeHidden && IsCloaked(hWnd)) return true;

                var titleBuilder = new StringBuilder(titleLength + 2);
                GetWindowText(hWnd, titleBuilder, titleBuilder.Capacity);

                var classBuilder = new StringBuilder(256);
                GetClassName(hWnd, classBuilder, classBuilder.Capacity);

                RECT rect;
                GetWindowRect(hWnd, out rect);

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);

                string processName = "";
                try
                {
                    processName = Process.GetProcessById((int)pid).ProcessName;
                }
                catch
                {
                }

                results.Add(new WinInfo
                {
                    Handle = hWnd.ToInt64(),
                    Pid = (int)pid,
                    ProcessName = processName,
                    Title = titleBuilder.ToString(),
                    ClassName = classBuilder.ToString(),
                    X = rect.Left,
                    Y = rect.Top,
                    Width = Math.Max(0, rect.Right - rect.Left),
                    Height = Math.Max(0, rect.Bottom - rect.Top),
                    Minimized = IsIconic(hWnd),
                    Maximized = IsZoomed(hWnd),
                    Visible = visible,
                    Foreground = hWnd == foreground
                });
                return true;
            }, IntPtr.Zero);
            return results;
        }

        public static List<WinInfo> Resolve(long handle, string titlePattern, int pid, bool includeHidden)
        {
            bool listAll = includeHidden || handle != 0;
            var all = ListWindows(listAll);
            var result = new List<WinInfo>();
            Regex regex = null;
            if (!string.IsNullOrEmpty(titlePattern))
            {
                try
                {
                    regex = new Regex(titlePattern, RegexOptions.IgnoreCase);
                }
                catch
                {
                    regex = null;
                }
            }
            foreach (var window in all)
            {
                if (handle != 0 && window.Handle != handle) continue;
                if (pid > 0 && window.Pid != pid) continue;
                if (!string.IsNullOrEmpty(titlePattern))
                {
                    string title = window.Title ?? "";
                    bool match = regex != null
                        ? regex.IsMatch(title)
                        : title.IndexOf(titlePattern, StringComparison.OrdinalIgnoreCase) >= 0;
                    if (!match) continue;
                }
                result.Add(window);
            }
            return result;
        }

        public static bool Focus(long handle)
        {
            IntPtr hWnd = new IntPtr(handle);
            if (!IsWindow(hWnd)) return false;
            if (IsIconic(hWnd)) ShowWindow(hWnd, 9);

            uint foregroundPid;
            uint foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out foregroundPid);
            uint targetPid;
            uint targetThread = GetWindowThreadProcessId(hWnd, out targetPid);
            uint currentThread = GetCurrentThreadId();

            bool attachedForeground = AttachThreadInput(currentThread, foregroundThread, true);
            bool attachedTarget = AttachThreadInput(currentThread, targetThread, true);
            try
            {
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                SetFocus(hWnd);
            }
            finally
            {
                if (attachedTarget) AttachThreadInput(currentThread, targetThread, false);
                if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
            }
            Thread.Sleep(80);
            return GetForegroundWindow() == hWnd;
        }

        public static bool SetWindowState(long handle, string action)
        {
            IntPtr hWnd = new IntPtr(handle);
            if (!IsWindow(hWnd)) return false;
            switch (action)
            {
                case "minimize":
                    return ShowWindow(hWnd, 6);
                case "maximize":
                    return ShowWindow(hWnd, 3);
                case "restore":
                    return ShowWindow(hWnd, 9);
                case "close":
                    return PostMessage(hWnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                default:
                    throw new ArgumentException("未知窗口操作: " + action);
            }
        }

        public static bool Exists(long handle)
        {
            return IsWindow(new IntPtr(handle));
        }

        public static bool Move(long handle, int x, int y, int width, int height)
        {
            IntPtr hWnd = new IntPtr(handle);
            if (!IsWindow(hWnd)) return false;
            return MoveWindow(hWnd, x, y, width, height, true);
        }

        public static void MoveMouse(int x, int y)
        {
            SetCursorPos(x, y);
        }

        public static int[] GetCursorPosition()
        {
            POINT point;
            if (!GetCursorPos(out point)) return null;
            return new int[] { point.X, point.Y };
        }

        /// <summary>
        /// 向指定窗口投递鼠标消息，不移动系统光标、不切换前台窗口。
        /// 坐标使用屏幕绝对坐标，内部转换为客户区坐标；仅支持普通 Win32 消息循环窗口。
        /// </summary>
        public static BgClickResult PostMouseClick(long handle, int screenX, int screenY, string button, int count)
        {
            var result = new BgClickResult
            {
                ScreenX = screenX,
                ScreenY = screenY,
                Button = button,
                Count = count
            };

            IntPtr hWnd = new IntPtr(handle);
            if (!IsWindow(hWnd))
            {
                result.Error = "窗口不存在或已关闭";
                return result;
            }
            IntPtr root = GetAncestor(hWnd, GA_ROOT);
            if (root == IntPtr.Zero) root = hWnd;
            if (IsIconic(root))
            {
                result.Error = "窗口已最小化，后台点击不会生效";
                return result;
            }
            if (!IsWindowVisible(root))
            {
                result.Error = "窗口不可见，后台点击不会生效";
                return result;
            }

            POINT screenPoint;
            screenPoint.X = screenX;
            screenPoint.Y = screenY;
            IntPtr hit = WindowFromPoint(screenPoint);
            if (hit == IntPtr.Zero)
            {
                result.Error = "屏幕坐标处没有可接收消息的窗口";
                return result;
            }
            IntPtr hitRoot = GetAncestor(hit, GA_ROOT);
            if (hitRoot == IntPtr.Zero) hitRoot = hit;
            if (hitRoot != root)
            {
                result.Error = "屏幕坐标被其他窗口覆盖，已取消后台点击（不会点击到目标窗口之外）";
                return result;
            }
            if (hit != root && !IsChild(root, hit))
            {
                result.Error = "命中的窗口不属于目标窗口，已取消后台点击";
                return result;
            }

            POINT point = screenPoint;
            if (!ScreenToClient(hit, ref point))
            {
                result.Error = "屏幕坐标转换为目标控件坐标失败";
                return result;
            }
            result.ClientX = point.X;
            result.ClientY = point.Y;
            result.TargetHandle = hit.ToInt64();

            var targetClass = new StringBuilder(256);
            GetClassName(hit, targetClass, targetClass.Capacity);
            result.TargetClass = targetClass.ToString();

            RECT client;
            if (!GetClientRect(hit, out client))
            {
                result.Error = "无法读取目标控件客户区大小";
                return result;
            }
            result.InsideClient = point.X >= 0 && point.Y >= 0 && point.X < client.Right && point.Y < client.Bottom;
            if (!result.InsideClient)
            {
                result.Error = "坐标不在目标控件客户区内";
                return result;
            }

            uint down;
            uint up;
            int wParam;
            if (string.Equals(button, "right", StringComparison.OrdinalIgnoreCase))
            {
                down = WM_RBUTTONDOWN;
                up = WM_RBUTTONUP;
                wParam = MK_RBUTTON;
            }
            else if (string.Equals(button, "middle", StringComparison.OrdinalIgnoreCase))
            {
                down = WM_MBUTTONDOWN;
                up = WM_MBUTTONUP;
                wParam = MK_MBUTTON;
            }
            else
            {
                down = WM_LBUTTONDOWN;
                up = WM_LBUTTONUP;
                wParam = MK_LBUTTON;
            }

            int packed = unchecked((int)(((uint)(ushort)point.X) | ((uint)(ushort)point.Y << 16)));
            IntPtr lParam = new IntPtr(packed);

            bool posted = PostMessage(hit, WM_MOUSEMOVE, IntPtr.Zero, lParam);
            Thread.Sleep(30);
            for (int i = 0; i < Math.Max(1, count); i++)
            {
                posted &= PostMessage(hit, down, new IntPtr(wParam), lParam);
                Thread.Sleep(30);
                posted &= PostMessage(hit, up, IntPtr.Zero, lParam);
                if (i < count - 1) Thread.Sleep(120);
            }

            result.Posted = posted;
            if (!posted)
            {
                result.Error = "PostMessage 投递失败（窗口可能已关闭或无消息队列）";
                return result;
            }
            result.Ok = true;
            return result;
        }

        public static void MouseClick(string button, int count, int intervalMs)
        {
            uint down = MOUSEEVENTF_LEFTDOWN;
            uint up = MOUSEEVENTF_LEFTUP;
            if (string.Equals(button, "right", StringComparison.OrdinalIgnoreCase))
            {
                down = MOUSEEVENTF_RIGHTDOWN;
                up = MOUSEEVENTF_RIGHTUP;
            }
            else if (string.Equals(button, "middle", StringComparison.OrdinalIgnoreCase))
            {
                down = MOUSEEVENTF_MIDDLEDOWN;
                up = MOUSEEVENTF_MIDDLEUP;
            }
            for (int i = 0; i < count; i++)
            {
                mouse_event(down, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(25);
                mouse_event(up, 0, 0, 0, UIntPtr.Zero);
                if (i < count - 1) Thread.Sleep(Math.Max(10, intervalMs));
            }
        }

        public static void MouseScroll(int delta)
        {
            MouseScroll(delta, false);
        }

        public static void MouseScroll(int delta, bool horizontal)
        {
            uint flag = horizontal ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL;
            mouse_event(flag, 0, 0, unchecked((uint)delta), UIntPtr.Zero);
        }

        public static void KeyEvent(int vk, bool down)
        {
            uint flags = down ? 0u : KEYEVENTF_KEYUP;
            SendKeyboard(KeyboardInput((ushort)vk, 0, flags));
        }

        public static void MouseDrag(int x1, int y1, int x2, int y2, string button, int durationMs)
        {
            uint down = MOUSEEVENTF_LEFTDOWN;
            uint up = MOUSEEVENTF_LEFTUP;
            if (string.Equals(button, "right", StringComparison.OrdinalIgnoreCase))
            {
                down = MOUSEEVENTF_RIGHTDOWN;
                up = MOUSEEVENTF_RIGHTUP;
            }
            else if (string.Equals(button, "middle", StringComparison.OrdinalIgnoreCase))
            {
                down = MOUSEEVENTF_MIDDLEDOWN;
                up = MOUSEEVENTF_MIDDLEUP;
            }
            durationMs = Math.Max(100, Math.Min(durationMs, 10000));
            SetCursorPos(x1, y1);
            Thread.Sleep(80);
            mouse_event(down, 0, 0, 0, UIntPtr.Zero);
            int steps = Math.Max(8, durationMs / 15);
            for (int i = 1; i <= steps; i++)
            {
                int x = x1 + (x2 - x1) * i / steps;
                int y = y1 + (y2 - y1) * i / steps;
                SetCursorPos(x, y);
                Thread.Sleep(Math.Max(5, durationMs / steps));
            }
            mouse_event(up, 0, 0, 0, UIntPtr.Zero);
        }

        private const uint INPUT_KEYBOARD = 1;

        private static INPUT KeyboardInput(ushort vk, ushort scan, uint flags)
        {
            INPUT input = new INPUT();
            input.Type = INPUT_KEYBOARD;
            input.Data.Keyboard.Vk = vk;
            input.Data.Keyboard.Scan = scan;
            input.Data.Keyboard.Flags = flags;
            input.Data.Keyboard.Time = 0;
            input.Data.Keyboard.ExtraInfo = IntPtr.Zero;
            return input;
        }

        private static void SendKeyboard(params INPUT[] inputs)
        {
            if (inputs == null || inputs.Length == 0) return;
            uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
            if (sent != inputs.Length)
            {
                throw new InvalidOperationException("SendInput 未能完整发送键盘事件");
            }
        }

        public static void TypeText(string text, int intervalMs)
        {
            intervalMs = Math.Max(0, Math.Min(intervalMs, 500));
            if (string.IsNullOrEmpty(text)) return;
            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                if (c == '\r') continue;
                if (c == '\n')
                {
                    SendKeyboard(
                        KeyboardInput(0x0D, 0, 0),
                        KeyboardInput(0x0D, 0, KEYEVENTF_KEYUP)
                    );
                    Thread.Sleep(Math.Max(1, intervalMs));
                    continue;
                }
                if (char.IsHighSurrogate(c) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
                {
                    SendKeyboard(
                        KeyboardInput(0, (ushort)c, KEYEVENTF_UNICODE),
                        KeyboardInput(0, (ushort)c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                        KeyboardInput(0, (ushort)text[i + 1], KEYEVENTF_UNICODE),
                        KeyboardInput(0, (ushort)text[i + 1], KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
                    );
                    i++;
                }
                else
                {
                    SendKeyboard(
                        KeyboardInput(0, (ushort)c, KEYEVENTF_UNICODE),
                        KeyboardInput(0, (ushort)c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)
                    );
                }
                if (intervalMs > 0) Thread.Sleep(intervalMs);
            }
        }

        public static void Hotkey(int[] modifiers, int vk)
        {
            foreach (int mod in modifiers)
            {
                keybd_event((byte)mod, 0, 0, UIntPtr.Zero);
            }
            Thread.Sleep(30);
            keybd_event((byte)vk, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event((byte)vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            for (int i = modifiers.Length - 1; i >= 0; i--)
            {
                keybd_event((byte)modifiers[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            }
        }
    }
}
