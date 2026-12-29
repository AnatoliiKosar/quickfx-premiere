#!/usr/bin/env node
/**
 * Builds a Universal 2 (Apple Silicon + Intel) native macOS GUI Installer App
 * ("QuickFX Installer.app") with embedded Universal QuickFXHelper + QuickFX.ccx,
 * and wraps it into a single shareable dist/QuickFX-Installer-macOS.dmg.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const ccxPath = path.join(distDir, "QuickFX.ccx");
const assetsDir = path.join(rootDir, "installers", "assets");
const helperSrc = path.join(rootDir, "helper", "QuickFXHelper.swift");
const installerSrc = path.join(rootDir, "installers", "macos", "QuickFXInstaller.swift");
const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = pkgJson.version || "2.2.0";

if (!fs.existsSync(ccxPath)) {
  console.error("dist/QuickFX.ccx not found. Run 'npm run package' first.");
  process.exit(1);
}

const workDir = path.join(distDir, "_macos_stage");
fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });

function compileUniversal(srcPath, outPath, frameworks) {
  const armBin = `${outPath}.arm64`;
  const x64Bin = `${outPath}.x86_64`;
  const fwArgs = frameworks.flatMap((fw) => ["-framework", fw]);

  execFileSync("swiftc", ["-O", "-target", "arm64-apple-macos12.0", srcPath, "-o", armBin, ...fwArgs], {
    stdio: "inherit"
  });
  execFileSync("swiftc", ["-O", "-target", "x86_64-apple-macos12.0", srcPath, "-o", x64Bin, ...fwArgs], {
    stdio: "inherit"
  });
  execFileSync("lipo", ["-create", armBin, x64Bin, "-output", outPath], { stdio: "inherit" });
  fs.unlinkSync(armBin);
  fs.unlinkSync(x64Bin);
}

console.log("Compiling Universal 2 (arm64 + x86_64) QuickFXHelper...");
const universalHelper = path.join(workDir, "QuickFXHelper");
compileUniversal(helperSrc, universalHelper, ["Cocoa", "Carbon", "Network"]);

console.log("Compiling Universal 2 (arm64 + x86_64) QuickFX Installer GUI...");
const appBundle = path.join(workDir, "dmg_root", "QuickFX Installer.app");
const macosDir = path.join(appBundle, "Contents", "MacOS");
const resDir = path.join(appBundle, "Contents", "Resources");
fs.mkdirSync(macosDir, { recursive: true });
fs.mkdirSync(resDir, { recursive: true });

const installerBin = path.join(macosDir, "QuickFXInstaller");
compileUniversal(installerSrc, installerBin, ["Cocoa"]);

// Bundle resources inside QuickFX Installer.app
fs.copyFileSync(universalHelper, path.join(resDir, "QuickFXHelper"));
fs.chmodSync(path.join(resDir, "QuickFXHelper"), 0o755);
fs.copyFileSync(ccxPath, path.join(resDir, "QuickFX.ccx"));
fs.copyFileSync(path.join(assetsDir, "QuickFX.icns"), path.join(resDir, "QuickFX.icns"));
fs.copyFileSync(path.join(assetsDir, "logo-256.png"), path.join(resDir, "logo-256.png"));

const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>QuickFX Installer</string>
  <key>CFBundleExecutable</key>
  <string>QuickFXInstaller</string>
  <key>CFBundleIconFile</key>
  <string>QuickFX</string>
  <key>CFBundleIdentifier</key>
  <string>com.quickfx.premiere.installer</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>QuickFX Installer</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${version}</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`;
fs.writeFileSync(path.join(appBundle, "Contents", "Info.plist"), infoPlist, "utf8");

// Ad-hoc sign inner helper & app bundle cleanly
execFileSync("codesign", ["--force", "--sign", "-", path.join(resDir, "QuickFXHelper")], { stdio: "ignore" });
execFileSync("codesign", ["--force", "--deep", "--sign", "-", appBundle], { stdio: "ignore" });

// Add a short README note inside DMG root for first-time Gatekeeper open if shared unsigned
const macNote = `QuickFX v${version} for macOS (Adobe Premiere Pro 25.6+ / 2026)
============================================================

How to install:
1. Double-click "QuickFX Installer".
   (If macOS says it is from an unidentified developer, right-click
    "QuickFX Installer" -> Open -> Open.)
2. Click "Install QuickFX".
3. Restart Adobe Premiere Pro (Cmd+Q) and open:
   Window -> UXP Plugins -> QuickFX
`;
fs.writeFileSync(path.join(workDir, "dmg_root", "README.txt"), macNote, "utf8");

// Package compressed DMG
const dmgPath = path.join(distDir, "QuickFX-Installer-macOS.dmg");
fs.rmSync(dmgPath, { force: true });

console.log("Creating QuickFX-Installer-macOS.dmg...");
execFileSync(
  "hdiutil",
  [
    "create",
    "-volname",
    `QuickFX ${version}`,
    "-srcfolder",
    path.join(workDir, "dmg_root"),
    "-ov",
    "-format",
    "UDZO",
    dmgPath
  ],
  { stdio: "inherit" }
);

fs.rmSync(workDir, { recursive: true, force: true });

const stat = fs.statSync(dmgPath);
console.log(`Built ${dmgPath} (${(stat.size / 1024).toFixed(1)} KB)`);
