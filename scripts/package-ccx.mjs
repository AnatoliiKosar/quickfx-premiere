#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const pluginDir = path.join(rootDir, "plugin");
const distDir = path.join(rootDir, "dist");
const outFile = path.join(distDir, "QuickFX.ccx");

fs.mkdirSync(distDir, { recursive: true });
if (fs.existsSync(outFile)) {
  fs.unlinkSync(outFile);
}

// Validate manifest.json before packaging
const manifestPath = path.join(pluginDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.manifestVersion !== 5) {
  throw new Error(`Expected manifestVersion 5, got ${manifest.manifestVersion}`);
}

// Zip contents of plugin/ so manifest.json sits directly at the archive root
execFileSync("zip", ["-r", "-q", outFile, ".", "-x", "*.DS_Store", "__MACOSX/*"], {
  cwd: pluginDir,
  stdio: "inherit"
});

const stat = fs.statSync(outFile);
console.log(`Packaged ${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
