using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;

namespace QuickFXInstallerWin
{
    internal static class Program
    {
        private const string AppVersion = "2.2.0";

        // Win32 window & control constants
        private const uint WS_OVERLAPPED = 0x00000000;
        private const uint WS_CAPTION = 0x00C00000;
        private const uint WS_SYSMENU = 0x00080000;
        private const uint WS_MINIMIZEBOX = 0x00020000;
        private const uint WS_VISIBLE = 0x10000000;
        private const uint WS_CHILD = 0x40000000;
        private const uint WS_TABSTOP = 0x00010000;
        private const uint WS_VSCROLL = 0x00200000;
        private const uint WS_BORDER = 0x00800000;
        private const uint WS_EX_CLIENTEDGE = 0x00000200;

        private const uint BS_PUSHBUTTON = 0x00000000;
        private const uint BS_DEFPUSHBUTTON = 0x00000001;
        private const uint ES_MULTILINE = 0x0004;
        private const uint ES_AUTOVSCROLL = 0x0040;
        private const uint ES_READONLY = 0x0800;

        private const uint WM_CREATE = 0x0001;
        private const uint WM_DESTROY = 0x0002;
        private const uint WM_COMMAND = 0x0111;
        private const uint WM_SETFONT = 0x0030;
        private const uint WM_APP = 0x8000;
        private const uint WM_UPDATE_UI = WM_APP + 10;

        private const int ID_BTN_INSTALL = 101;
        private const int ID_BTN_UNINSTALL = 102;
        private const int ID_BTN_CLOSE = 103;
        private const int ID_EDIT_LOG = 104;
        private const int ID_LBL_STATUS = 105;

        private const int COLOR_WINDOW = 5;
        private const int COLOR_BTNFACE = 15;
        private const int SM_CXSCREEN = 0;
        private const int SM_CYSCREEN = 1;
        private const int SW_SHOW = 5;
        private const uint IDC_ARROW = 32512;
        private const uint IDI_APPLICATION = 32512;

        private delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        private static WndProcDelegate _wndProcKeepAlive;

        private static IntPtr _hWndMain;
        private static IntPtr _hStatus;
        private static IntPtr _hLog;
        private static IntPtr _hBtnInstall;
        private static IntPtr _hBtnUninstall;
        private static IntPtr _hFontTitle;
        private static IntPtr _hFontBody;
        private static IntPtr _hFontMono;

        private static readonly object UiLock = new object();
        private static string _uiStatus = "Ready to install QuickFX plugin and background hotkey helper.";
        private static string _uiLog =
            "What this installer does:\r\n" +
            "  1. Installs QuickFXHelper.exe into %LOCALAPPDATA%\\QuickFX\r\n" +
            "  2. Enables automatic Windows login startup (no Admin needed)\r\n" +
            "  3. Installs QuickFX v" + AppVersion + " into Adobe Premiere Pro\r\n\r\n" +
            "Click \"Install QuickFX\" to begin.";
        private static bool _uiBusy = false;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct WNDCLASSEX
        {
            public uint cbSize;
            public uint style;
            public IntPtr lpfnWndProc;
            public int cbClsExtra;
            public int cbWndExtra;
            public IntPtr hInstance;
            public IntPtr hIcon;
            public IntPtr hCursor;
            public IntPtr hbrBackground;
            public string lpszMenuName;
            public string lpszClassName;
            public IntPtr hIconSm;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int x; public int y; }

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
        private struct INITCOMMONCONTROLSEX
        {
            public int dwSize;
            public int dwICC;
        }

        [DllImport("comctl32.dll")]
        private static extern bool InitCommonControlsEx(ref INITCOMMONCONTROLSEX lpInitCtrls);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr GetModuleHandleW(string lpModuleName);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern ushort RegisterClassExW(ref WNDCLASSEX lpwcx);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateWindowExW(
            uint dwExStyle, string lpClassName, string lpWindowName, uint dwStyle,
            int x, int y, int nWidth, int nHeight,
            IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);

        [DllImport("user32.dll")]
        private static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool UpdateWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        private static extern bool TranslateMessage(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern IntPtr DispatchMessageW(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern void PostQuitMessage(int nExitCode);

        [DllImport("user32.dll")]
        private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool SetWindowTextW(IntPtr hWnd, string lpString);

        [DllImport("user32.dll")]
        private static extern bool EnableWindow(IntPtr hWnd, bool bEnable);

        [DllImport("user32.dll")]
        private static extern bool DestroyWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        private static extern IntPtr LoadCursorW(IntPtr hInstance, IntPtr lpCursorName);

        [DllImport("user32.dll")]
        private static extern IntPtr LoadIconW(IntPtr hInstance, IntPtr lpIconName);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateFontW(
            int cHeight, int cWidth, int cEscapement, int cOrientation, int cWeight,
            uint bItalic, uint bUnderline, uint bStrikeOut, uint iCharSet,
            uint iOutPrecision, uint iClipPrecision, uint iQuality, uint iPitchAndFamily, string pszFaceName);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr ho);

        [STAThread]
        public static void Main(string[] args)
        {
            var icc = new INITCOMMONCONTROLSEX { dwSize = Marshal.SizeOf<INITCOMMONCONTROLSEX>(), dwICC = 0x0000FFFF };
            InitCommonControlsEx(ref icc);

            IntPtr hInstance = GetModuleHandleW(null);
            _wndProcKeepAlive = WndProc;

            IntPtr appIcon = LoadIconW(hInstance, new IntPtr(32512));
            if (appIcon == IntPtr.Zero) appIcon = LoadIconW(IntPtr.Zero, new IntPtr(IDI_APPLICATION));

            var wc = new WNDCLASSEX
            {
                cbSize = (uint)Marshal.SizeOf<WNDCLASSEX>(),
                lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcKeepAlive),
                hInstance = hInstance,
                hIcon = appIcon,
                hIconSm = appIcon,
                hCursor = LoadCursorW(IntPtr.Zero, new IntPtr(IDC_ARROW)),
                hbrBackground = new IntPtr(COLOR_BTNFACE + 1),
                lpszClassName = "QuickFXInstallerWindowClass"
            };
            RegisterClassExW(ref wc);

            int winW = 540;
            int winH = 420;
            int posX = Math.Max(40, (GetSystemMetrics(SM_CXSCREEN) - winW) / 2);
            int posY = Math.Max(40, (GetSystemMetrics(SM_CYSCREEN) - winH) / 2);

            _hWndMain = CreateWindowExW(
                0,
                wc.lpszClassName,
                "QuickFX v" + AppVersion + " Installer — Adobe Premiere Pro",
                WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_VISIBLE,
                posX, posY, winW, winH,
                IntPtr.Zero, IntPtr.Zero, hInstance, IntPtr.Zero
            );

            ShowWindow(_hWndMain, SW_SHOW);
            UpdateWindow(_hWndMain);

            MSG msg;
            while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessageW(ref msg);
            }
        }

        private static IntPtr WndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
        {
            if (msg == WM_CREATE)
            {
                IntPtr hInst = GetModuleHandleW(null);
                _hFontTitle = CreateFontW(-24, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI");
                _hFontBody = CreateFontW(-14, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI");
                _hFontMono = CreateFontW(-13, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Consolas");

                IntPtr hTitle = CreateWindowExW(0, "STATIC", "QuickFX v" + AppVersion,
                    WS_CHILD | WS_VISIBLE, 22, 18, 480, 30, hWnd, IntPtr.Zero, hInst, IntPtr.Zero);
                SendMessageW(hTitle, WM_SETFONT, _hFontTitle, new IntPtr(1));

                IntPtr hSub = CreateWindowExW(0, "STATIC",
                    "Command Palette, Shortcuts & Action Chains for Adobe Premiere Pro",
                    WS_CHILD | WS_VISIBLE, 22, 50, 480, 20, hWnd, IntPtr.Zero, hInst, IntPtr.Zero);
                SendMessageW(hSub, WM_SETFONT, _hFontBody, new IntPtr(1));

                _hStatus = CreateWindowExW(0, "STATIC", _uiStatus,
                    WS_CHILD | WS_VISIBLE, 22, 82, 480, 22, hWnd, new IntPtr(ID_LBL_STATUS), hInst, IntPtr.Zero);
                SendMessageW(_hStatus, WM_SETFONT, _hFontBody, new IntPtr(1));

                _hLog = CreateWindowExW(WS_EX_CLIENTEDGE, "EDIT", _uiLog,
                    WS_CHILD | WS_VISIBLE | WS_VSCROLL | ES_MULTILINE | ES_AUTOVSCROLL | ES_READONLY,
                    22, 110, 480, 204, hWnd, new IntPtr(ID_EDIT_LOG), hInst, IntPtr.Zero);
                SendMessageW(_hLog, WM_SETFONT, _hFontMono, new IntPtr(1));

                _hBtnUninstall = CreateWindowExW(0, "BUTTON", "Uninstall",
                    WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
                    22, 330, 102, 34, hWnd, new IntPtr(ID_BTN_UNINSTALL), hInst, IntPtr.Zero);
                SendMessageW(_hBtnUninstall, WM_SETFONT, _hFontBody, new IntPtr(1));

                IntPtr hBtnClose = CreateWindowExW(0, "BUTTON", "Close",
                    WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
                    268, 330, 86, 34, hWnd, new IntPtr(ID_BTN_CLOSE), hInst, IntPtr.Zero);
                SendMessageW(hBtnClose, WM_SETFONT, _hFontBody, new IntPtr(1));

                _hBtnInstall = CreateWindowExW(0, "BUTTON", "Install QuickFX",
                    WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
                    364, 330, 138, 34, hWnd, new IntPtr(ID_BTN_INSTALL), hInst, IntPtr.Zero);
                SendMessageW(_hBtnInstall, WM_SETFONT, _hFontBody, new IntPtr(1));

                return IntPtr.Zero;
            }

            if (msg == WM_UPDATE_UI)
            {
                string st, lg;
                bool busy;
                lock (UiLock)
                {
                    st = _uiStatus;
                    lg = _uiLog;
                    busy = _uiBusy;
                }
                SetWindowTextW(_hStatus, st);
                SetWindowTextW(_hLog, lg);
                EnableWindow(_hBtnInstall, !busy);
                EnableWindow(_hBtnUninstall, !busy);
                return IntPtr.Zero;
            }

            if (msg == WM_COMMAND)
            {
                int cmdId = wParam.ToInt32() & 0xFFFF;
                if (cmdId == ID_BTN_INSTALL)
                {
                    StartInstall();
                    return IntPtr.Zero;
                }
                if (cmdId == ID_BTN_UNINSTALL)
                {
                    StartUninstall();
                    return IntPtr.Zero;
                }
                if (cmdId == ID_BTN_CLOSE)
                {
                    DestroyWindow(hWnd);
                    return IntPtr.Zero;
                }
            }

            if (msg == WM_DESTROY)
            {
                if (_hFontTitle != IntPtr.Zero) DeleteObject(_hFontTitle);
                if (_hFontBody != IntPtr.Zero) DeleteObject(_hFontBody);
                if (_hFontMono != IntPtr.Zero) DeleteObject(_hFontMono);
                PostQuitMessage(0);
                return IntPtr.Zero;
            }

            return DefWindowProcW(hWnd, msg, wParam, lParam);
        }

        private static void NotifyUi()
        {
            if (_hWndMain != IntPtr.Zero)
            {
                PostMessageW(_hWndMain, WM_UPDATE_UI, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private static void SetState(string status, string replaceLog, bool busy)
        {
            lock (UiLock)
            {
                if (status != null) _uiStatus = status;
                if (replaceLog != null) _uiLog = replaceLog;
                _uiBusy = busy;
            }
            NotifyUi();
        }

        private static void AppendLog(string line)
        {
            lock (UiLock)
            {
                _uiLog = string.IsNullOrEmpty(_uiLog) ? line : _uiLog + "\r\n" + line;
            }
            NotifyUi();
        }

        private static void ExtractResource(string resourceName, string destPath)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream(resourceName))
            {
                if (s == null) throw new Exception("Embedded resource missing: " + resourceName);
                using (FileStream fs = File.Create(destPath))
                {
                    s.CopyTo(fs);
                }
            }
        }

        private static int RunHidden(string fileName, string arguments, out string output)
        {
            output = "";
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = arguments,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    string o1 = p.StandardOutput.ReadToEnd();
                    string o2 = p.StandardError.ReadToEnd();
                    p.WaitForExit();
                    output = (o1 + "\n" + o2).Trim();
                    return p.ExitCode;
                }
            }
            catch (Exception ex)
            {
                output = ex.Message;
                return -1;
            }
        }

        private static string FindUpiaExe()
        {
            string[] candidates = new[]
            {
                @"C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe",
                @"C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
            };
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        private static string FindCscExe()
        {
            string winDir = Environment.GetEnvironmentVariable("WINDIR") ?? @"C:\Windows";
            string[] candidates = new[]
            {
                Path.Combine(winDir, @"Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
                Path.Combine(winDir, @"Microsoft.NET\Framework\v4.0.30319\csc.exe")
            };
            foreach (string c in candidates)
            {
                if (File.Exists(c)) return c;
            }
            return null;
        }

        private static void StartInstall()
        {
            SetState("Installing QuickFX v" + AppVersion + "...", "", true);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    string installDir = Path.Combine(localApp, "QuickFX");
                    Directory.CreateDirectory(installDir);

                    string helperCs = Path.Combine(installDir, "QuickFXHelper.cs");
                    string helperExe = Path.Combine(installDir, "QuickFXHelper.exe");
                    string ccxPath = Path.Combine(installDir, "QuickFX.ccx");

                    AppendLog("[1/4] Extracting QuickFX v" + AppVersion + " files...");
                    string tmpOut;
                    RunHidden("taskkill.exe", "/F /IM QuickFXHelper.exe", out tmpOut);
                    Thread.Sleep(250);

                    ExtractResource("QuickFXHelper.cs", helperCs);
                    ExtractResource("QuickFX.ccx", ccxPath);
                    AppendLog("      OK: Extracted to " + installDir);

                    AppendLog("[2/4] Building native QuickFXHelper.exe...");
                    string csc = FindCscExe();
                    if (string.IsNullOrEmpty(csc))
                    {
                        throw new Exception("Windows built-in .NET Framework 4 compiler (csc.exe) was not found.");
                    }
                    string cscOut;
                    int cscCode = RunHidden(csc, "/nologo /target:winexe /optimize+ /out:\"" + helperExe + "\" \"" + helperCs + "\"", out cscOut);
                    if (cscCode != 0 || !File.Exists(helperExe))
                    {
                        throw new Exception("Failed to compile QuickFXHelper.exe: " + cscOut);
                    }
                    AppendLog("      OK: Built " + helperExe);

                    AppendLog("[3/4] Enabling Windows login auto-start & starting helper...");
                    string regOut;
                    RunHidden("reg.exe", "add \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /v \"QuickFXHelper\" /t REG_SZ /d \"\\\"" + helperExe + "\\\"\" /f", out regOut);
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = helperExe,
                        UseShellExecute = false,
                        CreateNoWindow = true
                    });
                    AppendLog("      OK: QuickFXHelper is live on http://127.0.0.1:49271");

                    AppendLog("[4/4] Installing QuickFX plugin into Adobe Premiere Pro...");
                    string upia = FindUpiaExe();
                    if (!string.IsNullOrEmpty(upia))
                    {
                        string rmOut, instOut;
                        RunHidden(upia, "--remove \"QuickFX\"", out rmOut);
                        int instCode = RunHidden(upia, "--install \"" + ccxPath + "\"", out instOut);
                        if (instCode == 0)
                        {
                            AppendLog("      OK: QuickFX v" + AppVersion + " installed into Premiere Pro!");
                        }
                        else
                        {
                            AppendLog("      Note: Opening QuickFX.ccx via Creative Cloud Desktop...");
                            Process.Start(new ProcessStartInfo { FileName = ccxPath, UseShellExecute = true });
                        }
                    }
                    else
                    {
                        AppendLog("      Note: Opening QuickFX.ccx via Creative Cloud Desktop...");
                        Process.Start(new ProcessStartInfo { FileName = ccxPath, UseShellExecute = true });
                    }

                    AppendLog("");
                    AppendLog("DONE! Restart Adobe Premiere Pro and open:");
                    AppendLog("Window > UXP Plugins > QuickFX");
                    SetState("Installed! Restart Adobe Premiere Pro to use QuickFX.", null, false);
                }
                catch (Exception ex)
                {
                    AppendLog("[ERROR] " + ex.Message);
                    SetState("Installation failed. See details below.", null, false);
                }
            });
        }

        private static void StartUninstall()
        {
            SetState("Uninstalling QuickFX...", "", true);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    string tmpOut;
                    AppendLog("Stopping QuickFXHelper.exe...");
                    RunHidden("taskkill.exe", "/F /IM QuickFXHelper.exe", out tmpOut);
                    Thread.Sleep(250);

                    AppendLog("Removing Windows auto-start entry...");
                    RunHidden("reg.exe", "delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\" /v \"QuickFXHelper\" /f", out tmpOut);

                    string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                    string installDir = Path.Combine(localApp, "QuickFX");
                    if (Directory.Exists(installDir))
                    {
                        Directory.Delete(installDir, true);
                        AppendLog("Removed " + installDir);
                    }

                    string upia = FindUpiaExe();
                    if (!string.IsNullOrEmpty(upia))
                    {
                        RunHidden(upia, "--remove \"QuickFX\"", out tmpOut);
                        AppendLog("Removed QuickFX plugin from Adobe Premiere Pro.");
                    }

                    AppendLog("\r\nQuickFX has been uninstalled.");
                    SetState("QuickFX uninstalled.", null, false);
                }
                catch (Exception ex)
                {
                    AppendLog("[ERROR] " + ex.Message);
                    SetState("Uninstall finished with warnings.", null, false);
                }
            });
        }
    }
}
