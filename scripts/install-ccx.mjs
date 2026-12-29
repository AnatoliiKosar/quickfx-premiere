#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const ccxPath = path.join(rootDir, "dist", "QuickFX.ccx");

const upiaCandidates =
  process.platform === "win32"
    ? [
        "C:\\Program Files\\Common Files\\Adobe\\Adobe Desktop Common\\RemoteComponents\\UPI\\UnifiedPluginInstallerAgent\\UnifiedPluginInstallerAgent.exe",
        "C:\\Program Files (x86)\\Common Files\\Adobe\\Adobe Desktop Common\\RemoteComponents\\UPI\\UnifiedPluginInstallerAgent\\UnifiedPluginInstallerAgent.exe"
      ]
    : [
        "/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/macOS/UnifiedPluginInstallerAgent"
      ];

if (!fs.existsSync(ccxPath)) {
  console.error("dist/QuickFX.ccx not found. Run 'npm run package' first.");
  process.exit(1);
}

const upiaPath = upiaCandidates.find((p) => fs.existsSync(p));
if (!upiaPath) {
  console.error("Adobe UnifiedPluginInstallerAgent not found at expected path.");
  console.error("Double-click dist/QuickFX.ccx to install via Creative Cloud, or load plugin/manifest.json via Adobe UXP Developer Tool.");
  process.exit(1);
}

// Remove any prior QuickFX installation cleanly before upgrading
try {
  execFileSync(upiaPath, ["--remove", "QuickFX"], { stdio: "ignore" });
} catch (_) {
  // Not installed yet — ignore
}

console.log(`Installing ${ccxPath} via Adobe UnifiedPluginInstallerAgent...`);
execFileSync(upiaPath, ["--install", ccxPath], { stdio: "inherit" });
console.log("Install command completed. Restart Premiere Pro and open Window > UXP Plugins > QuickFX.");
