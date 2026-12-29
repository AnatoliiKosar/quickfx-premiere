#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const ccxPath = path.join(distDir, "QuickFX.ccx");
const stageDir = path.join(distDir, "QuickFX-Windows");
const zipPath = path.join(distDir, "QuickFX-Windows.zip");

if (!fs.existsSync(ccxPath)) {
  console.error("dist/QuickFX.ccx not found. Run 'npm run package' first.");
  process.exit(1);
}

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });

fs.mkdirSync(path.join(stageDir, "helper"), { recursive: true });
fs.copyFileSync(ccxPath, path.join(stageDir, "QuickFX.ccx"));
fs.copyFileSync(path.join(rootDir, "helper", "QuickFXHelper.cs"), path.join(stageDir, "helper", "QuickFXHelper.cs"));
fs.copyFileSync(
  path.join(rootDir, "windows", "Install-QuickFX-Windows.bat"),
  path.join(stageDir, "Install-QuickFX-Windows.bat")
);
fs.copyFileSync(
  path.join(rootDir, "windows", "Uninstall-QuickFX-Windows.bat"),
  path.join(stageDir, "Uninstall-QuickFX-Windows.bat")
);
fs.copyFileSync(
  path.join(rootDir, "windows", "README-Windows.txt"),
  path.join(stageDir, "README-Windows.txt")
);

execFileSync("zip", ["-r", "-q", zipPath, "QuickFX-Windows"], {
  cwd: distDir,
  stdio: "inherit"
});

const stat = fs.statSync(zipPath);
console.log(`Packaged ${zipPath} (${(stat.size / 1024).toFixed(1)} KB)`);
