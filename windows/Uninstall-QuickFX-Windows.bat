@echo off
setlocal
title QuickFX Uninstaller for Windows

echo Stopping QuickFXHelper...
taskkill /F /IM QuickFXHelper.exe >nul 2>&1

echo Removing Windows login auto-start...
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "QuickFXHelper" /f >nul 2>&1

if exist "%LOCALAPPDATA%\QuickFX" (
    echo Removing %LOCALAPPDATA%\QuickFX...
    rmdir /S /Q "%LOCALAPPDATA%\QuickFX"
)

set "UPIA_EXE="
if exist "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" (
    set "UPIA_EXE=C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
) else if exist "C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" (
    set "UPIA_EXE=C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
)

if not "%UPIA_EXE%"=="" (
    echo Removing QuickFX plugin from Adobe Premiere Pro...
    "%UPIA_EXE%" --remove "QuickFX"
)

echo.
echo QuickFX has been uninstalled.
pause
