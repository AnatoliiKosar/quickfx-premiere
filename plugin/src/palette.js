/**
 * UXP Modal Dialogs for QuickFX v1.5.1:
 *  - Spotlight Command Palette
 *  - Dual-mode Shortcut Recorder (live keydown capture + tactile Modifier Pills & Key Dropdown for F1-F20 / A-Z / 0-9)
 *  - Bind Effect/Preset to Shortcut Modal
 *  - Capture Preset Modal
 *  - Alert Modal
 */

const { searchItems, makeItemKey } = require("./fuzzy.js");
const { formatSlotLabel } = require("./store.js");
const {
  CODE_TO_MAC,
  CARBON_MODS,
  WIN_MODS,
  isWindowsPlatform,
  createHotkeyFromSpec,
  parseKeyboardEvent,
  getKeyPickerGroups
} = require("./hotkeys.js");
const { BUILTIN_COMMANDS } = require("./commands.js");
const { ICONS } = require("./icons.js");

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function badgeForKind(kind) {
  if (kind === "chain") return '<span class="badge badge-chain">Chain</span>';
  if (kind === "command") return '<span class="badge badge-cmd">Command</span>';
  if (kind === "press-premiere-key") return '<span class="badge badge-cmd">Merlin</span>';
  if (kind === "preset") return '<span class="badge badge-preset">Preset</span>';
  if (kind === "video-effect") return '<span class="badge badge-video-effect">Video FX</span>';
  if (kind === "audio-effect") return '<span class="badge badge-audio-effect">Audio FX</span>';
  if (kind === "video-transition") return '<span class="badge badge-video-transition">Transition</span>';
  if (
    kind === "clear-video-effects" ||
    kind === "clear-audio-effects" ||
    kind === "set-scale" ||
    kind === "set-opacity" ||
    kind === "toggle-disabled" ||
    kind === "add-marker" ||
    kind === "delay"
  ) {
    return '<span class="badge badge-util">Action</span>';
  }
  return '<span class="badge badge-muted">FX</span>';
}

function buildUnifiedItems(catalog, store, { includeChains = true } = {}) {
  const chainItems = includeChains
    ? store.getChains().map((c) => ({
        kind: "chain",
        chainId: c.id,
        id: c.id,
        label: c.name,
        displayName: c.name,
        matchName: (c.steps || []).map((s) => s.label).join(" → "),
        searchTags: `chain macro workflow ${(c.steps || []).map((s) => s.label).join(" ")}`
      }))
    : [];

  const commandItems = BUILTIN_COMMANDS.map((cmd) => ({
    kind: "command",
    commandId: cmd.commandId,
    id: cmd.commandId,
    label: cmd.label,
    displayName: cmd.label,
    matchName: cmd.category || "Command",
    params: cmd.params || null,
    searchTags: `command action ${cmd.category || ""} ${cmd.searchTags || ""}`
  }));

  const presetItems = store.getPresets().map((p) => ({
    kind: "preset",
    presetId: p.id,
    id: p.id,
    label: p.name,
    displayName: p.name,
    matchName: p.folder ? `${p.folder} • ${p.description || ""}` : p.description || "",
    searchTags: `preset prfpset chain ${p.folder || ""} ${(p.videoComponents || []).map((c) => c.displayName).join(" ")} ${(p.audioComponents || []).map((c) => c.displayName).join(" ")}`
  }));

  return [...chainItems, ...commandItems, ...presetItems, ...(catalog.all || [])];
}

function buildKeyOptionsHtml(selectedCode = "") {
  const groups = getKeyPickerGroups();
  let html = `<option value="">-- Choose Key (F1–F20, A–Z...) --</option>`;
  for (const g of groups) {
    html += `<option value="" disabled>── ${escapeHtml(g.group)} ──</option>`;
    for (const code of g.keys) {
      const info = CODE_TO_MAC[code];
      if (!info) continue;
      html += `<option value="${code}" ${code === selectedCode ? "selected" : ""}>${escapeHtml(info.display)}</option>`;
    }
  }
  return html;
}

/**
 * Mounts a dual-mode Shortcut Recorder inside a modal container:
 *  1. Live keyboard capture on both the focusable <div> stage AND window (capture phase)
 *  2. Visual Modifier toggle pills (⌃ ⌥ ⇧ ⌘) + Key dropdown (F1–F20, A–Z, 0–9, Space, etc.)
 *     so even keys intercepted by Premiere Pro or macOS (like F5!) can be bound in 1 click.
 */
function mountShortcutPicker(container, {
  initialHotkey = null,
  store = null,
  getExcludeId = () => null,
  placeholder = "Click & press shortcut — or pick below",
  onEscape = null,
  onChange = () => {}
} = {}) {
  let state = {
    code: initialHotkey ? initialHotkey.code : "",
    ctrl: Boolean(initialHotkey && initialHotkey.ctrl),
    opt: Boolean(initialHotkey && initialHotkey.opt),
    shift: Boolean(initialHotkey && initialHotkey.shift),
    cmd: Boolean(initialHotkey && initialHotkey.cmd)
  };
  let currentHotkey = initialHotkey || null;
  let lastError = null;

  const isWin = isWindowsPlatform();
  container.innerHTML = `
    <div class="hotkey-recorder-box ${currentHotkey ? "" : "placeholder"}" tabindex="0" role="button" aria-label="Press keyboard shortcut">
      ${escapeHtml(currentHotkey ? currentHotkey.label : placeholder)}
    </div>
    <div class="manual-picker">
      <div class="field-label" style="margin-bottom:6px;">Or choose shortcut manually (works for F1–F20 &amp; system keys)</div>
      <div class="manual-picker-row">
        <div class="mod-pill ${state.ctrl ? "active" : ""}" role="button" tabindex="0" data-mod="ctrl">${isWin ? "Ctrl" : "⌃ Ctrl"}</div>
        <div class="mod-pill ${state.opt ? "active" : ""}" role="button" tabindex="0" data-mod="opt">${isWin ? "Alt" : "⌥ Opt"}</div>
        <div class="mod-pill ${state.shift ? "active" : ""}" role="button" tabindex="0" data-mod="shift">${isWin ? "Shift" : "⇧ Shift"}</div>
        <div class="mod-pill ${state.cmd ? "active" : ""}" role="button" tabindex="0" data-mod="cmd">${isWin ? "Win" : "⌘ Cmd"}</div>
        <select class="manual-key-select" style="flex:1; min-width:130px; margin-bottom:4px;" aria-label="Choose key">
          ${buildKeyOptionsHtml(state.code)}
        </select>
      </div>
    </div>
    <div class="picker-feedback"></div>
  `;

  const boxEl = container.querySelector(".hotkey-recorder-box");
  const modBtns = Array.from(container.querySelectorAll(".mod-pill"));
  const keySelect = container.querySelector(".manual-key-select");
  const feedbackEl = container.querySelector(".picker-feedback");

  function syncUi() {
    modBtns.forEach((btn) => {
      const m = btn.getAttribute("data-mod");
      btn.classList.toggle("active", Boolean(state[m]));
    });
    keySelect.value = state.code || "";

    if (currentHotkey) {
      boxEl.textContent = currentHotkey.label;
      boxEl.classList.remove("placeholder");
    } else {
      boxEl.textContent = placeholder;
      boxEl.classList.add("placeholder");
    }

    if (lastError) {
      feedbackEl.innerHTML = `<div class="hotkey-error">${ICONS.alert(13, "#FCA5A5")}<span style="margin-left:6px;">${escapeHtml(lastError)}</span></div>`;
      return;
    }

    const parts = [];
    if (currentHotkey && store) {
      const conflict = store.findHotkeyConflict(currentHotkey.signature, getExcludeId());
      if (conflict) {
        parts.push(
          `<div class="hotkey-warning">${ICONS.alert(13, "#FCD34D")}<span style="margin-left:6px;">Already used by <strong>${escapeHtml(conflict.label)}</strong>. Saving will reassign <strong>${escapeHtml(currentHotkey.label)}</strong> here.</span></div>`
        );
      }
    }

    if (!isWin && currentHotkey && /^F([1-9]|1[0-2])$/.test(currentHotkey.code)) {
      parts.push(
        `<div class="hotkey-info">${ICONS.info(13, "#93C5FD")}<span style="margin-left:6px;">MacBook tip: press <strong>Fn+${escapeHtml(currentHotkey.display)}</strong> unless "Use F1, F2 as standard function keys" is enabled in macOS Keyboard Settings.</span></div>`
      );
    }

    feedbackEl.innerHTML = parts.join("");
  }

  function recomputeFromManual() {
    if (!state.code) {
      currentHotkey = null;
      lastError = null;
      syncUi();
      onChange(null);
      return;
    }
    const built = createHotkeyFromSpec(state);
    if (built.error) {
      currentHotkey = null;
      lastError = built.error;
    } else {
      currentHotkey = built;
      lastError = null;
    }
    syncUi();
    onChange(currentHotkey);
  }

  function applyParsedEvent(ev) {
    const parsed = parseKeyboardEvent(ev);
    if (!parsed) return false;
    if (parsed.cancel) {
      if (onEscape) onEscape();
      return true;
    }
    if (parsed.error) {
      lastError = parsed.error;
      syncUi();
      return true;
    }
    state = {
      code: parsed.code,
      ctrl: parsed.ctrl,
      opt: parsed.opt,
      shift: parsed.shift,
      cmd: parsed.cmd
    };
    currentHotkey = parsed;
    lastError = null;
    syncUi();
    onChange(currentHotkey);
    return true;
  }

  // Listen directly on the recorder box AND on window capture phase (unless typing in another text input)
  boxEl.addEventListener("keydown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    applyParsedEvent(ev);
  });

  const windowKeyHandler = (ev) => {
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) {
      return;
    }
    // Only capture when this picker is currently in the DOM
    if (!container.isConnected) return;
    if (ev.key === "Tab") return;
    ev.preventDefault();
    ev.stopPropagation();
    applyParsedEvent(ev);
  };
  window.addEventListener("keydown", windowKeyHandler, true);

  modBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.getAttribute("data-mod");
      state[m] = !state[m];
      recomputeFromManual();
    });
  });

  keySelect.addEventListener("change", () => {
    state.code = keySelect.value || "";
    recomputeFromManual();
  });

  syncUi();

  return {
    getHotkey: () => currentHotkey,
    setError: (msg) => {
      lastError = msg;
      syncUi();
    },
    clear: () => {
      state = { code: "", ctrl: false, opt: false, shift: false, cmd: false };
      currentHotkey = null;
      lastError = null;
      syncUi();
      onChange(null);
    },
    refreshConflict: () => syncUi(),
    focus: () => {
      try {
        boxEl.focus();
      } catch (_) {}
    },
    destroy: () => {
      window.removeEventListener("keydown", windowKeyHandler, true);
    }
  };
}

/**
 * Opens the Spotlight Command Palette modal.
 */
async function openSpotlightModal({
  engine,
  store,
  bridge = null,
  mode = "apply",
  slotId = null,
  customTitle = null,
  includeChains = true,
  onStatus = () => {}
}) {
  const opener = document.activeElement;
  const catalog = await engine.discoverCatalog();
  const allItems = buildUnifiedItems(catalog, store, { includeChains });
  const slotByKey = store.getSlotLookupMap();
  const recentKeys = store.state.recents || [];

  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  const titleText =
    customTitle ||
    (mode === "pick"
      ? slotId
        ? `Assign to ${formatSlotLabel(slotId)}`
        : "Choose Effect, Transition, or Preset"
      : "QuickFX Command Palette");

  const actionVerb = mode === "pick" ? "Select" : "Apply";

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title"><img class="modal-logo" src="./icons/logo-prism.png" alt="" />${escapeHtml(titleText)}</span>
        <div id="qfx-modal-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog" title="Close (Esc)">${ICONS.close(13)}</div>
      </div>
      <div class="palette-search-wrap">
        <div class="palette-input-wrap">
          <span class="palette-input-icon" aria-hidden="true">${ICONS.search(15, "#818CF8")}</span>
          <input
            id="qfx-palette-input"
            class="palette-input"
            type="text"
            aria-label="Search commands, effects, transitions, and presets"
            placeholder="Search commands, effects, transitions, presets (e.g. 'fill', 'dup', 'gb', 'lumetri')..."
          />
        </div>
        <div class="pill-group" id="qfx-palette-kinds" role="group" aria-label="Filter category" style="margin-top: 8px; margin-bottom: 0;">
          <div class="pill-btn active" role="button" tabindex="0" data-kind="all">All</div>
          <div class="pill-btn" role="button" tabindex="0" data-kind="command">Commands</div>
          ${includeChains ? '<div class="pill-btn" role="button" tabindex="0" data-kind="chain">Chains</div>' : ""}
          <div class="pill-btn" role="button" tabindex="0" data-kind="preset">Presets</div>
          <div class="pill-btn" role="button" tabindex="0" data-kind="video-effect">Video FX</div>
          <div class="pill-btn" role="button" tabindex="0" data-kind="audio-effect">Audio FX</div>
          <div class="pill-btn" role="button" tabindex="0" data-kind="video-transition">Transitions</div>
        </div>
      </div>
      <div id="qfx-palette-results" class="palette-results" role="listbox" aria-label="Search results"></div>
      <div class="modal-footer">
        <span id="qfx-palette-meta" class="tabular-nums">${allItems.length} items</span>
        <span>
          <span class="kbd-hint">↑↓</span> Navigate
          &nbsp;
          <span class="kbd-hint">↵</span> ${actionVerb}
          &nbsp;
          <span class="kbd-hint">Esc</span> Close
        </span>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const inputEl = dialog.querySelector("#qfx-palette-input");
  const resultsEl = dialog.querySelector("#qfx-palette-results");
  const metaEl = dialog.querySelector("#qfx-palette-meta");
  const closeBtn = dialog.querySelector("#qfx-modal-close");
  const kindBtns = Array.from(dialog.querySelectorAll("#qfx-palette-kinds .pill-btn"));

  let currentKind = "all";
  let currentMatches = [];
  let selectedIdx = 0;
  let chosenItem = null;

  function renderResults() {
    const query = inputEl.value || "";
    currentMatches = searchItems(allItems, query, {
      limit: 60,
      kindFilter: currentKind,
      recentKeys,
      slotByKey
    });

    if (selectedIdx >= currentMatches.length) selectedIdx = Math.max(0, currentMatches.length - 1);

    metaEl.textContent =
      currentMatches.length === 0
        ? "0 matches"
        : `${currentMatches.length} match${currentMatches.length === 1 ? "" : "es"}`;

    if (currentMatches.length === 0) {
      resultsEl.innerHTML = `<div class="empty-state">No matches found for "<strong>${escapeHtml(query)}</strong>".</div>`;
      return;
    }

    resultsEl.innerHTML = currentMatches
      .map((entry, idx) => {
        const isSel = idx === selectedIdx;
        const slotTag = entry.slotId
          ? `<span class="badge badge-slot" style="margin-right:0;">${escapeHtml(entry.slotId)}</span>`
          : "";
        const recentTag =
          entry.isRecent && !query
            ? `<span class="badge badge-muted">Recent</span>`
            : "";

        return `
          <div class="palette-row ${isSel ? "selected" : ""}" role="option" aria-selected="${isSel ? "true" : "false"}" data-idx="${idx}">
            <div class="palette-row-left">
              ${badgeForKind(entry.item.kind)}
              <span class="palette-row-name" title="${escapeHtml(entry.item.label)}">${escapeHtml(entry.item.label)}</span>
            </div>
            <div class="palette-row-right">
              ${recentTag}${slotTag}
            </div>
          </div>
        `;
      })
      .join("");

    const selectedRow = resultsEl.querySelector(`.palette-row[data-idx="${selectedIdx}"]`);
    if (selectedRow && typeof selectedRow.scrollIntoView === "function") {
      selectedRow.scrollIntoView({ block: "nearest" });
    }
  }

  function confirmSelection(index) {
    const entry = currentMatches[index];
    if (!entry) return;
    chosenItem = entry.item;
    dialog.close("confirm");
  }

  inputEl.addEventListener("input", () => {
    selectedIdx = 0;
    renderResults();
  });

  inputEl.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (currentMatches.length > 0) {
        selectedIdx = (selectedIdx + 1) % currentMatches.length;
        renderResults();
      }
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (currentMatches.length > 0) {
        selectedIdx = (selectedIdx - 1 + currentMatches.length) % currentMatches.length;
        renderResults();
      }
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      confirmSelection(selectedIdx);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      dialog.close("cancel");
    }
  });

  resultsEl.addEventListener("click", (ev) => {
    const row = ev.target.closest(".palette-row");
    if (!row) return;
    const idx = Number(row.getAttribute("data-idx"));
    confirmSelection(idx);
  });

  kindBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      kindBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentKind = btn.getAttribute("data-kind") || "all";
      selectedIdx = 0;
      renderResults();
      inputEl.focus();
    });
  });

  closeBtn.addEventListener("click", () => dialog.close("cancel"));

  renderResults();

  if (bridge) bridge.setPaused(true);
  setTimeout(() => {
    try {
      inputEl.focus();
    } catch (_) {}
  }, 40);

  try {
    await dialog.uxpShowModal({
      title: titleText,
      resize: "both",
      size: { width: 540, height: 480 }
    });
  } finally {
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  if (!chosenItem) return null;
  if (mode === "pick") return chosenItem;

  try {
    const res = await engine.executeAction(chosenItem, store, { bridge });
    await store.recordRecent(makeItemKey(chosenItem));
    onStatus(res.message, "success");
    return res;
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    onStatus(msg, "error");
    await showAlertModal("QuickFX", msg);
    return null;
  }
}

/**
 * Interactive Keyboard Shortcut Recorder modal (live capture + manual F1-F20/key picker).
 */
async function openRecordHotkeyModal({
  title = "Record Keyboard Shortcut",
  subtitle = "",
  currentHotkey = null,
  store,
  excludeId = null,
  bridge = null
}) {
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.keyboard(14, "#818CF8")}${escapeHtml(title)}</span>
        <div id="rec-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog" title="Close (Esc)">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        ${subtitle ? `<div style="font-size:11px; color:var(--text-secondary); margin-bottom:10px;">${escapeHtml(subtitle)}</div>` : ""}
        <div id="rec-picker-mount"></div>
      </div>
      <div class="modal-footer">
        <div id="rec-clear" class="qfx-btn btn-danger btn-sm" role="button" tabindex="0">${ICONS.trash(12, "#FCA5A5")}Clear</div>
        <div class="modal-footer-actions">
          <div id="rec-cancel" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">Cancel</div>
          <div id="rec-save" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.check(12, "#FFFFFF")}Save Shortcut</div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const picker = mountShortcutPicker(dialog.querySelector("#rec-picker-mount"), {
    initialHotkey: currentHotkey,
    store,
    getExcludeId: () => excludeId,
    onEscape: () => dialog.close("cancel")
  });

  const saveBtn = dialog.querySelector("#rec-save");
  const clearBtn = dialog.querySelector("#rec-clear");
  const cancelBtn = dialog.querySelector("#rec-cancel");
  const closeBtn = dialog.querySelector("#rec-close");

  let outcome = null;

  saveBtn.addEventListener("click", () => {
    const hk = picker.getHotkey();
    if (!hk) {
      picker.setError("Press a shortcut or pick a key from the dropdown above.");
      picker.focus();
      return;
    }
    outcome = { action: "save", hotkey: hk };
    dialog.close("save");
  });

  clearBtn.addEventListener("click", () => {
    outcome = { action: "clear", hotkey: null };
    dialog.close("clear");
  });

  cancelBtn.addEventListener("click", () => dialog.close("cancel"));
  closeBtn.addEventListener("click", () => dialog.close("cancel"));

  if (bridge) bridge.setPaused(true);
  setTimeout(() => picker.focus(), 40);

  try {
    await dialog.uxpShowModal({
      title,
      resize: "both",
      size: { width: 490, height: 420 }
    });
  } finally {
    picker.destroy();
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  return outcome;
}

/**
 * Combined "Bind Effect/Preset to Shortcut" Modal.
 */
async function openBindItemModal({ item, store, bridge = null }) {
  const opener = document.activeElement;
  const allSlots = store.getAllSlots();
  const defaultEmptySlot = store.findFirstEmptySlot() || allSlots[0].id;

  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  const slotOptionsHtml = allSlots
    .map((s) => {
      const desc = s.binding
        ? `${s.displayLabel} — ${s.binding.label}${s.binding.hotkey ? ` (${s.binding.hotkey.label})` : ""}`
        : `${s.displayLabel} — Empty`;
      return `<option value="${s.id}" ${s.id === defaultEmptySlot ? "selected" : ""}>${escapeHtml(desc)}</option>`;
    })
    .join("");

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.keyboard(14, "#818CF8")}Bind Shortcut</span>
        <div id="bind-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog" title="Close (Esc)">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <div style="display:flex; align-items:center; padding:8px 10px; background:var(--bg-card); border:1px solid var(--border-default); border-radius:6px; margin-bottom:12px;">
          ${badgeForKind(item.kind)}
          <strong style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(item.label)}</strong>
        </div>

        <div id="bind-picker-mount"></div>

        <div class="disclosure-card" style="margin-top:12px;">
          <div id="bind-slot-toggle" class="disclosure-header" role="button" tabindex="0" aria-expanded="false">
            <div class="disclosure-left">
              <span id="bind-slot-chev" class="disclosure-chev" aria-hidden="true">${ICONS.chevronRight(12)}</span>
              <span class="disclosure-title">Or assign to Premiere Slot (01–24)</span>
            </div>
            <span id="bind-mode-tag" class="disclosure-meta">Direct Key</span>
          </div>
          <div id="bind-slot-wrap" class="disclosure-body" style="display:none;">
            <label for="bind-slot-select" class="field-label">Premiere Keyboard Shortcut Slot</label>
            <select id="bind-slot-select" style="width:100%;">
              ${slotOptionsHtml}
            </select>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <div id="bind-clear-key" class="qfx-btn btn-ghost btn-sm" role="button" tabindex="0">Clear Key</div>
        <div class="modal-footer-actions">
          <div id="bind-cancel" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">Cancel</div>
          <div id="bind-save" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.check(12, "#FFFFFF")}Save</div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const slotToggle = dialog.querySelector("#bind-slot-toggle");
  const slotChev = dialog.querySelector("#bind-slot-chev");
  const modeTag = dialog.querySelector("#bind-mode-tag");
  const slotWrap = dialog.querySelector("#bind-slot-wrap");
  const slotSelect = dialog.querySelector("#bind-slot-select");
  const clearKeyBtn = dialog.querySelector("#bind-clear-key");
  const saveBtn = dialog.querySelector("#bind-save");
  const cancelBtn = dialog.querySelector("#bind-cancel");
  const closeBtn = dialog.querySelector("#bind-close");

  let mode = "direct";
  let result = null;

  const picker = mountShortcutPicker(dialog.querySelector("#bind-picker-mount"), {
    store,
    getExcludeId: () => (mode === "slot" ? slotSelect.value : null),
    onEscape: () => dialog.close("cancel")
  });

  function setMode(nextMode) {
    mode = nextMode;
    const isSlot = mode === "slot";
    slotWrap.style.display = isSlot ? "block" : "none";
    slotToggle.setAttribute("aria-expanded", isSlot ? "true" : "false");
    slotChev.innerHTML = isSlot ? ICONS.chevronDown(12) : ICONS.chevronRight(12);
    modeTag.textContent = isSlot ? formatSlotLabel(slotSelect.value) : "Direct Key";
    picker.refreshConflict();
    if (!isSlot) picker.focus();
  }

  slotToggle.addEventListener("click", () => setMode(mode === "slot" ? "direct" : "slot"));
  slotSelect.addEventListener("change", () => {
    modeTag.textContent = formatSlotLabel(slotSelect.value);
    picker.refreshConflict();
  });

  clearKeyBtn.addEventListener("click", () => picker.clear());

  saveBtn.addEventListener("click", () => {
    const hk = picker.getHotkey();
    if (mode === "direct" && !hk) {
      picker.setError("Press a shortcut or pick a key (e.g. F5) from the dropdown above.");
      picker.focus();
      return;
    }
    result = {
      mode,
      slotId: mode === "slot" ? slotSelect.value : null,
      hotkey: hk
    };
    dialog.close("save");
  });

  cancelBtn.addEventListener("click", () => dialog.close("cancel"));
  closeBtn.addEventListener("click", () => dialog.close("cancel"));

  if (bridge) bridge.setPaused(true);
  setTimeout(() => picker.focus(), 40);

  try {
    await dialog.uxpShowModal({
      title: `Bind Shortcut — ${item.label}`,
      resize: "both",
      size: { width: 500, height: 500 }
    });
  } finally {
    picker.destroy();
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  return result;
}

/**
 * Opens the Capture Preset Modal.
 */
async function openCapturePresetModal({ engine, store, bridge = null, onStatus = () => {} }) {
  const opener = document.activeElement;
  let inspection;
  try {
    inspection = await engine.inspectSelectedClip();
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    onStatus(msg, "error");
    await showAlertModal("Capture Preset", msg);
    return null;
  }

  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  const videoRows = inspection.videoComponents
    .map(
      (c) => `
      <label class="capture-comp-row">
        <span class="capture-comp-left">
          <input type="checkbox" class="cap-video-cb" data-index="${c.index}" ${c.selectedByDefault ? "checked" : ""} />
          <span style="font-weight:600;">${escapeHtml(c.displayName)}</span>
        </span>
        <span style="display:flex; align-items:center;">
          ${c.isIntrinsic ? '<span class="badge badge-muted">Intrinsic</span>' : '<span class="badge badge-video-effect">Video FX</span>'}
          <span class="tabular-nums" style="font-size:10px; color:var(--text-muted);">${c.paramCount} params</span>
        </span>
      </label>
    `
    )
    .join("");

  const audioRows = inspection.audioComponents
    .map(
      (c) => `
      <label class="capture-comp-row">
        <span class="capture-comp-left">
          <input type="checkbox" class="cap-audio-cb" data-index="${c.index}" ${c.selectedByDefault ? "checked" : ""} />
          <span style="font-weight:600;">${escapeHtml(c.displayName)}</span>
        </span>
        <span style="display:flex; align-items:center;">
          ${c.isIntrinsic ? '<span class="badge badge-muted">Intrinsic</span>' : '<span class="badge badge-audio-effect">Audio FX</span>'}
          <span class="tabular-nums" style="font-size:10px; color:var(--text-muted);">${c.paramCount} params</span>
        </span>
      </label>
    `
    )
    .join("");

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.camera(14, "#818CF8")}Capture Preset: ${escapeHtml(inspection.clipName)}</span>
        <div id="cap-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog" title="Close (Esc)">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <div style="margin-bottom: 12px;">
          <label for="cap-name" class="field-label">Preset Name</label>
          <input id="cap-name" type="text" style="width:100%;" value="${escapeHtml(inspection.clipName)} Look" />
        </div>

        ${
          inspection.videoComponents.length > 0
            ? `<div class="section-title">Video Components</div>${videoRows}`
            : ""
        }

        ${
          inspection.audioComponents.length > 0
            ? `<div class="section-title" style="margin-top:10px;">Audio Components</div>${audioRows}`
            : ""
        }

        <div style="margin-top:12px;">
          <div class="field-label">Optional: Assign Shortcut Key Right Away</div>
          <div id="cap-picker-mount"></div>
        </div>
      </div>
      <div class="modal-footer">
        <span>Saves all parameter values &amp; keyframes</span>
        <div class="modal-footer-actions">
          <div id="cap-cancel" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">Cancel</div>
          <div id="cap-save" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.check(12, "#FFFFFF")}Save Preset</div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const nameInput = dialog.querySelector("#cap-name");
  const saveBtn = dialog.querySelector("#cap-save");
  const cancelBtn = dialog.querySelector("#cap-cancel");
  const closeBtn = dialog.querySelector("#cap-close");

  const picker = mountShortcutPicker(dialog.querySelector("#cap-picker-mount"), {
    store,
    placeholder: "Optional — press or pick shortcut"
  });

  let resultPayload = null;

  saveBtn.addEventListener("click", () => {
    const videoIndices = Array.from(dialog.querySelectorAll(".cap-video-cb:checked")).map((cb) =>
      Number(cb.getAttribute("data-index"))
    );
    const audioIndices = Array.from(dialog.querySelectorAll(".cap-audio-cb:checked")).map((cb) =>
      Number(cb.getAttribute("data-index"))
    );
    resultPayload = {
      name: (nameInput.value || "").trim(),
      videoIndices,
      audioIndices,
      hotkey: picker.getHotkey()
    };
    dialog.close("save");
  });

  cancelBtn.addEventListener("click", () => dialog.close("cancel"));
  closeBtn.addEventListener("click", () => dialog.close("cancel"));

  if (bridge) bridge.setPaused(true);
  setTimeout(() => {
    try {
      nameInput.focus();
      nameInput.select();
    } catch (_) {}
  }, 40);

  try {
    await dialog.uxpShowModal({
      title: "Capture Preset",
      resize: "both",
      size: { width: 490, height: 560 }
    });
  } finally {
    picker.destroy();
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  if (!resultPayload) return null;

  try {
    const captured = await engine.capturePresetFromSelection({
      name: resultPayload.name,
      videoIndices: resultPayload.videoIndices,
      audioIndices: resultPayload.audioIndices
    });

    const saved = await store.addOrUpdatePreset(captured);

    if (resultPayload.hotkey) {
      await store.upsertDirectShortcut({
        binding: {
          kind: "preset",
          presetId: saved.id,
          label: saved.name,
          displayName: saved.name
        },
        hotkey: resultPayload.hotkey
      });
    }

    const bindNote = resultPayload.hotkey ? ` & bound to ${resultPayload.hotkey.label}` : "";
    onStatus(`Saved preset "${saved.name}"${bindNote}.`, "success");
    return saved;
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    onStatus(msg, "error");
    await showAlertModal("Capture Preset Failed", msg);
    return null;
  }
}

async function showAlertModal(title, message) {
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";
  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.info(14, "#818CF8")}${escapeHtml(title)}</span>
        <div id="qfx-alert-x" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog">${ICONS.close(13)}</div>
      </div>
      <div style="padding: 16px 14px; flex: 1; font-size: 12px; color: var(--text-primary); line-height: 1.5; white-space: pre-wrap;">
        ${escapeHtml(message)}
      </div>
      <div class="modal-footer" style="justify-content: flex-end;">
        <div id="qfx-alert-ok" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">OK</div>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  const okBtn = dialog.querySelector("#qfx-alert-ok");
  const xBtn = dialog.querySelector("#qfx-alert-x");
  okBtn.addEventListener("click", () => dialog.close("ok"));
  xBtn.addEventListener("click", () => dialog.close("ok"));

  try {
    await dialog.uxpShowModal({
      title,
      resize: "none",
      size: { width: 420, height: 240 }
    });
  } finally {
    dialog.remove();
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }
}

const UTILITY_STEP_TEMPLATES = {
  "clear-video-effects": { kind: "clear-video-effects", label: "Remove All Video Effects" },
  "clear-audio-effects": { kind: "clear-audio-effects", label: "Remove All Audio Effects" },
  "set-scale": { kind: "set-scale", label: "Set Clip Scale (%)", value: 110 },
  "set-opacity": { kind: "set-opacity", label: "Set Clip Opacity (%)", value: 100 },
  "toggle-disabled": { kind: "toggle-disabled", label: "Toggle Clip Enabled/Disabled", mode: "toggle" },
  "add-marker": { kind: "add-marker", label: "Add Sequence Marker at Playhead", markerName: "QuickFX", comments: "" },
  "press-premiere-key": {
    kind: "press-premiere-key",
    label: isWindowsPlatform() ? "Merlin: Ctrl+K" : "Merlin: ⌘K",
    code: "KeyK",
    keyCode: 0x28,
    modifiers: isWindowsPlatform() ? CARBON_MODS.ctrl : CARBON_MODS.cmd,
    winVk: 0x4b,
    winModifiers: WIN_MODS.ctrl,
    keyLabel: isWindowsPlatform() ? "Ctrl+K" : "⌘K"
  },
  delay: { kind: "delay", label: "Wait / Delay (ms)", ms: 150 }
};

function formatMerlinKeyLabel(code, modifiers) {
  const mods = Number(modifiers) || 0;
  const info = CODE_TO_MAC[code];
  const display = info ? info.display : code || "Key";
  if (isWindowsPlatform()) {
    const parts = [];
    if (mods & CARBON_MODS.ctrl) parts.push("Ctrl");
    if (mods & CARBON_MODS.opt) parts.push("Alt");
    if (mods & CARBON_MODS.shift) parts.push("Shift");
    if (mods & CARBON_MODS.cmd) parts.push("Win");
    parts.push(display);
    return parts.join("+");
  }
  let s = "";
  if (mods & CARBON_MODS.ctrl) s += "⌃";
  if (mods & CARBON_MODS.opt) s += "⌥";
  if (mods & CARBON_MODS.shift) s += "⇧";
  if (mods & CARBON_MODS.cmd) s += "⌘";
  return s + display;
}

function formatStepSummary(step) {
  if (!step) return "";
  if (step.kind === "set-scale") return `Scale → ${step.value ?? 100}%`;
  if (step.kind === "set-opacity") return `Opacity → ${step.value ?? 100}%`;
  if (step.kind === "toggle-disabled") {
    return step.mode === "disable" ? "Disable Clips" : step.mode === "enable" ? "Enable Clips" : "Toggle Clip State";
  }
  if (step.kind === "add-marker") return `Marker "${step.markerName || "QuickFX"}"`;
  if (step.kind === "press-premiere-key") {
    return `Merlin ${step.keyLabel || formatMerlinKeyLabel(step.code, step.modifiers)}`;
  }
  if (step.kind === "delay") return `Wait ${step.ms || 150}ms`;
  return step.label || step.displayName || step.matchName || step.kind;
}

/**
 * Visual Action Chain (Macro) Builder Modal.
 * Lets users stack Video FX, Audio FX, Transitions, Saved Presets, and Clip/Timeline Utilities
 * in any order, tweak per-step options, reorder steps, and optionally bind a shortcut immediately.
 */
async function openChainEditorModal({
  engine,
  store,
  bridge = null,
  existingChain = null,
  onStatus = () => {}
}) {
  const opener = document.activeElement;
  const isEditing = Boolean(existingChain);
  const catalog = await engine.discoverCatalog();
  const utilPickItems = Object.values(UTILITY_STEP_TEMPLATES).map((tpl) => ({
    ...tpl,
    _isUtilityStep: true,
    id: `util:${tpl.kind}`,
    displayName: tpl.label,
    matchName: "Utility Action",
    searchTags: `utility action step macro ${tpl.kind} ${tpl.label}`
  }));
  const pickableItems = [...utilPickItems, ...buildUnifiedItems(catalog, store, { includeChains: false })];
  let steps = existingChain && Array.isArray(existingChain.steps)
    ? existingChain.steps.map((s) => JSON.parse(JSON.stringify(s)))
    : [];

  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.chain(14, "#7DD3FC")}${isEditing ? "Edit Action Chain" : "New Action Chain"}</span>
        <div id="ch-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close dialog">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <div style="margin-bottom: 12px;">
          <label for="ch-name" class="field-label">Chain Name</label>
          <input id="ch-name" type="text" style="width:100%;" placeholder="e.g. Stabilize + Film Look + Dissolve" value="${escapeHtml(existingChain ? existingChain.name : "")}" />
        </div>

        <div class="toolbar-row" style="margin-bottom:6px;">
          <div class="section-title" style="margin-bottom:0;">Steps (top to bottom)</div>
          <div id="ch-add-fx" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">
            ${ICONS.plus(12, "#FFFFFF")}Add Step
          </div>
        </div>
        <div id="ch-steps-list"></div>

        <!-- Unified Inline Step Picker (Commands, Presets, Effects, Transitions & Utilities in 1 place) -->
        <div id="ch-fx-drawer" style="display:none; background:var(--bg-surface); border:1px solid var(--accent-border); border-radius:6px; padding:9px; margin-bottom:10px;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
            <span class="field-label" style="margin-bottom:0;">Add Any Step to Chain</span>
            <div id="ch-fx-close" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" title="Close picker">${ICONS.close(12)}</div>
          </div>
          <div class="search-box" style="margin-bottom:6px;">
            <span class="search-box-icon" aria-hidden="true">${ICONS.search(13, "#94A3B8")}</span>
            <input id="ch-fx-search" type="text" placeholder="Search effects, presets, commands, scale, merlin, delay..." />
          </div>
          <div class="pill-group" id="ch-fx-kinds" style="margin-bottom:6px;">
            <div class="pill-btn active" role="button" tabindex="0" data-kind="all">All</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="utility">Actions</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="command">Commands</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="preset">Presets</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="video-effect">Video</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="audio-effect">Audio</div>
            <div class="pill-btn" role="button" tabindex="0" data-kind="video-transition">Transitions</div>
          </div>
          <div id="ch-fx-results" style="max-height:185px; overflow-y:auto;"></div>
        </div>

        ${
          !isEditing
            ? `<div style="margin-top:8px;">
                <div class="field-label">Optional: Bind Shortcut Key Right Away</div>
                <div id="ch-picker-mount"></div>
              </div>`
            : ""
        }
        <div id="ch-error"></div>
      </div>
      <div class="modal-footer">
        <span id="ch-step-count" class="tabular-nums">${steps.length} step${steps.length === 1 ? "" : "s"}</span>
        <div class="modal-footer-actions">
          <div id="ch-cancel" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">Cancel</div>
          <div id="ch-save" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.check(12, "#FFFFFF")}Save Chain</div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const nameInput = dialog.querySelector("#ch-name");
  const stepsListEl = dialog.querySelector("#ch-steps-list");
  const stepCountEl = dialog.querySelector("#ch-step-count");
  const addFxBtn = dialog.querySelector("#ch-add-fx");
  const fxDrawer = dialog.querySelector("#ch-fx-drawer");
  const fxCloseBtn = dialog.querySelector("#ch-fx-close");
  const fxSearchInput = dialog.querySelector("#ch-fx-search");
  const fxResultsEl = dialog.querySelector("#ch-fx-results");
  const fxKindBtns = Array.from(dialog.querySelectorAll("#ch-fx-kinds .pill-btn"));
  const errEl = dialog.querySelector("#ch-error");
  const saveBtn = dialog.querySelector("#ch-save");
  const cancelBtn = dialog.querySelector("#ch-cancel");
  const closeBtn = dialog.querySelector("#ch-close");

  let fxDrawerKind = "all";
  let fxDrawerMatches = [];

  function renderFxDrawer() {
    const q = fxSearchInput.value || "";
    const sourceList = fxDrawerKind === "utility" ? utilPickItems : pickableItems;
    const filterArg = fxDrawerKind === "utility" ? "all" : fxDrawerKind;
    fxDrawerMatches = searchItems(sourceList, q, {
      limit: 30,
      kindFilter: filterArg,
      recentKeys: store.state.recents || [],
      slotByKey: store.getSlotLookupMap()
    });
    if (fxDrawerMatches.length === 0) {
      fxResultsEl.innerHTML = `<div class="empty-state" style="padding:10px; margin-bottom:0;">No matches for "${escapeHtml(q)}".</div>`;
      return;
    }
    fxResultsEl.innerHTML = fxDrawerMatches
      .map(
        (entry, i) => `
        <div class="palette-row" data-pick-idx="${i}" style="padding:6px 8px;">
          <div class="palette-row-left">
            ${badgeForKind(entry.item.kind)}
            <span class="palette-row-name">${escapeHtml(entry.item.label)}</span>
          </div>
          <span style="font-size:10px; color:var(--key-text); font-weight:600;">+ Add</span>
        </div>
      `
      )
      .join("");
  }

  function appendPickedItem(chosen) {
    if (!chosen) return;
    if (chosen._isUtilityStep && UTILITY_STEP_TEMPLATES[chosen.kind]) {
      steps.push(JSON.parse(JSON.stringify(UTILITY_STEP_TEMPLATES[chosen.kind])));
      errEl.innerHTML = "";
      renderSteps();
      return;
    }
    const step = {
      kind: chosen.kind,
      label: chosen.label,
      displayName: chosen.displayName || chosen.label,
      matchName: chosen.matchName || null,
      presetId: chosen.presetId || null,
      commandId: chosen.commandId || null,
      params: chosen.params ? JSON.parse(JSON.stringify(chosen.params)) : null
    };
    if (chosen.kind === "video-transition") {
      step.transitionOptions = {
        placement: store.state.settings.transitionPlacement || "both",
        durationSeconds: store.state.settings.transitionDurationSeconds || 0.5
      };
    }
    steps.push(step);
    errEl.innerHTML = "";
    renderSteps();
  }

  fxResultsEl.addEventListener("click", (ev) => {
    const row = ev.target.closest("[data-pick-idx]");
    if (!row) return;
    const entry = fxDrawerMatches[Number(row.getAttribute("data-pick-idx"))];
    if (entry) {
      appendPickedItem(entry.item);
      fxSearchInput.value = "";
      fxDrawer.style.display = "none";
    }
  });

  fxSearchInput.addEventListener("input", () => renderFxDrawer());
  fxSearchInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && fxDrawerMatches.length > 0) {
      ev.preventDefault();
      appendPickedItem(fxDrawerMatches[0].item);
      fxSearchInput.value = "";
      fxDrawer.style.display = "none";
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      fxDrawer.style.display = "none";
    }
  });

  fxKindBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      fxKindBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      fxDrawerKind = btn.getAttribute("data-kind") || "all";
      renderFxDrawer();
      fxSearchInput.focus();
    });
  });

  fxCloseBtn.addEventListener("click", () => {
    fxDrawer.style.display = "none";
  });

  const pickerMount = dialog.querySelector("#ch-picker-mount");
  const picker = pickerMount
    ? mountShortcutPicker(pickerMount, {
        store,
        placeholder: "Optional — press or pick shortcut"
      })
    : null;

  function renderSteps() {
    stepCountEl.textContent = `${steps.length} step${steps.length === 1 ? "" : "s"}`;
    if (steps.length === 0) {
      stepsListEl.innerHTML = `
        <div class="empty-state" style="padding:12px;">
          No steps yet. Click <strong>+ Add Effect / Preset / Transition</strong> or <strong>+ Action</strong> below.
        </div>
      `;
      return;
    }

    stepsListEl.innerHTML = steps
      .map((step, idx) => {
        let controls = "";
        if (step.kind === "video-transition") {
          const pl = (step.transitionOptions && step.transitionOptions.placement) || "both";
          const dur = (step.transitionOptions && step.transitionOptions.durationSeconds) || 0.5;
          controls = `
            <div class="slot-sub">
              <label>Side</label>
              <select class="ch-step-trans-side" data-idx="${idx}">
                <option value="both" ${pl === "both" ? "selected" : ""}>Start &amp; End</option>
                <option value="start" ${pl === "start" ? "selected" : ""}>Start</option>
                <option value="end" ${pl === "end" ? "selected" : ""}>End</option>
              </select>
              <label>Dur (s)</label>
              <input class="ch-step-trans-dur tabular-nums" data-idx="${idx}" type="number" step="0.1" min="0.05" max="30" value="${dur}" style="width:58px;" />
            </div>
          `;
        } else if (step.kind === "set-scale" || step.kind === "set-opacity") {
          controls = `
            <div class="slot-sub">
              <label>Value (%)</label>
              <input class="ch-step-num-val tabular-nums" data-idx="${idx}" type="number" step="1" min="0" max="1000" value="${step.value ?? 100}" style="width:70px;" />
            </div>
          `;
        } else if (step.kind === "toggle-disabled") {
          const mode = step.mode || "toggle";
          controls = `
            <div class="slot-sub">
              <label>Mode</label>
              <select class="ch-step-dis-mode" data-idx="${idx}">
                <option value="toggle" ${mode === "toggle" ? "selected" : ""}>Toggle</option>
                <option value="disable" ${mode === "disable" ? "selected" : ""}>Disable</option>
                <option value="enable" ${mode === "enable" ? "selected" : ""}>Enable</option>
              </select>
            </div>
          `;
        } else if (step.kind === "add-marker") {
          controls = `
            <div class="slot-sub">
              <label>Name</label>
              <input class="ch-step-marker-name" data-idx="${idx}" type="text" value="${escapeHtml(step.markerName || "QuickFX")}" style="flex:1;" />
            </div>
          `;
        } else if (step.kind === "press-premiere-key") {
          const mods = Number(step.modifiers) || 0;
          const isWin = isWindowsPlatform();
          controls = `
            <div class="slot-sub" style="flex-wrap:wrap;">
              <div class="mod-pill ${mods & CARBON_MODS.ctrl ? "active" : ""} ch-merlin-mod" role="button" tabindex="0" data-idx="${idx}" data-bit="${CARBON_MODS.ctrl}" style="height:22px; padding:0 6px; font-size:10px;">${isWin ? "Ctrl" : "⌃"}</div>
              <div class="mod-pill ${mods & CARBON_MODS.opt ? "active" : ""} ch-merlin-mod" role="button" tabindex="0" data-idx="${idx}" data-bit="${CARBON_MODS.opt}" style="height:22px; padding:0 6px; font-size:10px;">${isWin ? "Alt" : "⌥"}</div>
              <div class="mod-pill ${mods & CARBON_MODS.shift ? "active" : ""} ch-merlin-mod" role="button" tabindex="0" data-idx="${idx}" data-bit="${CARBON_MODS.shift}" style="height:22px; padding:0 6px; font-size:10px;">${isWin ? "Shift" : "⇧"}</div>
              <div class="mod-pill ${mods & CARBON_MODS.cmd ? "active" : ""} ch-merlin-mod" role="button" tabindex="0" data-idx="${idx}" data-bit="${CARBON_MODS.cmd}" style="height:22px; padding:0 6px; font-size:10px;">${isWin ? "Win" : "⌘"}</div>
              <select class="ch-merlin-key" data-idx="${idx}" style="flex:1; min-width:110px; margin-right:0;">
                ${buildKeyOptionsHtml(step.code || "KeyK")}
              </select>
            </div>
          `;
        } else if (step.kind === "delay") {
          controls = `
            <div class="slot-sub">
              <label>Wait (ms)</label>
              <input class="ch-step-delay-ms tabular-nums" data-idx="${idx}" type="number" step="50" min="10" max="10000" value="${step.ms ?? 150}" style="width:76px;" />
            </div>
          `;
        }

        return `
          <div class="chain-step-card">
            <div class="chain-step-top">
              <div class="chain-step-left">
                <span class="chain-step-num">${idx + 1}</span>
                ${badgeForKind(step.kind)}
                <span class="slot-binding-name" title="${escapeHtml(step.label)}">${escapeHtml(step.label)}</span>
              </div>
              <div class="chain-step-actions">
                ${idx > 0 ? `<div class="qfx-btn btn-ghost btn-sm btn-icon-only ch-step-up" role="button" tabindex="0" data-idx="${idx}" title="Move up">${ICONS.arrowUp(11)}</div>` : ""}
                ${idx < steps.length - 1 ? `<div class="qfx-btn btn-ghost btn-sm btn-icon-only ch-step-down" role="button" tabindex="0" data-idx="${idx}" title="Move down">${ICONS.arrowDown(11)}</div>` : ""}
                <div class="qfx-btn btn-danger btn-sm btn-icon-only ch-step-del" role="button" tabindex="0" data-idx="${idx}" title="Remove step">${ICONS.trash(11)}</div>
              </div>
            </div>
            ${controls}
          </div>
        `;
      })
      .join("");
  }

  // Single delegated click & change listeners for step list
  stepsListEl.addEventListener("click", (ev) => {
    const up = ev.target.closest(".ch-step-up");
    if (up) {
      const i = Number(up.getAttribute("data-idx"));
      if (i > 0) {
        const tmp = steps[i - 1];
        steps[i - 1] = steps[i];
        steps[i] = tmp;
        renderSteps();
      }
      return;
    }
    const down = ev.target.closest(".ch-step-down");
    if (down) {
      const i = Number(down.getAttribute("data-idx"));
      if (i < steps.length - 1) {
        const tmp = steps[i + 1];
        steps[i + 1] = steps[i];
        steps[i] = tmp;
        renderSteps();
      }
      return;
    }
    const del = ev.target.closest(".ch-step-del");
    if (del) {
      const i = Number(del.getAttribute("data-idx"));
      steps.splice(i, 1);
      renderSteps();
      return;
    }
    const merlinMod = ev.target.closest(".ch-merlin-mod");
    if (merlinMod) {
      const i = Number(merlinMod.getAttribute("data-idx"));
      const bit = Number(merlinMod.getAttribute("data-bit"));
      if (steps[i]) {
        steps[i].modifiers = (Number(steps[i].modifiers) || 0) ^ bit;
        const m = steps[i].modifiers;
        steps[i].winModifiers =
          ((m & CARBON_MODS.ctrl) ? WIN_MODS.ctrl : 0) |
          ((m & CARBON_MODS.opt) ? WIN_MODS.alt : 0) |
          ((m & CARBON_MODS.shift) ? WIN_MODS.shift : 0) |
          ((m & CARBON_MODS.cmd) ? WIN_MODS.win : 0);
        steps[i].keyLabel = formatMerlinKeyLabel(steps[i].code, steps[i].modifiers);
        steps[i].label = `Merlin: ${steps[i].keyLabel}`;
        renderSteps();
      }
    }
  });

  stepsListEl.addEventListener("change", (ev) => {
    const el = ev.target;
    const idx = Number(el.getAttribute("data-idx"));
    if (!Number.isFinite(idx) || !steps[idx]) return;
    if (el.classList.contains("ch-step-trans-side")) {
      steps[idx].transitionOptions = { ...(steps[idx].transitionOptions || {}), placement: el.value };
    } else if (el.classList.contains("ch-step-trans-dur")) {
      const v = parseFloat(el.value);
      if (v > 0) steps[idx].transitionOptions = { ...(steps[idx].transitionOptions || {}), durationSeconds: v };
    } else if (el.classList.contains("ch-step-num-val")) {
      steps[idx].value = Number(el.value);
    } else if (el.classList.contains("ch-step-dis-mode")) {
      steps[idx].mode = el.value;
    } else if (el.classList.contains("ch-step-marker-name")) {
      steps[idx].markerName = el.value;
    } else if (el.classList.contains("ch-merlin-key")) {
      const code = el.value;
      const info = CODE_TO_MAC[code];
      if (info) {
        steps[idx].code = code;
        steps[idx].keyCode = info.macKeyCode;
        steps[idx].winVk = info.winVk;
        steps[idx].keyLabel = formatMerlinKeyLabel(code, steps[idx].modifiers);
        steps[idx].label = `Merlin: ${steps[idx].keyLabel}`;
        renderSteps();
      }
    } else if (el.classList.contains("ch-step-delay-ms")) {
      steps[idx].ms = Number(el.value);
    }
  });

  addFxBtn.addEventListener("click", () => {
    const opening = fxDrawer.style.display === "none";
    fxDrawer.style.display = opening ? "block" : "none";
    if (opening) {
      renderFxDrawer();
      setTimeout(() => {
        try {
          fxSearchInput.focus();
        } catch (_) {}
      }, 20);
    }
  });

  let savedPayload = null;
  saveBtn.addEventListener("click", () => {
    const name = (nameInput.value || "").trim();
    if (!name) {
      errEl.innerHTML = `<div class="hotkey-error">${ICONS.alert(13, "#FCA5A5")}<span style="margin-left:6px;">Enter a name for this chain.</span></div>`;
      nameInput.focus();
      return;
    }
    if (steps.length === 0) {
      errEl.innerHTML = `<div class="hotkey-error">${ICONS.alert(13, "#FCA5A5")}<span style="margin-left:6px;">Add at least one step to the chain.</span></div>`;
      return;
    }
    savedPayload = {
      id: existingChain ? existingChain.id : null,
      name,
      steps,
      hotkey: picker ? picker.getHotkey() : null
    };
    dialog.close("save");
  });

  cancelBtn.addEventListener("click", () => dialog.close("cancel"));
  closeBtn.addEventListener("click", () => dialog.close("cancel"));

  renderSteps();

  if (bridge) bridge.setPaused(true);
  setTimeout(() => {
    try {
      nameInput.focus();
    } catch (_) {}
  }, 40);

  try {
    await dialog.uxpShowModal({
      title: isEditing ? `Edit Chain — ${existingChain.name}` : "New Action Chain",
      resize: "both",
      size: { width: 540, height: isEditing ? 520 : 620 }
    });
  } finally {
    if (picker) picker.destroy();
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  if (!savedPayload) return null;

  const saved = await store.addOrUpdateChain({
    id: savedPayload.id,
    name: savedPayload.name,
    steps: savedPayload.steps
  });

  if (savedPayload.hotkey) {
    await store.upsertDirectShortcut({
      binding: {
        kind: "chain",
        chainId: saved.id,
        label: saved.name,
        displayName: saved.name
      },
      hotkey: savedPayload.hotkey
    });
  }

  const keyNote = savedPayload.hotkey ? ` & bound to ${savedPayload.hotkey.label}` : "";
  onStatus(`Saved chain "${saved.name}" (${saved.steps.length} steps)${keyNote}.`, "success");
  return saved;
}

/**
 * UXP-safe single-line prompt modal (since UXP has no native window.prompt()).
 */
async function openPromptModal({
  title = "Input",
  label = "Name",
  defaultValue = "",
  placeholder = "",
  confirmText = "Save",
  bridge = null
} = {}) {
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.folder(14, "#818CF8")}${escapeHtml(title)}</span>
        <div id="prm-x" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <label for="prm-input" class="field-label">${escapeHtml(label)}</label>
        <input id="prm-input" type="text" style="width:100%;" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}" />
      </div>
      <div class="modal-footer" style="justify-content:flex-end;">
        <div class="modal-footer-actions">
          <div id="prm-cancel" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">Cancel</div>
          <div id="prm-ok" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.check(12, "#FFFFFF")}${escapeHtml(confirmText)}</div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);
  const inp = dialog.querySelector("#prm-input");
  const okBtn = dialog.querySelector("#prm-ok");
  const cancelBtn = dialog.querySelector("#prm-cancel");
  const xBtn = dialog.querySelector("#prm-x");

  let value = null;
  function commit() {
    const trimmed = (inp.value || "").trim();
    if (!trimmed) {
      inp.focus();
      return;
    }
    value = trimmed;
    dialog.close("ok");
  }

  okBtn.addEventListener("click", commit);
  cancelBtn.addEventListener("click", () => dialog.close("cancel"));
  xBtn.addEventListener("click", () => dialog.close("cancel"));
  inp.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      commit();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      dialog.close("cancel");
    }
  });

  if (bridge) bridge.setPaused(true);
  setTimeout(() => {
    try {
      inp.focus();
      inp.select();
    } catch (_) {}
  }, 40);

  try {
    await dialog.uxpShowModal({
      title,
      resize: "both",
      size: { width: 410, height: 190 }
    });
  } finally {
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }

  return value;
}

/**
 * Stream Deck / Raycast / BetterTouchTool / Apple Shortcuts HTTP Trigger API Modal.
 */
async function openStreamDeckModal({ title = "Stream Deck / Raycast Trigger", triggerId = "open-palette", bridge = null } = {}) {
  const opener = document.activeElement;
  const triggerUrl =
    bridge && typeof bridge.getTriggerUrl === "function"
      ? bridge.getTriggerUrl(triggerId)
      : `http://127.0.0.1:49271/trigger/${encodeURIComponent(triggerId)}`;
  const curlCmd = `curl -s "${triggerUrl}"`;
  const listUrl = `${bridge ? bridge.baseUrl : "http://127.0.0.1:49271"}/hotkeys`;

  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.terminal(14, "#93C5FD")}${escapeHtml(title)}</span>
        <div id="sd-x" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <div class="field-label">HTTP Trigger URL (Stream Deck / Apple Shortcuts / BTT)</div>
        <div style="display:flex; align-items:center; margin-bottom:10px;">
          <input id="sd-url" class="api-url-input" type="text" value="${escapeHtml(triggerUrl)}" style="flex:1; margin-right:6px;" />
          <div id="sd-copy-url" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">${ICONS.copy(12, "#FFFFFF")}Copy</div>
        </div>

        <div class="field-label">Shell / Raycast Script Command</div>
        <div style="display:flex; align-items:center; margin-bottom:12px;">
          <input id="sd-curl" class="api-url-input" type="text" value="${escapeHtml(curlCmd)}" style="flex:1; margin-right:6px;" />
          <div id="sd-copy-curl" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">${ICONS.copy(12)}Copy</div>
        </div>

        <div class="tip-box" style="margin-bottom:0;">
          <span class="tip-box-icon">${ICONS.info(14, "#818CF8")}</span>
          <div>
            <strong>Any action can be triggered externally while Premiere Pro is open:</strong><br/>
            • List all registered shortcuts: <code>${escapeHtml(listUrl)}</code><br/>
            • Trigger any built-in command: <code>/trigger/cmd:fill-frame</code>, <code>/trigger/cmd:duplicate-sequence</code><br/>
            • Trigger any chain: <code>/trigger/chain:&lt;chainId&gt;</code>
          </div>
        </div>
        <div id="sd-copy-msg" style="font-size:11px; color:var(--success-text); margin-top:8px; min-height:16px;"></div>
      </div>
      <div class="modal-footer" style="justify-content:flex-end;">
        <div id="sd-ok" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">Done</div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);
  const urlInp = dialog.querySelector("#sd-url");
  const curlInp = dialog.querySelector("#sd-curl");
  const copyUrlBtn = dialog.querySelector("#sd-copy-url");
  const copyCurlBtn = dialog.querySelector("#sd-copy-curl");
  const msgEl = dialog.querySelector("#sd-copy-msg");

  async function copyInput(inp, label) {
    try {
      inp.focus();
      inp.select();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(inp.value);
      } else {
        document.execCommand("copy");
      }
      msgEl.textContent = `Copied ${label} to clipboard.`;
    } catch (_) {
      msgEl.textContent = `Selected ${label} — press ⌘C to copy.`;
    }
  }

  copyUrlBtn.addEventListener("click", () => copyInput(urlInp, "Trigger URL"));
  copyCurlBtn.addEventListener("click", () => copyInput(curlInp, "curl command"));
  dialog.querySelector("#sd-ok").addEventListener("click", () => dialog.close("ok"));
  dialog.querySelector("#sd-x").addEventListener("click", () => dialog.close("ok"));

  try {
    await dialog.uxpShowModal({
      title,
      resize: "both",
      size: { width: 520, height: 350 }
    });
  } finally {
    dialog.remove();
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }
}

/**
 * Unified Settings & Tools Modal (Profiles, Presets Sync, Transition Defaults, Stream Deck API, Backup).
 * Keeps the main docked panel ultra-clean by tucking occasional configuration into one calm modal.
 */
async function openSettingsModal({
  store,
  bridge = null,
  bridgeStatus = {},
  onRescanCatalog = async () => {},
  onSyncPresets = async () => {},
  onImportPrfpset = async () => {},
  onExportJson = async () => {},
  onImportJson = async () => {},
  onStatus = () => {}
}) {
  const opener = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "qfx-dialog";

  const isWin = isWindowsPlatform();
  const baseUrl = bridge ? bridge.baseUrl : "http://127.0.0.1:49271";
  const hotkeysUrl = `${baseUrl}/hotkeys`;
  const accLine = bridgeStatus.connected
    ? bridgeStatus.accessibility
      ? `<span style="color:var(--success-text); font-weight:600;">Enabled</span>`
      : isWin
        ? `<span style="color:var(--success-text); font-weight:600;">Ready</span>`
        : `<span style="color:var(--warning-text); font-weight:600;">Needs macOS Accessibility for QuickFXHelper</span>`
    : `<span style="color:var(--text-muted);">Helper offline</span>`;

  dialog.innerHTML = `
    <div class="modal-shell">
      <div class="modal-header">
        <span class="modal-title">${ICONS.settings(14, "#818CF8")}QuickFX Settings</span>
        <div id="set-x" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" aria-label="Close">${ICONS.close(13)}</div>
      </div>
      <div class="capture-body">
        <!-- 1. Shortcut Profiles -->
        <div class="settings-section">
          <div class="section-title">Shortcut Profiles (Workspaces)</div>
          <div style="display:flex; align-items:center; margin-bottom:8px;">
            <select id="set-profile-select" style="flex:1; margin-right:6px;" aria-label="Select shortcut profile"></select>
            <div id="set-profile-new-toggle" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0" style="margin-right:4px;">+ New</div>
            <div id="set-profile-ren-toggle" class="qfx-btn btn-ghost btn-sm btn-icon-only" role="button" tabindex="0" title="Rename profile">${ICONS.edit(12)}</div>
            <div id="set-profile-del" class="qfx-btn btn-danger btn-sm btn-icon-only" role="button" tabindex="0" title="Delete profile">${ICONS.trash(12)}</div>
          </div>
          <div id="set-profile-inline-form" style="display:none; align-items:center; margin-bottom:6px;">
            <input id="set-profile-input" type="text" style="flex:1; margin-right:6px;" placeholder="e.g. Color Grading, Reels..." />
            <div id="set-profile-save" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0" style="margin-right:4px;">Save</div>
            <div id="set-profile-cancel" class="qfx-btn btn-ghost btn-sm" role="button" tabindex="0">Cancel</div>
          </div>
        </div>

        <!-- 2. Library & Premiere Presets -->
        <div class="settings-section">
          <div class="section-title">Premiere Library &amp; Presets</div>
          <div style="display:flex; flex-wrap:wrap; margin-bottom:6px;">
            <div id="set-rescan" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0" style="margin-right:6px; margin-bottom:6px;">${ICONS.refresh(12)}Rescan Effects</div>
            <div id="set-sync-presets" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0" style="margin-right:6px; margin-bottom:6px;">${ICONS.layers(12)}Sync Presets</div>
            <div id="set-import-prfpset" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0" style="margin-bottom:6px;">${ICONS.upload(12)}Import .prfpset</div>
          </div>
          <div id="set-linked-prfpsets"></div>
        </div>

        <!-- 3. Transition Defaults -->
        <div class="settings-section">
          <div class="section-title">Default Transition Options</div>
          <div class="form-grid" style="margin-bottom:0;">
            <div class="form-field">
              <label for="set-trans-placement">Placement</label>
              <select id="set-trans-placement">
                <option value="both">Start &amp; End</option>
                <option value="start">Start Only</option>
                <option value="end">End Only</option>
              </select>
            </div>
            <div class="form-field">
              <label for="set-trans-duration">Duration (s)</label>
              <input id="set-trans-duration" type="number" step="0.1" min="0.05" max="30" class="tabular-nums" style="width:68px;" />
            </div>
          </div>
        </div>

        <!-- 4. Stream Deck / Raycast API & Merlin -->
        <div class="settings-section">
          <div class="section-title">Stream Deck / Raycast API &amp; Merlin</div>
          <div style="font-size:11px; color:var(--text-secondary); margin-bottom:6px;">
            Merlin Native Keystrokes: ${accLine}
          </div>
          <div style="display:flex; align-items:center;">
            <input id="set-api-url" class="api-url-input" type="text" value="${escapeHtml(hotkeysUrl)}" style="flex:1; margin-right:6px;" />
            <div id="set-copy-api" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">${ICONS.copy(12)}Copy</div>
          </div>
          <div style="font-size:10px; color:var(--text-muted); margin-top:5px;">
            Trigger any shortcut or command via <code>${escapeHtml(baseUrl)}/trigger/&lt;id&gt;</code> (e.g. <code>cmd:fill-frame</code>).
          </div>
        </div>

        <!-- 5. Backup & Restore -->
        <div class="settings-section" style="border-bottom:none; padding-bottom:0; margin-bottom:0;">
          <div class="section-title">Backup &amp; Restore</div>
          <div style="display:flex; flex-wrap:wrap;">
            <div id="set-export-json" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0" style="margin-right:6px;">${ICONS.download(12)}Export JSON</div>
            <div id="set-import-json" class="qfx-btn btn-secondary btn-sm" role="button" tabindex="0">${ICONS.upload(12)}Import JSON</div>
          </div>
        </div>

        <div id="set-feedback" style="font-size:11px; color:var(--success-text); margin-top:10px; min-height:15px;"></div>
      </div>
      <div class="modal-footer" style="justify-content:flex-end;">
        <div id="set-done" class="qfx-btn btn-primary btn-sm" role="button" tabindex="0">Done</div>
      </div>
    </div>
  `;

  document.body.appendChild(dialog);

  const profSelect = dialog.querySelector("#set-profile-select");
  const profForm = dialog.querySelector("#set-profile-inline-form");
  const profInput = dialog.querySelector("#set-profile-input");
  const profDelBtn = dialog.querySelector("#set-profile-del");
  const linkedEl = dialog.querySelector("#set-linked-prfpsets");
  const placementEl = dialog.querySelector("#set-trans-placement");
  const durationEl = dialog.querySelector("#set-trans-duration");
  const feedbackEl = dialog.querySelector("#set-feedback");

  let profMode = null; // "new" | "rename"

  function showFeedback(msg) {
    feedbackEl.textContent = msg;
    onStatus(msg, "success");
  }

  function renderSettingsState() {
    const profiles = store.getProfiles();
    const active = store.getActiveProfile();
    profSelect.innerHTML = profiles
      .map((p) => `<option value="${escapeHtml(p.id)}" ${active && p.id === active.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
      .join("");
    profDelBtn.style.opacity = profiles.length <= 1 ? "0.35" : "1";

    placementEl.value = store.state.settings.transitionPlacement || "both";
    durationEl.value = String(store.state.settings.transitionDurationSeconds || 0.5);

    const linked = store.getLinkedPrfpsets();
    if (linked.length === 0) {
      linkedEl.innerHTML = "";
    } else {
      linkedEl.innerHTML = linked
        .map(
          (l) => `
          <div class="list-row" style="padding:5px 8px; margin-bottom:4px; background:var(--bg-surface);">
            <div class="list-row-main">
              <div class="list-row-title" style="font-size:11px;">
                <span class="badge badge-slot">LINKED</span>
                <span class="list-row-label">${escapeHtml(l.name)}</span>
              </div>
              <div class="list-row-meta">${l.count || 0} presets synced</div>
            </div>
            <div class="qfx-btn btn-danger btn-sm btn-icon-only set-unlink-btn" role="button" tabindex="0" data-name="${escapeHtml(l.name)}" title="Unlink">${ICONS.close(11)}</div>
          </div>
        `
        )
        .join("");
    }
  }

  profSelect.addEventListener("change", async () => {
    const p = await store.setActiveProfile(profSelect.value);
    if (p) showFeedback(`Switched to profile "${p.name}".`);
    renderSettingsState();
  });

  dialog.querySelector("#set-profile-new-toggle").addEventListener("click", () => {
    profMode = "new";
    profInput.value = "";
    profForm.style.display = "flex";
    profInput.focus();
  });

  dialog.querySelector("#set-profile-ren-toggle").addEventListener("click", () => {
    const active = store.getActiveProfile();
    if (!active) return;
    profMode = "rename";
    profInput.value = active.name;
    profForm.style.display = "flex";
    profInput.focus();
    profInput.select();
  });

  dialog.querySelector("#set-profile-cancel").addEventListener("click", () => {
    profForm.style.display = "none";
    profMode = null;
  });

  async function saveProfileForm() {
    const val = (profInput.value || "").trim();
    if (!val) return;
    if (profMode === "new") {
      const created = await store.createProfile(val);
      showFeedback(`Created profile "${created.name}".`);
    } else if (profMode === "rename") {
      const active = store.getActiveProfile();
      if (active) {
        await store.renameProfile(active.id, val);
        showFeedback(`Renamed profile to "${val}".`);
      }
    }
    profForm.style.display = "none";
    profMode = null;
    renderSettingsState();
  }

  dialog.querySelector("#set-profile-save").addEventListener("click", saveProfileForm);
  profInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      saveProfileForm();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      profForm.style.display = "none";
    }
  });

  profDelBtn.addEventListener("click", async () => {
    const active = store.getActiveProfile();
    if (!active || store.getProfiles().length <= 1) return;
    await store.deleteProfile(active.id);
    showFeedback(`Deleted profile "${active.name}".`);
    renderSettingsState();
  });

  linkedEl.addEventListener("click", async (ev) => {
    const btn = ev.target.closest(".set-unlink-btn");
    if (!btn) return;
    const name = btn.getAttribute("data-name");
    await store.unlinkPrfpset(name);
    showFeedback(`Unlinked ${name}.`);
    renderSettingsState();
  });

  placementEl.addEventListener("change", () => {
    store.updateSettings({ transitionPlacement: placementEl.value });
    showFeedback(`Default transition placement: ${placementEl.value}.`);
  });

  durationEl.addEventListener("change", () => {
    const v = parseFloat(durationEl.value);
    if (v > 0) {
      store.updateSettings({ transitionDurationSeconds: v });
      showFeedback(`Default transition duration: ${v}s.`);
    }
  });

  dialog.querySelector("#set-rescan").addEventListener("click", async () => {
    await onRescanCatalog();
    renderSettingsState();
    feedbackEl.textContent = "Rescanned Premiere Pro effects & presets.";
  });

  dialog.querySelector("#set-sync-presets").addEventListener("click", async () => {
    await onSyncPresets();
    renderSettingsState();
    feedbackEl.textContent = "Synced Premiere Pro presets.";
  });

  dialog.querySelector("#set-import-prfpset").addEventListener("click", async () => {
    await onImportPrfpset();
    renderSettingsState();
  });

  dialog.querySelector("#set-export-json").addEventListener("click", async () => {
    await onExportJson();
  });

  dialog.querySelector("#set-import-json").addEventListener("click", async () => {
    await onImportJson();
    renderSettingsState();
  });

  dialog.querySelector("#set-copy-api").addEventListener("click", async () => {
    const inp = dialog.querySelector("#set-api-url");
    try {
      inp.focus();
      inp.select();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(inp.value);
      } else {
        document.execCommand("copy");
      }
      feedbackEl.textContent = "Copied API URL to clipboard.";
    } catch (_) {
      feedbackEl.textContent = "Selected URL — press ⌘C to copy.";
    }
  });

  dialog.querySelector("#set-done").addEventListener("click", () => dialog.close("done"));
  dialog.querySelector("#set-x").addEventListener("click", () => dialog.close("done"));

  renderSettingsState();

  if (bridge) bridge.setPaused(true);
  try {
    await dialog.uxpShowModal({
      title: "QuickFX Settings",
      resize: "both",
      size: { width: 470, height: 540 }
    });
  } finally {
    dialog.remove();
    if (bridge) bridge.setPaused(false);
    try {
      if (opener && typeof opener.focus === "function") opener.focus();
    } catch (_) {}
  }
}

module.exports = {
  openSpotlightModal,
  openRecordHotkeyModal,
  openBindItemModal,
  openCapturePresetModal,
  openChainEditorModal,
  openSettingsModal,
  openPromptModal,
  openStreamDeckModal,
  showAlertModal,
  buildUnifiedItems,
  badgeForKind,
  formatStepSummary,
  escapeHtml
};
