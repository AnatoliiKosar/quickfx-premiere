#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");
fs.mkdirSync(outDir, { recursive: true });

if (process.platform === "win32") {
  const src = path.join(rootDir, "helper", "QuickFXHelper.cs");
  const outBin = path.join(outDir, "QuickFXHelper.exe");
  const winDir = process.env.WINDIR || "C:\\Windows";
  const candidates = [
    path.join(winDir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(winDir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")
  ];
  const csc = candidates.find((p) => fs.existsSync(p));
  if (!csc) {
    console.error("Windows .NET Framework C# compiler (csc.exe) not found.");
    process.exit(1);
  }

  console.log("Compiling QuickFXHelper.exe (Windows native Win32 hotkey bridge)...");
  execFileSync(csc, ["/nologo", "/target:winexe", "/optimize+", `/out:${outBin}`, src], {
    stdio: "inherit"
  });
  const stat = fs.statSync(outBin);
  console.log(`Built ${outBin} (${(stat.size / 1024).toFixed(1)} KB)`);
} else {
  const src = path.join(rootDir, "helper", "QuickFXHelper.swift");
  const outBin = path.join(outDir, "QuickFXHelper");

  console.log("Compiling QuickFXHelper (macOS native hotkey bridge)...");
  execFileSync(
    "swiftc",
    [
      "-O",
      src,
      "-o",
      outBin,
      "-framework",
      "Cocoa",
      "-framework",
      "Carbon",
      "-framework",
      "Network"
    ],
    { stdio: "inherit" }
  );

  const stat = fs.statSync(outBin);
  console.log(`Built ${outBin} (${(stat.size / 1024).toFixed(1)} KB)`);
}
