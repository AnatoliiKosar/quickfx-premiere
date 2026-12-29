/**
 * Built-in Command Catalog for QuickFX.
 * Every command can be:
 *  - Run directly from the Spotlight Command Palette (e.g. type "fill", "dup", "sel")
 *  - Bound to any direct shortcut key or Premiere Slot
 *  - Added as a step inside an Action Chain (Macro)
 */

const { CARBON_MODS, WIN_MODS, isWindowsPlatform } = require("./hotkeys.js");
const IS_WIN = isWindowsPlatform();

const BUILTIN_COMMANDS = [
  // Framing & Motion
  {
    kind: "command",
    commandId: "fill-frame",
    label: "Fill Frame",
    category: "Transform",
    searchTags: "fill frame scale fit cover aspect black bars crop zoom motion"
  },
  {
    kind: "command",
    commandId: "fit-frame",
    label: "Fit Frame",
    category: "Transform",
    searchTags: "fit frame scale aspect letterbox contain motion"
  },
  {
    kind: "command",
    commandId: "reset-motion",
    label: "Reset Motion (Position, Scale, Rotation, Anchor)",
    category: "Transform",
    searchTags: "reset motion transform default 100 position scale rotation anchor"
  },
  {
    kind: "command",
    commandId: "center-clip",
    label: "Center Clip Position",
    category: "Transform",
    searchTags: "center clip position align middle motion"
  },
  {
    kind: "command",
    commandId: "punch-in-10",
    label: "Punch-In Scale (+10%)",
    category: "Transform",
    params: { delta: 10 },
    searchTags: "punch in zoom scale +10 jump cut motion"
  },
  {
    kind: "command",
    commandId: "punch-in-15",
    label: "Punch-In Scale (+15%)",
    category: "Transform",
    params: { delta: 15 },
    searchTags: "punch in zoom scale +15 jump cut motion"
  },
  {
    kind: "command",
    commandId: "punch-in-20",
    label: "Punch-In Scale (+20%)",
    category: "Transform",
    params: { delta: 20 },
    searchTags: "punch in zoom scale +20 jump cut motion"
  },
  {
    kind: "command",
    commandId: "smart-anchor-center",
    label: "Smart Anchor Point: Center",
    category: "Transform",
    params: { x: 0.5, y: 0.5 },
    searchTags: "anchor point center smart no shift motion"
  },
  {
    kind: "command",
    commandId: "smart-anchor-tl",
    label: "Smart Anchor Point: Top-Left",
    category: "Transform",
    params: { x: 0, y: 0 },
    searchTags: "anchor point top left corner smart motion"
  },
  {
    kind: "command",
    commandId: "smart-anchor-tr",
    label: "Smart Anchor Point: Top-Right",
    category: "Transform",
    params: { x: 1, y: 0 },
    searchTags: "anchor point top right corner smart motion"
  },
  {
    kind: "command",
    commandId: "smart-anchor-bl",
    label: "Smart Anchor Point: Bottom-Left",
    category: "Transform",
    params: { x: 0, y: 1 },
    searchTags: "anchor point bottom left corner smart motion"
  },
  {
    kind: "command",
    commandId: "smart-anchor-br",
    label: "Smart Anchor Point: Bottom-Right",
    category: "Transform",
    params: { x: 1, y: 1 },
    searchTags: "anchor point bottom right corner smart motion"
  },

  // Transitions & Effects Cleanup
  {
    kind: "command",
    commandId: "remove-video-transitions",
    label: "Remove Video Transitions (Start & End)",
    category: "Transitions",
    params: { side: "both" },
    searchTags: "remove delete clear transitions dissolve video"
  },
  {
    kind: "command",
    commandId: "remove-video-transition-start",
    label: "Remove Video Transition (Start)",
    category: "Transitions",
    params: { side: "start" },
    searchTags: "remove delete transition start in"
  },
  {
    kind: "command",
    commandId: "remove-video-transition-end",
    label: "Remove Video Transition (End)",
    category: "Transitions",
    params: { side: "end" },
    searchTags: "remove delete transition end out"
  },
  {
    kind: "command",
    commandId: "copy-clip-effects",
    label: "Copy Clip Effects (Selective Clipboard)",
    category: "Effects",
    searchTags: "copy attributes effects clipboard selective"
  },
  {
    kind: "command",
    commandId: "paste-clip-effects",
    label: "Paste Clip Effects (Selective Clipboard)",
    category: "Effects",
    searchTags: "paste attributes effects clipboard selective"
  },
  {
    kind: "command",
    commandId: "clear-video-effects",
    label: "Remove All Video Effects",
    category: "Effects",
    searchTags: "clear remove delete all video effects clean"
  },
  {
    kind: "command",
    commandId: "clear-audio-effects",
    label: "Remove All Audio Effects",
    category: "Audio",
    searchTags: "clear remove delete all audio effects clean"
  },

  // Audio Volume Helpers
  {
    kind: "command",
    commandId: "audio-vol-plus-3",
    label: "Audio Volume +3 dB",
    category: "Audio",
    params: { deltaDb: 3 },
    searchTags: "audio volume gain louder +3 db boost"
  },
  {
    kind: "command",
    commandId: "audio-vol-minus-3",
    label: "Audio Volume -3 dB",
    category: "Audio",
    params: { deltaDb: -3 },
    searchTags: "audio volume gain quieter -3 db duck"
  },
  {
    kind: "command",
    commandId: "audio-vol-minus-6",
    label: "Audio Volume -6 dB",
    category: "Audio",
    params: { deltaDb: -6 },
    searchTags: "audio volume gain quieter -6 db duck"
  },
  {
    kind: "command",
    commandId: "audio-vol-zero",
    label: "Audio Volume Reset (0 dB)",
    category: "Audio",
    params: { absoluteDb: 0 },
    searchTags: "audio volume reset 0 db unity"
  },
  {
    kind: "command",
    commandId: "audio-vol-mute",
    label: "Audio Volume Mute (-96 dB)",
    category: "Audio",
    params: { absoluteDb: -96 },
    searchTags: "audio volume mute silence off"
  },

  // Smart Selection & Timeline
  {
    kind: "command",
    commandId: "select-under-playhead",
    label: "Select Clips Under Playhead",
    category: "Timeline",
    searchTags: "select clips under playhead cursor current frame"
  },
  {
    kind: "command",
    commandId: "select-right-playhead",
    label: "Select All Clips Right of Playhead",
    category: "Timeline",
    searchTags: "select clips right forward after playhead track"
  },
  {
    kind: "command",
    commandId: "select-left-playhead",
    label: "Select All Clips Left of Playhead",
    category: "Timeline",
    searchTags: "select clips left backward before playhead track"
  },
  {
    kind: "command",
    commandId: "inout-around-selection",
    label: "Set In / Out Around Selected Clips",
    category: "Timeline",
    searchTags: "in out range mark selection loop export timeline"
  },
  {
    kind: "command",
    commandId: "duplicate-sequence",
    label: "Duplicate / Backup Active Sequence",
    category: "Sequence",
    searchTags: "duplicate clone backup copy sequence timeline version"
  },
  {
    kind: "command",
    commandId: "toggle-clips-disabled",
    label: "Toggle Selected Clips Enabled / Disabled",
    category: "Timeline",
    searchTags: "enable disable toggle mute hide clip"
  },
  {
    kind: "command",
    commandId: "add-playhead-marker",
    label: "Add Sequence Marker at Playhead",
    category: "Timeline",
    searchTags: "marker add playhead note comment"
  },
  {
    kind: "command",
    commandId: "nudge-right-5",
    label: "Nudge Selected Clips +5 Frames",
    category: "Timeline",
    params: { frames: 5 },
    searchTags: "nudge move shift clip right forward 5 frames"
  },
  {
    kind: "command",
    commandId: "nudge-left-5",
    label: "Nudge Selected Clips -5 Frames",
    category: "Timeline",
    params: { frames: -5 },
    searchTags: "nudge move shift clip left back 5 frames"
  },

  // Label Colors (common Premiere indices)
  { kind: "command", commandId: "label-color-0", label: "Label Color: Violet (0)", category: "Label", params: { colorIndex: 0 }, searchTags: "label color violet purple" },
  { kind: "command", commandId: "label-color-1", label: "Label Color: Iris (1)", category: "Label", params: { colorIndex: 1 }, searchTags: "label color iris blue" },
  { kind: "command", commandId: "label-color-2", label: "Label Color: Caribbean (2)", category: "Label", params: { colorIndex: 2 }, searchTags: "label color caribbean teal cyan" },
  { kind: "command", commandId: "label-color-3", label: "Label Color: Lavender (3)", category: "Label", params: { colorIndex: 3 }, searchTags: "label color lavender" },
  { kind: "command", commandId: "label-color-4", label: "Label Color: Cerulean (4)", category: "Label", params: { colorIndex: 4 }, searchTags: "label color cerulean sky blue" },
  { kind: "command", commandId: "label-color-5", label: "Label Color: Forest (5)", category: "Label", params: { colorIndex: 5 }, searchTags: "label color forest green" },
  { kind: "command", commandId: "label-color-6", label: "Label Color: Rose (6)", category: "Label", params: { colorIndex: 6 }, searchTags: "label color rose pink red" },
  { kind: "command", commandId: "label-color-7", label: "Label Color: Mango (7)", category: "Label", params: { colorIndex: 7 }, searchTags: "label color mango orange yellow" },

  // Merlin Native Premiere Pro Keystrokes (via QuickFXHelper /press — macOS & Windows)
  {
    kind: "command",
    commandId: "merlin-audio-transition",
    label: IS_WIN ? "Merlin: Default Audio Transition (Ctrl+Shift+D)" : "Merlin: Default Audio Transition (⇧⌘D)",
    category: "Merlin",
    params: {
      code: "KeyD",
      keyCode: 0x02,
      modifiers: CARBON_MODS.cmd | CARBON_MODS.shift,
      winVk: 0x44,
      winModifiers: WIN_MODS.ctrl | WIN_MODS.shift
    },
    searchTags: "merlin audio transition constant power crossfade default shortcut"
  },
  {
    kind: "command",
    commandId: "merlin-razor-cut",
    label: IS_WIN ? "Merlin: Add Edit / Cut at Playhead (Ctrl+K)" : "Merlin: Add Edit / Cut at Playhead (⌘K)",
    category: "Merlin",
    params: {
      code: "KeyK",
      keyCode: 0x28,
      modifiers: CARBON_MODS.cmd,
      winVk: 0x4b,
      winModifiers: WIN_MODS.ctrl
    },
    searchTags: "merlin razor cut split add edit playhead"
  },
  {
    kind: "command",
    commandId: "merlin-match-frame",
    label: "Merlin: Match Frame (F)",
    category: "Merlin",
    params: {
      code: "KeyF",
      keyCode: 0x03,
      modifiers: 0,
      winVk: 0x46,
      winModifiers: 0
    },
    searchTags: "merlin match frame source monitor"
  },
  {
    kind: "command",
    commandId: "merlin-audio-gain",
    label: "Merlin: Open Audio Gain Dialog (G)",
    category: "Merlin",
    params: {
      code: "KeyG",
      keyCode: 0x05,
      modifiers: 0,
      winVk: 0x47,
      winModifiers: 0
    },
    searchTags: "merlin audio gain normalize dialog"
  },
  {
    kind: "command",
    commandId: "merlin-speed-duration",
    label: IS_WIN ? "Merlin: Open Speed / Duration Dialog (Ctrl+R)" : "Merlin: Open Speed / Duration Dialog (⌘R)",
    category: "Merlin",
    params: {
      code: "KeyR",
      keyCode: 0x0f,
      modifiers: CARBON_MODS.cmd,
      winVk: 0x52,
      winModifiers: WIN_MODS.ctrl
    },
    searchTags: "merlin speed duration slow motion reverse dialog"
  }
];

function getBuiltinCommandById(commandId) {
  return BUILTIN_COMMANDS.find((c) => c.commandId === commandId) || null;
}

module.exports = {
  BUILTIN_COMMANDS,
  getBuiltinCommandById
};
