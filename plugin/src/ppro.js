/**
 * Premiere Pro UXP 25.6+ Engine for QuickFX.
 * Handles:
 *  - Discovering all installed video effects, audio effects, and video transitions
 *  - Inspecting selected timeline clips
 *  - Applying effects & transitions in undoable project transactions
 *  - Capturing clip effect chains (parameters + keyframes) into portable JSON presets
 *  - Replaying captured presets onto any selected clip(s)
 */

const { getBuiltinCommandById } = require("./commands.js");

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

function getPpro() {
  try {
    return require("premierepro");
  } catch (err) {
    return null;
  }
}

/**
 * Converts a Premiere internal matchName (e.g. "AE.ADBE Cross Dissolve New")
 * into a clean human-friendly display name when DisplayNames aren't returned.
 */
function prettifyMatchName(matchName) {
  if (!matchName) return "Unknown";
  return String(matchName)
    .replace(/^(AE|PR|BE)\.ADBE\s+/i, "")
    .replace(/^(AE|PR|BE)\./i, "")
    .replace(/\s+New$/i, "")
    .trim();
}

function makeTickTimeFromSeconds(ppro, seconds) {
  const sec = Number(seconds) || 0;
  if (ppro.TickTime) {
    if (typeof ppro.TickTime.createWithSeconds === "function") {
      return ppro.TickTime.createWithSeconds(sec);
    }
    if (typeof ppro.TickTime.fromSeconds === "function") {
      return ppro.TickTime.fromSeconds(sec);
    }
  }
  throw new Error("TickTime API is unavailable in this Premiere Pro version.");
}

function tickTimeToSeconds(tickTime) {
  if (!tickTime) return 0;
  if (typeof tickTime.seconds === "number") return tickTime.seconds;
  if (typeof tickTime.ticksNumber === "number") return tickTime.ticksNumber / 254016000000;
  if (typeof tickTime.ticks === "string") return Number(tickTime.ticks) / 254016000000;
  if (typeof tickTime === "number") return tickTime;
  return 0;
}

function isVideoTrackItem(ppro, item) {
  if (!item) return false;
  if (ppro.VideoClipTrackItem && item instanceof ppro.VideoClipTrackItem) return true;
  if (typeof item.createAddVideoTransitionAction === "function") return true;
  return false;
}

function isAudioTrackItem(ppro, item) {
  if (!item) return false;
  if (ppro.AudioClipTrackItem && item instanceof ppro.AudioClipTrackItem) return true;
  if (typeof item.createAddAudioTransitionAction === "function") return true;
  return false;
}

/**
 * Serialize a Premiere UXP parameter value (primitive, Keyframe wrapper, PointF, Color)
 * into a plain JSON-safe object.
 */
function serializeParamValue(raw) {
  if (raw === null || raw === undefined) return null;

  // Unwrap Keyframe / { value: ... } wrapper if present
  let val = raw;
  if (typeof val === "object" && "value" in val && val.value !== undefined) {
    val = val.value;
  }

  if (typeof val === "number") {
    if (!Number.isFinite(val)) return null;
    return { valueType: "number", value: val };
  }
  if (typeof val === "boolean") {
    return { valueType: "boolean", value: val };
  }
  if (typeof val === "string") {
    return { valueType: "string", value: val };
  }
  if (Array.isArray(val) && val.length === 2 && typeof val[0] === "number" && typeof val[1] === "number") {
    return { valueType: "point", value: { x: val[0], y: val[1] } };
  }
  if (typeof val === "object") {
    if (typeof val.x === "number" && typeof val.y === "number") {
      return { valueType: "point", value: { x: val.x, y: val.y } };
    }
    if (
      typeof val.red === "number" &&
      typeof val.green === "number" &&
      typeof val.blue === "number"
    ) {
      return {
        valueType: "color",
        value: {
          red: val.red,
          green: val.green,
          blue: val.blue,
          alpha: typeof val.alpha === "number" ? val.alpha : 255
        }
      };
    }
  }
  return null;
}

/**
 * Reconstruct a native Premiere UXP value from serialized JSON.
 */
function deserializeParamValue(ppro, serialized) {
  if (!serialized) return null;
  const { valueType, value } = serialized;

  if (valueType === "number" || valueType === "boolean" || valueType === "string") {
    return value;
  }
  if (valueType === "point" && value && typeof value.x === "number" && typeof value.y === "number") {
    if (ppro.PointF) {
      const pt = new ppro.PointF();
      pt.x = value.x;
      pt.y = value.y;
      return pt;
    }
    return [value.x, value.y];
  }
  if (valueType === "color" && value && ppro.Color) {
    try {
      const c = new ppro.Color();
      if ("red" in c) c.red = value.red;
      if ("green" in c) c.green = value.green;
      if ("blue" in c) c.blue = value.blue;
      if ("alpha" in c) c.alpha = value.alpha;
      return c;
    } catch (_) {
      return null;
    }
  }
  return null;
}

/**
 * Extract pixel dimensions { width, height } from Premiere Pro ProjectColumns / XMP metadata.
 */
function parseVideoDimensionsFromMetadata(metaText) {
  if (!metaText) return null;
  const s = String(metaText);

  // Match "3840 x 2160" or "1920x1080" inside Column.Intrinsic.VideoInfo
  const videoInfoMatch = /VideoInfo["'\s:=<>]+[^0-9]*(\d{2,5})\s*[x×]\s*(\d{2,5})/i.exec(s);
  if (videoInfoMatch) {
    const w = Number(videoInfoMatch[1]);
    const h = Number(videoInfoMatch[2]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  // Match XMP stDim:w / stDim:h
  const wAttr = /stDim:w\s*=\s*"(\d+(?:\.\d+)?)"/i.exec(s) || /<stDim:w>(\d+(?:\.\d+)?)<\/stDim:w>/i.exec(s);
  const hAttr = /stDim:h\s*=\s*"(\d+(?:\.\d+)?)"/i.exec(s) || /<stDim:h>(\d+(?:\.\d+)?)<\/stDim:h>/i.exec(s);
  if (wAttr && hAttr) {
    const w = Number(wAttr[1]);
    const h = Number(hAttr[1]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  // Match TIFF ImageWidth / ImageLength
  const tw = /ImageWidth["'>\s:=]+(\d{2,5})/i.exec(s);
  const th = /ImageLength["'>\s:=]+(\d{2,5})/i.exec(s);
  if (tw && th) {
    const w = Number(tw[1]);
    const h = Number(th[1]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  // Generic "WIDTH x HEIGHT" fallback
  const generic = /\b(\d{3,5})\s*[x×]\s*(\d{3,5})\b/.exec(s);
  if (generic) {
    const w = Number(generic[1]);
    const h = Number(generic[2]);
    if (w >= 100 && h >= 100) return { width: w, height: h };
  }

  return null;
}

function dbToPremiereLevel(db) {
  const n = Number(db);
  if (!Number.isFinite(n) || n <= -90) return 0;
  return Math.pow(10, (n - 15) / 20);
}

function premiereLevelToDb(level) {
  const n = Number(level);
  if (!Number.isFinite(n) || n <= 0.000001) return -96;
  return 20 * Math.log10(n) + 15;
}

class PremiereEngine {
  constructor() {
    this.catalogCache = null;
    this.effectClipboard = null;
  }

  isAvailable() {
    return Boolean(getPpro());
  }

  /**
   * Discover all Video Effects, Audio Effects, and Video Transitions installed in Premiere Pro.
   */
  async discoverCatalog({ forceRefresh = false } = {}) {
    if (this.catalogCache && !forceRefresh) {
      return this.catalogCache;
    }

    const ppro = getPpro();
    if (!ppro) {
      return {
        videoEffects: [],
        audioEffects: [],
        videoTransitions: [],
        all: []
      };
    }

    const videoEffects = [];
    const audioEffects = [];
    const videoTransitions = [];

    // 1. Video Effects
    try {
      if (ppro.VideoFilterFactory) {
        const matchNames = (await ppro.VideoFilterFactory.getMatchNames()) || [];
        let displayNames = [];
        if (typeof ppro.VideoFilterFactory.getDisplayNames === "function") {
          try {
            displayNames = (await ppro.VideoFilterFactory.getDisplayNames()) || [];
          } catch (_) {
            displayNames = [];
          }
        }

        const seen = new Set();
        for (let i = 0; i < matchNames.length; i++) {
          const matchName = matchNames[i];
          if (!matchName || seen.has(matchName)) continue;
          seen.add(matchName);
          const displayName =
            displayNames.length === matchNames.length && displayNames[i]
              ? displayNames[i]
              : prettifyMatchName(matchName);

          videoEffects.push({
            kind: "video-effect",
            matchName,
            displayName,
            label: displayName,
            searchTags: `video effect fx ${matchName}`
          });
        }
      }
    } catch (err) {
      console.error("[QuickFX] Failed discovering video effects:", err);
    }

    // 2. Audio Effects
    try {
      if (ppro.AudioFilterFactory && typeof ppro.AudioFilterFactory.getDisplayNames === "function") {
        const names = (await ppro.AudioFilterFactory.getDisplayNames()) || [];
        const seen = new Set();
        for (const name of names) {
          if (!name || seen.has(name)) continue;
          seen.add(name);
          audioEffects.push({
            kind: "audio-effect",
            matchName: name,
            displayName: name,
            label: name,
            searchTags: `audio effect fx sound ${name}`
          });
        }
      }
    } catch (err) {
      console.error("[QuickFX] Failed discovering audio effects:", err);
    }

    // 3. Video Transitions
    try {
      if (
        ppro.TransitionFactory &&
        typeof ppro.TransitionFactory.getVideoTransitionMatchNames === "function"
      ) {
        const matchNames = (await ppro.TransitionFactory.getVideoTransitionMatchNames()) || [];
        const seen = new Set();
        for (const matchName of matchNames) {
          if (!matchName || seen.has(matchName)) continue;
          seen.add(matchName);
          const displayName = prettifyMatchName(matchName);
          videoTransitions.push({
            kind: "video-transition",
            matchName,
            displayName,
            label: displayName,
            searchTags: `transition video dissolve wipe ${matchName}`
          });
        }
      }
    } catch (err) {
      console.error("[QuickFX] Failed discovering video transitions:", err);
    }

    videoEffects.sort((a, b) => a.label.localeCompare(b.label));
    audioEffects.sort((a, b) => a.label.localeCompare(b.label));
    videoTransitions.sort((a, b) => a.label.localeCompare(b.label));

    this.catalogCache = {
      videoEffects,
      audioEffects,
      videoTransitions,
      all: [...videoEffects, ...audioEffects, ...videoTransitions]
    };

    return this.catalogCache;
  }

  /**
   * Returns active project, active sequence, and currently selected video/audio clips.
   */
  async getActiveSelection() {
    const ppro = getPpro();
    if (!ppro) {
      throw new Error("Premiere Pro API is unavailable.");
    }

    const project = await ppro.Project.getActiveProject();
    if (!project) {
      throw new Error("No active Premiere Pro project.");
    }

    const sequence = await project.getActiveSequence();
    if (!sequence) {
      throw new Error("No active sequence open in the timeline.");
    }

    const selection = await sequence.getSelection();
    const resolvedItems = selection ? await Promise.resolve(selection.getTrackItems()) : [];
    const rawItems = Array.isArray(resolvedItems)
      ? resolvedItems
      : resolvedItems && typeof resolvedItems[Symbol.iterator] === "function"
        ? Array.from(resolvedItems)
        : [];

    const videoItems = [];
    const audioItems = [];

    for (const item of rawItems) {
      if (isVideoTrackItem(ppro, item)) {
        videoItems.push(item);
      } else if (isAudioTrackItem(ppro, item)) {
        audioItems.push(item);
      } else {
        // Fallback: inspect mediaType Guid string if available
        try {
          if (typeof item.getMediaType === "function") {
            const mt = await item.getMediaType();
            const mtStr = String(mt && mt.toString ? mt.toString() : mt).toLowerCase();
            if (mtStr.includes("audio")) {
              audioItems.push(item);
            } else {
              videoItems.push(item);
            }
          }
        } catch (_) {
          // Ignore non-clip track items
        }
      }
    }

    return {
      ppro,
      project,
      sequence,
      videoItems,
      audioItems,
      totalSelected: videoItems.length + audioItems.length
    };
  }

  /**
   * Apply a single Video Effect to all selected video clips in one Undo transaction.
   */
  async applyVideoEffect(matchName, displayName) {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline first.");
    }

    // Async phase: prepare chains & instantiate one filter component per clip
    const targets = [];
    for (const clip of videoItems) {
      const chain = await clip.getComponentChain();
      const comp = await ppro.VideoFilterFactory.createComponent(matchName);
      if (!comp) {
        throw new Error(`Could not create video effect "${displayName || matchName}".`);
      }
      targets.push({ chain, comp });
    }

    // Sync transaction phase
    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { chain, comp } of targets) {
          compound.addAction(chain.createAppendComponentAction(comp));
        }
      }, `QuickFX: Apply ${displayName || prettifyMatchName(matchName)}`);
    });

    return {
      appliedCount: targets.length,
      message: `Applied "${displayName || prettifyMatchName(matchName)}" to ${targets.length} video clip${targets.length === 1 ? "" : "s"}.`
    };
  }

  /**
   * Apply a single Audio Effect to all selected audio clips.
   */
  async applyAudioEffect(displayName) {
    const { ppro, project, audioItems } = await this.getActiveSelection();
    if (audioItems.length === 0) {
      throw new Error("Select at least one audio clip on the timeline first.");
    }

    const pendingAppends = [];
    let appliedCount = 0;

    for (const clip of audioItems) {
      const chainBefore = await clip.getComponentChain();
      const countBefore = chainBefore ? chainBefore.getComponentCount() : 0;

      const comp = await ppro.AudioFilterFactory.createComponentByDisplayName(displayName, clip);
      if (!comp) {
        throw new Error(`Could not create audio effect "${displayName}".`);
      }

      const chainAfter = await clip.getComponentChain();
      const countAfter = chainAfter ? chainAfter.getComponentCount() : countBefore;

      if (countAfter > countBefore) {
        appliedCount += 1;
      } else if (chainAfter && typeof chainAfter.createAppendComponentAction === "function") {
        pendingAppends.push({ chain: chainAfter, comp });
      }
    }

    if (pendingAppends.length > 0) {
      project.lockedAccess(() => {
        project.executeTransaction((compound) => {
          for (const { chain, comp } of pendingAppends) {
            compound.addAction(chain.createAppendComponentAction(comp));
          }
        }, `QuickFX: Apply ${displayName}`);
      });
      appliedCount += pendingAppends.length;
    }

    return {
      appliedCount,
      message: `Applied "${displayName}" to ${appliedCount} audio clip${appliedCount === 1 ? "" : "s"}.`
    };
  }

  /**
   * Apply a Video Transition to selected video clips (start, end, or both).
   */
  async applyVideoTransition(matchName, displayName, options = {}) {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline first.");
    }

    const placement = options.placement || "both"; // "start" | "end" | "both"
    const durationSeconds = Number(options.durationSeconds) > 0 ? Number(options.durationSeconds) : 0.5;
    const alignment = typeof options.alignment === "number" ? options.alignment : 0.5;
    const forceSingleSided = Boolean(options.forceSingleSided);

    const sides = placement === "both" ? [true, false] : [placement === "start"];
    const tickDuration = makeTickTimeFromSeconds(ppro, durationSeconds);

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const clip of videoItems) {
          for (const applyToStart of sides) {
            const transition = ppro.TransitionFactory.createVideoTransition(matchName);
            const addOpts = new ppro.AddTransitionOptions();
            if (typeof addOpts.setApplyToStart === "function") addOpts.setApplyToStart(applyToStart);
            if (typeof addOpts.setDuration === "function") addOpts.setDuration(tickDuration);
            if (typeof addOpts.setTransitionAlignment === "function") addOpts.setTransitionAlignment(alignment);
            if (typeof addOpts.setForceSingleSided === "function") addOpts.setForceSingleSided(forceSingleSided);

            const action = clip.createAddVideoTransitionAction(transition, addOpts);
            if (action) compound.addAction(action);
          }
        }
      }, `QuickFX: Transition ${displayName || prettifyMatchName(matchName)}`);
    });

    const sideText = placement === "both" ? "start & end" : placement;
    return {
      appliedCount: videoItems.length,
      message: `Applied "${displayName || prettifyMatchName(matchName)}" (${sideText}, ${durationSeconds}s) to ${videoItems.length} clip${videoItems.length === 1 ? "" : "s"}.`
    };
  }

  /**
   * Inspect all components on the first selected video and/or audio clip
   * so the user can choose which effects to capture into a QuickFX Preset.
   */
  async inspectSelectedClip() {
    const { videoItems, audioItems } = await this.getActiveSelection();
    if (videoItems.length === 0 && audioItems.length === 0) {
      throw new Error("Select a clip on the timeline to inspect its effects.");
    }

    const result = {
      clipName: "Selected Clip",
      videoComponents: [],
      audioComponents: []
    };

    if (videoItems.length > 0) {
      const clip = videoItems[0];
      try {
        if (typeof clip.getName === "function") {
          result.clipName = await clip.getName();
        }
      } catch (_) {
        // Ignore
      }

      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const matchName = await Promise.resolve(comp.getMatchName());
        const displayName = await Promise.resolve(comp.getDisplayName());
        const isIntrinsic = INTRINSIC_VIDEO_MATCH_NAMES.has(matchName);
        result.videoComponents.push({
          index: i,
          matchName,
          displayName: displayName || prettifyMatchName(matchName),
          isIntrinsic,
          paramCount: comp.getParamCount(),
          selectedByDefault: !isIntrinsic
        });
      }
    }

    if (audioItems.length > 0) {
      const clip = audioItems[0];
      if (videoItems.length === 0) {
        try {
          if (typeof clip.getName === "function") {
            result.clipName = await clip.getName();
          }
        } catch (_) {
          // Ignore
        }
      }

      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const matchName = await Promise.resolve(comp.getMatchName());
        const displayName = await Promise.resolve(comp.getDisplayName());
        const isIntrinsic = INTRINSIC_AUDIO_NAMES.has(displayName);
        result.audioComponents.push({
          index: i,
          matchName,
          displayName: displayName || prettifyMatchName(matchName),
          isIntrinsic,
          paramCount: comp.getParamCount(),
          selectedByDefault: !isIntrinsic
        });
      }
    }

    return result;
  }

  /**
   * Capture parameters (static values & relative-timed keyframes) for a single component.
   */
  async _captureComponentParams(comp, clipBaseSeconds) {
    const params = [];
    const paramCount = comp.getParamCount();

    for (let p = 0; p < paramCount; p++) {
      try {
        const param = comp.getParam(p);
        if (!param) continue;

        const displayName = param.displayName || `Param ${p}`;
        let isTimeVarying = false;
        try {
          if (typeof param.isTimeVarying === "function") {
            isTimeVarying = Boolean(await Promise.resolve(param.isTimeVarying()));
          }
        } catch (_) {
          isTimeVarying = false;
        }

        if (isTimeVarying && typeof param.getKeyframeListAsTickTimes === "function") {
          const tickTimes = (await Promise.resolve(param.getKeyframeListAsTickTimes())) || [];
          const keyframes = [];

          for (const tt of tickTimes) {
            try {
              let rawVal = null;
              let interpolation = null;

              if (typeof param.getKeyframePtr === "function") {
                const kfPtr = await Promise.resolve(param.getKeyframePtr(tt));
                if (kfPtr) {
                  rawVal = kfPtr.value;
                  if (typeof kfPtr.getTemporalInterpolationMode === "function") {
                    try {
                      interpolation = await Promise.resolve(kfPtr.getTemporalInterpolationMode());
                    } catch (_) {
                      interpolation = null;
                    }
                  }
                }
              }

              if (rawVal === null && typeof param.getValueAtTime === "function") {
                rawVal = await param.getValueAtTime(tt);
              }

              const serialized = serializeParamValue(rawVal);
              if (!serialized) continue;

              const absSeconds = tickTimeToSeconds(tt);
              keyframes.push({
                offsetSeconds: Number((absSeconds - clipBaseSeconds).toFixed(6)),
                ...serialized,
                interpolation
              });
            } catch (_) {
              // Skip unreadable keyframe
            }
          }

          if (keyframes.length > 0) {
            params.push({
              index: p,
              displayName,
              timeVarying: true,
              keyframes
            });
            continue;
          }
        }

        // Static parameter value
        if (typeof param.getStartValue === "function") {
          const rawStart = await param.getStartValue();
          const serialized = serializeParamValue(rawStart);
          if (serialized) {
            params.push({
              index: p,
              displayName,
              timeVarying: false,
              ...serialized
            });
          }
        }
      } catch (_) {
        // Non-serializable / UI-only / divider param: skip safely
      }
    }

    return params;
  }

  async _getClipBaseSeconds(clip) {
    try {
      if (typeof clip.getInPoint === "function") {
        const inPt = await clip.getInPoint();
        return tickTimeToSeconds(inPt);
      }
      if (typeof clip.getStartTime === "function") {
        const st = await clip.getStartTime();
        return tickTimeToSeconds(st);
      }
    } catch (_) {
      // Fallback
    }
    return 0;
  }

  /**
   * Capture a complete reusable Preset from the currently selected clip.
   */
  async capturePresetFromSelection({
    name,
    videoIndices = null, // array of component indices, or null for all non-intrinsic
    audioIndices = null
  }) {
    const { videoItems, audioItems } = await this.getActiveSelection();
    if (videoItems.length === 0 && audioItems.length === 0) {
      throw new Error("Select a clip on the timeline first.");
    }

    const capturedVideo = [];
    const capturedAudio = [];
    let sourceClipName = "Clip";

    if (videoItems.length > 0) {
      const clip = videoItems[0];
      try {
        if (typeof clip.getName === "function") sourceClipName = await clip.getName();
      } catch (_) {}

      const baseSec = await this._getClipBaseSeconds(clip);
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;

      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const matchName = await Promise.resolve(comp.getMatchName());
        const displayName = (await Promise.resolve(comp.getDisplayName())) || prettifyMatchName(matchName);
        const isIntrinsic = INTRINSIC_VIDEO_MATCH_NAMES.has(matchName);

        const shouldInclude = Array.isArray(videoIndices)
          ? videoIndices.includes(i)
          : !isIntrinsic;

        if (!shouldInclude) continue;

        const params = await this._captureComponentParams(comp, baseSec);
        capturedVideo.push({
          matchName,
          displayName,
          isIntrinsic,
          params
        });
      }
    }

    if (audioItems.length > 0) {
      const clip = audioItems[0];
      if (videoItems.length === 0) {
        try {
          if (typeof clip.getName === "function") sourceClipName = await clip.getName();
        } catch (_) {}
      }

      const baseSec = await this._getClipBaseSeconds(clip);
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;

      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const matchName = await Promise.resolve(comp.getMatchName());
        const displayName = (await Promise.resolve(comp.getDisplayName())) || prettifyMatchName(matchName);
        const isIntrinsic = INTRINSIC_AUDIO_NAMES.has(displayName);

        const shouldInclude = Array.isArray(audioIndices)
          ? audioIndices.includes(i)
          : !isIntrinsic;

        if (!shouldInclude) continue;

        const params = await this._captureComponentParams(comp, baseSec);
        capturedAudio.push({
          matchName,
          displayName,
          isIntrinsic,
          params
        });
      }
    }

    if (capturedVideo.length === 0 && capturedAudio.length === 0) {
      throw new Error(
        "No effects were selected to capture. Add at least one effect to the clip or check intrinsic effects like Motion/Opacity."
      );
    }

    const mediaType =
      capturedVideo.length > 0 && capturedAudio.length > 0
        ? "both"
        : capturedVideo.length > 0
          ? "video"
          : "audio";

    return {
      name: String(name || "").trim() || `${sourceClipName} Preset`,
      description: `Captured from ${sourceClipName} (${capturedVideo.length} video, ${capturedAudio.length} audio)`,
      mediaType,
      videoComponents: capturedVideo,
      audioComponents: capturedAudio
    };
  }

  /**
   * Build synchronous CompoundAction parameter-mutation calls for a live Component.
   * Matches parameters by normalized displayName first (crucial for .prfpset compatibility),
   * falling back to parameter index.
   */
  _enqueueParamActions(ppro, compound, liveComp, savedParams, clipBaseSeconds) {
    if (!liveComp || !Array.isArray(savedParams) || savedParams.length === 0) return;
    const liveCount = liveComp.getParamCount();

    const byName = new Map();
    for (let i = 0; i < liveCount; i++) {
      try {
        const lp = liveComp.getParam(i);
        if (lp && lp.displayName) {
          const norm = String(lp.displayName).toLowerCase().trim();
          if (!byName.has(norm)) byName.set(norm, lp);
        }
      } catch (_) {}
    }

    for (const saved of savedParams) {
      try {
        let param = null;
        if (saved.displayName) {
          const norm = String(saved.displayName).toLowerCase().trim();
          if (byName.has(norm)) param = byName.get(norm);
        }
        if (!param && typeof saved.index === "number" && saved.index >= 0 && saved.index < liveCount) {
          param = liveComp.getParam(saved.index);
        }
        if (!param) continue;

        if (saved.timeVarying && Array.isArray(saved.keyframes) && saved.keyframes.length > 0) {
          if (typeof param.createSetTimeVaryingAction === "function") {
            const tvAction = param.createSetTimeVaryingAction(true);
            if (tvAction) compound.addAction(tvAction);
          }

          for (const kfData of saved.keyframes) {
            try {
              const nativeVal = deserializeParamValue(ppro, kfData);
              if (nativeVal === null) continue;
              const kf = param.createKeyframe(nativeVal);
              if (!kf) continue;

              const targetSeconds = Math.max(0, clipBaseSeconds + (Number(kfData.offsetSeconds) || 0));
              kf.position = makeTickTimeFromSeconds(ppro, targetSeconds);

              if (
                kfData.interpolation !== null &&
                kfData.interpolation !== undefined &&
                typeof kf.setTemporalInterpolationMode === "function"
              ) {
                try {
                  kf.setTemporalInterpolationMode(kfData.interpolation);
                } catch (_) {}
              }

              const addKfAction = param.createAddKeyframeAction(kf);
              if (addKfAction) compound.addAction(addKfAction);
            } catch (_) {
              // Skip unsupported keyframe
            }
          }
        } else {
          const nativeVal = deserializeParamValue(ppro, saved);
          if (nativeVal === null) continue;
          const kf = param.createKeyframe(nativeVal);
          if (!kf) continue;
          const setAction = param.createSetValueAction(kf, true);
          if (setAction) compound.addAction(setAction);
        }
      } catch (_) {
        // Read-only or mismatched parameter: continue applying remaining params
      }
    }
  }

  /**
   * Apply a captured QuickFX Preset (video + audio effect chains with parameters & keyframes)
   * onto all currently selected timeline clips.
   */
  async applyPreset(preset) {
    if (!preset) {
      throw new Error("Preset not found.");
    }

    const { ppro, project, videoItems, audioItems } = await this.getActiveSelection();
    const hasVideo = Array.isArray(preset.videoComponents) && preset.videoComponents.length > 0;
    const hasAudio = Array.isArray(preset.audioComponents) && preset.audioComponents.length > 0;

    if (hasVideo && videoItems.length === 0 && (!hasAudio || audioItems.length === 0)) {
      throw new Error("Select at least one video clip on the timeline to apply this preset.");
    }
    if (hasAudio && audioItems.length === 0 && (!hasVideo || videoItems.length === 0)) {
      throw new Error("Select at least one audio clip on the timeline to apply this preset.");
    }

    let videoApplied = 0;
    let audioApplied = 0;

    // --- VIDEO COMPONENTS ---
    if (hasVideo && videoItems.length > 0) {
      const nonIntrinsic = preset.videoComponents.filter((c) => !c.isIntrinsic);
      const intrinsic = preset.videoComponents.filter((c) => c.isIntrinsic);

      // Phase 1: Append all new filter components across all selected video clips
      const appendPlan = [];
      for (const clip of videoItems) {
        const chain = await clip.getComponentChain();
        const startCount = chain.getComponentCount();
        const compsToAdd = [];
        for (const spec of nonIntrinsic) {
          const comp = await ppro.VideoFilterFactory.createComponent(spec.matchName);
          if (comp) compsToAdd.push({ spec, comp });
        }
        appendPlan.push({ clip, chain, startCount, compsToAdd });
      }

      if (nonIntrinsic.length > 0) {
        project.lockedAccess(() => {
          project.executeTransaction((compound) => {
            for (const plan of appendPlan) {
              for (const { comp } of plan.compsToAdd) {
                compound.addAction(plan.chain.createAppendComponentAction(comp));
              }
            }
          }, `QuickFX Preset: ${preset.name} (Add Effects)`);
        });
      }

      // Phase 2: Re-acquire fresh live component handles and apply captured params & keyframes
      const paramPlan = [];
      for (const plan of appendPlan) {
        const freshChain = await plan.clip.getComponentChain();
        const freshCount = freshChain.getComponentCount();
        const baseSec = await this._getClipBaseSeconds(plan.clip);

        const bindings = [];

        // Match intrinsic components by matchName
        if (intrinsic.length > 0) {
          for (let i = 0; i < freshCount; i++) {
            const liveComp = freshChain.getComponentAtIndex(i);
            const mn = await Promise.resolve(liveComp.getMatchName());
            const spec = intrinsic.find((s) => s.matchName === mn);
            if (spec) bindings.push({ liveComp, spec });
          }
        }

        // Match newly appended non-intrinsic components by their newly appended slots
        for (let k = 0; k < plan.compsToAdd.length; k++) {
          const targetIndex = plan.startCount + k;
          if (targetIndex < freshCount) {
            const liveComp = freshChain.getComponentAtIndex(targetIndex);
            bindings.push({ liveComp, spec: plan.compsToAdd[k].spec });
          }
        }

        paramPlan.push({ baseSec, bindings });
      }

      project.lockedAccess(() => {
        project.executeTransaction((compound) => {
          for (const { baseSec, bindings } of paramPlan) {
            for (const { liveComp, spec } of bindings) {
              this._enqueueParamActions(ppro, compound, liveComp, spec.params, baseSec);
            }
          }
        }, `QuickFX Preset: ${preset.name} (Apply Parameters)`);
      });

      videoApplied = videoItems.length;
    }

    // --- AUDIO COMPONENTS ---
    if (hasAudio && audioItems.length > 0) {
      const nonIntrinsic = preset.audioComponents.filter((c) => !c.isIntrinsic);
      const intrinsic = preset.audioComponents.filter((c) => c.isIntrinsic);

      for (const clip of audioItems) {
        const chainBefore = await clip.getComponentChain();
        const startCount = chainBefore.getComponentCount();
        const pendingAppends = [];

        for (const spec of nonIntrinsic) {
          const preCount = (await clip.getComponentChain()).getComponentCount();
          const comp = await ppro.AudioFilterFactory.createComponentByDisplayName(spec.displayName, clip);
          const postCount = (await clip.getComponentChain()).getComponentCount();
          if (comp && postCount === preCount) {
            pendingAppends.push(comp);
          }
        }

        if (pendingAppends.length > 0) {
          const freshChain = await clip.getComponentChain();
          if (typeof freshChain.createAppendComponentAction === "function") {
            project.lockedAccess(() => {
              project.executeTransaction((compound) => {
                for (const comp of pendingAppends) {
                  compound.addAction(freshChain.createAppendComponentAction(comp));
                }
              }, `QuickFX Preset: ${preset.name} (Add Audio Effects)`);
            });
          }
        }

        const freshChain = await clip.getComponentChain();
        const freshCount = freshChain.getComponentCount();
        const baseSec = await this._getClipBaseSeconds(clip);
        const bindings = [];

        if (intrinsic.length > 0) {
          for (let i = 0; i < freshCount; i++) {
            const liveComp = freshChain.getComponentAtIndex(i);
            const dn = await Promise.resolve(liveComp.getDisplayName());
            const spec = intrinsic.find((s) => s.displayName === dn);
            if (spec) bindings.push({ liveComp, spec });
          }
        }

        for (let k = 0; k < nonIntrinsic.length; k++) {
          const targetIndex = startCount + k;
          if (targetIndex < freshCount) {
            bindings.push({
              liveComp: freshChain.getComponentAtIndex(targetIndex),
              spec: nonIntrinsic[k]
            });
          }
        }

        if (bindings.length > 0) {
          project.lockedAccess(() => {
            project.executeTransaction((compound) => {
              for (const { liveComp, spec } of bindings) {
                this._enqueueParamActions(ppro, compound, liveComp, spec.params, baseSec);
              }
            }, `QuickFX Preset: ${preset.name} (Audio Parameters)`);
          });
        }

        audioApplied += 1;
      }
    }

    const parts = [];
    if (videoApplied > 0) parts.push(`${videoApplied} video`);
    if (audioApplied > 0) parts.push(`${audioApplied} audio`);

    return {
      appliedCount: videoApplied + audioApplied,
      message: `Applied preset "${preset.name}" to ${parts.join(" & ")} clip(s).`
    };
  }

  // --- Timeline & Clip Utility Actions (for Action Chains / Macros) ---

  async clearVideoEffects() {
    const { project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const toRemove = [];
    for (const clip of videoItems) {
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      const comps = [];
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const mn = await Promise.resolve(comp.getMatchName());
        if (!INTRINSIC_VIDEO_MATCH_NAMES.has(mn)) {
          comps.push(comp);
        }
      }
      if (comps.length > 0) toRemove.push({ chain, comps });
    }

    if (toRemove.length === 0) {
      return { appliedCount: 0, message: "No removable video effects on selected clip(s)." };
    }

    let removedTotal = 0;
    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { chain, comps } of toRemove) {
          for (const comp of comps) {
            if (typeof chain.createRemoveComponentAction === "function") {
              compound.addAction(chain.createRemoveComponentAction(comp));
              removedTotal += 1;
            }
          }
        }
      }, "QuickFX: Remove Video Effects");
    });

    return {
      appliedCount: removedTotal,
      message: `Removed ${removedTotal} video effect${removedTotal === 1 ? "" : "s"}.`
    };
  }

  async clearAudioEffects() {
    const { project, audioItems } = await this.getActiveSelection();
    if (audioItems.length === 0) {
      throw new Error("Select at least one audio clip on the timeline.");
    }

    const toRemove = [];
    for (const clip of audioItems) {
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      const comps = [];
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const dn = await Promise.resolve(comp.getDisplayName());
        if (!INTRINSIC_AUDIO_NAMES.has(dn)) {
          comps.push(comp);
        }
      }
      if (comps.length > 0) toRemove.push({ chain, comps });
    }

    if (toRemove.length === 0) {
      return { appliedCount: 0, message: "No removable audio effects on selected clip(s)." };
    }

    let removedTotal = 0;
    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { chain, comps } of toRemove) {
          for (const comp of comps) {
            if (typeof chain.createRemoveComponentAction === "function") {
              compound.addAction(chain.createRemoveComponentAction(comp));
              removedTotal += 1;
            }
          }
        }
      }, "QuickFX: Remove Audio Effects");
    });

    return {
      appliedCount: removedTotal,
      message: `Removed ${removedTotal} audio effect${removedTotal === 1 ? "" : "s"}.`
    };
  }

  async setIntrinsicParam(matchName, paramName, value) {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const targets = [];
    for (const clip of videoItems) {
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const mn = await Promise.resolve(comp.getMatchName());
        if (mn === matchName) {
          targets.push(comp);
          break;
        }
      }
    }

    const numericVal = Number(value);
    if (!Number.isFinite(numericVal)) {
      throw new Error(`Invalid numeric value for ${paramName}: ${value}`);
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const comp of targets) {
          this._enqueueParamActions(
            ppro,
            compound,
            comp,
            [{ displayName: paramName, index: 0, timeVarying: false, valueType: "number", value: numericVal }],
            0
          );
        }
      }, `QuickFX: Set ${paramName} to ${numericVal}`);
    });

    return {
      appliedCount: targets.length,
      message: `Set ${paramName} to ${numericVal} on ${targets.length} clip${targets.length === 1 ? "" : "s"}.`
    };
  }

  async setClipsDisabled(mode = "toggle") {
    const { project, videoItems, audioItems } = await this.getActiveSelection();
    const allItems = [...videoItems, ...audioItems];
    if (allItems.length === 0) {
      throw new Error("Select at least one clip on the timeline.");
    }

    const states = [];
    for (const item of allItems) {
      let nextDisabled = mode === "disable";
      if (mode === "toggle") {
        let currentlyDisabled = false;
        try {
          if (typeof item.isDisabled === "function") {
            currentlyDisabled = Boolean(await Promise.resolve(item.isDisabled()));
          }
        } catch (_) {}
        nextDisabled = !currentlyDisabled;
      }
      states.push({ item, nextDisabled });
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { item, nextDisabled } of states) {
          if (typeof item.createSetDisabledAction === "function") {
            compound.addAction(item.createSetDisabledAction(nextDisabled));
          }
        }
      }, `QuickFX: ${mode === "enable" ? "Enable" : mode === "disable" ? "Disable" : "Toggle"} Clips`);
    });

    return {
      appliedCount: states.length,
      message: `Updated ${states.length} clip${states.length === 1 ? "" : "s"} (${mode}).`
    };
  }

  async addPlayheadMarker({ name = "QuickFX Marker", comments = "" } = {}) {
    const { ppro, project, sequence } = await this.getActiveSelection();
    if (!ppro.Markers || typeof ppro.Markers.getMarkers !== "function") {
      throw new Error("Markers API is unavailable in this Premiere Pro version.");
    }

    const markers = await ppro.Markers.getMarkers(sequence);
    const playhead =
      typeof sequence.getPlayerPosition === "function"
        ? await sequence.getPlayerPosition()
        : makeTickTimeFromSeconds(ppro, 0);
    const zeroDur = makeTickTimeFromSeconds(ppro, 0);
    const markerType = (ppro.Marker && ppro.Marker.MARKER_TYPE_COMMENT) || "Comment";

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        const action = markers.createAddMarkerAction(
          String(name || "Marker"),
          markerType,
          playhead,
          zeroDur,
          String(comments || "")
        );
        if (action) compound.addAction(action);
      }, `QuickFX: Add Marker "${name}"`);
    });

    return {
      appliedCount: 1,
      message: `Added marker "${name}" at playhead.`
    };
  }

  // --- QuickFX Built-in Editing Commands ---

  async _getClipDimensions(ppro, clip) {
    try {
      if (typeof clip.getProjectItem !== "function") return null;
      const projItem = await clip.getProjectItem();
      if (!projItem || !ppro.Metadata) return null;

      if (typeof ppro.Metadata.getProjectColumnsMetadata === "function") {
        try {
          const cols = await ppro.Metadata.getProjectColumnsMetadata(projItem);
          const dims = parseVideoDimensionsFromMetadata(cols);
          if (dims) return dims;
        } catch (_) {}
      }

      if (typeof ppro.Metadata.getXMPMetadata === "function") {
        try {
          const xmp = await ppro.Metadata.getXMPMetadata(projItem);
          const dims = parseVideoDimensionsFromMetadata(xmp);
          if (dims) return dims;
        } catch (_) {}
      }

      if (typeof ppro.Metadata.getProjectMetadata === "function") {
        try {
          const pm = await ppro.Metadata.getProjectMetadata(projItem);
          const dims = parseVideoDimensionsFromMetadata(pm);
          if (dims) return dims;
        } catch (_) {}
      }
    } catch (_) {}
    return null;
  }

  async _getMotionComponent(clip) {
    const chain = await clip.getComponentChain();
    const count = chain ? chain.getComponentCount() : 0;
    for (let i = 0; i < count; i++) {
      const comp = chain.getComponentAtIndex(i);
      const mn = await Promise.resolve(comp.getMatchName());
      if (mn === "AE.ADBE Motion") return comp;
    }
    return null;
  }

  _findParamByName(comp, nameLower) {
    if (!comp) return null;
    const count = comp.getParamCount();
    for (let i = 0; i < count; i++) {
      const p = comp.getParam(i);
      if (p && p.displayName && String(p.displayName).toLowerCase().trim() === nameLower) {
        return { param: p, index: i };
      }
    }
    return null;
  }

  async fillOrFitFrame(mode = "fill") {
    const { ppro, project, sequence, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const seqFrame = typeof sequence.getFrameSize === "function" ? await sequence.getFrameSize() : null;
    const seqW = seqFrame && (seqFrame.width || (seqFrame.right - seqFrame.left)) ? Number(seqFrame.width || (seqFrame.right - seqFrame.left)) : 1920;
    const seqH = seqFrame && (seqFrame.height || (seqFrame.bottom - seqFrame.top)) ? Number(seqFrame.height || (seqFrame.bottom - seqFrame.top)) : 1080;

    const plan = [];
    for (const clip of videoItems) {
      const motion = await this._getMotionComponent(clip);
      if (!motion) continue;
      const dims = await this._getClipDimensions(ppro, clip);
      let scalePct = 100;
      if (dims && dims.width > 0 && dims.height > 0) {
        const rx = seqW / dims.width;
        const ry = seqH / dims.height;
        scalePct = Number(((mode === "fill" ? Math.max(rx, ry) : Math.min(rx, ry)) * 100).toFixed(2));
      }
      plan.push({ motion, scalePct });
    }

    if (plan.length === 0) {
      throw new Error("No Motion component found on selected clip(s).");
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { motion, scalePct } of plan) {
          this._enqueueParamActions(
            ppro,
            compound,
            motion,
            [
              { displayName: "Scale", index: 1, timeVarying: false, valueType: "number", value: scalePct },
              { displayName: "Position", index: 0, timeVarying: false, valueType: "point", value: { x: 0.5, y: 0.5 } }
            ],
            0
          );
        }
      }, `QuickFX: ${mode === "fill" ? "Fill Frame" : "Fit Frame"}`);
    });

    const label = mode === "fill" ? "Fill Frame" : "Fit Frame";
    return {
      appliedCount: plan.length,
      message: `${label} applied to ${plan.length} clip${plan.length === 1 ? "" : "s"} (${plan[0].scalePct}%).`
    };
  }

  async resetMotion() {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const targets = [];
    for (const clip of videoItems) {
      const motion = await this._getMotionComponent(clip);
      if (motion) targets.push(motion);
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const motion of targets) {
          this._enqueueParamActions(
            ppro,
            compound,
            motion,
            [
              { displayName: "Position", index: 0, timeVarying: false, valueType: "point", value: { x: 0.5, y: 0.5 } },
              { displayName: "Scale", index: 1, timeVarying: false, valueType: "number", value: 100 },
              { displayName: "Rotation", index: 4, timeVarying: false, valueType: "number", value: 0 },
              { displayName: "Anchor Point", index: 5, timeVarying: false, valueType: "point", value: { x: 0.5, y: 0.5 } }
            ],
            0
          );
        }
      }, "QuickFX: Reset Motion");
    });

    return {
      appliedCount: targets.length,
      message: `Reset Motion on ${targets.length} clip${targets.length === 1 ? "" : "s"}.`
    };
  }

  async centerClip() {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const targets = [];
    for (const clip of videoItems) {
      const motion = await this._getMotionComponent(clip);
      if (motion) targets.push(motion);
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const motion of targets) {
          this._enqueueParamActions(
            ppro,
            compound,
            motion,
            [{ displayName: "Position", index: 0, timeVarying: false, valueType: "point", value: { x: 0.5, y: 0.5 } }],
            0
          );
        }
      }, "QuickFX: Center Clip");
    });

    return {
      appliedCount: targets.length,
      message: `Centered Position on ${targets.length} clip${targets.length === 1 ? "" : "s"}.`
    };
  }

  async punchInScale(delta = 10) {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const plan = [];
    for (const clip of videoItems) {
      const motion = await this._getMotionComponent(clip);
      if (!motion) continue;
      let curScale = 100;
      const found = this._findParamByName(motion, "scale");
      if (found && typeof found.param.getStartValue === "function") {
        try {
          const sv = serializeParamValue(await found.param.getStartValue());
          if (sv && sv.valueType === "number") curScale = sv.value;
        } catch (_) {}
      }
      plan.push({ motion, nextScale: Math.max(1, Number((curScale + Number(delta)).toFixed(2))) });
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { motion, nextScale } of plan) {
          this._enqueueParamActions(
            ppro,
            compound,
            motion,
            [{ displayName: "Scale", index: 1, timeVarying: false, valueType: "number", value: nextScale }],
            0
          );
        }
      }, `QuickFX: Punch-In ${delta >= 0 ? "+" : ""}${delta}%`);
    });

    return {
      appliedCount: plan.length,
      message: `Scaled ${plan.length} clip${plan.length === 1 ? "" : "s"} by ${delta >= 0 ? "+" : ""}${delta}% (now ${plan[0]?.nextScale ?? 100}%).`
    };
  }

  async smartAnchorPoint(targetX = 0.5, targetY = 0.5) {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const plan = [];
    for (const clip of videoItems) {
      const motion = await this._getMotionComponent(clip);
      if (!motion) continue;

      let pos = { x: 0.5, y: 0.5 };
      let anchor = { x: 0.5, y: 0.5 };
      let scale = 100;

      const posP = this._findParamByName(motion, "position");
      const ancP = this._findParamByName(motion, "anchor point");
      const sclP = this._findParamByName(motion, "scale");

      try {
        if (posP) {
          const s = serializeParamValue(await posP.param.getStartValue());
          if (s && s.valueType === "point") pos = s.value;
        }
        if (ancP) {
          const s = serializeParamValue(await ancP.param.getStartValue());
          if (s && s.valueType === "point") anchor = s.value;
        }
        if (sclP) {
          const s = serializeParamValue(await sclP.param.getStartValue());
          if (s && s.valueType === "number") scale = s.value;
        }
      } catch (_) {}

      const factor = scale / 100;
      const newPos = {
        x: Number((pos.x + (targetX - anchor.x) * factor).toFixed(6)),
        y: Number((pos.y + (targetY - anchor.y) * factor).toFixed(6))
      };

      plan.push({ motion, newPos, newAnchor: { x: targetX, y: targetY } });
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { motion, newPos, newAnchor } of plan) {
          this._enqueueParamActions(
            ppro,
            compound,
            motion,
            [
              { displayName: "Anchor Point", index: 5, timeVarying: false, valueType: "point", value: newAnchor },
              { displayName: "Position", index: 0, timeVarying: false, valueType: "point", value: newPos }
            ],
            0
          );
        }
      }, "QuickFX: Smart Anchor Point");
    });

    return {
      appliedCount: plan.length,
      message: `Moved Anchor Point (${targetX}, ${targetY}) without shifting ${plan.length} clip${plan.length === 1 ? "" : "s"}.`
    };
  }

  async removeVideoTransitions(side = "both") {
    const { ppro, project, videoItems } = await this.getActiveSelection();
    if (videoItems.length === 0) {
      throw new Error("Select at least one video clip on the timeline.");
    }

    const posEnum = ppro.Constants && ppro.Constants.TransitionPosition;
    const startPos = posEnum ? posEnum.START : 0;
    const endPos = posEnum ? posEnum.END : 1;
    const positions = side === "both" ? [startPos, endPos] : [side === "start" ? startPos : endPos];

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const clip of videoItems) {
          if (typeof clip.createRemoveVideoTransitionAction !== "function") continue;
          for (const pos of positions) {
            try {
              const act = clip.createRemoveVideoTransitionAction(pos);
              if (act) compound.addAction(act);
            } catch (_) {}
          }
        }
      }, `QuickFX: Remove Video Transitions (${side})`);
    });

    return {
      appliedCount: videoItems.length,
      message: `Removed video transition(s) (${side}) on ${videoItems.length} clip${videoItems.length === 1 ? "" : "s"}.`
    };
  }

  async adjustAudioVolume({ deltaDb = null, absoluteDb = null } = {}) {
    const { ppro, project, audioItems } = await this.getActiveSelection();
    if (audioItems.length === 0) {
      throw new Error("Select at least one audio clip on the timeline.");
    }

    const plan = [];
    for (const clip of audioItems) {
      const chain = await clip.getComponentChain();
      const count = chain ? chain.getComponentCount() : 0;
      let volComp = null;
      for (let i = 0; i < count; i++) {
        const comp = chain.getComponentAtIndex(i);
        const dn = await Promise.resolve(comp.getDisplayName());
        if (String(dn || "").toLowerCase() === "volume") {
          volComp = comp;
          break;
        }
      }
      if (!volComp) continue;

      const levelFound = this._findParamByName(volComp, "level") || (volComp.getParamCount() > 1 ? { param: volComp.getParam(1), index: 1 } : null);
      if (!levelFound) continue;

      let targetDb = 0;
      if (absoluteDb !== null && absoluteDb !== undefined) {
        targetDb = Number(absoluteDb);
      } else {
        let curLevel = dbToPremiereLevel(0);
        try {
          const sv = serializeParamValue(await levelFound.param.getStartValue());
          if (sv && sv.valueType === "number") curLevel = sv.value;
        } catch (_) {}
        const curDb = premiereLevelToDb(curLevel);
        targetDb = Math.max(-96, Math.min(15, curDb + Number(deltaDb || 0)));
      }

      plan.push({
        volComp,
        levelIndex: levelFound.index,
        targetLevel: dbToPremiereLevel(targetDb),
        targetDb: Number(targetDb.toFixed(1))
      });
    }

    if (plan.length === 0) {
      throw new Error("Could not find Volume parameter on selected audio clip(s).");
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { volComp, levelIndex, targetLevel } of plan) {
          this._enqueueParamActions(
            ppro,
            compound,
            volComp,
            [{ displayName: "Level", index: levelIndex, timeVarying: false, valueType: "number", value: targetLevel }],
            0
          );
        }
      }, "QuickFX: Adjust Audio Volume");
    });

    const desc = absoluteDb !== null ? `${absoluteDb} dB` : `${deltaDb >= 0 ? "+" : ""}${deltaDb} dB`;
    return {
      appliedCount: plan.length,
      message: `Audio Volume ${desc} applied to ${plan.length} clip${plan.length === 1 ? "" : "s"} (now ${plan[0].targetDb} dB).`
    };
  }

  async copyClipEffects() {
    const captured = await this.capturePresetFromSelection({
      name: "QuickFX Clipboard",
      videoIndices: null,
      audioIndices: null
    });
    this.effectClipboard = captured;
    const count = (captured.videoComponents?.length || 0) + (captured.audioComponents?.length || 0);
    return {
      appliedCount: count,
      message: `Copied ${count} effect${count === 1 ? "" : "s"} to QuickFX Clipboard.`
    };
  }

  async pasteClipEffects() {
    if (!this.effectClipboard) {
      throw new Error("QuickFX Clipboard is empty. Run 'Copy Clip Effects' on a clip first.");
    }
    return this.applyPreset(this.effectClipboard);
  }

  async selectClipsByPlayhead(mode = "under") {
    const { ppro, sequence } = await this.getActiveSelection();
    if (typeof sequence.getPlayerPosition !== "function") {
      throw new Error("Playhead position API is unavailable.");
    }

    const playhead = await sequence.getPlayerPosition();
    const playSec = tickTimeToSeconds(playhead);

    const vCount = await sequence.getVideoTrackCount();
    const aCount = await sequence.getAudioTrackCount();
    const clipType = (ppro.Constants && ppro.Constants.TrackItemType && ppro.Constants.TrackItemType.CLIP) || 1;

    const matched = [];
    const inspectTrack = async (track) => {
      if (!track) return;
      const items = (await Promise.resolve(track.getTrackItems(clipType, false))) || [];
      for (const item of items) {
        try {
          const st = tickTimeToSeconds(await item.getStartTime());
          const et = tickTimeToSeconds(await item.getEndTime());
          if (mode === "under" && st <= playSec + 0.0005 && et > playSec - 0.0005) {
            matched.push(item);
          } else if (mode === "right" && et > playSec) {
            matched.push(item);
          } else if (mode === "left" && st < playSec) {
            matched.push(item);
          }
        } catch (_) {}
      }
    };

    for (let i = 0; i < vCount; i++) await inspectTrack(await sequence.getVideoTrack(i));
    for (let i = 0; i < aCount; i++) await inspectTrack(await sequence.getAudioTrack(i));

    if (matched.length === 0) {
      throw new Error(`No clips found (${mode} playhead).`);
    }

    if (ppro.TrackItemSelection && typeof ppro.TrackItemSelection.createEmptySelection === "function") {
      ppro.TrackItemSelection.createEmptySelection((sel) => {
        for (const item of matched) {
          sel.addItem(item, true);
        }
        sequence.setSelection(sel);
      });
    } else {
      throw new Error("TrackItemSelection API is unavailable in this Premiere Pro version.");
    }

    return {
      appliedCount: matched.length,
      message: `Selected ${matched.length} clip${matched.length === 1 ? "" : "s"} (${mode} playhead).`
    };
  }

  async setInOutAroundSelection() {
    const { ppro, project, sequence, videoItems, audioItems } = await this.getActiveSelection();
    const all = [...videoItems, ...audioItems];
    if (all.length === 0) {
      throw new Error("Select at least one clip on the timeline.");
    }

    let minSec = Infinity;
    let maxSec = -Infinity;
    for (const item of all) {
      const st = tickTimeToSeconds(await item.getStartTime());
      const et = tickTimeToSeconds(await item.getEndTime());
      if (st < minSec) minSec = st;
      if (et > maxSec) maxSec = et;
    }

    if (!Number.isFinite(minSec) || !Number.isFinite(maxSec)) {
      throw new Error("Could not determine clip boundaries.");
    }

    const inTick = makeTickTimeFromSeconds(ppro, minSec);
    const outTick = makeTickTimeFromSeconds(ppro, maxSec);

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        if (typeof sequence.createSetInPointAction === "function") {
          compound.addAction(sequence.createSetInPointAction(inTick));
        }
        if (typeof sequence.createSetOutPointAction === "function") {
          compound.addAction(sequence.createSetOutPointAction(outTick));
        }
      }, "QuickFX: Set In/Out Around Selection");
    });

    return {
      appliedCount: all.length,
      message: `Set sequence In/Out around ${all.length} clip${all.length === 1 ? "" : "s"} (${(maxSec - minSec).toFixed(2)}s).`
    };
  }

  async duplicateActiveSequence() {
    const { project, sequence } = await this.getActiveSelection();
    if (typeof sequence.createCloneAction !== "function") {
      throw new Error("Sequence clone API is unavailable.");
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        compound.addAction(sequence.createCloneAction());
      }, "QuickFX: Duplicate Active Sequence");
    });

    return {
      appliedCount: 1,
      message: `Duplicated active sequence "${sequence.name || "Sequence"}".`
    };
  }

  async setSelectedClipsLabelColor(colorIndex = 0) {
    const { project, videoItems, audioItems } = await this.getActiveSelection();
    const all = [...videoItems, ...audioItems];
    if (all.length === 0) {
      throw new Error("Select at least one clip on the timeline.");
    }

    const projItems = [];
    const seen = new Set();
    for (const item of all) {
      try {
        if (typeof item.getProjectItem === "function") {
          const pi = await item.getProjectItem();
          if (pi && typeof pi.createSetColorLabelAction === "function" && !seen.has(pi)) {
            seen.add(pi);
            projItems.push(pi);
          }
        }
      } catch (_) {}
    }

    if (projItems.length === 0) {
      throw new Error("Could not access project item label color for selected clip(s).");
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const pi of projItems) {
          compound.addAction(pi.createSetColorLabelAction(Number(colorIndex) || 0));
        }
      }, `QuickFX: Set Label Color ${colorIndex}`);
    });

    return {
      appliedCount: projItems.length,
      message: `Updated label color (#${colorIndex}) on ${projItems.length} item${projItems.length === 1 ? "" : "s"}.`
    };
  }

  async nudgeSelectedClips(frames = 5) {
    const { ppro, project, sequence, videoItems, audioItems } = await this.getActiveSelection();
    const all = [...videoItems, ...audioItems];
    if (all.length === 0) {
      throw new Error("Select at least one clip on the timeline.");
    }

    let fps = 24;
    try {
      if (typeof sequence.getTimebase === "function") {
        const tb = await sequence.getTimebase();
        const ticksPerFrame = Number(tb);
        if (ticksPerFrame > 0) fps = 254016000000 / ticksPerFrame;
      }
    } catch (_) {}

    const deltaSec = Number(frames) / fps;
    const plan = [];
    for (const item of all) {
      if (typeof item.createMoveAction !== "function") continue;
      const st = tickTimeToSeconds(await item.getStartTime());
      const nextTick = makeTickTimeFromSeconds(ppro, Math.max(0, st + deltaSec));
      plan.push({ item, nextTick });
    }

    project.lockedAccess(() => {
      project.executeTransaction((compound) => {
        for (const { item, nextTick } of plan) {
          compound.addAction(item.createMoveAction(nextTick));
        }
      }, `QuickFX: Nudge ${frames > 0 ? "+" : ""}${frames} frames`);
    });

    return {
      appliedCount: plan.length,
      message: `Nudged ${plan.length} clip${plan.length === 1 ? "" : "s"} by ${frames > 0 ? "+" : ""}${frames} frames.`
    };
  }

  async executeBuiltinCommand(commandId, params = {}, { bridge = null } = {}) {
    const def = getBuiltinCommandById(commandId);
    const mergedParams = { ...(def && def.params ? def.params : {}), ...(params || {}) };

    switch (commandId) {
      case "fill-frame":
        return this.fillOrFitFrame("fill");
      case "fit-frame":
        return this.fillOrFitFrame("fit");
      case "reset-motion":
        return this.resetMotion();
      case "center-clip":
        return this.centerClip();
      case "punch-in-10":
      case "punch-in-15":
      case "punch-in-20":
        return this.punchInScale(mergedParams.delta ?? 10);
      case "smart-anchor-center":
      case "smart-anchor-tl":
      case "smart-anchor-tr":
      case "smart-anchor-bl":
      case "smart-anchor-br":
        return this.smartAnchorPoint(mergedParams.x ?? 0.5, mergedParams.y ?? 0.5);
      case "remove-video-transitions":
      case "remove-video-transition-start":
      case "remove-video-transition-end":
        return this.removeVideoTransitions(mergedParams.side || "both");
      case "copy-clip-effects":
        return this.copyClipEffects();
      case "paste-clip-effects":
        return this.pasteClipEffects();
      case "clear-video-effects":
        return this.clearVideoEffects();
      case "clear-audio-effects":
        return this.clearAudioEffects();
      case "audio-vol-plus-3":
      case "audio-vol-minus-3":
      case "audio-vol-minus-6":
      case "audio-vol-zero":
      case "audio-vol-mute":
        return this.adjustAudioVolume(mergedParams);
      case "select-under-playhead":
        return this.selectClipsByPlayhead("under");
      case "select-right-playhead":
        return this.selectClipsByPlayhead("right");
      case "select-left-playhead":
        return this.selectClipsByPlayhead("left");
      case "inout-around-selection":
        return this.setInOutAroundSelection();
      case "duplicate-sequence":
        return this.duplicateActiveSequence();
      case "toggle-clips-disabled":
        return this.setClipsDisabled("toggle");
      case "add-playhead-marker":
        return this.addPlayheadMarker({ name: mergedParams.markerName || "QuickFX Marker" });
      case "nudge-right-5":
      case "nudge-left-5":
        return this.nudgeSelectedClips(mergedParams.frames ?? 5);
      case "merlin-audio-transition":
      case "merlin-razor-cut":
      case "merlin-match-frame":
      case "merlin-audio-gain":
      case "merlin-speed-duration":
      case "press-premiere-key": {
        if (!bridge || typeof bridge.pressKey !== "function") {
          throw new Error("QuickFXHelper is required for Merlin native Premiere Pro keystrokes.");
        }
        await bridge.pressKey(mergedParams.keyCode, mergedParams.modifiers || 0, {
          code: mergedParams.code,
          winVk: mergedParams.winVk,
          winModifiers: mergedParams.winModifiers
        });
        return {
          appliedCount: 1,
          message: `Merlin sent ${def ? def.label : "native keystroke"} to Premiere Pro.`
        };
      }
      default:
        if (/^label-color-\d+$/.test(commandId)) {
          return this.setSelectedClipsLabelColor(mergedParams.colorIndex ?? 0);
        }
        throw new Error(`Unknown built-in QuickFX command: ${commandId}`);
    }
  }

  /**
   * Executes a multi-step Action Chain (Macro) sequentially in order.
   */
  async executeChain(chain, store, { bridge = null } = {}) {
    if (!chain || !Array.isArray(chain.steps) || chain.steps.length === 0) {
      throw new Error(`Chain "${chain ? chain.name : ""}" has no steps.`);
    }

    let completed = 0;
    for (let i = 0; i < chain.steps.length; i++) {
      const step = chain.steps[i];
      if (!step) continue;

      if (step.kind === "delay") {
        const ms = Math.min(10000, Math.max(0, Number(step.ms) || 100));
        await new Promise((r) => setTimeout(r, ms));
        completed += 1;
        continue;
      }

      if (step.kind === "press-premiere-key") {
        await this.executeBuiltinCommand("press-premiere-key", {
          code: step.code,
          keyCode: step.keyCode,
          modifiers: step.modifiers || 0,
          winVk: step.winVk,
          winModifiers: step.winModifiers
        }, { store, bridge });
        completed += 1;
        continue;
      }

      if (step.kind === "clear-video-effects") {
        await this.clearVideoEffects();
        completed += 1;
        continue;
      }

      if (step.kind === "clear-audio-effects") {
        await this.clearAudioEffects();
        completed += 1;
        continue;
      }

      if (step.kind === "set-scale") {
        await this.setIntrinsicParam("AE.ADBE Motion", "Scale", step.value ?? 100);
        completed += 1;
        continue;
      }

      if (step.kind === "set-opacity") {
        await this.setIntrinsicParam("AE.ADBE Opacity", "Opacity", step.value ?? 100);
        completed += 1;
        continue;
      }

      if (step.kind === "toggle-disabled") {
        await this.setClipsDisabled(step.mode || "toggle");
        completed += 1;
        continue;
      }

      if (step.kind === "add-marker") {
        await this.addPlayheadMarker({ name: step.markerName || chain.name, comments: step.comments || "" });
        completed += 1;
        continue;
      }

      // Standard effect, transition, preset, or built-in command step
      await this.executeAction(step, store, { bridge });
      completed += 1;
    }

    return {
      appliedCount: completed,
      message: `Executed chain "${chain.name}" (${completed} step${completed === 1 ? "" : "s"}).`
    };
  }

  /**
   * Unified dispatcher used by Command Palette, Shortcut Slots, and Action Chains.
   */
  async executeAction(binding, store, { bridge = null } = {}) {
    if (!binding) {
      throw new Error("This shortcut slot is not assigned yet. Open the QuickFX panel to bind an effect, preset, command, or chain.");
    }

    if (binding.kind === "command") {
      return this.executeBuiltinCommand(binding.commandId || binding.id, binding.params, { store, bridge });
    }

    if (binding.kind === "chain") {
      const chain = store ? store.getChainById(binding.chainId || binding.id) : binding.chain;
      if (!chain) {
        throw new Error(`Chain "${binding.label || binding.chainId}" was deleted or not found.`);
      }
      return this.executeChain(chain, store, { bridge });
    }

    if (binding.kind === "video-effect") {
      return this.applyVideoEffect(binding.matchName, binding.displayName || binding.label);
    }

    if (binding.kind === "audio-effect") {
      return this.applyAudioEffect(binding.displayName || binding.label);
    }

    if (binding.kind === "video-transition") {
      const defaults = store ? store.state.settings : {};
      const opts = {
        placement: (binding.transitionOptions && binding.transitionOptions.placement) || defaults.transitionPlacement || "both",
        durationSeconds:
          (binding.transitionOptions && binding.transitionOptions.durationSeconds) ||
          defaults.transitionDurationSeconds ||
          0.5,
        alignment:
          binding.transitionOptions && typeof binding.transitionOptions.alignment === "number"
            ? binding.transitionOptions.alignment
            : defaults.transitionAlignment ?? 0.5,
        forceSingleSided: Boolean(
          (binding.transitionOptions && binding.transitionOptions.forceSingleSided) ??
            defaults.transitionForceSingleSided
        )
      };
      return this.applyVideoTransition(binding.matchName, binding.displayName || binding.label, opts);
    }

    if (binding.kind === "preset") {
      const preset = store ? store.getPresetById(binding.presetId) : binding.preset;
      if (!preset) {
        throw new Error(`Preset "${binding.label || binding.presetId}" was deleted or not found.`);
      }
      return this.applyPreset(preset);
    }

    throw new Error(`Unknown QuickFX action kind: ${binding.kind}`);
  }
}

module.exports = {
  PremiereEngine,
  prettifyMatchName,
  serializeParamValue,
  deserializeParamValue,
  parseVideoDimensionsFromMetadata,
  dbToPremiereLevel,
  premiereLevelToDb,
  INTRINSIC_VIDEO_MATCH_NAMES,
  INTRINSIC_AUDIO_NAMES
};
