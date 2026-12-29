# QuickFX — Command Palette, Shortcuts & Action Chains for Adobe Premiere Pro (UXP)

A fast, cross-platform (**macOS & Windows**) native UXP plugin for **Adobe Premiere Pro 25.6+ / 2026** that brings a Spotlight-style Command Palette, direct timeline keyboard shortcuts, multi-step Action Chains, automatic `.prfpset` preset discovery, and 40+ editing commands directly into Premiere Pro.

## Download

<p>
  <a href="https://github.com/AnatoliiKosar/quickfx-premiere/releases/latest/download/QuickFX-Installer-macOS.dmg">
    <img src="https://img.shields.io/badge/Download_for_macOS-.DMG_(M1--M4_%26_Intel)-6366F1?style=for-the-badge&logo=apple&logoColor=white" alt="Download for macOS" height="38" />
  </a>
  &nbsp;
  <a href="https://github.com/AnatoliiKosar/quickfx-premiere/releases/latest/download/QuickFX-Installer-Windows.exe">
    <img src="https://img.shields.io/badge/Download_for_Windows-.EXE_(64--bit)-2563EB?style=for-the-badge&logo=windows11&logoColor=white" alt="Download for Windows" height="38" />
  </a>
</p>

All versions & release notes: [GitHub Releases](https://github.com/AnatoliiKosar/quickfx-premiere/releases/latest)

---

## Installation

### macOS (Apple Silicon M1–M4 & Intel)
1. Download [**QuickFX-Installer-macOS.dmg**](https://github.com/AnatoliiKosar/quickfx-premiere/releases/latest/download/QuickFX-Installer-macOS.dmg) to your `Downloads` folder.
2. Open **Terminal** and run:
   ```bash
   xattr -cr ~/Downloads/QuickFX-Installer-macOS.dmg && open ~/Downloads/QuickFX-Installer-macOS.dmg && sleep 2 && open "/Volumes/QuickFX 2.2.0/QuickFX Installer.app"
   ```
3. Click **Install QuickFX**, then fully restart Premiere Pro (`⌘Q`) and open **Window → UXP Plugins → QuickFX**.

### Windows (Windows 10 / 11, 64-bit)
1. Download and double-click [**QuickFX-Installer-Windows.exe**](https://github.com/AnatoliiKosar/quickfx-premiere/releases/latest/download/QuickFX-Installer-Windows.exe) *(if SmartScreen appears, click **More info → Run anyway**)*.
2. Click **Install QuickFX** (no administrator privileges required).
3. Restart Premiere Pro and open **Window → UXP Plugins → QuickFX**.

---

## Features

- **Spotlight Command Palette** — Fuzzy-search and apply any Video Effect, Audio Effect, Video Transition, Saved Preset, Built-in Command, or Action Chain (`gb` → *Gaussian Blur*, `fill` → *Fill Frame*, `dup` → *Duplicate Sequence*).
- **Direct Timeline Shortcuts (macOS & Windows)** — Record any shortcut (`F1–F20`, `⌥G`, `Ctrl+Alt+G`, etc.) and trigger effects, presets, commands, or chains straight from the Timeline. The native background helper (`QuickFXHelper`) activates shortcuts **only while Premiere Pro is focused** and releases them immediately in other apps.
- **Automatic Premiere Pro Preset Discovery** — Automatically loads your saved `.prfpset` presets from your Premiere Pro profile (`Documents` / `OneDrive/Documents`) plus built-in Factory Presets, or capture any clip's effect stack & keyframes in 1 click.
- **Action Chains (Multi-step Macros)** — Stack effects, presets, transitions, clip utilities (`Set Scale`, `Set Opacity`, `Remove Video/Audio FX`, `Add Marker`, `Delay`), built-in commands, and native Premiere keystrokes into a single shortcut.
- **40+ Built-in Editing Commands** — `Fill Frame`, `Fit Frame`, `Reset Motion`, `Center Clip`, `Punch-In Scale (+10/+15/+20%)`, `Smart Anchor Point` (without shifting clip position), `Remove Video Transitions`, `Selective Copy/Paste Clip Effects`, `Audio Volume (±3 / -6 / 0 / Mute dB)`, `Select Under / Right / Left of Playhead`, `Set In/Out Around Selection`, `Duplicate Sequence`, `Nudge ±5 Frames`, and `Label Colors`.
- **Shortcut Profiles (Workspaces)** — Maintain separate shortcut layouts (e.g. *Default*, *Color Grading*, *Reels*) and switch instantly.
- **Stream Deck / Raycast / Shortcuts HTTP API** — Trigger any shortcut, chain, or command externally via `http://127.0.0.1:49271/trigger/<id>` or list all active triggers at `GET http://127.0.0.1:49271/hotkeys`.
- **Native Premiere Pro Keystrokes (Merlin)** — Send native Premiere shortcuts inside chains or from the palette (macOS `CGEvent` / Windows `SendInput`).

---

## Building From Source

Requires **Node.js 18+**. On macOS: Xcode Command Line Tools (`swiftc`). On Windows: built-in `.NET Framework 4` (`csc.exe`). To cross-build the single-file Windows GUI installer from macOS: `.NET 10 SDK`.

```bash
# Run unit tests
npm test

# Package universal UXP plugin -> dist/QuickFX.ccx
npm run package

# Install plugin into local Premiere Pro (macOS & Windows)
npm run install-plugin

# Build & auto-start native background hotkey helper (macOS & Windows)
npm run helper:build
npm run helper:autostart

# Build shareable GUI installers (dist/QuickFX-Installer-macOS.dmg & dist/QuickFX-Installer-Windows.exe)
npm run installers

# Build lightweight Windows ZIP bundle (dist/QuickFX-Windows.zip)
npm run package:win
```

## Project Structure

```text
plugin/              # Universal Adobe Premiere Pro UXP plugin (Manifest v5)
helper/              # Native hotkey + HTTP API helpers (Swift for macOS, C# Win32 for Windows)
installers/          # Native GUI installers (macOS AppKit .dmg & Windows Win32 .exe)
windows/             # Standalone Windows .bat install/uninstall scripts
scripts/             # Cross-platform build, package, and service scripts
tests/               # Node.js test suite
```
