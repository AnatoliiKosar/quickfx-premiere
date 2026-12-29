/**
 * Cross-platform (macOS + Windows) Layout-independent Keyboard Shortcut Recorder,
 * Manual Key Builder & HTTP Long-Poll Bridge Client.
 * Maps browser/UXP KeyboardEvent OR manual modifier+key selection -> BOTH
 * macOS Carbon Virtual KeyCodes AND Windows Win32 Virtual-Key (VK_*) codes,
 * working identically across English, Ukrainian, and any other keyboard layout.
 */

const CARBON_MODS = {
  cmd: 256,    // cmdKey (1 << 8)
  shift: 512,  // shiftKey (1 << 9)
  opt: 2048,   // optionKey (1 << 11)
  ctrl: 4096   // controlKey (1 << 12)
};

// Win32 RegisterHotKey MOD_* flags
const WIN_MODS = {
  alt: 0x0001,   // MOD_ALT
  ctrl: 0x0002,  // MOD_CONTROL
  shift: 0x0004, // MOD_SHIFT
  win: 0x0008    // MOD_WIN
};

function isWindowsPlatform() {
  try {
    const os = require("os");
    if (os && typeof os.platform === "function") {
      return os.platform() === "win32";
    }
  } catch (_) {}
  if (typeof navigator !== "undefined") {
    const p = String(navigator.platform || navigator.userAgent || "");
    if (/win/i.test(p)) return true;
  }
  return false;
}

// W3C KeyboardEvent.code -> { macKeyCode, winVk, display, isFunctionKey }
const CODE_TO_MAC = {
  F1: { macKeyCode: 0x7a, winVk: 0x70, display: "F1", isFunctionKey: true },
  F2: { macKeyCode: 0x78, winVk: 0x71, display: "F2", isFunctionKey: true },
  F3: { macKeyCode: 0x63, winVk: 0x72, display: "F3", isFunctionKey: true },
  F4: { macKeyCode: 0x76, winVk: 0x73, display: "F4", isFunctionKey: true },
  F5: { macKeyCode: 0x60, winVk: 0x74, display: "F5", isFunctionKey: true },
  F6: { macKeyCode: 0x61, winVk: 0x75, display: "F6", isFunctionKey: true },
  F7: { macKeyCode: 0x62, winVk: 0x76, display: "F7", isFunctionKey: true },
  F8: { macKeyCode: 0x64, winVk: 0x77, display: "F8", isFunctionKey: true },
  F9: { macKeyCode: 0x65, winVk: 0x78, display: "F9", isFunctionKey: true },
  F10: { macKeyCode: 0x6d, winVk: 0x79, display: "F10", isFunctionKey: true },
  F11: { macKeyCode: 0x67, winVk: 0x7a, display: "F11", isFunctionKey: true },
  F12: { macKeyCode: 0x6f, winVk: 0x7b, display: "F12", isFunctionKey: true },
  F13: { macKeyCode: 0x69, winVk: 0x7c, display: "F13", isFunctionKey: true },
  F14: { macKeyCode: 0x6b, winVk: 0x7d, display: "F14", isFunctionKey: true },
  F15: { macKeyCode: 0x71, winVk: 0x7e, display: "F15", isFunctionKey: true },
  F16: { macKeyCode: 0x6a, winVk: 0x7f, display: "F16", isFunctionKey: true },
  F17: { macKeyCode: 0x40, winVk: 0x80, display: "F17", isFunctionKey: true },
  F18: { macKeyCode: 0x4f, winVk: 0x81, display: "F18", isFunctionKey: true },
  F19: { macKeyCode: 0x50, winVk: 0x82, display: "F19", isFunctionKey: true },
  F20: { macKeyCode: 0x5a, winVk: 0x83, display: "F20", isFunctionKey: true },
  Space: { macKeyCode: 0x31, winVk: 0x20, display: "Space" },
  KeyA: { macKeyCode: 0x00, winVk: 0x41, display: "A" },
  KeyB: { macKeyCode: 0x0b, winVk: 0x42, display: "B" },
  KeyC: { macKeyCode: 0x08, winVk: 0x43, display: "C" },
  KeyD: { macKeyCode: 0x02, winVk: 0x44, display: "D" },
  KeyE: { macKeyCode: 0x0e, winVk: 0x45, display: "E" },
  KeyF: { macKeyCode: 0x03, winVk: 0x46, display: "F" },
  KeyG: { macKeyCode: 0x05, winVk: 0x47, display: "G" },
  KeyH: { macKeyCode: 0x04, winVk: 0x48, display: "H" },
  KeyI: { macKeyCode: 0x22, winVk: 0x49, display: "I" },
  KeyJ: { macKeyCode: 0x26, winVk: 0x4a, display: "J" },
  KeyK: { macKeyCode: 0x28, winVk: 0x4b, display: "K" },
  KeyL: { macKeyCode: 0x25, winVk: 0x4c, display: "L" },
  KeyM: { macKeyCode: 0x2e, winVk: 0x4d, display: "M" },
  KeyN: { macKeyCode: 0x2d, winVk: 0x4e, display: "N" },
  KeyO: { macKeyCode: 0x1f, winVk: 0x4f, display: "O" },
  KeyP: { macKeyCode: 0x23, winVk: 0x50, display: "P" },
  KeyQ: { macKeyCode: 0x0c, winVk: 0x51, display: "Q" },
  KeyR: { macKeyCode: 0x0f, winVk: 0x52, display: "R" },
  KeyS: { macKeyCode: 0x01, winVk: 0x53, display: "S" },
  KeyT: { macKeyCode: 0x11, winVk: 0x54, display: "T" },
  KeyU: { macKeyCode: 0x20, winVk: 0x55, display: "U" },
  KeyV: { macKeyCode: 0x09, winVk: 0x56, display: "V" },
  KeyW: { macKeyCode: 0x0d, winVk: 0x57, display: "W" },
  KeyX: { macKeyCode: 0x07, winVk: 0x58, display: "X" },
  KeyY: { macKeyCode: 0x10, winVk: 0x59, display: "Y" },
  KeyZ: { macKeyCode: 0x06, winVk: 0x5a, display: "Z" },
  Digit1: { macKeyCode: 0x12, winVk: 0x31, display: "1" },
  Digit2: { macKeyCode: 0x13, winVk: 0x32, display: "2" },
  Digit3: { macKeyCode: 0x14, winVk: 0x33, display: "3" },
  Digit4: { macKeyCode: 0x15, winVk: 0x34, display: "4" },
  Digit5: { macKeyCode: 0x17, winVk: 0x35, display: "5" },
  Digit6: { macKeyCode: 0x16, winVk: 0x36, display: "6" },
  Digit7: { macKeyCode: 0x1a, winVk: 0x37, display: "7" },
  Digit8: { macKeyCode: 0x1c, winVk: 0x38, display: "8" },
  Digit9: { macKeyCode: 0x19, winVk: 0x39, display: "9" },
  Digit0: { macKeyCode: 0x1d, winVk: 0x30, display: "0" },
  Minus: { macKeyCode: 0x1b, winVk: 0xbd, display: "-" },
  Equal: { macKeyCode: 0x18, winVk: 0xbb, display: "=" },
  BracketLeft: { macKeyCode: 0x21, winVk: 0xdb, display: "[" },
  BracketRight: { macKeyCode: 0x1e, winVk: 0xdd, display: "]" },
  Backslash: { macKeyCode: 0x2a, winVk: 0xdc, display: "\\" },
  Semicolon: { macKeyCode: 0x29, winVk: 0xba, display: ";" },
  Quote: { macKeyCode: 0x27, winVk: 0xde, display: "'" },
  Comma: { macKeyCode: 0x2b, winVk: 0xbc, display: "," },
  Period: { macKeyCode: 0x2f, winVk: 0xbe, display: "." },
  Slash: { macKeyCode: 0x2c, winVk: 0xbf, display: "/" },
  Backquote: { macKeyCode: 0x32, winVk: 0xc0, display: "`" },
  Tab: { macKeyCode: 0x30, winVk: 0x09, display: "Tab" },
  Enter: { macKeyCode: 0x24, winVk: 0x0d, display: "Enter" },
  Backspace: { macKeyCode: 0x33, winVk: 0x08, display: "⌫" },
  Delete: { macKeyCode: 0x75, winVk: 0x2e, display: "Del" },
  ArrowLeft: { macKeyCode: 0x7b, winVk: 0x25, display: "←" },
  ArrowRight: { macKeyCode: 0x7c, winVk: 0x27, display: "→" },
  ArrowDown: { macKeyCode: 0x7d, winVk: 0x28, display: "↓" },
  ArrowUp: { macKeyCode: 0x7e, winVk: 0x26, display: "↑" },
  Numpad0: { macKeyCode: 0x52, winVk: 0x60, display: "Num0" },
  Numpad1: { macKeyCode: 0x53, winVk: 0x61, display: "Num1" },
  Numpad2: { macKeyCode: 0x54, winVk: 0x62, display: "Num2" },
  Numpad3: { macKeyCode: 0x55, winVk: 0x63, display: "Num3" },
  Numpad4: { macKeyCode: 0x56, winVk: 0x64, display: "Num4" },
  Numpad5: { macKeyCode: 0x57, winVk: 0x65, display: "Num5" },
  Numpad6: { macKeyCode: 0x58, winVk: 0x66, display: "Num6" },
  Numpad7: { macKeyCode: 0x59, winVk: 0x67, display: "Num7" },
  Numpad8: { macKeyCode: 0x5b, winVk: 0x68, display: "Num8" },
  Numpad9: { macKeyCode: 0x5c, winVk: 0x69, display: "Num9" }
};

// Reverse lookup: macKeyCode -> W3C code (for upgrading legacy saved shortcuts without winVk)
const MAC_KEYCODE_TO_CODE = {};
for (const [code, info] of Object.entries(CODE_TO_MAC)) {
  MAC_KEYCODE_TO_CODE[info.macKeyCode] = code;
}

// Fallback W3C keyCode -> code
const KEYCODE_TO_CODE = {
  32: "Space",
  13: "Enter",
  9: "Tab",
  8: "Backspace",
  46: "Delete",
  37: "ArrowLeft",
  38: "ArrowUp",
  39: "ArrowRight",
  40: "ArrowDown",
  186: "Semicolon",
  187: "Equal",
  188: "Comma",
  189: "Minus",
  190: "Period",
  191: "Slash",
  192: "Backquote",
  219: "BracketLeft",
  220: "Backslash",
  221: "BracketRight",
  222: "Quote"
};
for (let c = 65; c <= 90; c++) KEYCODE_TO_CODE[c] = `Key${String.fromCharCode(c)}`;
for (let d = 48; d <= 57; d++) KEYCODE_TO_CODE[d] = `Digit${String.fromCharCode(d)}`;
for (let f = 1; f <= 20; f++) KEYCODE_TO_CODE[111 + f] = `F${f}`;
for (let n = 0; n <= 9; n++) KEYCODE_TO_CODE[96 + n] = `Numpad${n}`;

// Fallback Ukrainian / Cyrillic physical QWERTY mapping
const CYRILLIC_TO_CODE = {
  й: "KeyQ", ц: "KeyW", у: "KeyE", к: "KeyR", е: "KeyT", н: "KeyY", г: "KeyU", ш: "KeyI", щ: "KeyO", з: "KeyP", х: "BracketLeft", ї: "BracketRight",
  ф: "KeyA", і: "KeyS", в: "KeyD", а: "KeyF", п: "KeyG", р: "KeyH", о: "KeyJ", л: "KeyK", д: "KeyL", ж: "Semicolon", є: "Quote",
  я: "KeyZ", ч: "KeyX", с: "KeyC", м: "KeyV", и: "KeyB", т: "KeyN", ь: "KeyM", б: "Comma", ю: "Period"
};

const MODIFIER_ONLY_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "OS",
  "CapsLock",
  "Fn",
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight"
]);

function resolveCodeFromEvent(ev) {
  if (!ev) return null;
  if (ev.code && CODE_TO_MAC[ev.code]) return ev.code;

  // Handle macOS Cocoa Private-Use Unicode function keys (0xF704 = F1 .. 0xF717 = F20)
  if (typeof ev.key === "string" && ev.key.length === 1) {
    const cc = ev.key.charCodeAt(0);
    if (cc >= 0xf704 && cc <= 0xf717) {
      return `F${cc - 0xf703}`;
    }
  }

  // Direct F1..F20 key string (case-insensitive)
  if (typeof ev.key === "string") {
    const fMatch = /^f(\d{1,2})$/i.exec(ev.key.trim());
    if (fMatch) {
      const fCode = `F${fMatch[1]}`;
      if (CODE_TO_MAC[fCode]) return fCode;
    }
    if (CODE_TO_MAC[ev.key]) return ev.key;
  }

  if (typeof ev.keyCode === "number" && KEYCODE_TO_CODE[ev.keyCode]) {
    return KEYCODE_TO_CODE[ev.keyCode];
  }

  if (typeof ev.key === "string" && ev.key.length === 1) {
    const ch = ev.key.toLowerCase();
    if (ch >= "a" && ch <= "z") return `Key${ch.toUpperCase()}`;
    if (ch >= "0" && ch <= "9") return `Digit${ch}`;
    if (ch === " ") return "Space";
    if (CYRILLIC_TO_CODE[ch]) return CYRILLIC_TO_CODE[ch];
  }

  return null;
}

function formatHotkeyLabel({ ctrl, opt, shift, cmd, display, win = null }) {
  const useWin = win === null ? isWindowsPlatform() : Boolean(win);
  if (useWin) {
    const parts = [];
    if (ctrl) parts.push("Ctrl");
    if (opt) parts.push("Alt");
    if (shift) parts.push("Shift");
    if (cmd) parts.push("Win");
    parts.push(display);
    return parts.join("+");
  }
  let out = "";
  if (ctrl) out += "⌃";
  if (opt) out += "⌥";
  if (shift) out += "⇧";
  if (cmd) out += "⌘";
  out += display;
  return out;
}

function carbonToWinModifiers(carbonMods) {
  const m = Number(carbonMods) || 0;
  let winM = 0;
  if (m & CARBON_MODS.ctrl) winM |= WIN_MODS.ctrl;
  if (m & CARBON_MODS.opt) winM |= WIN_MODS.alt;
  if (m & CARBON_MODS.shift) winM |= WIN_MODS.shift;
  if (m & CARBON_MODS.cmd) winM |= WIN_MODS.win;
  return winM;
}

function resolveWinKeyFromHotkey(hk) {
  if (!hk) return { winVk: 0, winModifiers: 0 };
  let winVk = typeof hk.winVk === "number" && hk.winVk > 0 ? hk.winVk : 0;
  if (!winVk && hk.code && CODE_TO_MAC[hk.code]) {
    winVk = CODE_TO_MAC[hk.code].winVk;
  }
  if (!winVk && typeof hk.keyCode === "number") {
    const code = MAC_KEYCODE_TO_CODE[hk.keyCode];
    if (code && CODE_TO_MAC[code]) winVk = CODE_TO_MAC[code].winVk;
  }
  const winModifiers =
    typeof hk.winModifiers === "number"
      ? hk.winModifiers
      : carbonToWinModifiers(hk.modifiers);
  return { winVk, winModifiers };
}

/**
 * Builds & validates a Hotkey object from explicit code + modifier booleans.
 * Includes BOTH macOS Carbon keyCode/modifiers AND Windows Win32 winVk/winModifiers!
 */
function createHotkeyFromSpec({ code, cmd = false, opt = false, ctrl = false, shift = false, win = null }) {
  const info = CODE_TO_MAC[code];
  if (!info) {
    return { error: `Unsupported key "${code}".` };
  }

  const useWin = win === null ? isWindowsPlatform() : Boolean(win);
  const hasPrimaryModifier = Boolean(cmd || opt || ctrl);
  if (!hasPrimaryModifier && !info.isFunctionKey) {
    return {
      error: useWin
        ? "Add at least one modifier (Ctrl, Alt, or Win) — or choose F1–F20 — so typing in Premiere isn't blocked."
        : "Add at least one modifier (⌥ Option, ⌃ Control, or ⌘ Command) — or choose F1–F20 — so typing in Premiere isn't blocked."
    };
  }

  let modifiers = 0;
  if (cmd) modifiers |= CARBON_MODS.cmd;
  if (shift) modifiers |= CARBON_MODS.shift;
  if (opt) modifiers |= CARBON_MODS.opt;
  if (ctrl) modifiers |= CARBON_MODS.ctrl;

  let winModifiers = 0;
  if (ctrl) winModifiers |= WIN_MODS.ctrl;
  if (opt) winModifiers |= WIN_MODS.alt;
  if (shift) winModifiers |= WIN_MODS.shift;
  if (cmd) winModifiers |= WIN_MODS.win;

  return {
    code,
    keyCode: info.macKeyCode,
    modifiers,
    winVk: info.winVk,
    winModifiers,
    cmd: Boolean(cmd),
    opt: Boolean(opt),
    ctrl: Boolean(ctrl),
    shift: Boolean(shift),
    display: info.display,
    isFunctionKey: Boolean(info.isFunctionKey),
    label: formatHotkeyLabel({ ctrl, opt, shift, cmd, display: info.display, win: useWin }),
    signature: `${modifiers}:${info.macKeyCode}`
  };
}

/**
 * Parses a KeyboardEvent into a normalized Hotkey object, or returns
 * { error: string } if invalid, { cancel: true } on Esc, or null on modifier-only press.
 */
function parseKeyboardEvent(ev) {
  if (!ev) return null;
  if (MODIFIER_ONLY_KEYS.has(ev.key) || MODIFIER_ONLY_KEYS.has(ev.code)) {
    return null;
  }
  if (ev.key === "Escape" || ev.code === "Escape") {
    return { cancel: true };
  }

  const code = resolveCodeFromEvent(ev);
  if (!code || !CODE_TO_MAC[code]) {
    return { error: `Unsupported key "${ev.key || ev.code}". Try the manual key picker below.` };
  }

  return createHotkeyFromSpec({
    code,
    cmd: Boolean(ev.metaKey),
    opt: Boolean(ev.altKey),
    ctrl: Boolean(ev.ctrlKey),
    shift: Boolean(ev.shiftKey)
  });
}

function getKeyPickerGroups() {
  return [
    {
      group: "Function Keys (No Modifier Needed)",
      keys: Array.from({ length: 20 }, (_, i) => `F${i + 1}`)
    },
    {
      group: "Letters (A–Z)",
      keys: Array.from({ length: 26 }, (_, i) => `Key${String.fromCharCode(65 + i)}`)
    },
    {
      group: "Numbers (0–9)",
      keys: ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"]
    },
    {
      group: "Special & Punctuation",
      keys: [
        "Space", "Tab", "Backquote", "Minus", "Equal",
        "BracketLeft", "BracketRight", "Backslash", "Semicolon",
        "Quote", "Comma", "Period", "Slash",
        "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"
      ]
    },
    {
      group: "Numpad",
      keys: Array.from({ length: 10 }, (_, i) => `Numpad${i}`)
    }
  ];
}

function hotkeySignature(hk) {
  if (!hk || typeof hk.keyCode !== "number") return "";
  return `${Number(hk.modifiers) || 0}:${hk.keyCode}`;
}

/**
 * Cross-platform HTTP/1.1 Long-Poll Bridge Client for Adobe UXP (`fetch` to http://127.0.0.1:49271).
 * Works identically with macOS QuickFXHelper (Swift) and Windows QuickFXHelper.exe (C#/Win32).
 */
class HotkeyBridgeClient {
  constructor({ url = "http://127.0.0.1:49271", onTrigger, onStatusChange } = {}) {
    this.baseUrl = String(url).replace(/^ws:/i, "http:").replace(/\/+$/, "");
    this.onTrigger = onTrigger || (() => {});
    this.onStatusChange = onStatusChange || (() => {});
    this.connected = false;
    this.premiereActive = false;
    this.registeredCount = 0;
    this.accessibility = false;
    this.platform = isWindowsPlatform() ? "windows" : "macos";
    this.lastError = null;
    this.lastHotkeys = [];
    this.started = false;
    this._pollLoopActive = false;
  }

  start() {
    if (this.started) return;
    this.started = true;
    this._syncAndPoll();
  }

  async _post(endpoint, payload) {
    if (typeof fetch === "undefined") {
      throw new Error("fetch API unavailable in this UXP runtime");
    }
    const resp = await fetch(`${this.baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.json();
  }

  async _syncAndPoll() {
    await this._pushSync();
    if (!this._pollLoopActive) {
      this._pollLoopActive = true;
      this._pollLoop();
    }
  }

  async _pushSync() {
    try {
      const data = await this._post("/sync", {
        hotkeys: this.lastHotkeys.map((h) => {
          const winSpec = resolveWinKeyFromHotkey(h);
          return {
            id: h.id,
            code: h.code || "",
            keyCode: h.keyCode,
            modifiers: h.modifiers,
            winVk: winSpec.winVk,
            winModifiers: winSpec.winModifiers,
            label: h.label || h.id
          };
        })
      });
      this.connected = true;
      this.lastError = null;
      this.premiereActive = Boolean(data.active);
      this.registeredCount = Number(data.count) || this.lastHotkeys.length;
      this.accessibility = Boolean(data.accessibility);
      if (data.platform) this.platform = data.platform;
      this._emitStatus();
    } catch (err) {
      this.connected = false;
      this.lastError = err && err.message ? err.message : String(err);
      this._emitStatus();
    }
  }

  async _pollLoop() {
    while (this.started) {
      try {
        if (!this.connected) {
          await this._pushSync();
          if (!this.connected) {
            await new Promise((r) => setTimeout(r, 2500));
            continue;
          }
        }

        const resp = await fetch(`${this.baseUrl}/poll`, { method: "GET" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const msg = await resp.json();

        this.connected = true;
        this.lastError = null;
        this.premiereActive = Boolean(msg.active);
        this.registeredCount = Number(msg.count) || this.lastHotkeys.length;
        this.accessibility = Boolean(msg.accessibility);
        if (msg.platform) this.platform = msg.platform;
        this._emitStatus();

        if (msg.type === "trigger" && msg.id) {
          this.onTrigger(msg.id);
        }
      } catch (err) {
        this.connected = false;
        this.lastError = err && err.message ? err.message : String(err);
        this._emitStatus();
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
    this._pollLoopActive = false;
  }

  _emitStatus() {
    this.onStatusChange({
      connected: this.connected,
      premiereActive: this.premiereActive,
      registeredCount: this.registeredCount,
      accessibility: this.accessibility,
      platform: this.platform,
      lastError: this.lastError
    });
  }

  getTriggerUrl(id) {
    return `${this.baseUrl}/trigger/${encodeURIComponent(String(id || ""))}`;
  }

  async pressKey(keyCode, modifiers = 0, extra = {}) {
    const winSpec = resolveWinKeyFromHotkey({
      code: extra.code,
      keyCode,
      modifiers,
      winVk: extra.winVk,
      winModifiers: extra.winModifiers
    });
    const res = await this._post("/press", {
      code: extra.code || "",
      keyCode: Number(keyCode) || 0,
      modifiers: Number(modifiers) || 0,
      winVk: winSpec.winVk,
      winModifiers: winSpec.winModifiers
    });
    if (!res.ok) {
      throw new Error(res.message || "QuickFXHelper could not send native Premiere Pro keystroke.");
    }
    return res;
  }

  syncHotkeys(hotkeys) {
    this.lastHotkeys = Array.isArray(hotkeys) ? hotkeys : [];
    if (this.started) {
      this._pushSync();
    }
  }

  setPaused(paused) {
    if (!this.started) return;
    this._post("/pause", { paused: Boolean(paused) }).catch(() => {});
  }
}

module.exports = {
  CARBON_MODS,
  WIN_MODS,
  CODE_TO_MAC,
  isWindowsPlatform,
  resolveWinKeyFromHotkey,
  createHotkeyFromSpec,
  parseKeyboardEvent,
  getKeyPickerGroups,
  hotkeySignature,
  formatHotkeyLabel,
  HotkeyBridgeClient
};
