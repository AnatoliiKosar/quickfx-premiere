#!/usr/bin/env node
/**
 * Cross-compiles a single-file, zero-dependency, native 64-bit Windows GUI Installer EXE
 * (dist/QuickFX-Installer-Windows.exe) with embedded QuickFX.ccx, QuickFXHelper.cs, and FX Prism .ico icon.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const ccxPath = path.join(distDir, "QuickFX.ccx");
const csproj = path.join(rootDir, "installers", "windows", "QuickFXInstallerWin.csproj");
const pubDir = path.join(distDir, "_win_installer_pub");
const finalExe = path.join(distDir, "QuickFX-Installer-Windows.exe");

if (!fs.existsSync(ccxPath)) {
  console.error("dist/QuickFX.ccx not found. Run 'npm run package' first.");
  process.exit(1);
}

fs.rmSync(pubDir, { recursive: true, force: true });
fs.rmSync(finalExe, { force: true });

console.log("Publishing single-file Windows GUI Installer (win-x64)...");
execFileSync(
  "dotnet",
  [
    "publish",
    csproj,
    "-r",
    "win-x64",
    "-c",
    "Release",
    "--self-contained",
    "true",
    "-p:PublishSingleFile=true",
    "-p:PublishTrimmed=true",
    "-p:EnableCompressionInSingleFile=true",
    "-o",
    pubDir
  ],
  { stdio: "inherit" }
);

const builtExe = path.join(pubDir, "QuickFX-Installer-Windows.exe");
if (!fs.existsSync(builtExe)) {
  console.error("Expected built exe not found:", builtExe);
  process.exit(1);
}

fs.copyFileSync(builtExe, finalExe);
fs.rmSync(pubDir, { recursive: true, force: true });

const stat = fs.statSync(finalExe);
console.log(`Built ${finalExe} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
