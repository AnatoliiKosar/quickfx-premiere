/**
 * Persistent state store for QuickFX v1.1.
 * Stores:
 *  - slots (slot-01..slot-24): effect/transition/preset binding + optional recorded hotkey
 *  - directShortcuts: unlimited custom recorded hotkeys -> effect/transition/preset
 *  - systemHotkeys: optional recorded hotkeys for "open-palette" and "capture-preset"
 *  - presets: captured multi-effect presets (parameters + keyframes)
 *  - recents & transition settings
 */

const SLOT_COUNT = 24;
const DATA_FILENAME = "quickfx-store-v1.json";
const LOCAL_STORAGE_KEY = "quickfx_store_v1";
const { parsePrfpsetXml } = require("./prfpset.js");

function getAllSlotIds() {
  const ids = [];
  for (let i = 1; i <= SLOT_COUNT; i++) {
    ids.push(`slot-${String(i).padStart(2, "0")}`);
  }
  return ids;
}

function formatSlotLabel(slotId) {
  const match = /^slot-(\d+)$/.exec(String(slotId || ""));
  if (match) return `Slot ${match[1]}`;
  return String(slotId || "");
}

function bindingKey(b) {
  if (!b) return "";
  if (b.kind === "chain") return `chain:${b.chainId || b.id}`;
  if (b.kind === "command") return `command:${b.commandId || b.id}`;
  if (b.kind === "preset") return `preset:${b.presetId}`;
  return `${b.kind}:${b.matchName || b.displayName || b.label}`;
}

function createEmptyProfile(id = "default", name = "Default") {
  return {
    id,
    name,
    slots: {},
    directShortcuts: [],
    systemHotkeys: {
      "open-palette": null,
      "capture-preset": null
    }
  };
}

function createDefaultState() {
  const defaultProf = createEmptyProfile("default", "Default");
  return {
    version: 4,
    activeProfileId: "default",
    profiles: [defaultProf],
    slots: defaultProf.slots,
    directShortcuts: defaultProf.directShortcuts,
    systemHotkeys: defaultProf.systemHotkeys,
    chains: [],
    presets: [],
    linkedPrfpsets: [],
    recents: [],
    settings: {
      transitionDurationSeconds: 0.5,
      transitionPlacement: "both",
      transitionAlignment: 0.5,
      transitionForceSingleSided: false
    }
  };
}

function sanitizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== "object") return base;

  let profiles = Array.isArray(raw.profiles) && raw.profiles.length > 0
    ? raw.profiles.filter(Boolean).map((p, idx) => ({
        id: p.id || `prof_${idx}`,
        name: p.name || `Profile ${idx + 1}`,
        slots: p.slots && typeof p.slots === "object" ? { ...p.slots } : {},
        directShortcuts: Array.isArray(p.directShortcuts) ? p.directShortcuts.filter(Boolean) : [],
        systemHotkeys: {
          "open-palette": null,
          "capture-preset": null,
          ...(p.systemHotkeys && typeof p.systemHotkeys === "object" ? p.systemHotkeys : {})
        }
      }))
    : [
        {
          id: "default",
          name: "Default",
          slots: raw.slots && typeof raw.slots === "object" ? { ...raw.slots } : {},
          directShortcuts: Array.isArray(raw.directShortcuts) ? raw.directShortcuts.filter(Boolean) : [],
          systemHotkeys: {
            "open-palette": null,
            "capture-preset": null,
            ...(raw.systemHotkeys && typeof raw.systemHotkeys === "object" ? raw.systemHotkeys : {})
          }
        }
      ];

  let activeProfileId = raw.activeProfileId || profiles[0].id;
  let active = profiles.find((p) => p.id === activeProfileId);
  if (!active) {
    active = profiles[0];
    activeProfileId = active.id;
  }

  return {
    version: 4,
    activeProfileId,
    profiles,
    // Mirror active profile directly onto top-level keys for seamless compatibility
    slots: active.slots,
    directShortcuts: active.directShortcuts,
    systemHotkeys: active.systemHotkeys,
    chains: Array.isArray(raw.chains) ? raw.chains.filter(Boolean) : [],
    presets: Array.isArray(raw.presets) ? raw.presets.filter(Boolean) : [],
    linkedPrfpsets: Array.isArray(raw.linkedPrfpsets) ? raw.linkedPrfpsets.filter(Boolean) : [],
    recents: Array.isArray(raw.recents) ? raw.recents.slice(0, 20) : [],
    settings: {
      ...base.settings,
      ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {})
    }
  };
}

function getUxpFs() {
  try {
    const uxp = require("uxp");
    if (uxp && uxp.storage && uxp.storage.localFileSystem) {
      return uxp.storage;
    }
  } catch (_) {}
  return null;
}

function normalizeBinding(binding, existingHotkey = null) {
  if (!binding) return null;
  return {
    kind: binding.kind,
    label: binding.label || binding.displayName || binding.matchName,
    matchName: binding.matchName || null,
    displayName: binding.displayName || binding.label || null,
    presetId: binding.presetId || null,
    chainId: binding.chainId || null,
    commandId: binding.commandId || null,
    params: binding.params || null,
    transitionOptions: binding.transitionOptions || null,
    hotkey: binding.hotkey !== undefined ? binding.hotkey : existingHotkey,
    updatedAt: new Date().toISOString()
  };
}

class QuickFXStore {
  constructor() {
    this.state = createDefaultState();
    this.listeners = new Set();
    this.loaded = false;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch (err) {
        console.error("[QuickFX] Store listener error:", err);
      }
    }
  }

  async load() {
    let loadedRaw = null;
    const storage = getUxpFs();

    if (storage) {
      try {
        const folder = await storage.localFileSystem.getDataFolder();
        const entry = await folder.getEntry(DATA_FILENAME);
        const text = await entry.read({ format: storage.formats.utf8 });
        loadedRaw = JSON.parse(text);
      } catch (_) {}
    }

    if (!loadedRaw && typeof localStorage !== "undefined") {
      try {
        const ls = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (ls) loadedRaw = JSON.parse(ls);
      } catch (_) {}
    }

    this.state = sanitizeState(loadedRaw);
    this.loaded = true;
    this.notify();
    return this.state;
  }

  _syncActiveProfileRef() {
    const active = this.getActiveProfile();
    if (!active) return;
    active.slots = this.state.slots;
    active.directShortcuts = this.state.directShortcuts;
    active.systemHotkeys = this.state.systemHotkeys;
  }

  async save() {
    this._syncActiveProfileRef();
    const json = JSON.stringify(this.state, null, 2);

    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, json);
      } catch (_) {}
    }

    const storage = getUxpFs();
    if (storage) {
      try {
        const folder = await storage.localFileSystem.getDataFolder();
        const file = await folder.createFile(DATA_FILENAME, { overwrite: true });
        await file.write(json, { format: storage.formats.utf8 });
      } catch (err) {
        console.error("[QuickFX] Failed writing dataFolder store:", err);
      }
    }

    this.notify();
  }

  // --- Shortcut Profiles (Workspaces) ---

  getProfiles() {
    return this.state.profiles || [];
  }

  getActiveProfile() {
    return (
      this.getProfiles().find((p) => p.id === this.state.activeProfileId) ||
      this.getProfiles()[0] ||
      null
    );
  }

  async setActiveProfile(profileId) {
    this._syncActiveProfileRef();
    const target = this.getProfiles().find((p) => p.id === profileId);
    if (!target) return null;
    this.state.activeProfileId = target.id;
    this.state.slots = target.slots;
    this.state.directShortcuts = target.directShortcuts;
    this.state.systemHotkeys = target.systemHotkeys;
    await this.save();
    return target;
  }

  async createProfile(name, { cloneCurrent = false } = {}) {
    this._syncActiveProfileRef();
    const cleanName = String(name || "").trim() || `Profile ${this.getProfiles().length + 1}`;
    const id = `prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const active = this.getActiveProfile();

    const prof = cloneCurrent && active
      ? {
          id,
          name: cleanName,
          slots: JSON.parse(JSON.stringify(active.slots || {})),
          directShortcuts: JSON.parse(JSON.stringify(active.directShortcuts || [])),
          systemHotkeys: JSON.parse(JSON.stringify(active.systemHotkeys || {}))
        }
      : createEmptyProfile(id, cleanName);

    this.state.profiles.push(prof);
    await this.setActiveProfile(prof.id);
    return prof;
  }

  async renameProfile(profileId, newName) {
    const prof = this.getProfiles().find((p) => p.id === profileId);
    if (!prof) return null;
    const clean = String(newName || "").trim();
    if (!clean) return prof;
    prof.name = clean;
    await this.save();
    return prof;
  }

  async deleteProfile(profileId) {
    if (this.getProfiles().length <= 1) {
      throw new Error("Cannot delete the last remaining shortcut profile.");
    }
    this.state.profiles = this.state.profiles.filter((p) => p.id !== profileId);
    if (this.state.activeProfileId === profileId) {
      const next = this.state.profiles[0];
      this.state.activeProfileId = next.id;
      this.state.slots = next.slots;
      this.state.directShortcuts = next.directShortcuts;
      this.state.systemHotkeys = next.systemHotkeys;
    }
    await this.save();
  }

  // --- Slots (slot-01..slot-24) ---

  getSlot(slotId) {
    return this.state.slots[slotId] || null;
  }

  getAllSlots() {
    return getAllSlotIds().map((id) => ({
      id,
      displayLabel: formatSlotLabel(id),
      binding: this.state.slots[id] || null
    }));
  }

  async bindSlot(slotId, binding) {
    if (!binding) {
      delete this.state.slots[slotId];
    } else {
      const existing = this.state.slots[slotId];
      const next = normalizeBinding(binding, existing ? existing.hotkey || null : null);
      if (next.hotkey && next.hotkey.signature) {
        this._clearConflictingSignature(next.hotkey.signature, slotId);
      }
      this.state.slots[slotId] = next;
    }
    await this.save();
  }

  async setSlotHotkey(slotId, hotkey) {
    const existing = this.state.slots[slotId];
    if (!existing) return;
    if (hotkey && hotkey.signature) {
      this._clearConflictingSignature(hotkey.signature, slotId);
    }
    this.state.slots[slotId] = {
      ...existing,
      hotkey: hotkey || null,
      updatedAt: new Date().toISOString()
    };
    await this.save();
  }

  async clearSlot(slotId) {
    delete this.state.slots[slotId];
    await this.save();
  }

  findFirstEmptySlot() {
    for (const id of getAllSlotIds()) {
      if (!this.state.slots[id]) return id;
    }
    return null;
  }

  // --- Unlimited Direct Shortcuts ---

  getDirectShortcuts() {
    return this.state.directShortcuts || [];
  }

  getDirectShortcutById(id) {
    return this.getDirectShortcuts().find((s) => s.id === id) || null;
  }

  async upsertDirectShortcut({ id = null, binding, hotkey }) {
    const recordId = id || `hk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    if (hotkey && hotkey.signature) {
      this._clearConflictingSignature(hotkey.signature, recordId);
    }

    const record = {
      id: recordId,
      hotkey: hotkey || null,
      binding: normalizeBinding(binding, null),
      updatedAt: new Date().toISOString()
    };

    const idx = this.state.directShortcuts.findIndex((s) => s.id === recordId);
    if (idx >= 0) {
      this.state.directShortcuts[idx] = record;
    } else {
      this.state.directShortcuts.unshift(record);
    }
    await this.save();
    return record;
  }

  async deleteDirectShortcut(id) {
    this.state.directShortcuts = this.state.directShortcuts.filter((s) => s.id !== id);
    await this.save();
  }

  // --- System Hotkeys (Command Palette / Capture Preset) ---

  getSystemHotkey(cmdId) {
    return (this.state.systemHotkeys && this.state.systemHotkeys[cmdId]) || null;
  }

  async setSystemHotkey(cmdId, hotkey) {
    if (hotkey && hotkey.signature) {
      this._clearConflictingSignature(hotkey.signature, cmdId);
    }
    this.state.systemHotkeys = {
      ...(this.state.systemHotkeys || {}),
      [cmdId]: hotkey || null
    };
    await this.save();
  }

  // --- Hotkey Conflict & Sync Aggregation ---

  findHotkeyConflict(signature, excludeId = null) {
    if (!signature) return null;

    for (const cmdId of ["open-palette", "capture-preset"]) {
      if (cmdId === excludeId) continue;
      const hk = this.getSystemHotkey(cmdId);
      if (hk && hk.signature === signature) {
        return {
          id: cmdId,
          label: cmdId === "open-palette" ? "Open Command Palette" : "Capture Preset"
        };
      }
    }

    for (const slotId of getAllSlotIds()) {
      if (slotId === excludeId) continue;
      const b = this.state.slots[slotId];
      if (b && b.hotkey && b.hotkey.signature === signature) {
        return { id: slotId, label: `${formatSlotLabel(slotId)} (${b.label})` };
      }
    }

    for (const ds of this.getDirectShortcuts()) {
      if (ds.id === excludeId) continue;
      if (ds.hotkey && ds.hotkey.signature === signature) {
        return { id: ds.id, label: ds.binding ? ds.binding.label : ds.id };
      }
    }

    return null;
  }

  _clearConflictingSignature(signature, keepId) {
    for (const cmdId of ["open-palette", "capture-preset"]) {
      if (cmdId !== keepId && this.state.systemHotkeys && this.state.systemHotkeys[cmdId]?.signature === signature) {
        this.state.systemHotkeys[cmdId] = null;
      }
    }
    for (const slotId of getAllSlotIds()) {
      if (slotId !== keepId && this.state.slots[slotId]?.hotkey?.signature === signature) {
        this.state.slots[slotId] = { ...this.state.slots[slotId], hotkey: null };
      }
    }
    for (const ds of this.state.directShortcuts) {
      if (ds.id !== keepId && ds.hotkey?.signature === signature) {
        ds.hotkey = null;
      }
    }
  }

  /**
   * Returns all active hotkeys to register in QuickFXHelper.
   */
  getAllActiveHotkeys() {
    const out = [];

    for (const cmdId of ["open-palette", "capture-preset"]) {
      const hk = this.getSystemHotkey(cmdId);
      if (hk && typeof hk.keyCode === "number") {
        out.push({
          id: cmdId,
          code: hk.code || "",
          keyCode: hk.keyCode,
          modifiers: hk.modifiers || 0,
          winVk: hk.winVk,
          winModifiers: hk.winModifiers,
          label: `${hk.label} (${cmdId})`
        });
      }
    }

    for (const slotId of getAllSlotIds()) {
      const b = this.state.slots[slotId];
      if (b && b.hotkey && typeof b.hotkey.keyCode === "number") {
        out.push({
          id: slotId,
          code: b.hotkey.code || "",
          keyCode: b.hotkey.keyCode,
          modifiers: b.hotkey.modifiers || 0,
          winVk: b.hotkey.winVk,
          winModifiers: b.hotkey.winModifiers,
          label: `${b.hotkey.label} → ${b.label}`
        });
      }
    }

    for (const ds of this.getDirectShortcuts()) {
      if (ds.binding && ds.hotkey && typeof ds.hotkey.keyCode === "number") {
        out.push({
          id: ds.id,
          code: ds.hotkey.code || "",
          keyCode: ds.hotkey.keyCode,
          modifiers: ds.hotkey.modifiers || 0,
          winVk: ds.hotkey.winVk,
          winModifiers: ds.hotkey.winModifiers,
          label: `${ds.hotkey.label} → ${ds.binding.label}`
        });
      }
    }

    return out;
  }

  /**
   * Reverse lookup: itemKey -> slotId OR hotkey badge label for Browse / Palette badges
   */
  getSlotLookupMap() {
    const map = {};
    for (const ds of this.getDirectShortcuts()) {
      if (!ds.binding || !ds.hotkey) continue;
      const key = bindingKey(ds.binding);
      if (!map[key]) map[key] = ds.hotkey.label;
    }
    for (const slotId of getAllSlotIds()) {
      const b = this.state.slots[slotId];
      if (!b) continue;
      const key = bindingKey(b);
      if (!map[key]) {
        map[key] = b.hotkey ? b.hotkey.label : formatSlotLabel(slotId);
      }
    }
    return map;
  }

  // --- Action Chains (Macros) ---

  getChains() {
    return this.state.chains || [];
  }

  getChainById(id) {
    return this.getChains().find((c) => c.id === id) || null;
  }

  async addOrUpdateChain(chain) {
    const now = new Date().toISOString();
    const record = {
      id: chain.id || `chain_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: String(chain.name || "Untitled Chain").trim() || "Untitled Chain",
      steps: Array.isArray(chain.steps) ? chain.steps.filter(Boolean) : [],
      createdAt: chain.createdAt || now,
      updatedAt: now
    };

    const idx = this.state.chains.findIndex((c) => c.id === record.id);
    if (idx >= 0) {
      this.state.chains[idx] = record;
    } else {
      this.state.chains.unshift(record);
    }

    // Keep bound slot & direct shortcut labels synced
    for (const slotId of Object.keys(this.state.slots)) {
      const b = this.state.slots[slotId];
      if (b && b.kind === "chain" && b.chainId === record.id) {
        b.label = record.name;
        b.displayName = record.name;
      }
    }
    for (const ds of this.state.directShortcuts) {
      if (ds.binding && ds.binding.kind === "chain" && ds.binding.chainId === record.id) {
        ds.binding.label = record.name;
        ds.binding.displayName = record.name;
      }
    }

    await this.save();
    return record;
  }

  async deleteChain(chainId) {
    this.state.chains = this.state.chains.filter((c) => c.id !== chainId);
    for (const slotId of Object.keys(this.state.slots)) {
      const b = this.state.slots[slotId];
      if (b && b.kind === "chain" && b.chainId === chainId) {
        delete this.state.slots[slotId];
      }
    }
    this.state.directShortcuts = this.state.directShortcuts.filter(
      (ds) => !(ds.binding && ds.binding.kind === "chain" && ds.binding.chainId === chainId)
    );
    await this.save();
  }

  // --- Presets ---

  getPresets() {
    return this.state.presets;
  }

  getPresetById(id) {
    return this.state.presets.find((p) => p.id === id) || null;
  }

  async addOrUpdatePreset(preset) {
    const now = new Date().toISOString();
    const record = {
      ...preset,
      id: preset.id || `preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      updatedAt: now,
      createdAt: preset.createdAt || now
    };

    const idx = this.state.presets.findIndex((p) => p.id === record.id);
    if (idx >= 0) {
      this.state.presets[idx] = record;
    } else {
      this.state.presets.unshift(record);
    }

    // Keep bound slot & direct shortcut labels synced
    for (const slotId of Object.keys(this.state.slots)) {
      const b = this.state.slots[slotId];
      if (b && b.kind === "preset" && b.presetId === record.id) {
        b.label = record.name;
        b.displayName = record.name;
      }
    }
    for (const ds of this.state.directShortcuts) {
      if (ds.binding && ds.binding.kind === "preset" && ds.binding.presetId === record.id) {
        ds.binding.label = record.name;
        ds.binding.displayName = record.name;
      }
    }

    await this.save();
    return record;
  }

  async deletePreset(presetId) {
    this.state.presets = this.state.presets.filter((p) => p.id !== presetId);
    for (const slotId of Object.keys(this.state.slots)) {
      const b = this.state.slots[slotId];
      if (b && b.kind === "preset" && b.presetId === presetId) {
        delete this.state.slots[slotId];
      }
    }
    this.state.directShortcuts = this.state.directShortcuts.filter(
      (ds) => !(ds.binding && ds.binding.kind === "preset" && ds.binding.presetId === presetId)
    );
    await this.save();
  }

  async recordRecent(itemKey) {
    if (!itemKey) return;
    this.state.recents = [itemKey, ...this.state.recents.filter((k) => k !== itemKey)].slice(0, 15);
    await this.save();
  }

  async updateSettings(patch) {
    this.state.settings = {
      ...this.state.settings,
      ...patch
    };
    await this.save();
  }

  exportJSON() {
    this._syncActiveProfileRef();
    return JSON.stringify(this.state, null, 2);
  }

  async importJSON(jsonString, { merge = false } = {}) {
    const parsed = sanitizeState(JSON.parse(jsonString));
    if (!merge) {
      this.state = parsed;
    } else {
      const existingIds = new Set(this.state.presets.map((p) => p.id));
      for (const p of parsed.presets) {
        if (!existingIds.has(p.id)) this.state.presets.push(p);
      }
      const existingChains = new Set(this.state.chains.map((c) => c.id));
      for (const c of parsed.chains) {
        if (!existingChains.has(c.id)) this.state.chains.push(c);
      }
      const existingProfiles = new Set(this.state.profiles.map((p) => p.id));
      for (const prof of parsed.profiles) {
        if (!existingProfiles.has(prof.id)) this.state.profiles.push(prof);
      }
      this.state.slots = { ...this.state.slots, ...parsed.slots };

      const existingDirect = new Set(this.state.directShortcuts.map((d) => d.id));
      for (const ds of parsed.directShortcuts) {
        if (!existingDirect.has(ds.id)) this.state.directShortcuts.push(ds);
      }

      this.state.systemHotkeys = { ...this.state.systemHotkeys, ...parsed.systemHotkeys };
      this.state.settings = { ...this.state.settings, ...parsed.settings };
    }
    await this.save();
    return this.state;
  }

  async exportToFile() {
    const storage = getUxpFs();
    if (!storage) {
      throw new Error("File export is only available inside Premiere Pro UXP.");
    }
    const file = await storage.localFileSystem.getFileForSaving("quickfx-config.json", {
      types: ["json"]
    });
    if (!file) return null;
    await file.write(this.exportJSON(), { format: storage.formats.utf8 });
    return file.nativePath || file.name;
  }

  async importFromFile({ merge = true } = {}) {
    const storage = getUxpFs();
    if (!storage) {
      throw new Error("File import is only available inside Premiere Pro UXP.");
    }
    const file = await storage.localFileSystem.getFileForOpening({
      types: ["json"]
    });
    if (!file) return null;
    const text = await file.read({ format: storage.formats.utf8 });
    await this.importJSON(text, { merge });
    return file.name;
  }

  // --- Premiere Pro Automatic Preset Discovery & .prfpset Import ---

  getLinkedPrfpsets() {
    return this.state.linkedPrfpsets || [];
  }

  async _tryGetEntry(storage, nativePath) {
    const fs = storage.localFileSystem;
    if (!fs || typeof fs.getEntryWithUrl !== "function") return null;

    const clean = String(nativePath || "").replace(/\\/g, "/");
    const encoded = encodeURI(clean).replace(/#/g, "%23");
    const isWinDrive = /^[A-Za-z]:\//.test(clean);
    const candidates = isWinDrive
      ? [
          `file:///${encoded}`,
          `file:///${clean}`,
          `file://${encoded}`,
          `file:${encoded}`
        ]
      : [
          `file://${encoded}`,
          `file:${encoded}`,
          `file://${clean}`,
          `file:${clean}`
        ];

    for (const url of candidates) {
      try {
        const entry = await fs.getEntryWithUrl(url);
        if (entry) return entry;
      } catch (_) {}
    }
    return null;
  }

  async _detectHomeDir(storage) {
    try {
      const folder = await storage.localFileSystem.getDataFolder();
      const np = String(folder && folder.nativePath ? folder.nativePath : "");
      // macOS: /Users/<name>/...
      const mac = np.match(/^(\/Users\/[^/]+)/);
      if (mac) return mac[1];
      // Windows: C:\Users\<name>\...
      const win = np.match(/^([A-Za-z]:[\\/]+Users[\\/]+[^\\/]+)/i);
      if (win) return win[1].replace(/\\/g, "/");
    } catch (_) {}
    return null;
  }

  /**
   * Automatically scans Premiere Pro's user profile folders (Documents/Adobe/Premiere Pro/<ver>/Profile-<name>)
   * AND Premiere Pro's built-in Factory Presets — zero manual file selection required.
   */
  async autoDiscoverPremierePresets() {
    const storage = getUxpFs();
    if (!storage) {
      return { userCount: 0, factoryCount: 0, scannedPaths: [] };
    }

    const homeDir = await this._detectHomeDir(storage);
    const discoveredUser = [];
    const discoveredFactory = [];
    const scannedPaths = [];

    // 1. Scan User Profile Presets: Documents/Adobe/Premiere Pro/<ver>/Profile-<name>/*.prfpset (macOS + Windows + OneDrive)
    if (homeDir) {
      const docRoots = [
        `${homeDir}/Documents/Adobe/Premiere Pro`,
        `${homeDir}/OneDrive/Documents/Adobe/Premiere Pro`
      ];
      for (const docRoot of docRoots) {
        const pproDocs = await this._tryGetEntry(storage, docRoot);
        if (!pproDocs || !pproDocs.isFolder) continue;
        try {
          const verEntries = await pproDocs.getEntries();
          // Sort version folders newest first (e.g. 26.0, 25.0, 24.0)
          const versionFolders = verEntries
            .filter((e) => e.isFolder && /^\d+(\.\d+)?$/.test(e.name))
            .sort((a, b) => parseFloat(b.name) - parseFloat(a.name));

          for (const verDir of versionFolders) {
            let foundInThisVersion = 0;
            try {
              const subEntries = await verDir.getEntries();
              const profileDirs = subEntries.filter((e) => e.isFolder && /^Profile-/i.test(e.name));

              for (const profDir of profileDirs) {
                try {
                  const profFiles = await profDir.getEntries();
                  for (const f of profFiles) {
                    if (!f.isFile) continue;
                    if (!/\.prfpset$/i.test(f.name)) continue;
                    try {
                      const text = await f.read({ format: storage.formats.utf8 });
                      const parsed = parsePrfpsetXml(text, {
                        sourceName: `${verDir.name}/${profDir.name}/${f.name}`,
                        origin: "user"
                      });
                      if (parsed.length > 0) {
                        discoveredUser.push(...parsed);
                        foundInThisVersion += parsed.length;
                        scannedPaths.push(f.nativePath || `${verDir.name}/${profDir.name}/${f.name}`);
                      }
                    } catch (err) {
                      console.error("[QuickFX] Failed reading user prfpset:", f.name, err);
                    }
                  }
                } catch (_) {}
              }
            } catch (_) {}

            // Use the newest Premiere version that has user presets to avoid duplicating old versions
            if (foundInThisVersion > 0) break;
          }
        } catch (err) {
          console.error("[QuickFX] Failed enumerating Premiere Pro Documents:", err);
        }
        if (discoveredUser.length > 0) break;
      }
    }

    // 2. Also discover Premiere Pro built-in Factory Presets (macOS & Windows)
    const factoryCandidates = [
      "/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app/Contents/Resources/LocalizedPresets/en_US/Effect Presets/Factory Presets.prfpset",
      "/Applications/Adobe Premiere Pro 2025/Adobe Premiere Pro 2025.app/Contents/Resources/LocalizedPresets/en_US/Effect Presets/Factory Presets.prfpset",
      "C:/Program Files/Adobe/Adobe Premiere Pro 2026/LocalizedPresets/en_US/Effect Presets/Factory Presets.prfpset",
      "C:/Program Files/Adobe/Adobe Premiere Pro 2025/LocalizedPresets/en_US/Effect Presets/Factory Presets.prfpset",
      "C:/Program Files/Adobe/Adobe Premiere Pro 2026/Presets/Effect Presets/Factory Presets.prfpset"
    ];

    for (const candidate of factoryCandidates) {
      const fEntry = await this._tryGetEntry(storage, candidate);
      if (fEntry && fEntry.isFile) {
        try {
          const text = await fEntry.read({ format: storage.formats.utf8 });
          const parsed = parsePrfpsetXml(text, {
            sourceName: "Factory Presets.prfpset",
            origin: "factory"
          });
          if (parsed.length > 0) {
            discoveredFactory.push(...parsed);
            scannedPaths.push(candidate);
            break;
          }
        } catch (_) {}
      }
    }

    // Merge cleanly:
    //  - Keep manually captured presets & manually imported presets
    //  - Replace previously auto-discovered user/factory presets cleanly (while keeping stable IDs so hotkeys stay intact!)
    //  - Drop any stale "Untitled Preset" artifacts from earlier v1.4 parser
    const now = new Date().toISOString();
    const existingById = new Map(this.state.presets.map((p) => [p.id, p]));

    const keptManual = this.state.presets.filter((p) => {
      if (p.source === "prfpset" && p.name === "Untitled Preset") return false;
      if (p.autoDiscovered) return false;
      return true;
    });

    const manualIds = new Set(keptManual.map((p) => p.id));
    const autoList = [];

    for (const item of [...discoveredUser, ...discoveredFactory]) {
      if (manualIds.has(item.id)) continue;
      const prev = existingById.get(item.id);
      autoList.push({
        ...item,
        autoDiscovered: true,
        updatedAt: now,
        createdAt: prev ? prev.createdAt || now : now
      });
    }

    // Order: manually captured/imported first, then auto-discovered user presets, then factory presets
    this.state.presets = [...keptManual, ...autoList];
    await this.save();

    return {
      userCount: discoveredUser.length,
      factoryCount: discoveredFactory.length,
      scannedPaths
    };
  }

  async mergePrfpsetXml(xmlText, { sourceName = "Premiere.prfpset", token = null, nativePath = null, origin = "imported" } = {}) {
    const parsed = parsePrfpsetXml(xmlText, { sourceName, origin });
    const now = new Date().toISOString();

    // Remove any stale "Untitled Preset" entries from earlier parser versions
    this.state.presets = this.state.presets.filter(
      (p) => !(p.source === "prfpset" && p.name === "Untitled Preset")
    );

    for (const item of parsed) {
      const idx = this.state.presets.findIndex((p) => p.id === item.id);
      const record = {
        ...item,
        autoDiscovered: false,
        updatedAt: now,
        createdAt: idx >= 0 ? this.state.presets[idx].createdAt || now : now
      };
      if (idx >= 0) {
        this.state.presets[idx] = record;
      } else {
        this.state.presets.push(record);
      }
    }

    if (token) {
      const existingIdx = this.state.linkedPrfpsets.findIndex(
        (l) => (nativePath && l.nativePath === nativePath) || l.name === sourceName
      );
      const linkEntry = {
        token,
        name: sourceName,
        nativePath: nativePath || sourceName,
        count: parsed.length,
        lastSyncedAt: now
      };
      if (existingIdx >= 0) {
        this.state.linkedPrfpsets[existingIdx] = linkEntry;
      } else {
        this.state.linkedPrfpsets.push(linkEntry);
      }
    }

    await this.save();
    return { importedCount: parsed.length, sourceName };
  }

  async importPrfpsetFiles() {
    const storage = getUxpFs();
    if (!storage) {
      throw new Error("Importing .prfpset files is only available inside Premiere Pro UXP.");
    }

    const picked = await storage.localFileSystem.getFileForOpening({
      types: ["prfpset"],
      allowMultiple: true
    });
    if (!picked) return null;

    const files = Array.isArray(picked) ? picked : [picked];
    if (files.length === 0) return null;

    let totalImported = 0;
    const fileNames = [];

    for (const file of files) {
      const text = await file.read({ format: storage.formats.utf8 });
      let token = null;
      try {
        if (typeof storage.localFileSystem.createPersistentToken === "function") {
          token = await storage.localFileSystem.createPersistentToken(file);
        }
      } catch (_) {}

      const res = await this.mergePrfpsetXml(text, {
        sourceName: file.name || "Premiere.prfpset",
        token,
        nativePath: file.nativePath || file.name
      });
      totalImported += res.importedCount;
      fileNames.push(res.sourceName);
    }

    return { totalImported, filesCount: files.length, fileNames };
  }

  async syncLinkedPrfpsets() {
    const storage = getUxpFs();
    if (!storage) return { syncedFiles: 0, totalPresets: 0 };

    const links = this.getLinkedPrfpsets();
    let syncedFiles = 0;
    let totalPresets = 0;

    for (const link of links) {
      if (!link.token) continue;
      try {
        const entry = await storage.localFileSystem.getEntryForPersistentToken(link.token);
        if (!entry) continue;
        const text = await entry.read({ format: storage.formats.utf8 });
        const res = await this.mergePrfpsetXml(text, {
          sourceName: entry.name || link.name,
          token: link.token,
          nativePath: entry.nativePath || link.nativePath
        });
        syncedFiles += 1;
        totalPresets += res.importedCount;
      } catch (err) {
        console.error("[QuickFX] Failed syncing linked .prfpset:", link.name, err);
      }
    }

    return { syncedFiles, totalPresets };
  }

  async unlinkPrfpset(name) {
    this.state.linkedPrfpsets = this.state.linkedPrfpsets.filter((l) => l.name !== name);
    await this.save();
  }
}

module.exports = {
  QuickFXStore,
  SLOT_COUNT,
  getAllSlotIds,
  formatSlotLabel,
  createDefaultState,
  sanitizeState
};
