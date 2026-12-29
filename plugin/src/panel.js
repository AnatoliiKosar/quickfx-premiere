/**
 * Docked Panel UI controller for QuickFX v2.1 (Simplified UX Edition).
 * 3 focused tabs: Shortcuts | Library | Chains + dedicated Settings modal.
 * Progressive disclosure keeps daily actions front-and-center while preserving 100% of power features.
 */

const { searchItems, makeItemKey } = require("./fuzzy.js");
const { formatSlotLabel } = require("./store.js");
const { isWindowsPlatform } = require("./hotkeys.js");
const { ICONS } = require("./icons.js");
const {
  openSpotlightModal,
  openRecordHotkeyModal,
  openBindItemModal,
  openCapturePresetModal,
  openChainEditorModal,
  openSettingsModal,
  openStreamDeckModal,
  showAlertModal,
  buildUnifiedItems,
  badgeForKind,
  formatStepSummary,
  escapeHtml
} = require("./palette.js");

const LIBRARY_PAGE_SIZE = 80;

class QuickFXPanelController {
  constructor({ engine, store, bridge }) {
    this.engine = engine;
    this.store = store;
    this.bridge = bridge;
    this.catalog = { videoEffects: [], audioEffects: [], videoTransitions: [], all: [] };
    this.activeTab = "slots"; // "slots" | "library" | "chains"
    this.slotFilter = "all";
    this.browseKind = "all";
    this.presetOrigin = "user"; // "user" | "factory" | "all"
    this.libraryRenderLimit = LIBRARY_PAGE_SIZE;
    this._currentLibraryItems = [];
    this._browseDebounce = null;
    this._sysKeysOpen = false;
    this._slotsOpen = false;
    this._expandedShortcutId = null;
    this._expandedChainId = null;
    this.initialized = false;
    this.bridgeStatus = { connected: false, premiereActive: false, registeredCount: 0, accessibility: false, lastError: null };
  }

  setStatus(message, type = "info") {
    const bar = document.getElementById("status-bar");
    const textEl = document.getElementById("status-bar-text");
    const iconEl = document.getElementById("status-bar-icon");
    if (!bar) return;

    if (textEl) {
      textEl.textContent = message;
      textEl.title = message;
    } else {
      bar.textContent = message;
    }

    bar.className = "status-bar";
    if (type === "success") {
      bar.classList.add("status-success");
      if (iconEl) iconEl.innerHTML = ICONS.check(12, "#4ADE80");
    } else if (type === "error") {
      bar.classList.add("status-error");
      if (iconEl) iconEl.innerHTML = ICONS.alert(12, "#FCA5A5");
    } else {
      if (iconEl) iconEl.innerHTML = ICONS.info(12, "#818CF8");
    }
  }

  updateBridgeStatus(status) {
    this.bridgeStatus = status;
    const pill = document.getElementById("helper-status-pill");
    const label = document.getElementById("helper-status-label");
    if (!pill) return;

    if (status.connected) {
      pill.className = "helper-pill online";
      if (label) label.textContent = `Live (${status.registeredCount})`;
      pill.title = `QuickFXHelper online — ${status.registeredCount} active shortcut(s). Click for details.`;
    } else {
      pill.className = "helper-pill offline";
      if (label) label.textContent = "Off";
      pill.title = status.lastError
        ? `QuickFXHelper offline (${status.lastError}). Click for details.`
        : "QuickFXHelper offline. Click for instructions.";
    }
  }

  syncBridge() {
    if (!this.bridge) return;
    this.bridge.syncHotkeys(this.store.getAllActiveHotkeys());
  }

  async init() {
    if (this.initialized) {
      this.syncBridge();
      this.renderAll();
      return;
    }
    this.initialized = true;

    this._bindStaticEvents();
    this.store.subscribe(() => {
      this.syncBridge();
      this.renderAll();
    });

    if (!this.store.loaded) {
      await this.store.load();
    }

    this.syncBridge();
    this.updateBridgeStatus(this.bridgeStatus);
    await this.refreshCatalog(false);
    this.renderAll();
  }

  async refreshCatalog(forceRefresh = true) {
    this.setStatus("Scanning Premiere Pro library...");
    try {
      this.catalog = await this.engine.discoverCatalog({ forceRefresh });
      await this.store.autoDiscoverPremierePresets();
      if (this.store.getLinkedPrfpsets().length > 0) {
        await this.store.syncLinkedPrfpsets().catch(() => {});
      }

      const v = this.catalog.videoEffects.length;
      const a = this.catalog.audioEffects.length;
      const t = this.catalog.videoTransitions.length;
      const p = this.store.getPresets().filter((x) => x.origin !== "factory").length;
      this.setStatus(`Ready • ${v + a + t} FX & ${p} presets`, "success");
    } catch (err) {
      this.setStatus(`Scan error: ${err.message || err}`, "error");
    }
    this.renderAll();
  }

  async _syncPresetsAction() {
    try {
      const autoRes = await this.store.autoDiscoverPremierePresets();
      const linkRes = await this.store.syncLinkedPrfpsets();
      const totalUser = this.store.getPresets().filter((p) => p.origin !== "factory").length;
      this.setStatus(
        `Synced ${totalUser} preset${totalUser === 1 ? "" : "s"} (${autoRes.userCount} auto, ${linkRes.totalPresets} linked).`,
        "success"
      );
    } catch (err) {
      this.setStatus(err.message || String(err), "error");
    }
  }

  async _importPrfpsetAction() {
    try {
      const res = await this.store.importPrfpsetFiles();
      if (!res) return;
      if (res.totalImported === 0) {
        this.setStatus(`No effect presets found inside ${res.fileNames.join(", ")}.`, "error");
      } else {
        this.setStatus(
          `Imported ${res.totalImported} preset${res.totalImported === 1 ? "" : "s"} from ${res.fileNames.join(", ")}.`,
          "success"
        );
      }
    } catch (err) {
      this.setStatus(err.message || String(err), "error");
    }
  }

  async _exportConfigAction() {
    try {
      const p = await this.store.exportToFile();
      if (p) this.setStatus(`Exported backup to ${p}`, "success");
    } catch (err) {
      this.setStatus(err.message || String(err), "error");
    }
  }

  async _importConfigAction() {
    try {
      const name = await this.store.importFromFile({ merge: true });
      if (name) this.setStatus(`Imported config from ${name}`, "success");
    } catch (err) {
      this.setStatus(err.message || String(err), "error");
    }
  }

  _bindStaticEvents() {
    // Enter / Space activates any <div role="button" | "tab">
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const target = ev.target;
      if (!target || target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA") return;
      const role = target.getAttribute && target.getAttribute("role");
      if (role === "button" || role === "tab") {
        ev.preventDefault();
        target.click();
      }
    });

    // Helper status pill
    const pill = document.getElementById("helper-status-pill");
    if (pill) {
      pill.addEventListener("click", async () => {
        const isWin = isWindowsPlatform();
        if (this.bridgeStatus.connected) {
          const accText = this.bridgeStatus.accessibility
            ? "Enabled (Merlin native Premiere keystrokes ready)"
            : isWin
              ? "Ready (Windows SendInput)"
              : "Optional — grant Accessibility to QuickFXHelper in macOS Privacy & Security to use Merlin keystrokes.";
          await showAlertModal(
            "QuickFX Helper — Connected",
            `Bridge: http://127.0.0.1:49271\nActive shortcuts: ${this.bridgeStatus.registeredCount}\nStream Deck API: GET /hotkeys & /trigger/<id>\nMerlin Keystrokes: ${accText}`
          );
        } else {
          const errLine = this.bridgeStatus.lastError ? `\nDiagnostic: ${this.bridgeStatus.lastError}\n` : "";
          const startTip = isWin
            ? `Start helper on Windows:\nRun QuickFX-Installer-Windows.exe (or %LOCALAPPDATA%\\QuickFX\\QuickFXHelper.exe)`
            : `Start helper on macOS:\nRun QuickFX Installer.app, or in Terminal:\nlaunchctl kickstart -k gui/$(id -u)/com.quickfx.premiere.helper`;
          await showAlertModal(
            "QuickFX Helper — Offline",
            `Could not connect to http://127.0.0.1:49271.${errLine}\n${startTip}`
          );
        }
      });
    }

    // Header: Search / Command Palette
    const paletteBtn = document.getElementById("btn-open-palette");
    if (paletteBtn) {
      paletteBtn.addEventListener("click", () => {
        openSpotlightModal({
          engine: this.engine,
          store: this.store,
          bridge: this.bridge,
          mode: "apply",
          onStatus: (m, t) => this.setStatus(m, t)
        });
      });
    }

    // Header: Unified Settings modal
    const settingsBtn = document.getElementById("btn-open-settings");
    if (settingsBtn) {
      settingsBtn.addEventListener("click", async () => {
        await openSettingsModal({
          store: this.store,
          bridge: this.bridge,
          bridgeStatus: this.bridgeStatus,
          onRescanCatalog: () => this.refreshCatalog(true),
          onSyncPresets: () => this._syncPresetsAction(),
          onImportPrfpset: () => this._importPrfpsetAction(),
          onExportJson: () => this._exportConfigAction(),
          onImportJson: () => this._importConfigAction(),
          onStatus: (m, t) => this.setStatus(m, t)
        });
      });
    }

    // Inline profile quick-switcher (shown automatically when 2+ profiles exist)
    const profileSelect = document.getElementById("profile-select");
    if (profileSelect) {
      profileSelect.addEventListener("change", async () => {
        const prof = await this.store.setActiveProfile(profileSelect.value);
        if (prof) this.setStatus(`Profile: ${prof.name}`, "success");
      });
    }

    // 3-Tab switching
    const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab") || "slots";
        this.activeTab = target;
        tabBtns.forEach((b) => {
          const isActive = b === btn;
          b.classList.toggle("active", isActive);
          b.setAttribute("aria-selected", isActive ? "true" : "false");
        });
        document.querySelectorAll(".tab-pane").forEach((pane) => {
          pane.classList.toggle("active", pane.id === `tab-${target}`);
        });
        this.renderActiveTab();
      });
    });

    // Add Direct Shortcut
    const addDirectBtn = document.getElementById("btn-add-direct-shortcut");
    if (addDirectBtn) {
      addDirectBtn.addEventListener("click", async () => {
        const chosen = await openSpotlightModal({
          engine: this.engine,
          store: this.store,
          bridge: this.bridge,
          mode: "pick",
          customTitle: "Step 1/2 — Choose Action, Effect, or Preset",
          onStatus: (m, t) => this.setStatus(m, t)
        });
        if (!chosen) return;

        const keyRes = await openRecordHotkeyModal({
          title: `Step 2/2 — Key for "${chosen.label}"`,
          subtitle: `Press the shortcut for "${chosen.label}".`,
          store: this.store,
          bridge: this.bridge
        });
        if (!keyRes || keyRes.action !== "save" || !keyRes.hotkey) return;

        await this.store.upsertDirectShortcut({ binding: chosen, hotkey: keyRes.hotkey });
        this.setStatus(`Bound ${keyRes.hotkey.label} → ${chosen.label}`, "success");
      });
    }

    // Delegated handler for Direct Shortcuts list
    const directListEl = document.getElementById("direct-shortcuts-list");
    if (directListEl) {
      directListEl.addEventListener("click", async (ev) => {
        const keyBtn = ev.target.closest(".ds-key-btn");
        if (keyBtn) {
          const ds = this.store.getDirectShortcutById(keyBtn.getAttribute("data-id"));
          if (!ds) return;
          const res = await openRecordHotkeyModal({
            title: `Key for "${ds.binding.label}"`,
            currentHotkey: ds.hotkey,
            store: this.store,
            excludeId: ds.id,
            bridge: this.bridge
          });
          if (!res) return;
          await this.store.upsertDirectShortcut({ id: ds.id, binding: ds.binding, hotkey: res.hotkey });
          this.setStatus(res.hotkey ? `Updated key → ${res.hotkey.label}` : "Cleared key", "success");
          return;
        }
        const runBtn = ev.target.closest(".ds-run-btn");
        if (runBtn) {
          await this.executeDirectShortcut(runBtn.getAttribute("data-id"));
          return;
        }
        const moreBtn = ev.target.closest(".ds-more-btn");
        if (moreBtn) {
          const id = moreBtn.getAttribute("data-id");
          this._expandedShortcutId = this._expandedShortcutId === id ? null : id;
          this.renderDirectShortcuts();
          return;
        }
        const changeBtn = ev.target.closest(".ds-change-btn");
        if (changeBtn) {
          const ds = this.store.getDirectShortcutById(changeBtn.getAttribute("data-id"));
          if (!ds) return;
          const chosen = await openSpotlightModal({
            engine: this.engine,
            store: this.store,
            bridge: this.bridge,
            mode: "pick",
            customTitle: `Change Action for ${ds.hotkey ? ds.hotkey.label : "Shortcut"}`,
            onStatus: (m, t) => this.setStatus(m, t)
          });
          if (!chosen) return;
          await this.store.upsertDirectShortcut({ id: ds.id, binding: chosen, hotkey: ds.hotkey });
          this.setStatus(`Updated → ${chosen.label}`, "success");
          return;
        }
        const apiBtn = ev.target.closest(".ds-api-btn");
        if (apiBtn) {
          const ds = this.store.getDirectShortcutById(apiBtn.getAttribute("data-id"));
          if (!ds) return;
          await openStreamDeckModal({
            title: `Stream Deck URL — ${ds.binding ? ds.binding.label : ds.id}`,
            triggerId: ds.id,
            bridge: this.bridge
          });
          return;
        }
        const delBtn = ev.target.closest(".ds-del-btn");
        if (delBtn) {
          const id = delBtn.getAttribute("data-id");
          const ds = this.store.getDirectShortcutById(id);
          if (this._expandedShortcutId === id) this._expandedShortcutId = null;
          await this.store.deleteDirectShortcut(id);
          this.setStatus(`Removed ${ds && ds.binding ? ds.binding.label : "shortcut"}.`);
        }
      });

      directListEl.addEventListener("change", async (ev) => {
        const el = ev.target;
        const id = el.getAttribute("data-id");
        const ds = this.store.getDirectShortcutById(id);
        if (!ds) return;
        if (el.classList.contains("ds-trans-placement")) {
          await this.store.upsertDirectShortcut({
            id: ds.id,
            hotkey: ds.hotkey,
            binding: { ...ds.binding, transitionOptions: { ...(ds.binding.transitionOptions || {}), placement: el.value } }
          });
        } else if (el.classList.contains("ds-trans-dur")) {
          const val = parseFloat(el.value);
          if (val > 0) {
            await this.store.upsertDirectShortcut({
              id: ds.id,
              hotkey: ds.hotkey,
              binding: { ...ds.binding, transitionOptions: { ...(ds.binding.transitionOptions || {}), durationSeconds: val } }
            });
          }
        }
      });
    }

    // Collapsible Accordions on Shortcuts tab
    const toggleSys = document.getElementById("toggle-sys-keys");
    if (toggleSys) {
      toggleSys.addEventListener("click", () => {
        this._sysKeysOpen = !this._sysKeysOpen;
        this.renderDisclosures();
      });
    }
    const toggleSlots = document.getElementById("toggle-premiere-slots");
    if (toggleSlots) {
      toggleSlots.addEventListener("click", () => {
        this._slotsOpen = !this._slotsOpen;
        this.renderDisclosures();
        if (this._slotsOpen) this.renderSlotsTab();
      });
    }

    // System hotkeys
    const sysPaletteBtn = document.getElementById("btn-sys-palette-key");
    if (sysPaletteBtn) {
      sysPaletteBtn.addEventListener("click", async () => {
        const res = await openRecordHotkeyModal({
          title: "Command Palette Hotkey",
          subtitle: "Summon QuickFX Command Palette anywhere in Premiere Pro.",
          currentHotkey: this.store.getSystemHotkey("open-palette"),
          store: this.store,
          excludeId: "open-palette",
          bridge: this.bridge
        });
        if (!res) return;
        await this.store.setSystemHotkey("open-palette", res.hotkey);
        this.setStatus(res.hotkey ? `Palette key: ${res.hotkey.label}` : "Cleared Palette key", "success");
      });
    }

    const sysCaptureBtn = document.getElementById("btn-sys-capture-key");
    if (sysCaptureBtn) {
      sysCaptureBtn.addEventListener("click", async () => {
        const res = await openRecordHotkeyModal({
          title: "Capture Preset Hotkey",
          subtitle: "Capture effects from the currently selected clip.",
          currentHotkey: this.store.getSystemHotkey("capture-preset"),
          store: this.store,
          excludeId: "capture-preset",
          bridge: this.bridge
        });
        if (!res) return;
        await this.store.setSystemHotkey("capture-preset", res.hotkey);
        this.setStatus(res.hotkey ? `Capture key: ${res.hotkey.label}` : "Cleared Capture key", "success");
      });
    }

    // Premiere Slots filters
    const slotFilterBtns = Array.from(document.querySelectorAll("[data-slot-filter]"));
    slotFilterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        slotFilterBtns.forEach((b) => b.classList.toggle("active", b === btn));
        this.slotFilter = btn.getAttribute("data-slot-filter") || "all";
        this.renderSlotsTab();
      });
    });

    // Library tab: Search + Category pills + Contextual Preset tools
    const browseSearch = document.getElementById("browse-search");
    if (browseSearch) {
      browseSearch.addEventListener("input", () => {
        if (this._browseDebounce) clearTimeout(this._browseDebounce);
        this._browseDebounce = setTimeout(() => {
          this.libraryRenderLimit = LIBRARY_PAGE_SIZE;
          this.renderLibraryTab();
        }, 50);
      });
    }

    const browseFilterBtns = Array.from(document.querySelectorAll("#browse-filters .pill-btn"));
    browseFilterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        browseFilterBtns.forEach((b) => b.classList.toggle("active", b === btn));
        this.browseKind = btn.getAttribute("data-kind") || "all";
        this.libraryRenderLimit = LIBRARY_PAGE_SIZE;
        this.renderLibraryTab();
      });
    });

    const presetOriginBtns = Array.from(document.querySelectorAll("#presets-origin-filters .pill-btn"));
    presetOriginBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        presetOriginBtns.forEach((b) => b.classList.toggle("active", b === btn));
        this.presetOrigin = btn.getAttribute("data-preset-origin") || "user";
        this.libraryRenderLimit = LIBRARY_PAGE_SIZE;
        this.renderLibraryTab();
      });
    });

    const captureBtn = document.getElementById("btn-capture-preset");
    if (captureBtn) {
      captureBtn.addEventListener("click", async () => {
        await openCapturePresetModal({
          engine: this.engine,
          store: this.store,
          bridge: this.bridge,
          onStatus: (m, t) => this.setStatus(m, t)
        });
      });
    }

    const syncPrfpsetBtn = document.getElementById("btn-sync-prfpset");
    if (syncPrfpsetBtn) {
      syncPrfpsetBtn.addEventListener("click", () => this._syncPresetsAction());
    }

    const importPrfpsetBtn = document.getElementById("btn-import-prfpset");
    if (importPrfpsetBtn) {
      importPrfpsetBtn.addEventListener("click", () => this._importPrfpsetAction());
    }

    // Delegated click handler for unified Library list (zero lag even for 2,000+ items!)
    const browseListEl = document.getElementById("browse-list");
    if (browseListEl) {
      browseListEl.addEventListener("click", async (ev) => {
        const loadMore = ev.target.closest("#btn-library-load-more");
        if (loadMore) {
          this.libraryRenderLimit += LIBRARY_PAGE_SIZE;
          this.renderLibraryTab();
          return;
        }
        const applyBtn = ev.target.closest(".lib-apply-btn");
        if (applyBtn) {
          const item = this._currentLibraryItems[Number(applyBtn.getAttribute("data-idx"))];
          if (item) await this.executeItem(item);
          return;
        }
        const bindBtn = ev.target.closest(".lib-bind-btn");
        if (bindBtn) {
          const item = this._currentLibraryItems[Number(bindBtn.getAttribute("data-idx"))];
          if (item) await this._bindItemWithDialog(item);
          return;
        }
        const delBtn = ev.target.closest(".lib-del-preset-btn");
        if (delBtn) {
          const id = delBtn.getAttribute("data-id");
          const preset = this.store.getPresetById(id);
          await this.store.deletePreset(id);
          this.setStatus(`Deleted preset "${preset ? preset.name : id}".`);
        }
      });
    }

    // Chains tab
    const newChainBtn = document.getElementById("btn-new-chain");
    if (newChainBtn) {
      newChainBtn.addEventListener("click", async () => {
        await openChainEditorModal({
          engine: this.engine,
          store: this.store,
          bridge: this.bridge,
          existingChain: null,
          onStatus: (m, t) => this.setStatus(m, t)
        });
      });
    }

    const chainsListEl = document.getElementById("chains-list");
    if (chainsListEl) {
      chainsListEl.addEventListener("click", async (ev) => {
        const runBtn = ev.target.closest(".chain-run-btn");
        if (runBtn) {
          const chain = this.store.getChainById(runBtn.getAttribute("data-id"));
          if (chain) await this.executeItem({ kind: "chain", chainId: chain.id, label: chain.name });
          return;
        }
        const bindBtn = ev.target.closest(".chain-bind-btn");
        if (bindBtn) {
          const chain = this.store.getChainById(bindBtn.getAttribute("data-id"));
          if (chain) await this._bindItemWithDialog({ kind: "chain", chainId: chain.id, label: chain.name });
          return;
        }
        const moreBtn = ev.target.closest(".chain-more-btn");
        if (moreBtn) {
          const id = moreBtn.getAttribute("data-id");
          this._expandedChainId = this._expandedChainId === id ? null : id;
          this.renderChainsTab();
          return;
        }
        const editBtn = ev.target.closest(".chain-edit-btn");
        if (editBtn) {
          const chain = this.store.getChainById(editBtn.getAttribute("data-id"));
          if (chain) {
            await openChainEditorModal({
              engine: this.engine,
              store: this.store,
              bridge: this.bridge,
              existingChain: chain,
              onStatus: (m, t) => this.setStatus(m, t)
            });
          }
          return;
        }
        const apiBtn = ev.target.closest(".chain-api-btn");
        if (apiBtn) {
          const chain = this.store.getChainById(apiBtn.getAttribute("data-id"));
          if (chain) {
            await openStreamDeckModal({
              title: `Stream Deck URL — ${chain.name}`,
              triggerId: `chain:${chain.id}`,
              bridge: this.bridge
            });
          }
          return;
        }
        const delBtn = ev.target.closest(".chain-del-btn");
        if (delBtn) {
          const id = delBtn.getAttribute("data-id");
          const chain = this.store.getChainById(id);
          if (this._expandedChainId === id) this._expandedChainId = null;
          await this.store.deleteChain(id);
          this.setStatus(`Deleted chain "${chain ? chain.name : id}".`);
        }
      });
    }
  }

  renderAll() {
    this.renderTabCounts();
    this.renderActiveTab();
  }

  renderActiveTab() {
    if (this.activeTab === "slots") {
      this.renderProfileInline();
      this.renderDirectShortcuts();
      this.renderDisclosures();
      if (this._slotsOpen) this.renderSlotsTab();
    } else if (this.activeTab === "library") {
      this.renderLibraryTab();
    } else if (this.activeTab === "chains") {
      this.renderChainsTab();
    }
  }

  renderTabCounts() {
    const shortcutsEl = document.getElementById("tab-count-shortcuts");
    const chainsEl = document.getElementById("tab-count-chains");
    if (shortcutsEl) {
      const boundSlots = this.store.getAllSlots().filter((s) => Boolean(s.binding)).length;
      const direct = this.store.getDirectShortcuts().length;
      shortcutsEl.textContent = String(direct + boundSlots);
    }
    if (chainsEl) {
      chainsEl.textContent = String(this.store.getChains().length);
    }
  }

  renderProfileInline() {
    const sel = document.getElementById("profile-select");
    if (!sel) return;
    const profiles = this.store.getProfiles();
    const active = this.store.getActiveProfile();
    if (profiles.length <= 1) {
      sel.style.display = "none";
      return;
    }
    sel.style.display = "inline-block";
    sel.innerHTML = profiles
      .map((p) => `<option value="${escapeHtml(p.id)}" ${active && p.id === active.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
      .join("");
  }

  renderDisclosures() {
    // 1. System keys accordion
    const sysBody = document.getElementById("body-sys-keys");
    const sysChev = document.getElementById("chev-sys-keys");
    const sysToggle = document.getElementById("toggle-sys-keys");
    const sysSummary = document.getElementById("summary-sys-keys");
    const palHk = this.store.getSystemHotkey("open-palette");
    const capHk = this.store.getSystemHotkey("capture-preset");

    if (sysBody) sysBody.style.display = this._sysKeysOpen ? "block" : "none";
    if (sysChev) sysChev.innerHTML = this._sysKeysOpen ? ICONS.chevronDown(12) : ICONS.chevronRight(12);
    if (sysToggle) sysToggle.setAttribute("aria-expanded", this._sysKeysOpen ? "true" : "false");
    if (sysSummary) {
      const parts = [];
      if (palHk) parts.push(palHk.label);
      if (capHk) parts.push(capHk.label);
      sysSummary.textContent = parts.length > 0 ? parts.join(" • ") : "Optional";
    }

    const palBtn = document.getElementById("btn-sys-palette-key");
    if (palBtn) {
      palBtn.textContent = palHk ? palHk.label : "Set Key...";
      palBtn.className = palHk ? "keycap-btn" : "keycap-btn unset";
      palBtn.style.marginRight = "0";
    }
    const capBtn = document.getElementById("btn-sys-capture-key");
    if (capBtn) {
      capBtn.textContent = capHk ? capHk.label : "Set Key...";
      capBtn.className = capHk ? "keycap-btn" : "keycap-btn unset";
      capBtn.style.marginRight = "0";
    }

    // 2. Premiere Slots accordion
    const slotsBody = document.getElementById("body-premiere-slots");
    const slotsChev = document.getElementById("chev-premiere-slots");
    const slotsToggle = document.getElementById("toggle-premiere-slots");
    const slotsSummary = document.getElementById("slots-summary");
    const boundCount = this.store.getAllSlots().filter((s) => Boolean(s.binding)).length;

    if (slotsBody) slotsBody.style.display = this._slotsOpen ? "block" : "none";
    if (slotsChev) slotsChev.innerHTML = this._slotsOpen ? ICONS.chevronDown(12) : ICONS.chevronRight(12);
    if (slotsToggle) slotsToggle.setAttribute("aria-expanded", this._slotsOpen ? "true" : "false");
    if (slotsSummary) slotsSummary.textContent = `${boundCount} bound`;
  }

  renderDirectShortcuts() {
    const listEl = document.getElementById("direct-shortcuts-list");
    if (!listEl) return;

    const list = this.store.getDirectShortcuts();
    if (list.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          No shortcuts yet.<br/>
          Click <strong>+ Add</strong> above or browse <strong>Library</strong> to bind any effect, preset, or command.
        </div>
      `;
      return;
    }

    listEl.innerHTML = list
      .map((ds) => {
        const b = ds.binding || {};
        const hk = ds.hotkey;
        const isExpanded = this._expandedShortcutId === ds.id;

        let moreDrawer = "";
        if (isExpanded) {
          let transSub = "";
          if (b.kind === "video-transition") {
            const placement =
              (b.transitionOptions && b.transitionOptions.placement) ||
              this.store.state.settings.transitionPlacement ||
              "both";
            const dur =
              (b.transitionOptions && b.transitionOptions.durationSeconds) ||
              this.store.state.settings.transitionDurationSeconds ||
              0.5;
            transSub = `
              <div class="slot-sub" style="margin-top:6px; padding-top:6px;">
                <label>Side</label>
                <select class="ds-trans-placement" data-id="${ds.id}" aria-label="Transition placement">
                  <option value="both" ${placement === "both" ? "selected" : ""}>Start &amp; End</option>
                  <option value="start" ${placement === "start" ? "selected" : ""}>Start</option>
                  <option value="end" ${placement === "end" ? "selected" : ""}>End</option>
                </select>
                <label>Dur (s)</label>
                <input class="ds-trans-dur tabular-nums" data-id="${ds.id}" type="number" step="0.1" min="0.05" max="30" value="${dur}" style="width:54px;" />
              </div>
            `;
          }

          moreDrawer = `
            <div class="row-more-bar">
              <div style="display:flex; align-items:center;">
                <div class="qfx-btn btn-ghost btn-sm ds-change-btn" role="button" tabindex="0" data-id="${ds.id}">${ICONS.sliders(11)}Change</div>
                <div class="qfx-btn btn-ghost btn-sm ds-api-btn" role="button" tabindex="0" data-id="${ds.id}">${ICONS.terminal(11, "#93C5FD")}Stream Deck</div>
              </div>
              <div class="qfx-btn btn-danger btn-sm ds-del-btn" role="button" tabindex="0" data-id="${ds.id}">${ICONS.trash(11, "#FCA5A5")}Remove</div>
            </div>
            ${transSub}
          `;
        }

        return `
          <div class="slot-card bound">
            <div class="slot-top">
              <div class="slot-info">
                <div class="keycap-btn ${hk ? "" : "unset"} ds-key-btn" role="button" tabindex="0" data-id="${ds.id}" title="Click to change shortcut key">
                  ${escapeHtml(hk ? hk.label : "Key")}
                </div>
                <div style="min-width:0; flex:1;">
                  <div class="slot-binding-name" title="${escapeHtml(b.label)}">${escapeHtml(b.label)}</div>
                  <div class="slot-kind-sub">${this._humanKindLabel(b.kind)}</div>
                </div>
              </div>
              <div class="slot-actions">
                <div class="qfx-btn btn-secondary btn-sm btn-icon-only ds-run-btn" role="button" tabindex="0" data-id="${ds.id}" title="Run now" aria-label="Run ${escapeHtml(b.label)}">${ICONS.play(11)}</div>
                <div class="qfx-btn ${isExpanded ? "btn-secondary" : "btn-ghost"} btn-sm btn-icon-only ds-more-btn" role="button" tabindex="0" data-id="${ds.id}" title="More options" aria-label="More options for ${escapeHtml(b.label)}">${ICONS.more(13)}</div>
              </div>
            </div>
            ${moreDrawer}
          </div>
        `;
      })
      .join("");
  }

  _humanKindLabel(kind) {
    if (kind === "command") return "Command";
    if (kind === "chain") return "Action Chain";
    if (kind === "preset") return "Preset";
    if (kind === "video-effect") return "Video Effect";
    if (kind === "audio-effect") return "Audio Effect";
    if (kind === "video-transition") return "Transition";
    return "Action";
  }

  renderSlotsTab() {
    const listEl = document.getElementById("slots-list");
    if (!listEl) return;

    const allSlots = this.store.getAllSlots();
    const filtered = allSlots.filter((s) => {
      if (this.slotFilter === "bound") return Boolean(s.binding);
      if (this.slotFilter === "empty") return !s.binding;
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:10px;">No ${escapeHtml(this.slotFilter)} slots.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((slot) => {
        const b = slot.binding;
        const hk = b && b.hotkey ? b.hotkey : null;
        return `
          <div class="slot-card ${b ? "bound" : ""}" style="padding:6px 8px;">
            <div class="slot-top">
              <div class="slot-info">
                <span class="slot-id-tag">${escapeHtml(slot.displayLabel)}</span>
                ${
                  b
                    ? `<div class="keycap-btn ${hk ? "" : "unset"} slot-key-btn" role="button" tabindex="0" data-slot="${slot.id}" title="Set direct key">${escapeHtml(hk ? hk.label : "Key")}</div><span class="slot-binding-name" title="${escapeHtml(b.label)}">${escapeHtml(b.label)}</span>`
                    : `<span class="slot-binding-empty">Empty</span>`
                }
              </div>
              <div class="slot-actions">
                ${b ? `<div class="qfx-btn btn-secondary btn-sm btn-icon-only slot-run-btn" role="button" tabindex="0" data-slot="${slot.id}" title="Run">${ICONS.play(11)}</div>` : ""}
                <div class="qfx-btn ${b ? "btn-ghost btn-sm btn-icon-only" : "btn-secondary btn-sm"} slot-assign-btn" role="button" tabindex="0" data-slot="${slot.id}" title="${b ? "Change" : "Assign"}">${b ? ICONS.sliders(11) : "Assign"}</div>
                ${b ? `<div class="qfx-btn btn-danger btn-sm btn-icon-only slot-clear-btn" role="button" tabindex="0" data-slot="${slot.id}" title="Clear">${ICONS.trash(11)}</div>` : ""}
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll(".slot-assign-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slotId = btn.getAttribute("data-slot");
        const chosen = await openSpotlightModal({
          engine: this.engine,
          store: this.store,
          bridge: this.bridge,
          mode: "pick",
          slotId,
          onStatus: (m, t) => this.setStatus(m, t)
        });
        if (chosen) {
          await this.store.bindSlot(slotId, chosen);
          this.setStatus(`Bound ${formatSlotLabel(slotId)} → ${chosen.label}`, "success");
        }
      });
    });

    listEl.querySelectorAll(".slot-key-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slotId = btn.getAttribute("data-slot");
        const binding = this.store.getSlot(slotId);
        if (!binding) return;
        const res = await openRecordHotkeyModal({
          title: `Key for ${formatSlotLabel(slotId)}`,
          currentHotkey: binding.hotkey || null,
          store: this.store,
          excludeId: slotId,
          bridge: this.bridge
        });
        if (!res) return;
        await this.store.setSlotHotkey(slotId, res.hotkey);
        this.setStatus(res.hotkey ? `${formatSlotLabel(slotId)} → ${res.hotkey.label}` : `Cleared key`, "success");
      });
    });

    listEl.querySelectorAll(".slot-run-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await this.executeSlot(btn.getAttribute("data-slot"));
      });
    });

    listEl.querySelectorAll(".slot-clear-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slotId = btn.getAttribute("data-slot");
        await this.store.clearSlot(slotId);
        this.setStatus(`Cleared ${formatSlotLabel(slotId)}.`);
      });
    });
  }

  renderLibraryTab() {
    const listEl = document.getElementById("browse-list");
    const countEl = document.getElementById("browse-count");
    const searchEl = document.getElementById("browse-search");
    const presetTools = document.getElementById("library-preset-tools");
    if (!listEl) return;

    const isPresetView = this.browseKind === "preset";
    if (presetTools) presetTools.style.display = isPresetView ? "flex" : "none";

    const query = (searchEl ? searchEl.value : "").trim();
    const slotByKey = this.store.getSlotLookupMap();

    let visibleItems = [];
    let totalCount = 0;

    if (isPresetView) {
      const allPresets = this.store.getPresets().filter((p) => {
        if (this.presetOrigin === "user") return p.origin !== "factory";
        if (this.presetOrigin === "factory") return p.origin === "factory";
        return true;
      });
      const qLower = query.toLowerCase();
      const filtered = !qLower
        ? allPresets
        : allPresets.filter((p) => {
            const hay = `${p.name} ${p.folder || ""} ${(p.videoComponents || []).map((c) => c.displayName).join(" ")} ${(p.audioComponents || []).map((c) => c.displayName).join(" ")}`.toLowerCase();
            return hay.includes(qLower);
          });
      totalCount = filtered.length;
      visibleItems = filtered.slice(0, this.libraryRenderLimit).map((p) => {
        const fx = [...(p.videoComponents || []).map((c) => c.displayName), ...(p.audioComponents || []).map((c) => c.displayName)].join(" + ");
        return {
          kind: "preset",
          presetId: p.id,
          id: p.id,
          label: p.name,
          displayName: p.name,
          subtitle: p.folder ? `${p.folder}${fx ? ` • ${fx}` : ""}` : fx || "Preset",
          slotKey: `preset:${p.id}`,
          canDelete: p.source !== "prfpset" || !p.autoDiscovered
        };
      });
    } else {
      const unified = buildUnifiedItems(this.catalog, this.store, { includeChains: false });
      const matches = searchItems(unified, query, {
        limit: this.libraryRenderLimit,
        kindFilter: this.browseKind,
        recentKeys: this.store.state.recents || [],
        slotByKey
      });
      totalCount = matches.length;
      visibleItems = matches.map((entry) => ({
        ...entry.item,
        subtitle: entry.item.matchName && entry.item.matchName !== entry.item.label ? entry.item.matchName : this._humanKindLabel(entry.item.kind),
        slotKey: makeItemKey(entry.item),
        canDelete: false
      }));
    }

    this._currentLibraryItems = visibleItems;

    if (countEl) {
      if (isPresetView && totalCount > visibleItems.length) {
        countEl.textContent = `Showing ${visibleItems.length} of ${totalCount} presets`;
      } else {
        countEl.textContent = `${visibleItems.length} item${visibleItems.length === 1 ? "" : "s"}`;
      }
    }

    if (visibleItems.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No matches${query ? ` for "<strong>${escapeHtml(query)}</strong>"` : ""}.</div>`;
      return;
    }

    let html = visibleItems
      .map((item, idx) => {
        const boundKey = slotByKey[item.slotKey];
        return `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">
                ${badgeForKind(item.kind)}
                <span class="list-row-label" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</span>
                ${boundKey ? `<span class="badge badge-slot" style="margin-left:6px; margin-right:0;">${escapeHtml(boundKey)}</span>` : ""}
              </div>
              ${item.subtitle ? `<div class="list-row-meta" title="${escapeHtml(item.subtitle)}">${escapeHtml(item.subtitle)}</div>` : ""}
            </div>
            <div class="list-row-actions">
              <div class="qfx-btn btn-secondary btn-sm btn-icon-only lib-apply-btn" role="button" tabindex="0" data-idx="${idx}" title="Apply now" aria-label="Apply ${escapeHtml(item.label)}">${ICONS.play(11)}</div>
              <div class="qfx-btn btn-ghost btn-sm lib-bind-btn" role="button" tabindex="0" data-idx="${idx}" title="Bind to shortcut">Bind</div>
              ${item.canDelete ? `<div class="qfx-btn btn-danger btn-sm btn-icon-only lib-del-preset-btn" role="button" tabindex="0" data-id="${item.id}" title="Delete preset">${ICONS.trash(11)}</div>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    if (isPresetView && totalCount > visibleItems.length) {
      const remaining = totalCount - visibleItems.length;
      html += `
        <div class="load-more-wrap">
          <div id="btn-library-load-more" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">
            Show ${Math.min(LIBRARY_PAGE_SIZE, remaining)} More (${remaining} left)
          </div>
        </div>
      `;
    }

    listEl.innerHTML = html;
  }

  renderChainsTab() {
    const listEl = document.getElementById("chains-list");
    if (!listEl) return;

    const chains = this.store.getChains();
    const slotByKey = this.store.getSlotLookupMap();

    if (chains.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          No action chains yet.<br/>
          Click <strong>+ New Chain</strong> to stack effects, presets, commands, or Merlin shortcuts into one key.
        </div>
      `;
      return;
    }

    listEl.innerHTML = chains
      .map((c) => {
        const keyBadge = slotByKey[`chain:${c.id}`];
        const pipeline = (c.steps || []).map((s) => formatStepSummary(s)).join(" → ") || "No steps";
        const isExpanded = this._expandedChainId === c.id;

        const moreDrawer = isExpanded
          ? `
            <div class="row-more-bar">
              <div style="display:flex; align-items:center;">
                <div class="qfx-btn btn-ghost btn-sm chain-edit-btn" role="button" tabindex="0" data-id="${c.id}">${ICONS.edit(11)}Edit Steps</div>
                <div class="qfx-btn btn-ghost btn-sm chain-api-btn" role="button" tabindex="0" data-id="${c.id}">${ICONS.terminal(11, "#93C5FD")}Stream Deck</div>
              </div>
              <div class="qfx-btn btn-danger btn-sm chain-del-btn" role="button" tabindex="0" data-id="${c.id}">${ICONS.trash(11, "#FCA5A5")}Delete</div>
            </div>
          `
          : "";

        return `
          <div class="slot-card bound">
            <div class="slot-top">
              <div class="list-row-main">
                <div class="list-row-title">
                  ${keyBadge ? `<span class="badge badge-slot">${escapeHtml(keyBadge)}</span>` : ""}
                  <span class="list-row-label" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
                </div>
                <div class="list-row-meta" title="${escapeHtml(pipeline)}">${(c.steps || []).length} step${(c.steps || []).length === 1 ? "" : "s"} • ${escapeHtml(pipeline)}</div>
              </div>
              <div class="list-row-actions">
                <div class="qfx-btn btn-secondary btn-sm btn-icon-only chain-run-btn" role="button" tabindex="0" data-id="${c.id}" title="Run chain">${ICONS.play(11)}</div>
                <div class="qfx-btn btn-ghost btn-sm chain-bind-btn" role="button" tabindex="0" data-id="${c.id}" title="Bind shortcut">Bind</div>
                <div class="qfx-btn ${isExpanded ? "btn-secondary" : "btn-ghost"} btn-sm btn-icon-only chain-more-btn" role="button" tabindex="0" data-id="${c.id}" title="More options">${ICONS.more(13)}</div>
              </div>
            </div>
            ${moreDrawer}
          </div>
        `;
      })
      .join("");
  }

  async _bindItemWithDialog(item) {
    const res = await openBindItemModal({
      item,
      store: this.store,
      bridge: this.bridge
    });
    if (!res) return;

    if (res.mode === "direct") {
      await this.store.upsertDirectShortcut({ binding: item, hotkey: res.hotkey });
      this.setStatus(`Bound ${res.hotkey.label} → ${item.label}`, "success");
    } else if (res.slotId) {
      await this.store.bindSlot(res.slotId, { ...item, hotkey: res.hotkey || undefined });
      const keyPart = res.hotkey ? ` (${res.hotkey.label})` : "";
      this.setStatus(`Bound ${formatSlotLabel(res.slotId)}${keyPart} → ${item.label}`, "success");
    }
  }

  async executeItem(item) {
    try {
      const res = await this.engine.executeAction(item, this.store, { bridge: this.bridge });
      await this.store.recordRecent(makeItemKey(item));
      this.setStatus(res.message, "success");
      return res;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      this.setStatus(msg, "error");
      return null;
    }
  }

  async executeDirectShortcut(shortcutId) {
    if (!this.store.loaded) await this.store.load();
    const ds = this.store.getDirectShortcutById(shortcutId);
    if (!ds || !ds.binding) return null;
    try {
      const res = await this.engine.executeAction(ds.binding, this.store, { bridge: this.bridge });
      await this.store.recordRecent(makeItemKey(ds.binding));
      const tag = ds.hotkey ? `[${ds.hotkey.label}] ` : "";
      this.setStatus(`${tag}${res.message}`, "success");
      return res;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      this.setStatus(msg, "error");
      return null;
    }
  }

  async executeSlot(slotId, { showDialogOnError = false } = {}) {
    if (!this.store.loaded) await this.store.load();
    const binding = this.store.getSlot(slotId);
    if (!binding) {
      const msg = `${formatSlotLabel(slotId)} is not assigned yet.`;
      this.setStatus(msg, "error");
      if (showDialogOnError) await showAlertModal(`QuickFX ${formatSlotLabel(slotId)}`, msg);
      return null;
    }

    try {
      const res = await this.engine.executeAction(binding, this.store, { bridge: this.bridge });
      await this.store.recordRecent(makeItemKey(binding));
      this.setStatus(`[${formatSlotLabel(slotId)}] ${res.message}`, "success");
      return res;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      this.setStatus(`[${formatSlotLabel(slotId)}] ${msg}`, "error");
      if (showDialogOnError) await showAlertModal(`QuickFX ${formatSlotLabel(slotId)}`, msg);
      return null;
    }
  }
}

module.exports = {
  QuickFXPanelController
};
