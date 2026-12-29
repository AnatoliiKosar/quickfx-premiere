#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const cmd = process.argv[2] || "status";

if (process.platform === "win32") {
  const srcBin = path.join(rootDir, "dist", "QuickFXHelper.exe");
  const installDir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "QuickFX");
  const installedBin = path.join(installDir, "QuickFXHelper.exe");
  const regKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
  const regName = "QuickFXHelper";

  function stopWin() {
    try {
      execFileSync("taskkill", ["/F", "/IM", "QuickFXHelper.exe"], { stdio: "ignore" });
    } catch (_) {}
  }

  function isWinRunning() {
    try {
      const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq QuickFXHelper.exe"], { encoding: "utf8" });
      return out.toLowerCase().includes("quickfxhelper.exe");
    } catch (_) {
      return false;
    }
  }

  if (cmd === "start" || cmd === "autostart") {
    if (!fs.existsSync(srcBin)) {
      console.error("dist\\QuickFXHelper.exe not found. Run 'npm run helper:build' first.");
      process.exit(1);
    }
    stopWin();
    let targetBin = srcBin;
    if (cmd === "autostart") {
      fs.mkdirSync(installDir, { recursive: true });
      fs.copyFileSync(srcBin, installedBin);
      targetBin = installedBin;
      execFileSync("reg", ["add", regKey, "/v", regName, "/t", "REG_SZ", "/d", `"${installedBin}"`, "/f"], {
        stdio: "inherit"
      });
      console.log("QuickFXHelper registered for Windows login auto-start.");
    }
    const child = spawn(targetBin, [], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
    console.log(`Started QuickFXHelper.exe (PID ${child.pid}) on http://127.0.0.1:49271`);
  } else if (cmd === "stop" || cmd === "uninstall") {
    stopWin();
    if (cmd === "uninstall") {
      try {
        execFileSync("reg", ["delete", regKey, "/v", regName, "/f"], { stdio: "ignore" });
      } catch (_) {}
      try {
        if (fs.existsSync(installedBin)) fs.unlinkSync(installedBin);
      } catch (_) {}
      console.log("Removed QuickFXHelper auto-start entry.");
    } else {
      console.log("Stopped QuickFXHelper.exe.");
    }
  } else if (cmd === "status") {
    console.log(`QuickFXHelper running: ${isWinRunning() ? "YES" : "NO"}`);
    console.log(`Installed binary: ${installedBin} (${fs.existsSync(installedBin) ? "EXISTS" : "MISSING"})`);
  } else {
    console.error("Usage: node scripts/helper-service.mjs [start|stop|status|autostart|uninstall]");
    process.exit(1);
  }
} else {
  const binPath = path.join(rootDir, "dist", "QuickFXHelper");
  const label = "com.quickfx.premiere.helper";
  const launchAgentsDir = path.join(os.homedir(), "Library", "LaunchAgents");
  const plistPath = path.join(launchAgentsDir, `${label}.plist`);
  const logPath = path.join(os.homedir(), "Library", "Logs", "QuickFXHelper.log");

  function writeLaunchAgentPlist() {
    fs.mkdirSync(launchAgentsDir, { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${binPath}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${logPath}</string>
  <key>StandardErrorPath</key>
  <string>${logPath}</string>
</dict>
</plist>
`;
    fs.writeFileSync(plistPath, plist, "utf8");
  }

  function getUid() {
    return process.getuid();
  }

  function isRunning() {
    try {
      const out = execFileSync("pgrep", ["-f", binPath], { encoding: "utf8" }).trim();
      return Boolean(out);
    } catch (_) {
      return false;
    }
  }

  if (cmd === "start" || cmd === "autostart") {
    if (!fs.existsSync(binPath)) {
      console.error("QuickFXHelper binary not found. Run 'npm run helper:build' first.");
      process.exit(1);
    }

    if (cmd === "autostart") {
      writeLaunchAgentPlist();
      const domain = `gui/${getUid()}`;
      try {
        execFileSync("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
      } catch (_) {}
      try {
        execFileSync("pkill", ["-f", binPath], { stdio: "ignore" });
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 400));
      try {
        execFileSync("launchctl", ["bootstrap", domain, plistPath], { stdio: "inherit" });
      } catch (_) {
        execFileSync("launchctl", ["kickstart", "-k", `${domain}/${label}`], { stdio: "inherit" });
      }
      console.log(`QuickFXHelper installed as macOS LaunchAgent (auto-starts at login) and started.`);
    } else {
      try {
        execFileSync("pkill", ["-f", binPath], { stdio: "ignore" });
      } catch (_) {}
      const outFd = fs.openSync(logPath, "a");
      const child = spawn(binPath, [], {
        detached: true,
        stdio: ["ignore", outFd, outFd]
      });
      child.unref();
      console.log(`Started QuickFXHelper (PID ${child.pid}) on http://127.0.0.1:49271`);
    }
  } else if (cmd === "stop" || cmd === "uninstall") {
    const domain = `gui/${getUid()}`;
    try {
      execFileSync("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
    } catch (_) {}
    try {
      execFileSync("pkill", ["-f", binPath], { stdio: "ignore" });
    } catch (_) {}
    if (cmd === "uninstall" && fs.existsSync(plistPath)) {
      fs.unlinkSync(plistPath);
      console.log("Removed QuickFXHelper LaunchAgent.");
    } else {
      console.log("Stopped QuickFXHelper.");
    }
  } else if (cmd === "status") {
    console.log(`QuickFXHelper running: ${isRunning() ? "YES" : "NO"}`);
    console.log(`LaunchAgent installed: ${fs.existsSync(plistPath) ? "YES" : "NO"}`);
    console.log(`Binary: ${binPath}`);
  } else {
    console.error("Usage: node scripts/helper-service.mjs [start|stop|status|autostart|uninstall]");
    process.exit(1);
  }
}
