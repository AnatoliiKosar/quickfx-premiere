/**
 * QuickFX v1.1 UXP Entrypoint Bootstrap.
 * Connects:
 *  - Docked panel (quickfx-panel)
 *  - Native Premiere Pro Keyboard Shortcut commands (open-palette, capture-preset, slot-01..24)
 *  - Live macOS QuickFXHelper WebSocket bridge (ws://127.0.0.1:49271) for user-recorded hotkeys
 */

const { entrypoints } = require("uxp");
const { PremiereEngine } = require("./src/ppro.js");
const { QuickFXStore, getAllSlotIds } = require("./src/store.js");
const { HotkeyBridgeClient } = require("./src/hotkeys.js");
const { QuickFXPanelController } = require("./src/panel.js");
const { openSpotlightModal, openCapturePresetModal } = require("./src/palette.js");
const { getBuiltinCommandById } = require("./src/commands.js");

const engine = new PremiereEngine();
const store = new QuickFXStore();

let panelController = null;

async function ensureStoreLoaded() {
  if (!store.loaded) {
    await store.load();
  }
}

async function dispatchTriggerId(triggerId) {
  await ensureStoreLoaded();
  const id = String(triggerId || "").trim();
  if (!id) return;

  if (id === "open-palette") {
    await openSpotlightModal({
      engine,
      store,
      bridge,
      mode: "apply",
      onStatus: (msg, type) => panelController && panelController.setStatus(msg, type)
    });
    return;
  }
  if (id === "capture-preset") {
    await openCapturePresetModal({
      engine,
      store,
      bridge,
      onStatus: (msg, type) => panelController && panelController.setStatus(msg, type)
    });
    return;
  }
  if (/^slot-\d+$/.test(id)) {
    await panelController.executeSlot(id, { showDialogOnError: false });
    return;
  }

  // Stream Deck / Raycast direct command trigger: /trigger/cmd:fill-frame
  if (id.startsWith("cmd:")) {
    const commandId = id.slice(4);
    const cmd = getBuiltinCommandById(commandId);
    if (cmd) {
      await panelController.executeItem(cmd);
    } else if (panelController) {
      panelController.setStatus(`Unknown command trigger: ${commandId}`, "error");
    }
    return;
  }

  // Stream Deck / Raycast direct chain trigger: /trigger/chain:<id> or /trigger/chain_<id>
  if (id.startsWith("chain:") || id.startsWith("chain_")) {
    const chainId = id.startsWith("chain:") ? id.slice(6) : id;
    const chain = store.getChainById(chainId);
    if (chain) {
      await panelController.executeItem({ kind: "chain", chainId: chain.id, label: chain.name });
      return;
    }
  }

  // Stream Deck / Raycast direct preset trigger: /trigger/preset:<id>
  if (id.startsWith("preset:")) {
    const presetId = id.slice(7);
    const preset = store.getPresetById(presetId);
    if (preset) {
      await panelController.executeItem({ kind: "preset", presetId: preset.id, label: preset.name });
      return;
    }
  }

  // Fallback: direct recorded shortcut ID (hk_...)
  await panelController.executeDirectShortcut(id);
}

const bridge = new HotkeyBridgeClient({
  url: "http://127.0.0.1:49271",
  onTrigger: (triggerId) => {
    dispatchTriggerId(triggerId).catch((err) => {
      console.error("[QuickFX] Trigger dispatch error:", err);
    });
  },
  onStatusChange: (status) => {
    if (panelController) {
      panelController.updateBridgeStatus(status);
    }
  }
});

panelController = new QuickFXPanelController({ engine, store, bridge });

// Start live bridge immediately so recorded shortcuts work as soon as Premiere loads QuickFX
ensureStoreLoaded().then(() => {
  bridge.syncHotkeys(store.getAllActiveHotkeys());
  bridge.start();
});

const commandHandlers = {
  "open-palette": async () => {
    await ensureStoreLoaded();
    await openSpotlightModal({
      engine,
      store,
      bridge,
      mode: "apply",
      onStatus: (msg, type) => panelController.setStatus(msg, type)
    });
  },
  "capture-preset": async () => {
    await ensureStoreLoaded();
    await openCapturePresetModal({
      engine,
      store,
      bridge,
      onStatus: (msg, type) => panelController.setStatus(msg, type)
    });
  }
};

for (const slotId of getAllSlotIds()) {
  commandHandlers[slotId] = async () => {
    await ensureStoreLoaded();
    await panelController.executeSlot(slotId, { showDialogOnError: true });
  };
}

entrypoints.setup({
  panels: {
    "quickfx-panel": {
      async create() {
        await panelController.init();
        bridge.start();
      },
      async show() {
        await panelController.init();
        bridge.start();
      }
    }
  },
  commands: commandHandlers
});
