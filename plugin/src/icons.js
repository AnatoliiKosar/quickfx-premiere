/**
 * UXP-safe 1.85px stroke outline SVG icon system for QuickFX.
 * Adobe UXP's SVG renderer does NOT reliably inherit `currentColor` or `fill="none"`
 * from parent `<svg>`, so every shape explicitly carries `fill="none"` and a hex `stroke`.
 */

function svg(shapes, size = 14, color = "#E2E8F0") {
  const stamped = shapes.replace(
    /<(path|circle|rect|line|polygon|polyline)\b/g,
    `<$1 fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`
  );
  return `<svg class="qfx-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${stamped}</svg>`;
}

const ICONS = {
  bolt: (s = 14, c = "#FFFFFF") =>
    svg('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', s, c),
  search: (s = 14, c = "#CBD5E1") =>
    svg('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>', s, c),
  refresh: (s = 14, c = "#CBD5E1") =>
    svg('<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>', s, c),
  plus: (s = 13, c = "#FFFFFF") =>
    svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', s, c),
  play: (s = 12, c = "#E2E8F0") =>
    svg('<polygon points="6 4 20 12 6 20 6 4"/>', s, c),
  keyboard: (s = 13, c = "#CBD5E1") =>
    svg('<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="6" y1="9" x2="6.01" y2="9"/><line x1="10" y1="9" x2="10.01" y2="9"/><line x1="14" y1="9" x2="14.01" y2="9"/><line x1="18" y1="9" x2="18.01" y2="9"/><line x1="7" y1="15" x2="17" y2="15"/>', s, c),
  sliders: (s = 12, c = "#CBD5E1") =>
    svg('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>', s, c),
  close: (s = 13, c = "#CBD5E1") =>
    svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', s, c),
  trash: (s = 12, c = "#94A3B8") =>
    svg('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>', s, c),
  download: (s = 12, c = "#CBD5E1") =>
    svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', s, c),
  upload: (s = 12, c = "#CBD5E1") =>
    svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>', s, c),
  check: (s = 13, c = "#4ADE80") =>
    svg('<polyline points="20 6 9 17 4 12"/>', s, c),
  alert: (s = 13, c = "#F87171") =>
    svg('<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>', s, c),
  info: (s = 13, c = "#818CF8") =>
    svg('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>', s, c),
  camera: (s = 13, c = "#CBD5E1") =>
    svg('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>', s, c),
  layers: (s = 13, c = "#CBD5E1") =>
    svg('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>', s, c),
  chain: (s = 13, c = "#CBD5E1") =>
    svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', s, c),
  arrowUp: (s = 12, c = "#CBD5E1") =>
    svg('<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>', s, c),
  arrowDown: (s = 12, c = "#CBD5E1") =>
    svg('<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>', s, c),
  edit: (s = 12, c = "#CBD5E1") =>
    svg('<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>', s, c),
  webhook: (s = 12, c = "#CBD5E1") =>
    svg('<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>', s, c),
  copy: (s = 12, c = "#CBD5E1") =>
    svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', s, c),
  terminal: (s = 12, c = "#CBD5E1") =>
    svg('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>', s, c),
  folder: (s = 12, c = "#CBD5E1") =>
    svg('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>', s, c),
  settings: (s = 13, c = "#CBD5E1") =>
    svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>', s, c),
  more: (s = 13, c = "#CBD5E1") =>
    svg('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>', s, c),
  chevronRight: (s = 12, c = "#94A3B8") =>
    svg('<polyline points="9 18 15 12 9 6"/>', s, c),
  chevronDown: (s = 12, c = "#94A3B8") =>
    svg('<polyline points="6 9 12 15 18 9"/>', s, c)
};

module.exports = { ICONS };
