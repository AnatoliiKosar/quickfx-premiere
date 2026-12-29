/**
 * Fast fuzzy matcher & ranker for QuickFX.
 * Pure JS (zero UXP runtime dependencies) so it can be unit-tested in Node.
 */

function normalize(str) {
  return String(str || "").toLowerCase().trim();
}

/**
 * Scores a candidate string against a query.
 * Returns -1 when no match, or a positive integer score (higher is better).
 */
function fuzzyScore(query, candidate) {
  const q = normalize(query);
  const text = normalize(candidate);

  if (!q) return 1;
  if (!text) return -1;

  if (text === q) return 10000;
  if (text.startsWith(q)) return 8000 - (text.length - q.length);

  // Word-boundary prefix match (e.g. "blur" in "Gaussian Blur")
  const words = text.split(/[\s\-_.:/]+/).filter(Boolean);
  for (let w = 0; w < words.length; w++) {
    if (words[w].startsWith(q)) {
      return 6500 - w * 40 - (text.length - q.length);
    }
  }

  // Acronym match (e.g. "gb" -> "Gaussian Blur", "cd" -> "Cross Dissolve")
  if (words.length >= q.length && q.length >= 2) {
    let acronym = "";
    for (let i = 0; i < words.length; i++) {
      acronym += words[i][0] || "";
    }
    if (acronym === q) {
      return 5900;
    }
    const acroIdx = acronym.indexOf(q);
    if (acroIdx !== -1) {
      return 5500 - acroIdx * 50 - (acronym.length - q.length) * 30;
    }
  }

  // Direct substring match
  const subIdx = text.indexOf(q);
  if (subIdx !== -1) {
    return 4500 - subIdx * 15 - (text.length - q.length);
  }

  // Subsequence fuzzy match with consecutive & boundary bonuses
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let prevMatchIdx = -2;

  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) {
      if (ti === prevMatchIdx + 1) {
        consecutive += 1;
        score += 35 + consecutive * 15;
      } else {
        consecutive = 0;
        score += 15;
      }

      // Bonus for matching at start of string or start of a word
      if (ti === 0 || /[\s\-_.:/]/.test(text[ti - 1])) {
        score += 45;
      }

      prevMatchIdx = ti;
      qi += 1;
    }
  }

  if (qi < q.length) return -1;

  // Mild penalty for long strings / gaps
  return Math.max(1, 2000 + score - (text.length - q.length) * 3);
}

/**
 * Search and rank catalog items by query, with boosts for presets,
 * assigned shortcut slots, and recently executed items.
 */
function searchItems(items, query, options = {}) {
  const {
    limit = 60,
    kindFilter = "all",
    recentKeys = [],
    slotByKey = {}
  } = options;

  const q = normalize(query);
  const recentRank = new Map();
  recentKeys.forEach((key, idx) => {
    recentRank.set(key, recentKeys.length - idx);
  });

  const results = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (kindFilter !== "all" && item.kind !== kindFilter) continue;

    const primaryScore = fuzzyScore(q, item.label);
    const secondaryScore = item.matchName && item.matchName !== item.label
      ? Math.floor(fuzzyScore(q, item.matchName) * 0.85)
      : -1;
    const tagScore = item.searchTags
      ? Math.floor(fuzzyScore(q, item.searchTags) * 0.75)
      : -1;

    const baseScore = Math.max(primaryScore, secondaryScore, tagScore);
    if (baseScore < 0) continue;

    let totalScore = baseScore;
    const itemKey = makeItemKey(item);
    const slotId = slotByKey[itemKey] || null;
    const recentWeight = recentRank.get(itemKey) || 0;

    if (!q) {
      // Empty query: show recents, then chains, then presets, then commands, then slotted items
      totalScore =
        recentWeight * 1000 +
        (item.kind === "chain" ? 650 : 0) +
        (item.kind === "preset" ? 500 : 0) +
        (item.kind === "command" ? 420 : 0) +
        (slotId ? 250 : 0);
    } else {
      if (item.kind === "chain") totalScore += 220;
      if (item.kind === "command") totalScore += 195;
      if (item.kind === "preset") totalScore += 180;
      if (slotId) totalScore += 120;
      if (recentWeight > 0) totalScore += recentWeight * 25;
    }

    results.push({
      item,
      slotId,
      isRecent: recentWeight > 0,
      score: totalScore
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.item.label || "").localeCompare(String(b.item.label || ""));
  });

  return results.slice(0, limit);
}

function makeItemKey(item) {
  if (!item) return "";
  if (item.kind === "chain") return `chain:${item.chainId || item.id}`;
  if (item.kind === "command") return `command:${item.commandId || item.id}`;
  if (item.kind === "preset") return `preset:${item.presetId || item.id}`;
  return `${item.kind}:${item.matchName || item.displayName || item.label}`;
}

module.exports = {
  fuzzyScore,
  searchItems,
  makeItemKey
};
