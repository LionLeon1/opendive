# OpenDive Windows Native Bridge Daemon (v2 — Non-Blocking & Cached)
# Persistent stdio JSON-RPC helper for low-latency Win32 input, GDI+ screen capture,
# Set-of-Marks annotation burning, and time-bounded Windows UI Automation (UIA).
# Key stability guarantees:
#  - Caches compiled C# assembly under %LOCALAPPDATA%\OpenDive\ so startup takes <30ms after first run.
#  - Skips OpenDive's own process ID when locating the target foreground window (prevents UIA self-deadlock).
#  - Runs UIA traversal with CacheRequest on a worker thread with a hard 150ms deadline (never freezes apps).

$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase

$cacheDir = Join-Path $env:LOCALAPPDATA "OpenDive"
if (-not (Test-Path $cacheDir)) {
    New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null
}
$dllPath = Join-Path $cacheDir "OpenDiveNative-v2.dll"

$csharpSource = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;
using System.Windows.Forms;

namespace OpenDive {
    public class RectDto {
        public int x;
        public int y;
        public int width;
        public int height;
    }

    public class ElementDto {
        public int id;
        public string name;
        public string controlType;
        public RectDto rect;
        public string value;
        public string automationId;
        public bool enabled;
        public bool focused;
    }

    public class WindowDto {
        public string title;
        public string processName;
        public int processId;
        public RectDto rect;
    }

    public class SnapshotDto {
        public string imageBase64;
        public string mimeType;
        public int screenWidth;
        public int screenHeight;
        public int imageWidth;
        public int imageHeight;
        public string frameHash;
        public WindowDto activeWindow;
        public List<ElementDto> elements;
        public long timestamp;
    }

    public class CursorStateDto {
        public int x;
        public int y;
        public uint lastInputTick;
        public uint currentTick;
    }

    public static class NativeBridge {
        // ---- Win32 P/Invoke ----
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiFlag);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("kernel32.dll")]
        private static extern uint GetTickCount();

        [DllImport("user32.dll")]
        private static extern short VkKeyScan(char ch);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct LASTINPUTINFO {
            public uint cbSize;
            public uint dwTime;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;

        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint MOUSEEVENTF_HWHEEL = 0x01000;

        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;

        private static readonly HashSet<ControlType> InteractiveTypes = new HashSet<ControlType> {
            ControlType.Button,
            ControlType.Edit,
            ControlType.Document,
            ControlType.MenuItem,
            ControlType.TabItem,
            ControlType.ListItem,
            ControlType.Hyperlink,
            ControlType.CheckBox,
            ControlType.RadioButton,
            ControlType.ComboBox,
            ControlType.TreeItem,
            ControlType.DataItem,
            ControlType.Slider,
            ControlType.SplitButton,
            ControlType.MenuBar
        };

        public static void InitDpi() {
            try {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
                SetProcessDpiAwarenessContext(new IntPtr(-4));
            } catch {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        public static CursorStateDto GetCursorState() {
            POINT pt;
            GetCursorPos(out pt);
            LASTINPUTINFO lii = new LASTINPUTINFO();
            lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            GetLastInputInfo(ref lii);
            return new CursorStateDto {
                x = pt.X,
                y = pt.Y,
                lastInputTick = lii.dwTime,
                currentTick = GetTickCount()
            };
        }

        /// <summary>
        /// Finds the active foreground window, automatically skipping OpenDive's own process ID
        /// so UIA never queries our own Electron windows (preventing cross-process UIA deadlocks).
        /// </summary>
        private static IntPtr ResolveTargetWindowHandle(int excludePid) {
            IntPtr fg = GetForegroundWindow();
            if (fg != IntPtr.Zero) {
                uint fgPid = 0;
                GetWindowThreadProcessId(fg, out fgPid);
                if (excludePid <= 0 || (int)fgPid != excludePid) {
                    return fg;
                }
            }

            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate (IntPtr hWnd, IntPtr lParam) {
                if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
                if (GetWindowTextLength(hWnd) == 0) return true;

                uint pid = 0;
                GetWindowThreadProcessId(hWnd, out pid);
                if (excludePid > 0 && (int)pid == excludePid) return true;

                RECT r;
                if (!GetWindowRect(hWnd, out r)) return true;
                if ((r.Right - r.Left) < 80 || (r.Bottom - r.Top) < 50) return true;

                found = hWnd;
                return false; // stop at top-most real user window
            }, IntPtr.Zero);

            return found != IntPtr.Zero ? found : fg;
        }

        public static WindowDto GetActiveWindow(int excludePid) {
            IntPtr hwnd = ResolveTargetWindowHandle(excludePid);
            if (hwnd == IntPtr.Zero) {
                return new WindowDto {
                    title = "Desktop",
                    processName = "explorer",
                    processId = 0,
                    rect = new RectDto { x = 0, y = 0, width = 1920, height = 1080 }
                };
            }

            var sb = new StringBuilder(512);
            GetWindowText(hwnd, sb, sb.Capacity);
            uint pid = 0;
            GetWindowThreadProcessId(hwnd, out pid);
            string procName = "";
            try {
                if (pid > 0) {
                    using (var proc = Process.GetProcessById((int)pid)) {
                        procName = proc.ProcessName;
                    }
                }
            } catch { }

            RECT r;
            GetWindowRect(hwnd, out r);
            return new WindowDto {
                title = sb.ToString(),
                processName = procName,
                processId = (int)pid,
                rect = new RectDto {
                    x = r.Left,
                    y = r.Top,
                    width = Math.Max(0, r.Right - r.Left),
                    height = Math.Max(0, r.Bottom - r.Top)
                }
            };
        }

        /// <summary>
        /// Time-bounded UIA element extraction with CacheRequest on a worker Task.
        /// Guarantees returning within hardTimeoutMs even if a target app's UIA provider hangs.
        /// </summary>
        public static List<ElementDto> ExtractUiaElementsSafe(IntPtr hwnd, int maxElements, int hardTimeoutMs) {
            if (hwnd == IntPtr.Zero || maxElements <= 0) {
                return new List<ElementDto>();
            }

            var cts = new CancellationTokenSource();
            var task = Task.Run(() => ExtractUiaWorker(hwnd, maxElements, hardTimeoutMs - 20, cts.Token));
            if (task.Wait(hardTimeoutMs)) {
                return task.Result;
            }
            cts.Cancel();
            return new List<ElementDto>();
        }

        private static List<ElementDto> ExtractUiaWorker(IntPtr hwnd, int maxElements, int budgetMs, CancellationToken token) {
            var result = new List<ElementDto>();
            var sw = Stopwatch.StartNew();
            try {
                var root = AutomationElement.FromHandle(hwnd);
                if (root == null) return result;

                var screenBounds = Screen.PrimaryScreen.Bounds;
                var cacheReq = new CacheRequest();
                cacheReq.Add(AutomationElement.NameProperty);
                cacheReq.Add(AutomationElement.ControlTypeProperty);
                cacheReq.Add(AutomationElement.BoundingRectangleProperty);
                cacheReq.Add(AutomationElement.IsOffscreenProperty);
                cacheReq.Add(AutomationElement.IsEnabledProperty);
                cacheReq.Add(AutomationElement.HasKeyboardFocusProperty);
                cacheReq.Add(AutomationElement.AutomationIdProperty);
                cacheReq.TreeScope = TreeScope.Element;

                var walker = TreeWalker.ControlViewWalker;
                var queue = new Queue<Tuple<AutomationElement, int>>();
                queue.Enqueue(Tuple.Create(root, 0));

                int nextId = 1;
                var seenRects = new HashSet<string>();

                using (cacheReq.Activate()) {
                    while (queue.Count > 0 && result.Count < maxElements && sw.ElapsedMilliseconds < budgetMs && !token.IsCancellationRequested) {
                        var current = queue.Dequeue();
                        var el = current.Item1;
                        int depth = current.Item2;
                        if (depth > 7) continue;

                        try {
                            var cached = el.GetUpdatedCache(cacheReq);
                            var rect = cached.Cached.BoundingRectangle;
                            bool offscreen = cached.Cached.IsOffscreen;
                            var ctrlType = cached.Cached.ControlType;

                            if (!offscreen && !rect.IsEmpty && rect.Width >= 8 && rect.Height >= 8 &&
                                rect.Right > 0 && rect.Bottom > 0 &&
                                rect.Left < screenBounds.Width && rect.Top < screenBounds.Height) {

                                if (InteractiveTypes.Contains(ctrlType)) {
                                    int rx = (int)Math.Round(rect.Left);
                                    int ry = (int)Math.Round(rect.Top);
                                    int rw = (int)Math.Round(rect.Width);
                                    int rh = (int)Math.Round(rect.Height);

                                    string name = (cached.Cached.Name ?? "").Trim();
                                    string autoId = (cached.Cached.AutomationId ?? "").Trim();
                                    bool isInput = ctrlType == ControlType.Edit || ctrlType == ControlType.Document || ctrlType == ControlType.ComboBox;
                                    string rectKey = (rx / 6) + "," + (ry / 6) + "," + (rw / 6) + "," + (rh / 6);

                                    if ((name.Length > 0 || isInput || autoId.Length > 0) && !seenRects.Contains(rectKey)) {
                                        seenRects.Add(rectKey);
                                        string shortType = ctrlType.ProgrammaticName.Replace("ControlType.", "");
                                        result.Add(new ElementDto {
                                            id = nextId++,
                                            name = name.Length > 85 ? name.Substring(0, 85) : name,
                                            controlType = shortType,
                                            rect = new RectDto { x = rx, y = ry, width = rw, height = rh },
                                            value = "",
                                            automationId = autoId,
                                            enabled = cached.Cached.IsEnabled,
                                            focused = cached.Cached.HasKeyboardFocus
                                        });
                                    }
                                }
                            }

                            var child = walker.GetFirstChild(el);
                            int siblings = 0;
                            while (child != null && siblings < 40 && sw.ElapsedMilliseconds < budgetMs && !token.IsCancellationRequested) {
                                queue.Enqueue(Tuple.Create(child, depth + 1));
                                child = walker.GetNextSibling(child);
                                siblings++;
                            }
                        } catch {
                            // Ignore transient stale UIA elements
                        }
                    }
                }
            } catch {
                // Fall back gracefully to pure vision
            }
            return result;
        }

        private static string ComputePerceptualHash(Bitmap bmp) {
            using (var small = new Bitmap(8, 8))
            using (var g = Graphics.FromImage(small)) {
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.DrawImage(bmp, 0, 0, 8, 8);
                int[] lum = new int[64];
                int sum = 0;
                for (int y = 0; y < 8; y++) {
                    for (int x = 0; x < 8; x++) {
                        Color c = small.GetPixel(x, y);
                        int l = (c.R * 299 + c.G * 587 + c.B * 114) / 1000;
                        lum[y * 8 + x] = l;
                        sum += l;
                    }
                }
                int avg = sum / 64;
                ulong bits = 0;
                for (int i = 0; i < 64; i++) {
                    if (lum[i] >= avg) bits |= (1UL << i);
                }
                return bits.ToString("x16");
            }
        }

        private static ImageCodecInfo GetJpegEncoder() {
            foreach (var codec in ImageCodecInfo.GetImageDecoders()) {
                if (codec.FormatID == ImageFormat.Jpeg.Guid) return codec;
            }
            return null;
        }

        public static SnapshotDto CaptureAndInspect(int maxImageWidth, int jpegQuality, bool burnSetOfMarks, int maxElements, int excludePid) {
            var bounds = Screen.PrimaryScreen.Bounds;
            int screenW = bounds.Width;
            int screenH = bounds.Height;

            IntPtr targetHwnd = ResolveTargetWindowHandle(excludePid);
            var activeWindow = GetActiveWindow(excludePid);
            var elements = ExtractUiaElementsSafe(targetHwnd, maxElements, 150);

            using (var fullBmp = new Bitmap(screenW, screenH, PixelFormat.Format24bppRgb))
            using (var g = Graphics.FromImage(fullBmp)) {
                g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, bounds.Size, CopyPixelOperation.SourceCopy);

                string frameHash = ComputePerceptualHash(fullBmp);

                int targetW = screenW;
                int targetH = screenH;
                if (maxImageWidth > 0 && screenW > maxImageWidth) {
                    targetW = maxImageWidth;
                    targetH = (int)Math.Round(screenH * ((double)maxImageWidth / screenW));
                }

                using (var scaled = new Bitmap(targetW, targetH, PixelFormat.Format24bppRgb))
                using (var sg = Graphics.FromImage(scaled)) {
                    sg.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    sg.SmoothingMode = SmoothingMode.AntiAlias;
                    sg.DrawImage(fullBmp, 0, 0, targetW, targetH);

                    if (burnSetOfMarks && elements.Count > 0) {
                        double sx = (double)targetW / screenW;
                        double sy = (double)targetH / screenH;
                        using (var borderPen = new Pen(Color.FromArgb(190, 56, 189, 248), 1.5f))
                        using (var badgeBg = new SolidBrush(Color.FromArgb(230, 15, 23, 42)))
                        using (var badgeBorder = new Pen(Color.FromArgb(255, 56, 189, 248), 1f))
                        using (var textBrush = new SolidBrush(Color.White))
                        using (var font = new Font("Segoe UI", 8.5f, FontStyle.Bold)) {
                            foreach (var el in elements) {
                                float ex = (float)(el.rect.x * sx);
                                float ey = (float)(el.rect.y * sy);
                                float ew = (float)(el.rect.width * sx);
                                float eh = (float)(el.rect.height * sy);
                                sg.DrawRectangle(borderPen, ex, ey, ew, eh);

                                string label = "#" + el.id;
                                SizeF textSize = sg.MeasureString(label, font);
                                float bx = Math.Max(0, Math.Min(targetW - textSize.Width - 4, ex));
                                float by = Math.Max(0, ey - textSize.Height);
                                sg.FillRectangle(badgeBg, bx, by, textSize.Width + 2, textSize.Height);
                                sg.DrawRectangle(badgeBorder, bx, by, textSize.Width + 2, textSize.Height);
                                sg.DrawString(label, font, textBrush, bx + 1, by);
                            }
                        }
                    }

                    using (var ms = new MemoryStream()) {
                        var jpegEncoder = GetJpegEncoder();
                        if (jpegEncoder != null) {
                            var encParams = new EncoderParameters(1);
                            encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(30, Math.Min(95, jpegQuality)));
                            scaled.Save(ms, jpegEncoder, encParams);
                        } else {
                            scaled.Save(ms, ImageFormat.Jpeg);
                        }

                        return new SnapshotDto {
                            imageBase64 = Convert.ToBase64String(ms.ToArray()),
                            mimeType = "image/jpeg",
                            screenWidth = screenW,
                            screenHeight = screenH,
                            imageWidth = targetW,
                            imageHeight = targetH,
                            frameHash = frameHash,
                            activeWindow = activeWindow,
                            elements = elements,
                            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                        };
                    }
                }
            }
        }

        public static bool VerifyElementAtPoint(int x, int y, string expectedName) {
            if (string.IsNullOrEmpty(expectedName)) return true;
            var task = Task.Run(() => {
                try {
                    var el = AutomationElement.FromPoint(new System.Windows.Point(x, y));
                    if (el == null) return true;
                    string actual = (el.Current.Name ?? "").Trim();
                    if (actual.Length == 0) return true;
                    return actual.IndexOf(expectedName, StringComparison.OrdinalIgnoreCase) >= 0 ||
                           expectedName.IndexOf(actual, StringComparison.OrdinalIgnoreCase) >= 0;
                } catch {
                    return true;
                }
            });
            return task.Wait(60) ? task.Result : true;
        }

        public static bool MoveMouseSmooth(int targetX, int targetY, int durationMs, bool abortOnHumanMove) {
            POINT start;
            GetCursorPos(out start);
            if (durationMs <= 10) {
                SetCursorPos(targetX, targetY);
                return true;
            }

            int steps = Math.Max(6, Math.Min(28, durationMs / 8));
            int sleepMs = Math.Max(4, durationMs / steps);
            int expectedX = start.X;
            int expectedY = start.Y;

            for (int i = 1; i <= steps; i++) {
                if (abortOnHumanMove && i > 1) {
                    POINT cur;
                    GetCursorPos(out cur);
                    if (Math.Abs(cur.X - expectedX) > 25 || Math.Abs(cur.Y - expectedY) > 25) {
                        return false;
                    }
                }
                double t = (double)i / steps;
                double ease = 1.0 - Math.Pow(1.0 - t, 3.0);
                int nx = (int)Math.Round(start.X + (targetX - start.X) * ease);
                int ny = (int)Math.Round(start.Y + (targetY - start.Y) * ease);
                SetCursorPos(nx, ny);
                expectedX = nx;
                expectedY = ny;
                Thread.Sleep(sleepMs);
            }
            SetCursorPos(targetX, targetY);
            return true;
        }

        public static bool ClickAt(int x, int y, string button, int clicks, int durationMs, bool abortOnHumanMove) {
            if (!MoveMouseSmooth(x, y, durationMs, abortOnHumanMove)) return false;
            Thread.Sleep(15);

            uint downFlag = MOUSEEVENTF_LEFTDOWN;
            uint upFlag = MOUSEEVENTF_LEFTUP;
            if (button == "right") {
                downFlag = MOUSEEVENTF_RIGHTDOWN;
                upFlag = MOUSEEVENTF_RIGHTUP;
            } else if (button == "middle") {
                downFlag = MOUSEEVENTF_MIDDLEDOWN;
                upFlag = MOUSEEVENTF_MIDDLEUP;
            }

            for (int c = 0; c < Math.Max(1, clicks); c++) {
                var inputs = new INPUT[2];
                inputs[0].type = INPUT_MOUSE;
                inputs[0].u.mi.dwFlags = downFlag;
                inputs[1].type = INPUT_MOUSE;
                inputs[1].u.mi.dwFlags = upFlag;
                SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
                if (c + 1 < clicks) Thread.Sleep(45);
            }
            return true;
        }

        public static bool DragBetween(int x1, int y1, int x2, int y2, int durationMs, bool abortOnHumanMove) {
            if (!MoveMouseSmooth(x1, y1, Math.Min(durationMs, 100), abortOnHumanMove)) return false;
            var down = new INPUT[1];
            down[0].type = INPUT_MOUSE;
            down[0].u.mi.dwFlags = MOUSEEVENTF_LEFTDOWN;
            SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(25);

            bool completed = MoveMouseSmooth(x2, y2, Math.Max(120, durationMs), abortOnHumanMove);

            var up = new INPUT[1];
            up[0].type = INPUT_MOUSE;
            up[0].u.mi.dwFlags = MOUSEEVENTF_LEFTUP;
            SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
            return completed;
        }

        public static void ScrollWheel(int x, int y, int deltaY, int deltaX) {
            if (x >= 0 && y >= 0) {
                SetCursorPos(x, y);
            }
            if (deltaY != 0) {
                var input = new INPUT[1];
                input[0].type = INPUT_MOUSE;
                input[0].u.mi.dwFlags = MOUSEEVENTF_WHEEL;
                input[0].u.mi.mouseData = (uint)(deltaY * 120);
                SendInput(1, input, Marshal.SizeOf(typeof(INPUT)));
            }
            if (deltaX != 0) {
                var input = new INPUT[1];
                input[0].type = INPUT_MOUSE;
                input[0].u.mi.dwFlags = MOUSEEVENTF_HWHEEL;
                input[0].u.mi.mouseData = (uint)(deltaX * 120);
                SendInput(1, input, Marshal.SizeOf(typeof(INPUT)));
            }
        }

        public static void TypeUnicodeText(string text, int charDelayMs) {
            if (string.IsNullOrEmpty(text)) return;
            foreach (char ch in text) {
                if (ch == '\n') {
                    PressHotkey(new[] { "Enter" });
                    continue;
                }
                if (ch == '\t') {
                    PressHotkey(new[] { "Tab" });
                    continue;
                }
                var inputs = new INPUT[2];
                inputs[0].type = INPUT_KEYBOARD;
                inputs[0].u.ki.wVk = 0;
                inputs[0].u.ki.wScan = (ushort)ch;
                inputs[0].u.ki.dwFlags = KEYEVENTF_UNICODE;

                inputs[1].type = INPUT_KEYBOARD;
                inputs[1].u.ki.wVk = 0;
                inputs[1].u.ki.wScan = (ushort)ch;
                inputs[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

                SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
                if (charDelayMs > 0) Thread.Sleep(charDelayMs);
            }
        }

        private static ushort ResolveVirtualKey(string key) {
            string k = key.Trim().ToLowerInvariant();
            switch (k) {
                case "ctrl": case "control": return 0x11;
                case "alt": case "menu": return 0x12;
                case "shift": return 0x10;
                case "win": case "meta": case "super": case "lwin": return 0x5B;
                case "enter": case "return": return 0x0D;
                case "tab": return 0x09;
                case "esc": case "escape": return 0x1B;
                case "space": case "spacebar": return 0x20;
                case "backspace": case "back": return 0x08;
                case "delete": case "del": return 0x2E;
                case "insert": case "ins": return 0x2D;
                case "up": return 0x26;
                case "down": return 0x28;
                case "left": return 0x25;
                case "right": return 0x27;
                case "home": return 0x24;
                case "end": return 0x23;
                case "pageup": case "pgup": return 0x21;
                case "pagedown": case "pgdn": return 0x22;
                case "volumeup": return 0xAF;
                case "volumedown": return 0xAE;
                case "volumemute": return 0xAD;
                case "playpause": return 0xB3;
                case "nexttrack": return 0xB0;
                case "prevtrack": return 0xB1;
                case "printscreen": case "prtsc": return 0x2C;
                case "f1": return 0x70;
                case "f2": return 0x71;
                case "f3": return 0x72;
                case "f4": return 0x73;
                case "f5": return 0x74;
                case "f6": return 0x75;
                case "f7": return 0x76;
                case "f8": return 0x77;
                case "f9": return 0x78;
                case "f10": return 0x79;
                case "f11": return 0x7A;
                case "f12": return 0x7B;
                default:
                    if (k.Length == 1) {
                        char c = k[0];
                        if (c >= 'a' && c <= 'z') return (ushort)(0x41 + (c - 'a'));
                        if (c >= '0' && c <= '9') return (ushort)(0x30 + (c - '0'));
                        short vk = VkKeyScan(c);
                        if (vk != -1) return (ushort)(vk & 0xFF);
                    }
                    return 0;
            }
        }

        private static bool IsExtendedKey(ushort vk) {
            return vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 ||
                   vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 ||
                   vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C;
        }

        public static void PressHotkey(string[] keys) {
            var vks = new List<ushort>();
            foreach (var k in keys) {
                ushort vk = ResolveVirtualKey(k);
                if (vk != 0) vks.Add(vk);
            }
            if (vks.Count == 0) return;

            var inputs = new List<INPUT>();
            foreach (var vk in vks) {
                var inp = new INPUT { type = INPUT_KEYBOARD };
                inp.u.ki.wVk = vk;
                inp.u.ki.dwFlags = IsExtendedKey(vk) ? KEYEVENTF_EXTENDEDKEY : 0;
                inputs.Add(inp);
            }
            for (int i = vks.Count - 1; i >= 0; i--) {
                ushort vk = vks[i];
                var inp = new INPUT { type = INPUT_KEYBOARD };
                inp.u.ki.wVk = vk;
                inp.u.ki.dwFlags = KEYEVENTF_KEYUP | (IsExtendedKey(vk) ? KEYEVENTF_EXTENDEDKEY : 0);
                inputs.Add(inp);
            }
            SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
        }
    }
}
"@

# Load cached DLL instantly when available; otherwise compile once into %LOCALAPPDATA%\OpenDive\
$loaded = $false
if (Test-Path $dllPath) {
    try {
        [System.Reflection.Assembly]::LoadFrom($dllPath) | Out-Null
        $loaded = $true
    } catch {
        $loaded = $false
    }
}

if (-not $loaded) {
    $refs = @(
        "System.Drawing",
        "System.Windows.Forms",
        "UIAutomationClient",
        "UIAutomationTypes",
        "WindowsBase"
    )
    try {
        Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies $refs -OutputAssembly $dllPath -OutputType Library
        [System.Reflection.Assembly]::LoadFrom($dllPath) | Out-Null
    } catch {
        # Fallback to in-memory compilation if cache directory is locked
        Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies $refs
    }
}

[OpenDive.NativeBridge]::InitDpi()

function Send-Response($obj) {
    $json = $obj | ConvertTo-Json -Depth 8 -Compress
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

Send-Response @{ ready = $true; pid = $PID }

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ([string]::IsNullOrWhiteSpace($line)) { continue }

    $reqId = $null
    try {
        $req = $line | ConvertFrom-Json
        $reqId = $req.id
        $method = $req.method
        $p = $req.params
        $exPid = if ($p -and $p.excludePid) { [int]$p.excludePid } else { 0 }

        switch ($method) {
            "ping" {
                Send-Response @{ id = $reqId; ok = $true; result = @{ pong = $true } }
            }
            "getCursorState" {
                $cs = [OpenDive.NativeBridge]::GetCursorState()
                Send-Response @{ id = $reqId; ok = $true; result = $cs }
            }
            "getActiveWindow" {
                $win = [OpenDive.NativeBridge]::GetActiveWindow($exPid)
                Send-Response @{ id = $reqId; ok = $true; result = $win }
            }
            "capture" {
                $maxW = if ($p.maxImageWidth) { [int]$p.maxImageWidth } else { 1280 }
                $qual = if ($p.jpegQuality) { [int]$p.jpegQuality } else { 72 }
                $som = if ($null -ne $p.burnSetOfMarks) { [bool]$p.burnSetOfMarks } else { $true }
                $maxEl = if ($p.maxUiaElements) { [int]$p.maxUiaElements } else { 75 }
                $snap = [OpenDive.NativeBridge]::CaptureAndInspect($maxW, $qual, $som, $maxEl, $exPid)
                Send-Response @{ id = $reqId; ok = $true; result = $snap }
            }
            "verifyElement" {
                $ok = [OpenDive.NativeBridge]::VerifyElementAtPoint([int]$p.x, [int]$p.y, [string]$p.expectedName)
                Send-Response @{ id = $reqId; ok = $true; result = @{ verified = $ok } }
            }
            "move" {
                $dur = if ($null -ne $p.durationMs) { [int]$p.durationMs } else { 120 }
                $abort = if ($null -ne $p.abortOnHumanMove) { [bool]$p.abortOnHumanMove } else { $true }
                $done = [OpenDive.NativeBridge]::MoveMouseSmooth([int]$p.x, [int]$p.y, $dur, $abort)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $done } }
            }
            "click" {
                $btn = if ($p.button) { [string]$p.button } else { "left" }
                $cnt = if ($p.clicks) { [int]$p.clicks } else { 1 }
                $dur = if ($null -ne $p.durationMs) { [int]$p.durationMs } else { 120 }
                $abort = if ($null -ne $p.abortOnHumanMove) { [bool]$p.abortOnHumanMove } else { $true }
                $done = [OpenDive.NativeBridge]::ClickAt([int]$p.x, [int]$p.y, $btn, $cnt, $dur, $abort)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $done } }
            }
            "drag" {
                $dur = if ($null -ne $p.durationMs) { [int]$p.durationMs } else { 220 }
                $abort = if ($null -ne $p.abortOnHumanMove) { [bool]$p.abortOnHumanMove } else { $true }
                $done = [OpenDive.NativeBridge]::DragBetween([int]$p.x1, [int]$p.y1, [int]$p.x2, [int]$p.y2, $dur, $abort)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $done } }
            }
            "scroll" {
                $x = if ($null -ne $p.x) { [int]$p.x } else { -1 }
                $y = if ($null -ne $p.y) { [int]$p.y } else { -1 }
                $dy = if ($null -ne $p.deltaY) { [int]$p.deltaY } else { 0 }
                $dx = if ($null -ne $p.deltaX) { [int]$p.deltaX } else { 0 }
                [OpenDive.NativeBridge]::ScrollWheel($x, $y, $dy, $dx)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $true } }
            }
            "type" {
                $delay = if ($null -ne $p.charDelayMs) { [int]$p.charDelayMs } else { 6 }
                [OpenDive.NativeBridge]::TypeUnicodeText([string]$p.text, $delay)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $true } }
            }
            "hotkey" {
                [string[]]$keys = @($p.keys)
                [OpenDive.NativeBridge]::PressHotkey($keys)
                Send-Response @{ id = $reqId; ok = $true; result = @{ completed = $true } }
            }
            "launch" {
                $target = [string]$p.target
                $lower = $target.Trim().ToLowerInvariant()
                $aliasMap = @{
                    "settings" = "ms-settings:"
                    "configuracion" = "ms-settings:"
                    "configuración" = "ms-settings:"
                    "explorer" = "explorer.exe"
                    "explorador" = "explorer.exe"
                    "notepad" = "notepad.exe"
                    "bloc de notas" = "notepad.exe"
                    "calc" = "calc.exe"
                    "calculator" = "calc.exe"
                    "calculadora" = "calc.exe"
                    "cmd" = "cmd.exe"
                    "terminal" = "wt.exe"
                    "powershell" = "powershell.exe"
                    "edge" = "msedge.exe"
                    "chrome" = "chrome.exe"
                    "vscode" = "code"
                    "spotify" = "spotify:"
                    "paint" = "mspaint.exe"
                }
                $resolved = if ($aliasMap.ContainsKey($lower)) { $aliasMap[$lower] } else { $target }
                Start-Process -FilePath $resolved
                Send-Response @{ id = $reqId; ok = $true; result = @{ launched = $resolved } }
            }
            "shutdown" {
                Send-Response @{ id = $reqId; ok = $true; result = @{ bye = $true } }
                break
            }
            default {
                Send-Response @{ id = $reqId; ok = $false; error = "Unknown method: $method" }
            }
        }
    } catch {
        Send-Response @{ id = $reqId; ok = $false; error = $_.Exception.Message }
    }
}
