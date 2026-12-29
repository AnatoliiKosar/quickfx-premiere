/**
 * Pure-JS Adobe Premiere Pro `.prfpset` XML Object-Graph Parser (v2).
 * Verified against real Premiere Pro 2026 `.prfpset` files (`Effect Presets and Custom Items.prfpset`,
 * `Factory Presets.prfpset`, `Lumetri Presets.prfpset`, and third-party `.prfpset` packs).
 *
 * Handles:
 *  - TreeItem -> TreeItemBase -> Data(ObjectRef) -> FilterPresetItem (where Name & Folder live!)
 *  - BinTreeItem nested folder hierarchy
 *  - FilterPresetItem v1 (direct `<FilterPreset ObjectRef="..."/>`)
 *  - FilterPresetItem v2 (inline `<FilterPresets><FilterPreset ObjectRef="..."/>...</FilterPresets>`)
 *  - Legacy `<FilterPresets ObjectRef="..."/>`
 *  - Both `ObjectID`/`ObjectRef` and `ObjectUID`/`ObjectURef`
 *  - VideoFilterComponent, AudioFilterComponent, VideoComponent, AudioComponent
 *  - VideoComponentParam, PointComponentParam, AudioComponentParam (static & animated keyframes)
 *  - AnchorInPoint normalization for accurate relative keyframe offsets
 */

const TICKS_PER_SECOND = 254016000000;
const BASELINE_TICK_THRESHOLD = -1e15;

const INTRINSIC_VIDEO_MATCH_NAMES = new Set([
  "AE.ADBE Motion",
  "AE.ADBE Opacity",
  "PR.ADBE Time Remapping",
  "AE.ADBE Time Remapping"
]);

const INTRINSIC_AUDIO_NAMES = new Set([
  "Volume",
  "Channel Volume",
  "Panner",
  "Balance"
]);

function decodeXmlEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

function parseAttributes(attrStr) {
  const attrs = {};
  if (!attrStr) return attrs;
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2]);
  }
  return attrs;
}

/**
 * Lightweight deterministic XML DOM parser tailored for PremiereData documents.
 * Strips XML declarations, comments, and CDATA wrappers safely.
 */
function parseXml(xml) {
  const cleaned = String(xml || "")
    .replace(/^\uFEFF/, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner) =>
      inner.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    );

  const root = { tag: "__ROOT__", attrs: {}, text: "", children: [] };
  const stack = [root];

  const tagRe = /<(\/?)([A-Za-z0-9_.:-]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match;

  while ((match = tagRe.exec(cleaned)) !== null) {
    const [full, isClose, tagName, attrStr, isSelfClose] = match;
    const textChunk = cleaned.slice(lastIndex, match.index);
    if (textChunk && stack.length > 0) {
      stack[stack.length - 1].text += decodeXmlEntities(textChunk);
    }
    lastIndex = match.index + full.length;

    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === tagName) {
          stack.length = i;
          break;
        }
      }
    } else {
      const node = {
        tag: tagName,
        attrs: parseAttributes(attrStr),
        text: "",
        children: []
      };
      stack[stack.length - 1].children.push(node);
      if (!isSelfClose) {
        stack.push(node);
      }
    }
  }

  return root;
}

function getObjId(node) {
  if (!node || !node.attrs) return "";
  return node.attrs.ObjectID || node.attrs.ObjectUID || "";
}

function getObjRef(node) {
  if (!node || !node.attrs) return "";
  return node.attrs.ObjectRef || node.attrs.ObjectURef || "";
}

function findChild(node, tagName) {
  if (!node || !node.children) return null;
  for (const ch of node.children) {
    if (ch.tag === tagName) return ch;
  }
  return null;
}

function findDescendant(node, tagName) {
  if (!node || !node.children) return null;
  for (const ch of node.children) {
    if (ch.tag === tagName) return ch;
    const found = findDescendant(ch, tagName);
    if (found) return found;
  }
  return null;
}

function findAllDescendants(node, tagName, out = []) {
  if (!node || !node.children) return out;
  for (const ch of node.children) {
    if (ch.tag === tagName) out.push(ch);
    findAllDescendants(ch, tagName, out);
  }
  return out;
}

function getText(node, tagName) {
  const el = findDescendant(node, tagName);
  return el ? el.text.trim() : "";
}

function getDirectChildText(node, tagName) {
  const el = findChild(node, tagName);
  return el ? el.text.trim() : "";
}

function parseValueToken(token, paramTag) {
  const raw = String(token || "").trim();
  if (!raw) return null;

  if (paramTag && /Arb/i.test(paramTag)) {
    return null;
  }

  // Point value: "0.5:0.5" (used by PointComponentParam)
  if (raw.includes(":")) {
    const parts = raw.split(":");
    if (parts.length >= 2) {
      const x = parseFloat(parts[0]);
      const y = parseFloat(parts[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        return { valueType: "point", value: { x, y } };
      }
    }
  }

  if (raw === "true" || raw === "false") {
    return { valueType: "boolean", value: raw === "true" };
  }

  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw)) {
    const n = Number(raw);
    if (Number.isFinite(n)) {
      return { valueType: "number", value: n };
    }
  }

  return { valueType: "string", value: raw };
}

function parseKeyframeEntry(entryStr, paramTag) {
  const trimmed = String(entryStr || "").trim();
  if (!trimmed) return null;
  const parts = trimmed.split(",");
  if (parts.length < 2) return null;

  const tick = Number(parts[0]);
  if (!Number.isFinite(tick)) return null;

  const val = parseValueToken(parts[1], paramTag);
  if (!val) return null;

  return { tick, ...val };
}

function parseComponentParam(paramNode, fallbackIndex) {
  if (!paramNode) return null;
  const tag = paramNode.tag || "";

  if (/Arb/i.test(tag)) return null;

  const displayName = getDirectChildText(paramNode, "Name") || getText(paramNode, "Name") || `Param ${fallbackIndex}`;
  const isTimeVaryingStr = getText(paramNode, "IsTimeVarying").toLowerCase();
  const isTimeVarying = isTimeVaryingStr === "true" || isTimeVaryingStr === "1";

  const keyframesText = getText(paramNode, "Keyframes");
  const startKeyframeText = getText(paramNode, "StartKeyframe");

  if (isTimeVarying && keyframesText) {
    const rawEntries = keyframesText
      .split(";")
      .map((s) => parseKeyframeEntry(s, tag))
      .filter(Boolean);

    if (rawEntries.length > 0) {
      return {
        index: fallbackIndex,
        displayName,
        timeVarying: true,
        rawKeyframes: rawEntries
      };
    }
  }

  if (startKeyframeText) {
    const startEntry = parseKeyframeEntry(startKeyframeText, tag);
    if (startEntry) {
      return {
        index: fallbackIndex,
        displayName,
        timeVarying: false,
        valueType: startEntry.valueType,
        value: startEntry.value
      };
    }
  }

  return null;
}

function slugId(str) {
  let hash = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Parse a Premiere Pro `.prfpset` XML string into QuickFX Preset objects.
 */
function parsePrfpsetXml(xmlText, { sourceName = "Premiere.prfpset", origin = "user" } = {}) {
  const root = parseXml(xmlText);
  const premiereData = findChild(root, "PremiereData") || root;

  // 1. Index every top-level object by ObjectID / ObjectUID
  const byId = new Map();
  for (const child of premiereData.children) {
    const id = getObjId(child);
    if (id) byId.set(id, child);
  }

  function resolveRef(node) {
    if (!node) return null;
    const ref = getObjRef(node);
    if (ref && byId.has(ref)) return byId.get(ref);
    return node;
  }

  // 2. Build parent BinTreeItem map (childObjectId -> parentBinObjectId)
  const parentBinByChildId = new Map();
  const binNameById = new Map();

  for (const node of premiereData.children) {
    if (node.tag !== "BinTreeItem") continue;
    const bid = getObjId(node);
    const treeBase = findChild(node, "TreeItemBase") || node;
    const bName = getDirectChildText(treeBase, "Name") || getText(treeBase, "Name");
    if (bid) binNameById.set(bid, bName);

    const items = findAllDescendants(node, "Item");
    for (const itemEl of items) {
      const ref = getObjRef(itemEl);
      if (ref && bid) {
        parentBinByChildId.set(ref, bid);
      }
    }
  }

  function getFolderPathForId(objId) {
    const parts = [];
    const visited = new Set();
    let cur = parentBinByChildId.get(objId);
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const name = binNameById.get(cur);
      if (name && name !== "Presets" && name !== "Root") {
        parts.unshift(name);
      }
      cur = parentBinByChildId.get(cur);
    }
    return parts.join(" / ");
  }

  // 3. Map FilterPresetItem ObjectID -> { name, folder, treeItemId } via TreeItem nodes!
  //    In Premiere Pro XML, <TreeItem ObjectID="7"><TreeItemBase><Data ObjectRef="8"/><Name>Preset Name</Name>
  const metaByFilterPresetItemId = new Map();
  for (const node of premiereData.children) {
    if (node.tag !== "TreeItem") continue;
    const treeItemId = getObjId(node);
    const treeBase = findChild(node, "TreeItemBase") || node;
    const name = getDirectChildText(treeBase, "Name") || getText(treeBase, "Name");
    const dataEl = findChild(treeBase, "Data") || findDescendant(treeBase, "Data");
    const dataRef = getObjRef(dataEl);
    if (dataRef) {
      metaByFilterPresetItemId.set(dataRef, {
        name,
        folder: getFolderPathForId(treeItemId),
        treeItemId
      });
    }
  }

  // 4. Extract all FilterPresetItem entries
  const presetItems = premiereData.children.filter((n) => n.tag === "FilterPresetItem");
  const presets = [];
  const seenIds = new Set();

  for (const itemNode of presetItems) {
    const objId = getObjId(itemNode);
    const treeMeta = metaByFilterPresetItemId.get(objId) || null;

    const directName = getText(itemNode, "Name");
    const name = (treeMeta && treeMeta.name) || directName || `Preset ${objId || presets.length + 1}`;
    const folder = (treeMeta && treeMeta.folder) || getFolderPathForId(objId) || "";

    // Gather all <FilterPreset> references across all Premiere schema versions:
    //  - Version 1: direct child `<FilterPreset ObjectRef="9"/>`
    //  - Version 2: inline `<FilterPresets><FilterPreset Index="0" ObjectRef="11"/>...</FilterPresets>`
    //  - Legacy: `<FilterPresets ObjectRef="6"/>` pointing to a top-level `<FilterPresets>`
    const filterPresetRefs = [];
    const pluralWrapper = findChild(itemNode, "FilterPresets") || findDescendant(itemNode, "FilterPresets");
    if (pluralWrapper) {
      const resolvedPlural = resolveRef(pluralWrapper);
      findAllDescendants(resolvedPlural, "FilterPreset", filterPresetRefs);
    }
    // Also grab direct <FilterPreset> children of FilterPresetItem (Version 1!)
    for (const ch of itemNode.children) {
      if (ch.tag === "FilterPreset") {
        filterPresetRefs.push(ch);
      }
    }

    if (filterPresetRefs.length === 0) continue;

    const videoComponents = [];
    const audioComponents = [];
    let description = "";
    let anchorInTick = Infinity;
    let earliestKeyTick = Infinity;
    const allParsedParams = [];

    for (const fpRef of filterPresetRefs) {
      const fpNode = resolveRef(fpRef);
      if (!fpNode) continue;

      if (!description) {
        const d = getDirectChildText(fpNode, "Description") || getText(fpNode, "Description");
        if (d) description = d;
      }

      const anchorInStr = getDirectChildText(fpNode, "AnchorInPoint");
      if (anchorInStr) {
        const ai = Number(anchorInStr);
        if (Number.isFinite(ai) && ai > BASELINE_TICK_THRESHOLD && ai < anchorInTick) {
          anchorInTick = ai;
        }
      }

      const fallbackMatchName = getDirectChildText(fpNode, "FilterMatchName");
      const compRef = findChild(fpNode, "Component") || findDescendant(fpNode, "Component");
      const compNode = resolveRef(compRef);
      if (!compNode) continue;

      const compTag = compNode.tag || "";
      const isAudio = /Audio/i.test(compTag);
      const matchName =
        getDirectChildText(compNode, "MatchName") ||
        getText(compNode, "MatchName") ||
        fallbackMatchName;
      const compInner = findChild(compNode, "Component") || compNode;
      const displayName =
        getDirectChildText(compInner, "DisplayName") ||
        getText(compInner, "DisplayName") ||
        matchName ||
        "Effect";

      const intrinsicStr = (
        getDirectChildText(compInner, "Intrinsic") ||
        getText(compInner, "Intrinsic")
      ).toLowerCase();
      const explicitIntrinsic = intrinsicStr === "true" || intrinsicStr === "1";

      // Resolve component params
      const paramsContainer = findChild(compInner, "Params") || findDescendant(compInner, "Params");
      const paramNodes = paramsContainer ? findAllDescendants(paramsContainer, "Param") : [];
      const params = [];

      for (let i = 0; i < paramNodes.length; i++) {
        const pRef = paramNodes[i];
        const idx = pRef.attrs && pRef.attrs.Index !== undefined ? Number(pRef.attrs.Index) : i;
        const resolvedParam = resolveRef(pRef);
        const parsed = parseComponentParam(resolvedParam, idx);
        if (parsed) {
          params.push(parsed);
          allParsedParams.push(parsed);
          if (parsed.rawKeyframes) {
            for (const kf of parsed.rawKeyframes) {
              if (kf.tick > BASELINE_TICK_THRESHOLD && kf.tick < earliestKeyTick) {
                earliestKeyTick = kf.tick;
              }
            }
          }
        }
      }

      if (isAudio) {
        audioComponents.push({
          matchName: matchName || displayName,
          displayName,
          isIntrinsic: explicitIntrinsic || INTRINSIC_AUDIO_NAMES.has(displayName),
          params
        });
      } else {
        if (!matchName) continue;
        videoComponents.push({
          matchName,
          displayName,
          isIntrinsic: explicitIntrinsic || INTRINSIC_VIDEO_MATCH_NAMES.has(matchName),
          params
        });
      }
    }

    if (videoComponents.length === 0 && audioComponents.length === 0) {
      continue;
    }

    // Normalize keyframe ticks -> relative seconds from preset AnchorInPoint (or earliest keyframe)
    let baseTick = 0;
    if (Number.isFinite(anchorInTick) && Number.isFinite(earliestKeyTick)) {
      baseTick = Math.min(anchorInTick, earliestKeyTick);
    } else if (Number.isFinite(earliestKeyTick)) {
      baseTick = earliestKeyTick;
    }

    for (const p of allParsedParams) {
      if (p.rawKeyframes) {
        p.keyframes = p.rawKeyframes.map((kf) => ({
          offsetSeconds:
            kf.tick <= BASELINE_TICK_THRESHOLD
              ? 0
              : Math.max(0, Number(((kf.tick - baseTick) / TICKS_PER_SECOND).toFixed(6))),
          valueType: kf.valueType,
          value: kf.value,
          interpolation: null
        }));
        delete p.rawKeyframes;
      }
    }

    const mediaType =
      videoComponents.length > 0 && audioComponents.length > 0
        ? "both"
        : videoComponents.length > 0
          ? "video"
          : "audio";

    // Deterministic ID preserving shortcut bindings across re-syncs; disambiguate duplicate names cleanly
    let baseId = `prfpset_${slugId(`${sourceName}::${folder}::${name}`)}`;
    let stableId = baseId;
    let dup = 2;
    while (seenIds.has(stableId)) {
      stableId = `${baseId}_${dup}`;
      dup += 1;
    }
    seenIds.add(stableId);

    presets.push({
      id: stableId,
      name,
      folder,
      source: "prfpset",
      origin, // "user" | "factory" | "imported"
      sourceName,
      description: description || (folder ? `${folder} • ${sourceName}` : `From ${sourceName}`),
      mediaType,
      videoComponents,
      audioComponents
    });
  }

  return presets;
}

module.exports = {
  parsePrfpsetXml,
  parseXml,
  parseValueToken,
  TICKS_PER_SECOND
};
