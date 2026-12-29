const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { fuzzyScore, searchItems, makeItemKey } = require("../plugin/src/fuzzy.js");
const { QuickFXStore, getAllSlotIds, formatSlotLabel } = require("../plugin/src/store.js");
const {
  parseKeyboardEvent,
  createHotkeyFromSpec,
  resolveWinKeyFromHotkey,
  CARBON_MODS,
  WIN_MODS
} = require("../plugin/src/hotkeys.js");
const { parsePrfpsetXml } = require("../plugin/src/prfpset.js");
const { BUILTIN_COMMANDS, getBuiltinCommandById } = require("../plugin/src/commands.js");
const {
  prettifyMatchName,
  serializeParamValue,
  deserializeParamValue,
  parseVideoDimensionsFromMetadata,
  dbToPremiereLevel,
  premiereLevelToDb
} = require("../plugin/src/ppro.js");

test("manifest.json is valid UXP Manifest v5 with network bridge permission and 24 slots", () => {
  const manifestPath = path.resolve(__dirname, "../plugin/manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.manifestVersion, 5);
  assert.equal(manifest.main, "index.html");
  assert.equal(manifest.host.app, "premierepro");
  assert.equal(manifest.requiredPermissions.localFileSystem, "fullAccess");
  assert.equal(manifest.requiredPermissions.network.domains, "all");

  const ids = new Set(manifest.entrypoints.map((e) => e.id));
  assert.ok(ids.has("quickfx-panel"));
  assert.ok(ids.has("open-palette"));
  assert.ok(ids.has("capture-preset"));

  for (const slotId of getAllSlotIds()) {
    assert.ok(ids.has(slotId), `Missing manifest command entrypoint for ${slotId}`);
  }
});

test("fuzzyScore ranks exact, prefix, acronym, and substring matches accurately", () => {
  assert.ok(fuzzyScore("gaussian blur", "Gaussian Blur") > fuzzyScore("gau", "Gaussian Blur"));
  assert.ok(fuzzyScore("gb", "Gaussian Blur") > 0);
  assert.ok(fuzzyScore("cd", "Cross Dissolve") > 0);
  assert.equal(fuzzyScore("zzz", "Gaussian Blur"), -1);

  const catalog = [
    { kind: "video-effect", matchName: "AE.ADBE Gaussian Blur 2", label: "Gaussian Blur" },
    { kind: "video-effect", matchName: "AE.ADBE Lumetri", label: "Lumetri Color" },
    { kind: "video-transition", matchName: "AE.ADBE Cross Dissolve New", label: "Cross Dissolve" },
    { kind: "preset", presetId: "p1", label: "Glow Blur Look" }
  ];

  const gbResults = searchItems(catalog, "gb");
  assert.equal(gbResults[0].item.label, "Gaussian Blur");

  const emptyWithRecent = searchItems(catalog, "", {
    recentKeys: [makeItemKey(catalog[1])],
    slotByKey: { [makeItemKey(catalog[2])]: "⌥D" }
  });
  assert.equal(emptyWithRecent[0].item.label, "Lumetri Color");
  assert.equal(emptyWithRecent[1].item.label, "Glow Blur Look");
});

test("parseKeyboardEvent handles layout-independent codes, Ukrainian fallback, and modifiers", () => {
  // Bare letter rejected to protect typing
  const bare = parseKeyboardEvent({ key: "g", code: "KeyG", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false });
  assert.ok(bare.error);

  // Option+G works cleanly
  const optG = parseKeyboardEvent({ key: "©", code: "KeyG", altKey: true, metaKey: false, ctrlKey: false, shiftKey: false });
  assert.equal(optG.label, "⌥G");
  assert.equal(optG.keyCode, 0x05);
  assert.equal(optG.modifiers, CARBON_MODS.opt);

  // Ukrainian fallback when ev.code is missing
  const ukOptG = parseKeyboardEvent({ key: "п", altKey: true, metaKey: false, ctrlKey: false, shiftKey: false });
  assert.equal(ukOptG.label, "⌥G");
  assert.equal(ukOptG.keyCode, 0x05);

  // Bare function key F13 allowed without modifiers
  const f13 = parseKeyboardEvent({ key: "F13", code: "F13", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false });
  assert.equal(f13.label, "F13");
  assert.equal(f13.modifiers, 0);
});

test("QuickFXStore manages direct shortcuts, slot hotkeys, conflict reassignment, and JSON export", async () => {
  const store = new QuickFXStore();
  await store.load();

  assert.equal(formatSlotLabel("slot-01"), "Slot 01");
  assert.equal(store.findFirstEmptySlot(), "slot-01");

  const hkG = parseKeyboardEvent({ code: "KeyG", altKey: true });
  const hkSpace = parseKeyboardEvent({ code: "Space", altKey: true });

  await store.setSystemHotkey("open-palette", hkSpace);

  const preset = await store.addOrUpdatePreset({
    name: "Film Glow",
    mediaType: "video",
    videoComponents: [{ matchName: "AE.ADBE Gaussian Blur 2", displayName: "Gaussian Blur", isIntrinsic: false, params: [] }],
    audioComponents: []
  });

  await store.bindSlot("slot-01", {
    kind: "preset",
    presetId: preset.id,
    label: preset.name,
    hotkey: hkG
  });

  assert.equal(store.findHotkeyConflict(hkG.signature)?.id, "slot-01");
  assert.equal(store.getAllActiveHotkeys().length, 2);

  // Assigning same hotkey to a direct shortcut clears it from slot-01 cleanly
  const ds = await store.upsertDirectShortcut({
    binding: { kind: "video-effect", matchName: "AE.ADBE Gaussian Blur 2", label: "Gaussian Blur" },
    hotkey: hkG
  });
  assert.equal(store.getSlot("slot-01").hotkey, null);
  assert.equal(store.findHotkeyConflict(hkG.signature)?.id, ds.id);

  // Updating preset name keeps bound slot label synced
  await store.addOrUpdatePreset({ ...preset, name: "Cinematic Glow" });
  assert.equal(store.getSlot("slot-01").label, "Cinematic Glow");

  // Export and re-import into fresh store
  const exported = store.exportJSON();
  const store2 = new QuickFXStore();
  await store2.importJSON(exported, { merge: false });
  assert.equal(store2.getPresets().length, 1);
  assert.equal(store2.getDirectShortcuts().length, 1);
  assert.equal(store2.getSystemHotkey("open-palette").label, "⌥Space");

  // Deleting preset clears any slot referencing it
  await store2.deletePreset(preset.id);
  assert.equal(store2.getSlot("slot-01"), null);
});

test("ppro helpers prettify match names and round-trip parameter values", () => {
  assert.equal(prettifyMatchName("AE.ADBE Cross Dissolve New"), "Cross Dissolve");
  assert.equal(prettifyMatchName("PR.ADBE Crop"), "Crop");

  const num = serializeParamValue({ value: 42.5 });
  assert.deepEqual(num, { valueType: "number", value: 42.5 });
  assert.equal(deserializeParamValue({}, num), 42.5);

  const pt = serializeParamValue({ value: { x: 960, y: 540 } });
  assert.deepEqual(pt, { valueType: "point", value: { x: 960, y: 540 } });

  class FakePointF {
    constructor() {
      this.x = 0;
      this.y = 0;
    }
  }
  const reconstructed = deserializeParamValue({ PointF: FakePointF }, pt);
  assert.ok(reconstructed instanceof FakePointF);
  assert.equal(reconstructed.x, 960);
  assert.equal(reconstructed.y, 540);
});

test("parsePrfpsetXml parses Premiere .prfpset folders, video/audio effects, params, and keyframes", async () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <BinTreeItem ObjectID="2">
    <TreeItemBase>
      <Name>Presets</Name>
      <Items>
        <Item Index="0" ObjectRef="3"/>
      </Items>
    </TreeItemBase>
  </BinTreeItem>
  <BinTreeItem ObjectID="3">
    <TreeItemBase>
      <Name>My Zooms</Name>
      <Items>
        <Item Index="0" ObjectRef="5"/>
      </Items>
    </TreeItemBase>
  </BinTreeItem>
  <FilterPresetItem ObjectID="5">
    <EffectItem>
      <TreeItemBase>
        <Name>Smooth Blur Punch</Name>
      </TreeItemBase>
    </EffectItem>
    <FilterPresets ObjectRef="6"/>
  </FilterPresetItem>
  <FilterPresets ObjectID="6">
    <FilterPreset Index="0" ObjectRef="7"/>
  </FilterPresets>
  <FilterPreset ObjectID="7">
    <Description>Punchy zoom blur</Description>
    <Component ObjectRef="8"/>
  </FilterPreset>
  <VideoFilterComponent ObjectID="8">
    <MatchName>AE.ADBE Gaussian Blur 2</MatchName>
    <Component>
      <DisplayName>Gaussian Blur</DisplayName>
      <Params>
        <Param Index="0" ObjectRef="9"/>
        <Param Index="1" ObjectRef="10"/>
      </Params>
    </Component>
  </VideoFilterComponent>
  <VideoComponentParam ObjectID="9">
    <Name>Blurriness</Name>
    <IsTimeVarying>true</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.,0,0,0,0,0,0</StartKeyframe>
    <Keyframes>254016000000,0.,0,0,0;508032000000,45.,0,0,0;</Keyframes>
  </VideoComponentParam>
  <PointComponentParam ObjectID="10">
    <Name>Center</Name>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.5:0.5,0,0,0,0,0,0</StartKeyframe>
  </PointComponentParam>
</PremiereData>`;

  const parsed = parsePrfpsetXml(sampleXml, { sourceName: "Effect Presets and Custom Items.prfpset" });
  assert.equal(parsed.length, 1);

  const p = parsed[0];
  assert.equal(p.name, "Smooth Blur Punch");
  assert.equal(p.folder, "My Zooms");
  assert.equal(p.source, "prfpset");
  assert.equal(p.videoComponents.length, 1);
  assert.equal(p.videoComponents[0].matchName, "AE.ADBE Gaussian Blur 2");

  const blurParam = p.videoComponents[0].params[0];
  assert.equal(blurParam.displayName, "Blurriness");
  assert.equal(blurParam.timeVarying, true);
  assert.equal(blurParam.keyframes.length, 2);
  assert.equal(blurParam.keyframes[0].offsetSeconds, 0);
  assert.equal(blurParam.keyframes[1].offsetSeconds, 1);
  assert.equal(blurParam.keyframes[1].value, 45);

  const centerParam = p.videoComponents[0].params[1];
  assert.equal(centerParam.valueType, "point");
  assert.deepEqual(centerParam.value, { x: 0.5, y: 0.5 });

  // Merging twice preserves deterministic ID & existing shortcut binding
  const store = new QuickFXStore();
  await store.load();
  await store.mergePrfpsetXml(sampleXml, { sourceName: "Effect Presets and Custom Items.prfpset" });
  const hk = parseKeyboardEvent({ code: "KeyZ", altKey: true });
  await store.upsertDirectShortcut({
    binding: { kind: "preset", presetId: p.id, label: p.name },
    hotkey: hk
  });

  await store.mergePrfpsetXml(sampleXml, { sourceName: "Effect Presets and Custom Items.prfpset" });
  assert.equal(store.getPresets().length, 1);
  assert.equal(store.getDirectShortcuts()[0].binding.presetId, p.id);
});

test("parsePrfpsetXml parses real Premiere Pro 2026 TreeItem + FilterPreset v1 and inline FilterPresets v2", () => {
  const realStyleXml = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <BinTreeItem ObjectID="3">
    <Items><Item Index="0" ObjectRef="5"/></Items>
    <TreeItemBase><Name>Presets</Name></TreeItemBase>
  </BinTreeItem>
  <BinTreeItem ObjectID="5">
    <Items>
      <Item Index="0" ObjectRef="7"/>
      <Item Index="1" ObjectRef="20"/>
    </Items>
    <TreeItemBase><Name>Custom Zooms</Name></TreeItemBase>
  </BinTreeItem>
  <TreeItem ObjectID="7">
    <TreeItemBase><Data ObjectRef="8"/><Name>Zoom In Fast</Name></TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="8" Version="1">
    <FilterPreset ObjectRef="9"/>
  </FilterPresetItem>
  <FilterPreset ObjectID="9">
    <Component ObjectRef="10"/>
    <FilterMatchName>AE.ADBE Transform</FilterMatchName>
    <AnchorInPoint>1000000000000</AnchorInPoint>
  </FilterPreset>
  <VideoFilterComponent ObjectID="10">
    <Component>
      <DisplayName>Transform</DisplayName>
      <Intrinsic>false</Intrinsic>
      <Params><Param Index="0" ObjectRef="11"/></Params>
    </Component>
    <MatchName>AE.ADBE Transform</MatchName>
  </VideoFilterComponent>
  <VideoComponentParam ObjectID="11">
    <Name>Scale</Name>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,135.0,0,0</StartKeyframe>
  </VideoComponentParam>

  <TreeItem ObjectID="20">
    <TreeItemBase><Data ObjectRef="21"/><Name>Warm Glow</Name></TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="21" Version="2">
    <FilterPresets Version="1">
      <FilterPreset Index="0" ObjectRef="22"/>
    </FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="22">
    <Component ObjectRef="23"/>
  </FilterPreset>
  <VideoFilterComponent ObjectID="23">
    <Component>
      <DisplayName>Gaussian Blur</DisplayName>
      <Intrinsic>false</Intrinsic>
      <Params/>
    </Component>
    <MatchName>AE.ADBE Gaussian Blur 2</MatchName>
  </VideoFilterComponent>
</PremiereData>`;

  const parsed = parsePrfpsetXml(realStyleXml, { sourceName: "Effect Presets and Custom Items.prfpset" });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "Zoom In Fast");
  assert.equal(parsed[0].folder, "Custom Zooms");
  assert.equal(parsed[0].videoComponents[0].params[0].value, 135);
  assert.equal(parsed[1].name, "Warm Glow");
  assert.equal(parsed[1].folder, "Custom Zooms");
  assert.notEqual(parsed[0].id, parsed[1].id);
});

test("QuickFXStore manages Action Chains, syncs labels to shortcuts, and ranks chains in fuzzy search", async () => {
  const store = new QuickFXStore();
  await store.load();

  const chain = await store.addOrUpdateChain({
    name: "Stabilize + Grade",
    steps: [
      { kind: "clear-video-effects", label: "Remove All Video Effects" },
      { kind: "video-effect", matchName: "AE.ADBE SubspaceStabilizer", label: "Warp Stabilizer" },
      { kind: "set-scale", label: "Set Clip Scale (%)", value: 105 }
    ]
  });

  const hk = parseKeyboardEvent({ code: "F6" });
  await store.upsertDirectShortcut({
    binding: { kind: "chain", chainId: chain.id, label: chain.name },
    hotkey: hk
  });

  assert.equal(store.getSlotLookupMap()[`chain:${chain.id}`], "F6");

  // Renaming chain updates direct shortcut label automatically
  await store.addOrUpdateChain({ ...chain, name: "Drone Polish Chain" });
  assert.equal(store.getDirectShortcuts()[0].binding.label, "Drone Polish Chain");

  // Fuzzy search ranks chain at top
  const results = searchItems(
    [
      { kind: "video-effect", matchName: "AE.ADBE Lumetri", label: "Drone Look" },
      { kind: "chain", chainId: chain.id, label: "Drone Polish Chain" }
    ],
    "drone"
  );
  assert.equal(results[0].item.kind, "chain");

  // Deleting chain cleans up bound direct shortcut
  await store.deleteChain(chain.id);
  assert.equal(store.getChains().length, 0);
  assert.equal(store.getDirectShortcuts().length, 0);
});

test("v2.0 BUILTIN_COMMANDS catalog, dimension parsing, and Premiere dB level math", () => {
  assert.ok(BUILTIN_COMMANDS.length >= 35);
  assert.equal(getBuiltinCommandById("fill-frame")?.label, "Fill Frame");
  assert.equal(getBuiltinCommandById("duplicate-sequence")?.category, "Sequence");
  assert.equal(getBuiltinCommandById("merlin-razor-cut")?.category, "Merlin");

  // Video dimensions parsing from Premiere metadata formats
  assert.deepEqual(
    parseVideoDimensionsFromMetadata("<VideoInfo>3840 x 2160 (1.0)</VideoInfo>"),
    { width: 3840, height: 2160 }
  );
  assert.deepEqual(
    parseVideoDimensionsFromMetadata('<stDim:w>1920</stDim:w><stDim:h>1080</stDim:h>'),
    { width: 1920, height: 1080 }
  );
  assert.deepEqual(
    parseVideoDimensionsFromMetadata('{"Column.Intrinsic.VideoInfo":"1080 x 1920"}'),
    { width: 1080, height: 1920 }
  );

  // Premiere Volume Level dB <-> internal value math (0 dB ≈ 0.177828, +15 dB = 1.0, -96 dB = 0)
  const zeroDb = dbToPremiereLevel(0);
  assert.ok(Math.abs(zeroDb - 0.17782794) < 0.0001);
  assert.ok(Math.abs(premiereLevelToDb(zeroDb) - 0) < 0.01);
  assert.ok(Math.abs(dbToPremiereLevel(15) - 1.0) < 0.0001);
  assert.equal(dbToPremiereLevel(-96), 0);
  assert.ok(Math.abs(premiereLevelToDb(dbToPremiereLevel(-6)) - -6) < 0.01);
});

test("QuickFXStore manages Shortcut Profiles (Workspaces) cleanly", async () => {
  const store = new QuickFXStore();
  await store.load();

  assert.equal(store.getProfiles().length, 1);
  const hk5 = parseKeyboardEvent({ code: "F5" });
  const hk6 = parseKeyboardEvent({ code: "F6" });

  await store.upsertDirectShortcut({
    binding: { kind: "command", commandId: "fill-frame", label: "Fill Frame" },
    hotkey: hk5
  });
  assert.equal(store.getAllActiveHotkeys().length, 1);

  // Create a second profile for Color Grading
  const colorProf = await store.createProfile("Color Grading");
  assert.equal(store.getActiveProfile().id, colorProf.id);
  assert.equal(store.getDirectShortcuts().length, 0);

  await store.upsertDirectShortcut({
    binding: { kind: "command", commandId: "reset-motion", label: "Reset Motion" },
    hotkey: hk6
  });
  assert.equal(store.getDirectShortcuts().length, 1);
  assert.equal(store.getAllActiveHotkeys()[0].label, "F6 → Reset Motion");

  // Switch back to Default profile — F5 Fill Frame is intact
  await store.setActiveProfile("default");
  assert.equal(store.getDirectShortcuts().length, 1);
  assert.equal(store.getDirectShortcuts()[0].binding.commandId, "fill-frame");
  assert.equal(store.getAllActiveHotkeys()[0].label, "F5 → Fill Frame");

  // Rename and export/import roundtrip
  await store.renameProfile(colorProf.id, "Wedding Grade");
  const json = store.exportJSON();
  const restored = new QuickFXStore();
  await restored.importJSON(json, { merge: false });
  assert.equal(restored.getProfiles().length, 2);
  assert.equal(restored.getProfiles()[1].name, "Wedding Grade");

  // Delete second profile works; deleting last throws
  await restored.deleteProfile(colorProf.id);
  assert.equal(restored.getProfiles().length, 1);
  await assert.rejects(() => restored.deleteProfile("default"));
});

test("Windows cross-platform VK mapping, modifier formatting, and legacy fallback", () => {
  const winCtrlAltG = createHotkeyFromSpec({ code: "KeyG", ctrl: true, opt: true, win: true });
  assert.equal(winCtrlAltG.label, "Ctrl+Alt+G");
  assert.equal(winCtrlAltG.winVk, 0x47);
  assert.equal(winCtrlAltG.winModifiers, WIN_MODS.ctrl | WIN_MODS.alt);
  assert.equal(winCtrlAltG.keyCode, 0x05);

  const winF5 = createHotkeyFromSpec({ code: "F5", win: true });
  assert.equal(winF5.label, "F5");
  assert.equal(winF5.winVk, 0x74);
  assert.equal(winF5.winModifiers, 0);

  // Legacy macOS hotkey without winVk resolves cleanly to Windows VK + modifiers
  const legacy = resolveWinKeyFromHotkey({ keyCode: 0x60, modifiers: 0 });
  assert.equal(legacy.winVk, 0x74);
  assert.equal(legacy.winModifiers, 0);

  const legacyOptK = resolveWinKeyFromHotkey({ code: "KeyK", keyCode: 0x28, modifiers: CARBON_MODS.opt });
  assert.equal(legacyOptK.winVk, 0x4b);
  assert.equal(legacyOptK.winModifiers, WIN_MODS.alt);

  // Windows helper & 1-click installer exist
  assert.ok(fs.existsSync(path.resolve(__dirname, "../helper/QuickFXHelper.cs")));
  assert.ok(fs.existsSync(path.resolve(__dirname, "../windows/Install-QuickFX-Windows.bat")));
});
