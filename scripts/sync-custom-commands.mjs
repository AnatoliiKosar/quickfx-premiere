#!/usr/bin/env node
/**
 * Syncs exported QuickFX slot bindings into plugin/manifest.json command labels,
 * so Premiere Pro's Keyboard Shortcuts panel shows exact effect/preset names
 * (e.g. "QuickFX: Slot 01 — Gaussian Blur") instead of generic slot names.
 *
 * Usage:
 *   npm run sync-slots -- /path/to/quickfx-config.json
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const manifestPath = path.join(rootDir, "plugin", "manifest.json");

const configPath = process.argv[2];
if (!configPath) {
  console.error("Usage: npm run sync-slots -- /path/to/quickfx-config.json");
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(path.resolve(configPath), "utf8"));
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const slots = config.slots || {};

let updated = 0;
for (const ep of manifest.entrypoints) {
  if (ep.type !== "command") continue;
  const match = /^slot-(\d+)$/.exec(ep.id);
  if (!match) continue;

  const num = match[1];
  const binding = slots[ep.id];
  if (binding && binding.label) {
    ep.label.default = `QuickFX: Slot ${num} — ${binding.label}`;
    updated += 1;
  } else {
    ep.label.default = `QuickFX: Shortcut Slot ${num}`;
  }
}

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`Updated ${updated} slot label(s) in plugin/manifest.json.`);
console.log("Run 'npm run package' and 'npm run install-plugin' (or reload in UDT) to apply in Premiere Pro.");
