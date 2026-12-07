// @ts-check
/**
 * Deterministic CJK 2-gram + ASCII mixed label normalization, Jaccard similarity,
 * O(n^3) Kuhn-Munkres (Hungarian) maximum-weight bipartite matching, and graph/numeric helpers.
 */

const CJK_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
const ASCII_RUN_RE = /[a-z0-9_]+/g;
const PUNCT_SPACE_RE = /[\p{P}\p{S}\s]+/gu;

/**
 * Normalize a graph node label or branch guard string.
 * @param {unknown} label
 * @returns {string}
 */
export function normalizeLabel(label) {
  if (label === null || label === undefined) return '';
  return String(label)
    .normalize('NFKC')
    .toLowerCase()
    .replace(PUNCT_SPACE_RE, ' ')
    .trim();
}

/**
 * Tokenize a mixed CJK + ASCII label into a Set of ASCII runs `[a-z0-9_]+`
 * union overlapping 2-grams of each CJK run (1-char run keeps 1-gram).
 * @param {unknown} label
 * @returns {Set<string>}
 */
export function tokenizeMixed(label) {
  const normalized = normalizeLabel(label);
  const tokens = new Set();
  if (!normalized) return tokens;

  const asciiMatches = normalized.match(ASCII_RUN_RE);
  if (asciiMatches) {
    for (const token of asciiMatches) tokens.add(token);
  }

  const cjkMatches = normalized.match(CJK_RUN_RE);
  if (cjkMatches) {
    for (const run of cjkMatches) {
      const chars = [...run];
      if (chars.length === 1) {
        tokens.add(chars[0]);
      } else {
        for (let i = 0; i < chars.length - 1; i += 1) {
          tokens.add(chars[i] + chars[i + 1]);
        }
      }
    }
  }
  return tokens;
}

/**
 * Compute Jaccard similarity between two token sets/iterables (both empty -> 1.0; one empty -> 0.0).
 * @param {Iterable<string>} setA
 * @param {Iterable<string>} setB
 * @returns {number}
 */
export function jaccardSimilarity(setA, setB) {
  const a = setA instanceof Set ? setA : new Set(setA);
  const b = setB instanceof Set ? setB : new Set(setB);
  if (a.size === 0 && b.size === 0) return 1.0;
  if (a.size === 0 || b.size === 0) return 0.0;

  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of smaller) {
    if (larger.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 1.0 : intersection / union;
}

/**
 * Solve maximum-weight bipartite matching using O(n^3) Kuhn-Munkres (Hungarian) on a
 * zero-padded square matrix, with optional hard threshold pre-pruning (`weights < threshold -> 0`).
 * @param {number[][]} weights Rectangular matrix `R x C` of non-negative weights.
 * @param {number | { threshold?: number }} [options]
 * @returns {{ matches: Array<{ predIndex: number, goldIndex: number, weight: number }>, totalWeight: number, matrixSize: number }}
 */
export function hungarianMaxWeightMatch(weights, options = {}) {
  const threshold = typeof options === 'number' ? options : (options?.threshold ?? 0);
  if (!Array.isArray(weights) || weights.length === 0) {
    return { matches: [], totalWeight: 0, matrixSize: 0 };
  }
  const rows = weights.length;
  const cols = weights.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
  if (cols === 0) return { matches: [], totalWeight: 0, matrixSize: 0 };

  const n = Math.max(rows, cols);
  let maxWeight = 0;
  const pruned = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n);
    const src = i < rows && Array.isArray(weights[i]) ? weights[i] : null;
    if (src) {
      for (let j = 0; j < cols; j += 1) {
        const raw = Number(src[j]);
        const valid = Number.isFinite(raw) && raw > 0 ? raw : 0;
        const w = valid >= threshold ? valid : 0;
        row[j] = w;
        if (w > maxWeight) maxWeight = w;
      }
    }
    return row;
  });

  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);

  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(n + 1).fill(Infinity);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      const rowI0 = pruned[i0 - 1];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j += 1) {
        if (used[j]) continue;
        const cur = maxWeight - rowI0[j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j += 1) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const colForRow = new Int32Array(n + 1).fill(-1);
  for (let j = 1; j <= n; j += 1) {
    if (p[j] > 0) colForRow[p[j]] = j;
  }

  const matches = [];
  let totalWeight = 0;
  for (let i = 1; i <= rows; i += 1) {
    const j = colForRow[i];
    if (j >= 1 && j <= cols) {
      const w = pruned[i - 1][j - 1];
      if (threshold > 0 ? w >= threshold : true) {
        matches.push({ predIndex: i - 1, goldIndex: j - 1, weight: w });
        totalWeight += w;
      }
    }
  }
  return { matches, totalWeight, matrixSize: n };
}

/** @param {unknown} input */
export function extractGraph(input) {
  if (!input || typeof input !== 'object') return { nodes: [], edges: [], mermaid: null, archetype: null };
  const obj = /** @type {Record<string, any>} */ (input);
  const src = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
  const graph = src.graph && typeof src.graph === 'object' ? src.graph : src;
  return {
    nodes: Array.isArray(graph.nodes) ? graph.nodes : [],
    edges: Array.isArray(graph.edges) ? graph.edges : [],
    mermaid: typeof src.mermaid === 'string' ? src.mermaid : (typeof obj.mermaid === 'string' ? obj.mermaid : null),
    archetype: src.archetype ?? obj.archetype ?? null,
  };
}

function extractNumbers(text) {
  const matches = String(text ?? '').match(/(?<![\d.\])])-\d+(?:\.\d+)?|\d+(?:\.\d+)?/g);
  return matches ? matches.map(Number).filter(Number.isFinite) : [];
}

/** Deterministic C4 numeric consistency check for chart_plot / table_bit_layout. */
export function checkC4NumericHallucination(predPayload, goldPayload, relTol = 0.02) {
  const goldNums = [];
  const predNums = [];
  if (goldPayload.archetype === 'chart_plot') {
    for (const s of goldPayload.series ?? []) for (const p of s.points ?? []) if (typeof p.y === 'number') goldNums.push(p.y);
    for (const e of goldPayload.extrema ?? []) if (typeof e.y === 'number') goldNums.push(e.y);
    for (const r of goldPayload.readouts ?? []) goldNums.push(...extractNumbers(r.value));
    for (const s of predPayload.series ?? []) for (const p of s.points ?? []) if (typeof p.y === 'number') predNums.push(p.y);
    for (const e of predPayload.extrema ?? []) if (typeof e.y === 'number') predNums.push(e.y);
    for (const r of predPayload.readouts ?? []) predNums.push(...extractNumbers(r.value));
  } else if (goldPayload.archetype === 'table_bit_layout') {
    if (typeof goldPayload.bitWidth === 'number') goldNums.push(goldPayload.bitWidth);
    if (typeof predPayload.bitWidth === 'number') predNums.push(predPayload.bitWidth);
    goldNums.push(...extractNumbers(goldPayload.markdownTable));
    predNums.push(...extractNumbers(predPayload.markdownTable));
  }
  if (!predNums.length && !goldNums.length) return false;
  if (predNums.length !== goldNums.length) return true;
  const used = new Uint8Array(goldNums.length);
  for (const pv of predNums) {
    let matched = false;
    for (let j = 0; j < goldNums.length; j += 1) {
      if (!used[j] && Math.abs(pv - goldNums[j]) <= Math.max(1e-6, relTol * Math.abs(goldNums[j]))) {
        used[j] = 1;
        matched = true;
        break;
      }
    }
    if (!matched) return true;
  }
  return false;
}
