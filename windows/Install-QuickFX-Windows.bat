@echo off
setlocal EnableDelayedExpansion
title QuickFX Installer for Windows (Adobe Premiere Pro)

echo ============================================================
echo   QuickFX for Adobe Premiere Pro - Windows Installer
echo ============================================================
echo.

set "SCRIPT_DIR=%~dp0"
set "CS_SRC=%SCRIPT_DIR%helper\QuickFXHelper.cs"
set "CCX_FILE=%SCRIPT_DIR%QuickFX.ccx"
set "INSTALL_DIR=%LOCALAPPDATA%\QuickFX"
set "HELPER_EXE=%INSTALL_DIR%\QuickFXHelper.exe"

if not exist "%CS_SRC%" (
    echo [ERROR] helper\QuickFXHelper.cs not found next to this installer.
    pause
    exit /b 1
)

if not exist "%CCX_FILE%" (
    echo [ERROR] QuickFX.ccx not found next to this installer.
    pause
    exit /b 1
)

echo [1/4] Locating built-in Windows C# compiler...
set "CSC_EXE="
if exist "%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" (
    set "CSC_EXE=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
) else if exist "%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe" (
    set "CSC_EXE=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)

if "%CSC_EXE%"=="" (
    echo [ERROR] Windows .NET Framework 4 compiler ^(csc.exe^) not found.
    pause
    exit /b 1
)

echo [2/4] Compiling native QuickFXHelper.exe...
taskkill /F /IM QuickFXHelper.exe >nul 2>&1
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"

"%CSC_EXE%" /nologo /target:winexe /optimize+ /out:"%HELPER_EXE%" "%CS_SRC%"
if errorlevel 1 (
    echo [ERROR] Failed to compile QuickFXHelper.exe.
    pause
    exit /b 1
)

echo [3/4] Enabling QuickFXHelper auto-start and launching in background...
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "QuickFXHelper" /t REG_SZ /d "\"%HELPER_EXE%\"" /f >nul
start "" "%HELPER_EXE%"
echo       QuickFXHelper is now running on http://127.0.0.1:49271

echo [4/4] Installing QuickFX.ccx into Adobe Premiere Pro...
set "UPIA_EXE="
if exist "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" (
    set "UPIA_EXE=C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
) else if exist "C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" (
    set "UPIA_EXE=C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
)

if not "%UPIA_EXE%"=="" (
    "%UPIA_EXE%" --remove "QuickFX" >nul 2>&1
    "%UPIA_EXE%" --install "%CCX_FILE%"
    if errorlevel 1 (
        echo [WARN] Automatic UPIA install returned an error. Opening QuickFX.ccx in Creative Cloud...
        start "" "%CCX_FILE%"
    )
) else (
    echo       Adobe UPIA CLI not found. Opening QuickFX.ccx via Creative Cloud Desktop...
    start "" "%CCX_FILE%"
)

echo.
echo ============================================================
echo   DONE! Restart Adobe Premiere Pro and open:
echo   Window ^> UXP Plugins ^> QuickFX
echo ============================================================
echo.
pause
