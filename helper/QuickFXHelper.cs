using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace QuickFXHelperWin
{
    internal sealed class HotkeySpec
    {
        public string Id;
        public string Code;
        public uint KeyCode;
        public uint Modifiers;
        public uint WinVk;
        public uint WinModifiers;
        public string Label;
    }

    internal sealed class PollWaiter
    {
        public TcpClient Client;
        public ManualResetEventSlim Signal = new ManualResetEventSlim(false);
        public string TriggerId;
    }

    internal static class Program
    {
        private const int Port = 49271;
        private const string VersionStr = "2.2.0";

        // Win32 message & hotkey constants
        private const uint WM_HOTKEY = 0x0312;
        private const uint WM_APP = 0x8000;
        private const uint WM_RECONCILE = WM_APP + 1;
        private const uint WM_UNREGISTER_ALL = WM_APP + 2;
        private const uint MOD_NOREPEAT = 0x4000;

        // Win32 SendInput constants
        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const ushort VK_CONTROL = 0x11;
        private const ushort VK_MENU = 0x12; // Alt
        private const ushort VK_SHIFT = 0x10;
        private const ushort VK_LWIN = 0x5B;

        // Shared synchronized state
        private static readonly object StateLock = new object();
        private static List<HotkeySpec> _specs = new List<HotkeySpec>();
        private static readonly Dictionary<int, string> _idByNumericId = new Dictionary<int, string>();
        private static bool _isPremiereFrontmost = false;
        private static bool _isPaused = false;
        private static DateTime _lastClientSeen = DateTime.MinValue;
        private static readonly List<KeyValuePair<string, DateTime>> _pendingTriggers = new List<KeyValuePair<string, DateTime>>();
        private static readonly List<PollWaiter> _pollWaiters = new List<PollWaiter>();
        private static uint _hotkeyThreadId = 0;

        // Fallback macOS Carbon keyCode -> Win32 VK map (for cross-OS exported configs)
        private static readonly Dictionary<uint, uint> MacToWinVk = new Dictionary<uint, uint>
        {
            { 0x7a, 0x70 }, { 0x78, 0x71 }, { 0x63, 0x72 }, { 0x76, 0x73 }, { 0x60, 0x74 },
            { 0x61, 0x75 }, { 0x62, 0x76 }, { 0x64, 0x77 }, { 0x65, 0x78 }, { 0x6d, 0x79 },
            { 0x67, 0x7a }, { 0x6f, 0x7b }, { 0x69, 0x7c }, { 0x6b, 0x7d }, { 0x71, 0x7e },
            { 0x6a, 0x7f }, { 0x40, 0x80 }, { 0x4f, 0x81 }, { 0x50, 0x82 }, { 0x5a, 0x83 },
            { 0x31, 0x20 },
            { 0x00, 0x41 }, { 0x0b, 0x42 }, { 0x08, 0x43 }, { 0x02, 0x44 }, { 0x0e, 0x45 },
            { 0x03, 0x46 }, { 0x05, 0x47 }, { 0x04, 0x48 }, { 0x22, 0x49 }, { 0x26, 0x4a },
            { 0x28, 0x4b }, { 0x25, 0x4c }, { 0x2e, 0x4d }, { 0x2d, 0x4e }, { 0x1f, 0x4f },
            { 0x23, 0x50 }, { 0x0c, 0x51 }, { 0x0f, 0x52 }, { 0x01, 0x53 }, { 0x11, 0x54 },
            { 0x20, 0x55 }, { 0x09, 0x56 }, { 0x0d, 0x57 }, { 0x07, 0x58 }, { 0x10, 0x59 },
            { 0x06, 0x5a },
            { 0x12, 0x31 }, { 0x13, 0x32 }, { 0x14, 0x33 }, { 0x15, 0x34 }, { 0x17, 0x35 },
            { 0x16, 0x36 }, { 0x1a, 0x37 }, { 0x1c, 0x38 }, { 0x19, 0x39 }, { 0x1d, 0x30 },
            { 0x1b, 0xbd }, { 0x18, 0xbb }, { 0x21, 0xdb }, { 0x1e, 0xdd }, { 0x2a, 0xdc },
            { 0x29, 0xba }, { 0x27, 0xde }, { 0x2b, 0xbc }, { 0x2f, 0xbe }, { 0x2c, 0xbf },
            { 0x32, 0xc0 }, { 0x30, 0x09 }, { 0x24, 0x0d }, { 0x33, 0x08 }, { 0x75, 0x2e },
            { 0x7b, 0x25 }, { 0x7c, 0x27 }, { 0x7d, 0x28 }, { 0x7e, 0x26 },
            { 0x52, 0x60 }, { 0x53, 0x61 }, { 0x54, 0x62 }, { 0x55, 0x63 }, { 0x56, 0x64 },
            { 0x57, 0x65 }, { 0x58, 0x66 }, { 0x59, 0x67 }, { 0x5b, 0x68 }, { 0x5c, 0x69 }
        };

        // Win32 P/Invoke declarations
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("user32.dll")]
        private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public POINT pt;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [STAThread]
        public static void Main(string[] args)
        {
            bool createdNew;
            using (Mutex singleInstance = new Mutex(true, "Local\\QuickFXHelper_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    return;
                }

                ManualResetEventSlim hotkeyReady = new ManualResetEventSlim(false);
                Thread hotkeyThread = new Thread(delegate () { HotkeyMessageLoop(hotkeyReady); });
                hotkeyThread.IsBackground = true;
                hotkeyThread.SetApartmentState(ApartmentState.STA);
                hotkeyThread.Start();
                hotkeyReady.Wait(3000);

                Thread watcherThread = new Thread(ForegroundWatcherLoop);
                watcherThread.IsBackground = true;
                watcherThread.Start();

                RunHttpServer();
            }
        }

        // MARK: - Win32 Hotkey Thread (RegisterHotKey / WM_HOTKEY)

        private static void HotkeyMessageLoop(ManualResetEventSlim readySignal)
        {
            _hotkeyThreadId = GetCurrentThreadId();
            // Force message queue creation before signaling ready
            PostThreadMessage(_hotkeyThreadId, WM_RECONCILE, IntPtr.Zero, IntPtr.Zero);
            readySignal.Set();

            List<int> activeNumericIds = new List<int>();
            MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                if (msg.message == WM_HOTKEY)
                {
                    int numericId = msg.wParam.ToInt32();
                    string targetId = null;
                    bool shouldFire = false;
                    lock (StateLock)
                    {
                        if (_isPremiereFrontmost && !_isPaused && _idByNumericId.ContainsKey(numericId))
                        {
                            targetId = _idByNumericId[numericId];
                            shouldFire = true;
                        }
                    }
                    if (shouldFire && !string.IsNullOrEmpty(targetId))
                    {
                        DispatchTrigger(targetId);
                    }
                }
                else if (msg.message == WM_UNREGISTER_ALL)
                {
                    UnregisterAllOnHotkeyThread(activeNumericIds);
                }
                else if (msg.message == WM_RECONCILE)
                {
                    UnregisterAllOnHotkeyThread(activeNumericIds);

                    List<HotkeySpec> toRegister = null;
                    lock (StateLock)
                    {
                        _idByNumericId.Clear();
                        if (_isPremiereFrontmost && !_isPaused && _specs.Count > 0)
                        {
                            toRegister = new List<HotkeySpec>(_specs);
                        }
                    }

                    if (toRegister != null)
                    {
                        int nextId = 1;
                        foreach (HotkeySpec spec in toRegister)
                        {
                            uint vk = ResolveWinVk(spec);
                            if (vk == 0) continue;
                            uint mods = ResolveWinMods(spec) | MOD_NOREPEAT;
                            if (RegisterHotKey(IntPtr.Zero, nextId, mods, vk))
                            {
                                activeNumericIds.Add(nextId);
                                lock (StateLock)
                                {
                                    _idByNumericId[nextId] = spec.Id;
                                }
                                nextId++;
                            }
                        }
                    }
                }
            }

            UnregisterAllOnHotkeyThread(activeNumericIds);
        }

        private static void UnregisterAllOnHotkeyThread(List<int> activeNumericIds)
        {
            foreach (int id in activeNumericIds)
            {
                UnregisterHotKey(IntPtr.Zero, id);
            }
            activeNumericIds.Clear();
            lock (StateLock)
            {
                _idByNumericId.Clear();
            }
        }

        private static void RequestReconcile()
        {
            uint tid = _hotkeyThreadId;
            if (tid != 0)
            {
                PostThreadMessage(tid, WM_RECONCILE, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private static void RequestUnregisterAll()
        {
            uint tid = _hotkeyThreadId;
            if (tid != 0)
            {
                PostThreadMessage(tid, WM_UNREGISTER_ALL, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private static uint ResolveWinVk(HotkeySpec spec)
        {
            if (spec == null) return 0;
            if (spec.WinVk > 0) return spec.WinVk;
            uint mapped;
            if (MacToWinVk.TryGetValue(spec.KeyCode, out mapped)) return mapped;
            return 0;
        }

        private static uint ResolveWinMods(HotkeySpec spec)
        {
            if (spec == null) return 0;
            if (spec.WinModifiers > 0 || spec.Modifiers == 0) return spec.WinModifiers;
            // Convert macOS Carbon modifier flags -> Win32 MOD_* flags
            uint m = 0;
            if ((spec.Modifiers & 4096) != 0) m |= 0x0002; // ctrl -> MOD_CONTROL
            if ((spec.Modifiers & 2048) != 0) m |= 0x0001; // opt  -> MOD_ALT
            if ((spec.Modifiers & 512) != 0) m |= 0x0004;  // shift -> MOD_SHIFT
            if ((spec.Modifiers & 256) != 0) m |= 0x0002;  // cmd -> Ctrl on Windows
            return m;
        }

        // MARK: - Foreground Premiere Pro Watcher + Idle Watchdog

        private static bool IsPremiereForegroundNow()
        {
            try
            {
                IntPtr hwnd = GetForegroundWindow();
                if (hwnd == IntPtr.Zero) return false;
                uint pid = 0;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pid == 0) return false;
                using (Process proc = Process.GetProcessById((int)pid))
                {
                    string name = (proc.ProcessName ?? "").ToLowerInvariant();
                    return name.Contains("premiere");
                }
            }
            catch
            {
                return false;
            }
        }

        private static void ForegroundWatcherLoop()
        {
            while (true)
            {
                try
                {
                    bool active = IsPremiereForegroundNow();
                    bool needReconcile = false;
                    bool needIdleRelease = false;

                    lock (StateLock)
                    {
                        if (active != _isPremiereFrontmost)
                        {
                            _isPremiereFrontmost = active;
                            needReconcile = true;
                        }
                        if (_idByNumericId.Count > 0 && _lastClientSeen != DateTime.MinValue &&
                            (DateTime.UtcNow - _lastClientSeen).TotalSeconds > 40.0)
                        {
                            needIdleRelease = true;
                        }
                    }

                    if (needIdleRelease)
                    {
                        RequestUnregisterAll();
                    }
                    else if (needReconcile)
                    {
                        RequestReconcile();
                    }
                }
                catch
                {
                }
                Thread.Sleep(150);
            }
        }

        // MARK: - Trigger Dispatch & Merlin SendInput

        private static void DispatchTrigger(string targetId)
        {
            List<PollWaiter> toWake = null;
            lock (StateLock)
            {
                if (_pollWaiters.Count > 0)
                {
                    toWake = new List<PollWaiter>(_pollWaiters);
                    _pollWaiters.Clear();
                }
                else
                {
                    _pendingTriggers.Add(new KeyValuePair<string, DateTime>(targetId, DateTime.UtcNow));
                    if (_pendingTriggers.Count > 10)
                    {
                        _pendingTriggers.RemoveRange(0, _pendingTriggers.Count - 10);
                    }
                }
            }

            if (toWake != null)
            {
                foreach (PollWaiter w in toWake)
                {
                    w.TriggerId = targetId;
                    try { w.Signal.Set(); } catch { }
                }
            }
        }

        private static bool SendNativeKeystroke(uint winVk, uint winMods)
        {
            if (winVk == 0) return false;

            // Temporarily release QuickFX hotkeys so synthetic keystrokes never loop
            RequestUnregisterAll();
            Thread.Sleep(15);

            List<INPUT> inputs = new List<INPUT>();
            bool useCtrl = (winMods & 0x0002) != 0;
            bool useAlt = (winMods & 0x0001) != 0;
            bool useShift = (winMods & 0x0004) != 0;
            bool useWin = (winMods & 0x0008) != 0;

            if (useCtrl) inputs.Add(MakeKeyInput(VK_CONTROL, false));
            if (useAlt) inputs.Add(MakeKeyInput(VK_MENU, false));
            if (useShift) inputs.Add(MakeKeyInput(VK_SHIFT, false));
            if (useWin) inputs.Add(MakeKeyInput(VK_LWIN, false));

            inputs.Add(MakeKeyInput((ushort)winVk, false));
            inputs.Add(MakeKeyInput((ushort)winVk, true));

            if (useWin) inputs.Add(MakeKeyInput(VK_LWIN, true));
            if (useShift) inputs.Add(MakeKeyInput(VK_SHIFT, true));
            if (useAlt) inputs.Add(MakeKeyInput(VK_MENU, true));
            if (useCtrl) inputs.Add(MakeKeyInput(VK_CONTROL, true));

            INPUT[] arr = inputs.ToArray();
            SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT)));

            ThreadPool.QueueUserWorkItem(delegate (object _)
            {
                Thread.Sleep(70);
                RequestReconcile();
            });

            return true;
        }

        private static INPUT MakeKeyInput(ushort vk, bool keyUp)
        {
            uint flags = keyUp ? KEYEVENTF_KEYUP : 0;
            if (vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2E || vk == VK_LWIN)
            {
                flags |= KEYEVENTF_EXTENDEDKEY;
            }
            INPUT inp = new INPUT();
            inp.type = INPUT_KEYBOARD;
            inp.u.ki = new KEYBDINPUT
            {
                wVk = vk,
                wScan = 0,
                dwFlags = flags,
                time = 0,
                dwExtraInfo = IntPtr.Zero
            };
            return inp;
        }

        // MARK: - Zero-Admin Loopback HTTP/1.1 Server (TcpListener on 127.0.0.1:49271)

        private static void RunHttpServer()
        {
            TcpListener listener = new TcpListener(IPAddress.Loopback, Port);
            listener.Start();

            while (true)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(delegate (object _) { HandleClient(client); });
                }
                catch
                {
                    Thread.Sleep(100);
                }
            }
        }

        private static void HandleClient(TcpClient client)
        {
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;
                NetworkStream stream = client.GetStream();

                string rawHeaders;
                string body;
                if (!ReadHttpRequest(stream, out rawHeaders, out body))
                {
                    client.Close();
                    return;
                }

                string[] headerLines = rawHeaders.Split(new[] { "\r\n" }, StringSplitOptions.None);
                string reqLine = headerLines.Length > 0 ? headerLines[0] : "";
                string[] parts = reqLine.Split(' ');
                string method = parts.Length >= 1 ? parts[0].ToUpperInvariant() : "GET";
                string rawPath = parts.Length >= 2 ? parts[1] : "/";
                int qIdx = rawPath.IndexOf('?');
                string path = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;

                if (method == "OPTIONS")
                {
                    SendHttp(stream, "204 No Content", "");
                    client.Close();
                    return;
                }

                // Stream Deck / Raycast / Shortcuts external trigger: GET or POST /trigger/<id>
                if (path.StartsWith("/trigger/", StringComparison.OrdinalIgnoreCase))
                {
                    string id = Uri.UnescapeDataString(path.Substring("/trigger/".Length));
                    if (!string.IsNullOrEmpty(id))
                    {
                        DispatchTrigger(id);
                        SendHttp(stream, "200 OK", BuildStatusJson(true, "triggered", id, "Triggered " + id));
                        client.Close();
                        return;
                    }
                }

                if (method == "POST" && path == "/trigger")
                {
                    string id = ExtractJsonString(body, "id");
                    if (!string.IsNullOrEmpty(id))
                    {
                        DispatchTrigger(id);
                        SendHttp(stream, "200 OK", BuildStatusJson(true, "triggered", id, "Triggered " + id));
                    }
                    else
                    {
                        SendHttp(stream, "200 OK", BuildStatusJson(false, "error", null, "Missing trigger id"));
                    }
                    client.Close();
                    return;
                }

                if (method == "GET" && path == "/hotkeys")
                {
                    SendHttp(stream, "200 OK", BuildHotkeysListJson());
                    client.Close();
                    return;
                }

                if (method == "POST" && path == "/press")
                {
                    uint winVk = ExtractJsonUInt(body, "winVk");
                    uint winMods = ExtractJsonUInt(body, "winModifiers");
                    if (winVk == 0)
                    {
                        HotkeySpec tmp = new HotkeySpec
                        {
                            KeyCode = ExtractJsonUInt(body, "keyCode"),
                            Modifiers = ExtractJsonUInt(body, "modifiers"),
                            WinVk = 0,
                            WinModifiers = winMods
                        };
                        winVk = ResolveWinVk(tmp);
                        winMods = ResolveWinMods(tmp);
                    }
                    bool ok = SendNativeKeystroke(winVk, winMods);
                    SendHttp(stream, "200 OK", BuildStatusJson(ok, "press", null, ok ? "Sent keystroke to Premiere Pro." : "Invalid keyCode"));
                    client.Close();
                    return;
                }

                // Core UXP plugin heartbeat endpoints
                lock (StateLock)
                {
                    _lastClientSeen = DateTime.UtcNow;
                }

                if (method == "GET" && path == "/status")
                {
                    EnsureRegisteredIfNeeded();
                    SendHttp(stream, "200 OK", BuildStatusJson(true, "status", null, null));
                    client.Close();
                    return;
                }

                if (method == "POST" && path == "/sync")
                {
                    List<HotkeySpec> parsed = ParseHotkeysArray(body);
                    lock (StateLock)
                    {
                        _specs = parsed;
                    }
                    RequestReconcile();
                    SendHttp(stream, "200 OK", BuildStatusJson(true, "status", null, null));
                    client.Close();
                    return;
                }

                if (method == "POST" && path == "/pause")
                {
                    bool paused = ExtractJsonBool(body, "paused");
                    lock (StateLock)
                    {
                        _isPaused = paused;
                    }
                    RequestReconcile();
                    SendHttp(stream, "200 OK", BuildStatusJson(true, "status", null, null));
                    client.Close();
                    return;
                }

                if (method == "GET" && path == "/poll")
                {
                    EnsureRegisteredIfNeeded();

                    string immediateId = null;
                    PollWaiter waiter = null;

                    lock (StateLock)
                    {
                        DateTime cutoff = DateTime.UtcNow.AddSeconds(-2.5);
                        _pendingTriggers.RemoveAll(delegate (KeyValuePair<string, DateTime> kv) { return kv.Value < cutoff; });
                        if (_pendingTriggers.Count > 0)
                        {
                            immediateId = _pendingTriggers[0].Key;
                            _pendingTriggers.RemoveAt(0);
                        }
                        else
                        {
                            waiter = new PollWaiter { Client = client };
                            _pollWaiters.Add(waiter);
                        }
                    }

                    if (immediateId != null)
                    {
                        SendHttp(stream, "200 OK", BuildStatusJson(true, "trigger", immediateId, null));
                        client.Close();
                        return;
                    }

                    bool signaled = waiter.Signal.Wait(18000);
                    lock (StateLock)
                    {
                        _pollWaiters.Remove(waiter);
                    }

                    if (signaled && !string.IsNullOrEmpty(waiter.TriggerId))
                    {
                        SendHttp(stream, "200 OK", BuildStatusJson(true, "trigger", waiter.TriggerId, null));
                    }
                    else
                    {
                        SendHttp(stream, "200 OK", BuildStatusJson(true, "noop", null, null));
                    }
                    client.Close();
                    return;
                }

                SendHttp(stream, "404 Not Found", "{\"ok\":false}");
                client.Close();
            }
            catch
            {
                try { client.Close(); } catch { }
            }
        }

        private static void EnsureRegisteredIfNeeded()
        {
            bool need = false;
            lock (StateLock)
            {
                if (_idByNumericId.Count == 0 && _specs.Count > 0 && _isPremiereFrontmost && !_isPaused)
                {
                    need = true;
                }
            }
            if (need) RequestReconcile();
        }

        private static bool ReadHttpRequest(NetworkStream stream, out string headers, out string body)
        {
            headers = "";
            body = "";
            MemoryStream ms = new MemoryStream();
            byte[] buf = new byte[4096];
            int headerEnd = -1;
            int contentLength = 0;

            while (true)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) break;
                ms.Write(buf, 0, read);

                byte[] all = ms.ToArray();
                if (headerEnd < 0)
                {
                    headerEnd = FindHeaderEnd(all);
                    if (headerEnd >= 0)
                    {
                        headers = Encoding.UTF8.GetString(all, 0, headerEnd);
                        Match m = Regex.Match(headers, @"Content-Length:\s*(\d+)", RegexOptions.IgnoreCase);
                        if (m.Success) int.TryParse(m.Groups[1].Value, out contentLength);
                    }
                }

                if (headerEnd >= 0)
                {
                    int bodyBytes = all.Length - (headerEnd + 4);
                    if (bodyBytes >= contentLength)
                    {
                        if (contentLength > 0)
                        {
                            body = Encoding.UTF8.GetString(all, headerEnd + 4, Math.Min(contentLength, bodyBytes));
                        }
                        return true;
                    }
                }

                if (all.Length > 262144) return false;
            }

            return headerEnd >= 0;
        }

        private static int FindHeaderEnd(byte[] data)
        {
            for (int i = 0; i <= data.Length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }

        private static void SendHttp(NetworkStream stream, string status, string jsonBody)
        {
            byte[] bodyBytes = Encoding.UTF8.GetBytes(jsonBody ?? "");
            string header =
                "HTTP/1.1 " + status + "\r\n" +
                "Content-Type: application/json\r\n" +
                "Content-Length: " + bodyBytes.Length + "\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headerBytes = Encoding.ASCII.GetBytes(header);
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (bodyBytes.Length > 0)
            {
                stream.Write(bodyBytes, 0, bodyBytes.Length);
            }
            stream.Flush();
        }

        // MARK: - Lightweight Zero-Dependency JSON Serialization & Parsing (C# 5 / .NET 4.x safe)

        private static string EscapeJson(string s)
        {
            if (s == null) return "";
            StringBuilder sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32) sb.AppendFormat("\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        private static string BuildStatusJson(bool ok, string type, string id, string message)
        {
            bool active;
            int count;
            lock (StateLock)
            {
                active = _isPremiereFrontmost && !_isPaused;
                count = _specs.Count;
            }
            StringBuilder sb = new StringBuilder();
            sb.Append("{");
            sb.Append("\"ok\":").Append(ok ? "true" : "false");
            sb.Append(",\"type\":\"").Append(EscapeJson(type)).Append("\"");
            if (id != null) sb.Append(",\"id\":\"").Append(EscapeJson(id)).Append("\"");
            sb.Append(",\"active\":").Append(active ? "true" : "false");
            sb.Append(",\"count\":").Append(count);
            sb.Append(",\"accessibility\":true");
            sb.Append(",\"platform\":\"windows\"");
            if (message != null) sb.Append(",\"message\":\"").Append(EscapeJson(message)).Append("\"");
            sb.Append(",\"version\":\"").Append(VersionStr).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        private static string BuildHotkeysListJson()
        {
            bool active;
            List<HotkeySpec> copy;
            lock (StateLock)
            {
                active = _isPremiereFrontmost && !_isPaused;
                copy = new List<HotkeySpec>(_specs);
            }
            StringBuilder sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"version\":\"").Append(VersionStr)
              .Append("\",\"platform\":\"windows\",\"active\":").Append(active ? "true" : "false")
              .Append(",\"accessibility\":true,\"hotkeys\":[");
            for (int i = 0; i < copy.Count; i++)
            {
                if (i > 0) sb.Append(",");
                HotkeySpec s = copy[i];
                string enc = Uri.EscapeDataString(s.Id ?? "");
                sb.Append("{\"id\":\"").Append(EscapeJson(s.Id))
                  .Append("\",\"label\":\"").Append(EscapeJson(s.Label ?? s.Id))
                  .Append("\",\"triggerUrl\":\"http://127.0.0.1:").Append(Port).Append("/trigger/").Append(enc).Append("\"}");
            }
            sb.Append("]}");
            return sb.ToString();
        }

        private static string ExtractJsonString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
            if (!m.Success) return "";
            return Regex.Unescape(m.Groups[1].Value);
        }

        private static uint ExtractJsonUInt(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return 0;
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(\\d+)");
            uint val = 0;
            if (m.Success) uint.TryParse(m.Groups[1].Value, out val);
            return val;
        }

        private static bool ExtractJsonBool(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return false;
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)", RegexOptions.IgnoreCase);
            return m.Success && m.Groups[1].Value.Equals("true", StringComparison.OrdinalIgnoreCase);
        }

        private static List<HotkeySpec> ParseHotkeysArray(string json)
        {
            List<HotkeySpec> result = new List<HotkeySpec>();
            if (string.IsNullOrEmpty(json)) return result;

            Match arrMatch = Regex.Match(json, "\"hotkeys\"\\s*:\\s*\\[(.*)\\]", RegexOptions.Singleline);
            if (!arrMatch.Success) return result;

            string inner = arrMatch.Groups[1].Value;
            MatchCollection objMatches = Regex.Matches(inner, "\\{[^{}]*\\}");
            foreach (Match om in objMatches)
            {
                string obj = om.Value;
                string id = ExtractJsonString(obj, "id");
                if (string.IsNullOrEmpty(id)) continue;

                HotkeySpec spec = new HotkeySpec
                {
                    Id = id,
                    Code = ExtractJsonString(obj, "code"),
                    KeyCode = ExtractJsonUInt(obj, "keyCode"),
                    Modifiers = ExtractJsonUInt(obj, "modifiers"),
                    WinVk = ExtractJsonUInt(obj, "winVk"),
                    WinModifiers = ExtractJsonUInt(obj, "winModifiers"),
                    Label = ExtractJsonString(obj, "label")
                };
                result.Add(spec);
            }
            return result;
        }
    }
}
