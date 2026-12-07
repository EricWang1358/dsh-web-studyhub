// @ts-check
/* Pure JS deterministic Mermaid syntax & safety validator + IR-to-Mermaid synthesizer (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero ui/* imports.
   Limits and grammar strictly aligned with ui/study-diagram-render.js:8-11 & 86-460. */

import { isPlainObject } from '../shared/primitives.js';

export const MERMAID_LIMITS = Object.freeze({
  MAX_NODES: 40,
  MAX_EDGES: 80,
  MAX_PARTICIPANTS: 12,
  MAX_STEPS: 36,
});

const FLOW_HEADER_RE = /^(?:flowchart|graph)(?:\s+(TD|TB|BT|LR|RL))?\s*;?$/i;
const FLOW_IGNORE_RE = /^(?:classDef|class|style|linkStyle|direction)\b/i;
const SUBGRAPH_START_RE = /^subgraph\b(.*)$/i;
const STATE_HEADER_RE = /^stateDiagram(?:-v2)?\s*;?$/i;
const STATE_ALIAS_RE = /^state\s+"([^"]+)"\s+as\s+([\p{L}\p{N}_][\p{L}\p{N}_.-]*)$/iu;
const STATE_EDGE_RE = /^(\[\*\]|[\p{L}\p{N}_][\p{L}\p{N}_.-]*)\s*-->\s*(\[\*\]|[\p{L}\p{N}_][\p{L}\p{N}_.-]*)(?:\s*:\s*(.+))?$/u;
const STATE_DESC_RE = /^([\p{L}\p{N}_][\p{L}\p{N}_.-]*)\s*:\s*(.+)$/u;
const STATE_DIR_RE = /^direction\s+(TD|TB|BT|LR|RL)$/i;
const SEQ_HEADER_RE = /^sequenceDiagram\s*;?$/i;
const SEQ_PARTICIPANT_RE = /^(?:participant|actor)\s+([\p{L}\p{N}_][\p{L}\p{N}_.-]*)(?:\s+as\s+(.+))?$/iu;
const SEQ_MSG_RE = /^([\p{L}\p{N}_][\p{L}\p{N}_.-]*)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))([+-])?\s*([\p{L}\p{N}_][\p{L}\p{N}_.-]*)\s*:\s*(.*)$/u;
const SEQ_NOTE_RE = /^note\s+(left of|right of|over)\s+([\p{L}\p{N}_.-]+(?:\s*,\s*[\p{L}\p{N}_.-]+)?)\s*:\s*(.+)$/iu;
const SEQ_IGNORE_RE = /^(?:autonumber|activate\b|deactivate\b|loop\b|alt\b|else\b|opt\b|par\b|and\b|end$|rect\b)/i;
const NODE_ID_RE = /^([\p{L}\p{N}_][\p{L}\p{N}_.-]*)/u;

const SHAPE_DELIMS = [
  ['([', '])', 'stadium'], ['((', '))', 'circle'], ['[[', ']]', 'rect'],
  ['[(', ')]', 'rect'], ['[', ']', 'rect'], ['(', ')', 'round'], ['{', '}', 'diamond'],
];

const EDGE_TOKENS = [
  { re: /^-\.\s+([^.\n][^-\n]*?)\s+\.->/, arrow: true },
  { re: /^--\s+([^-\n>][^-\n]*?)\s+-->/, arrow: true },
  { re: /^==\s+([^=\n>][^=\n]*?)\s+==>/, arrow: true },
  { re: /^-\.->(?:\|([^|\n]+)\|)?/, arrow: true },
  { re: /^==+>(?:\|([^|\n]+)\|)?/, arrow: true },
  { re: /^--+>(?:\|([^|\n]+)\|)?/, arrow: true },
  { re: /^-\.-(?:\|([^|\n]+)\|)?/, arrow: false },
  { re: /^===+(?:\|([^|\n]+)\|)?/, arrow: false },
  { re: /^---+(?:\|([^|\n]+)\|)?/, arrow: false },
];

const UNSAFE_PATTERNS = [
  { code: 'unsafe-script-tag', re: /<\s*\/?\s*script\b/i, message: 'Disallowed <script> tag in Mermaid source' },
  { code: 'unsafe-javascript-uri', re: /\bjavascript\s*:/i, message: 'Disallowed javascript: URI in Mermaid source' },
  { code: 'unsafe-vbscript-uri', re: /\bvbscript\s*:/i, message: 'Disallowed vbscript: URI in Mermaid source' },
  { code: 'unsafe-data-html', re: /\bdata\s*:\s*text\/html/i, message: 'Disallowed data:text/html URI in Mermaid source' },
  { code: 'unsafe-event-handler', re: /\bon[a-z]+\s*=/i, message: 'Disallowed inline HTML event handler in Mermaid source' },
  { code: 'unsafe-click-directive', re: /(?:^|[;\n])\s*click\s+/im, message: 'Disallowed click directive in Mermaid source' },
  { code: 'unsafe-html-tag', re: /<(?!\/?br\s*\/?>)[a-z!/?][^>]*>/i, message: 'Disallowed raw HTML tag in Mermaid source' },
];

/** @param {string} text */
function unquote(text) {
  const s = String(text ?? '').trim();
  return s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
    ? s.slice(1, -1).trim()
    : s;
}

/** @param {string} line @param {boolean} [isStateDiagram] */
function checkLineBalance(line, isStateDiagram = false) {
  const text = isStateDiagram ? line.replace(/\[\*\]/g, '__STAR__') : line;
  /** @type {string[]} */
  const stack = [];
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '(' || ch === '{') stack.push(ch);
    else if (ch === ']' || ch === ')' || ch === '}') {
      const top = stack.pop();
      if (!((top === '[' && ch === ']') || (top === '(' && ch === ')') || (top === '{' && ch === '}'))) {
        return `Unbalanced bracket '${ch}'`;
      }
    }
  }
  if (quote) return `Unclosed quote ${quote}`;
  if (stack.length > 0) return `Unclosed bracket '${stack[stack.length - 1]}'`;
  return null;
}

/** @param {string} segment */
function parseNodeToken(segment) {
  const s = segment.trim();
  const idMatch = s ? NODE_ID_RE.exec(s) : null;
  if (!idMatch) return null;
  const id = idMatch[1];
  const rest = s.slice(id.length).trim();
  if (!rest) return { id, label: null, shape: null };
  for (const [open, close, shape] of SHAPE_DELIMS) {
    if (rest.startsWith(open) && rest.endsWith(close) && rest.length >= open.length + close.length) {
      const label = unquote(rest.slice(open.length, rest.length - close.length));
      return label ? { id, label, shape } : null;
    }
  }
  return null;
}

/** @param {string} segment */
function splitAmpersand(segment) {
  /** @type {string[]} */
  const parts = [];
  let cur = '', quote = '', depth = 0;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      cur += ch;
      if (ch === quote && segment[i - 1] !== '\\') quote = '';
    } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === '[' || ch === '(' || ch === '{') { depth += 1; cur += ch; }
    else if (ch === ']' || ch === ')' || ch === '}') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (ch === '&' && depth === 0) { parts.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** @param {string} line */
function splitFlowChain(line) {
  /** @type {Array<{ kind: 'nodes', raw: string, parsed?: Array<{ id: string, label: string | null, shape: string | null }> } | { kind: 'edge', arrow: boolean }>} */
  const items = [];
  let cur = '', quote = '', depth = 0, i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (quote) {
      cur += ch;
      if (ch === quote && line[i - 1] !== '\\') quote = '';
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; i += 1; continue; }
    if (ch === '[' || ch === '(' || ch === '{') { depth += 1; cur += ch; i += 1; continue; }
    if (ch === ']' || ch === ')' || ch === '}') { depth = Math.max(0, depth - 1); cur += ch; i += 1; continue; }
    if (depth === 0 && (ch === '-' || ch === '=')) {
      const slice = line.slice(i);
      const spec = EDGE_TOKENS.find((t) => t.re.test(slice));
      const m = spec ? spec.re.exec(slice) : null;
      if (spec && m) {
        items.push({ kind: 'nodes', raw: cur.trim() });
        items.push({ kind: 'edge', arrow: spec.arrow });
        cur = '';
        i += m[0].length;
        continue;
      }
    }
    cur += ch;
    i += 1;
  }
  if (cur.trim()) items.push({ kind: 'nodes', raw: cur.trim() });
  return items;
}

/**
 * @param {string[]} lines
 * @param {{ maxNodes: number, maxEdges: number }} limits
 * @param {Array<{ code: string, line?: number, message: string }>} errors
 */
function validateFlowchart(lines, limits, errors) {
  const nodes = new Map();
  let edgeCount = 0, directedEdgeCount = 0, subgraphDepth = 0;

  /** @param {{ id: string, label: string | null, shape: string | null }} spec */
  const ensureNode = (spec) => {
    const prev = nodes.get(spec.id);
    if (!prev) nodes.set(spec.id, { id: spec.id, label: spec.label || spec.id, shape: spec.shape || 'rect' });
    else {
      if (spec.label) prev.label = spec.label;
      if (spec.shape) prev.shape = spec.shape;
    }
  };

  for (let idx = 1; idx < lines.length; idx += 1) {
    const rawLine = lines[idx].replace(/%%.*$/, '').trim().replace(/;$/, '').trim();
    if (!rawLine || FLOW_IGNORE_RE.test(rawLine)) continue;
    const balanceErr = checkLineBalance(rawLine, false);
    if (balanceErr) { errors.push({ code: 'unbalanced-delimiters', line: idx + 1, message: balanceErr }); continue; }
    if (/^end$/i.test(rawLine)) {
      if (subgraphDepth <= 0) errors.push({ code: 'unexpected-end', line: idx + 1, message: 'Unexpected "end" without open subgraph' });
      else subgraphDepth -= 1;
      continue;
    }
    if (SUBGRAPH_START_RE.test(rawLine)) { subgraphDepth += 1; continue; }

    const tokens = splitFlowChain(rawLine);
    if (!tokens.length || (tokens.length > 1 && tokens.length % 2 === 0)) {
      errors.push({ code: 'invalid-statement', line: idx + 1, message: `Invalid flowchart statement: ${rawLine}` });
      continue;
    }
    let bad = false;
    for (let t = 0; t < tokens.length; t += 2) {
      const tok = tokens[t];
      const parts = tok.kind === 'nodes' ? splitAmpersand(tok.raw) : [];
      const parsedList = parts.map(parseNodeToken);
      if (!parts.length || parsedList.some((p) => !p)) { bad = true; break; }
      const cleanList = /** @type {Array<{ id: string, label: string | null, shape: string | null }>} */ (parsedList);
      for (const parsed of cleanList) ensureNode(parsed);
      if (tok.kind === 'nodes') tok.parsed = cleanList;
    }
    if (bad) { errors.push({ code: 'invalid-node-or-edge', line: idx + 1, message: `Malformed flowchart node/edge: ${rawLine}` }); continue; }

    for (let t = 1; t < tokens.length; t += 2) {
      const edgeTok = tokens[t], left = tokens[t - 1], right = tokens[t + 1];
      if (edgeTok.kind !== 'edge' || left.kind !== 'nodes' || right.kind !== 'nodes' || !left.parsed || !right.parsed) {
        errors.push({ code: 'invalid-edge', line: idx + 1, message: `Malformed edge chain: ${rawLine}` });
        break;
      }
      const added = left.parsed.length * right.parsed.length;
      edgeCount += added;
      if (edgeTok.arrow) directedEdgeCount += added;
    }
  }

  if (subgraphDepth > 0) errors.push({ code: 'unclosed-subgraph', message: 'Unclosed subgraph block' });
  if (nodes.size === 0 || (edgeCount === 0 && [...nodes.values()].every((n) => n.label === n.id && n.shape === 'rect'))) {
    errors.push({ code: 'empty-graph', message: 'Flowchart must contain at least one edge or shaped node' });
  }
  if (nodes.size > limits.maxNodes) errors.push({ code: 'max-nodes-exceeded', message: `Node count (${nodes.size}) exceeds limit (${limits.maxNodes})` });
  if (edgeCount > limits.maxEdges) errors.push({ code: 'max-edges-exceeded', message: `Edge count (${edgeCount}) exceeds limit (${limits.maxEdges})` });
  return { nodes: nodes.size, edges: edgeCount, directedEdges: directedEdgeCount, participants: 0, steps: 0 };
}

/**
 * @param {string[]} lines
 * @param {{ maxNodes: number, maxEdges: number }} limits
 * @param {Array<{ code: string, line?: number, message: string }>} errors
 */
function validateStateDiagram(lines, limits, errors) {
  const nodes = new Set();
  let edgeCount = 0;
  for (let idx = 1; idx < lines.length; idx += 1) {
    const rawLine = lines[idx].replace(/%%.*$/, '').trim().replace(/;$/, '').trim();
    if (!rawLine || /^note\b/i.test(rawLine) || STATE_DIR_RE.test(rawLine)) continue;
    const balanceErr = checkLineBalance(rawLine, true);
    if (balanceErr) { errors.push({ code: 'unbalanced-delimiters', line: idx + 1, message: balanceErr }); continue; }
    const alias = STATE_ALIAS_RE.exec(rawLine);
    if (alias) { nodes.add(alias[2]); continue; }
    const edge = STATE_EDGE_RE.exec(rawLine);
    if (edge) {
      nodes.add(edge[1] === '[*]' ? '__start__' : edge[1]);
      nodes.add(edge[2] === '[*]' ? '__end__' : edge[2]);
      edgeCount += 1;
      continue;
    }
    const desc = STATE_DESC_RE.exec(rawLine);
    if (desc) { nodes.add(desc[1]); continue; }
    errors.push({ code: 'invalid-state-statement', line: idx + 1, message: `Invalid state diagram line: ${rawLine}` });
  }
  if (nodes.size === 0 || edgeCount === 0) errors.push({ code: 'empty-graph', message: 'State diagram must contain at least one transition' });
  if (nodes.size > limits.maxNodes) errors.push({ code: 'max-nodes-exceeded', message: `State count (${nodes.size}) exceeds limit (${limits.maxNodes})` });
  if (edgeCount > limits.maxEdges) errors.push({ code: 'max-edges-exceeded', message: `Transition count (${edgeCount}) exceeds limit (${limits.maxEdges})` });
  return { nodes: nodes.size, edges: edgeCount, directedEdges: edgeCount, participants: 0, steps: 0 };
}

/**
 * @param {string[]} lines
 * @param {{ maxParticipants: number, maxSteps: number }} limits
 * @param {Array<{ code: string, line?: number, message: string }>} errors
 */
function validateSequenceDiagram(lines, limits, errors) {
  const participants = new Set();
  let stepCount = 0;
  for (let idx = 1; idx < lines.length; idx += 1) {
    const rawLine = lines[idx].replace(/%%.*$/, '').trim();
    if (!rawLine || SEQ_IGNORE_RE.test(rawLine)) continue;
    const balanceErr = checkLineBalance(rawLine, false);
    if (balanceErr) { errors.push({ code: 'unbalanced-delimiters', line: idx + 1, message: balanceErr }); continue; }
    const part = SEQ_PARTICIPANT_RE.exec(rawLine);
    if (part) { participants.add(part[1]); continue; }
    const note = SEQ_NOTE_RE.exec(rawLine);
    if (note) {
      for (const target of note[2].split(',').map((t) => t.trim()).filter(Boolean)) participants.add(target);
      stepCount += 1;
      continue;
    }
    const msg = SEQ_MSG_RE.exec(rawLine);
    if (msg) { participants.add(msg[1]); participants.add(msg[4]); stepCount += 1; continue; }
    errors.push({ code: 'invalid-sequence-statement', line: idx + 1, message: `Invalid sequence diagram line: ${rawLine}` });
  }
  if (participants.size === 0 || stepCount === 0) errors.push({ code: 'empty-graph', message: 'Sequence diagram must contain at least one participant and message' });
  if (participants.size > limits.maxParticipants) errors.push({ code: 'max-participants-exceeded', message: `Participant count (${participants.size}) exceeds limit (${limits.maxParticipants})` });
  if (stepCount > limits.maxSteps) errors.push({ code: 'max-steps-exceeded', message: `Step count (${stepCount}) exceeds limit (${limits.maxSteps})` });
  return { nodes: participants.size, edges: stepCount, directedEdges: stepCount, participants: participants.size, steps: stepCount };
}

/**
 * Deterministic Mermaid syntax & safety validator aligned with `ui/study-diagram-render.js`.
 * @param {unknown} source
 * @param {{ maxNodes?: number, maxEdges?: number, maxParticipants?: number, maxSteps?: number }} [opts]
 */
export function checkMermaid(source, opts = {}) {
  const emptyStats = { nodes: 0, edges: 0, directedEdges: 0, participants: 0, steps: 0 };
  if (typeof source !== 'string' || !source.trim()) {
    return { ok: false, kind: /** @type {'flowchart' | 'state' | 'sequence' | null} */ (null), errors: [{ code: 'empty-source', message: 'Mermaid source must be a non-empty string' }], stats: emptyStats };
  }

  /** @type {Array<{ code: string, line?: number, message: string }>} */
  const errors = [];
  for (const rule of UNSAFE_PATTERNS) {
    if (rule.re.test(source)) errors.push({ code: rule.code, message: rule.message });
  }

  const lines = source.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  if (!lines.length) {
    errors.push({ code: 'empty-source', message: 'Mermaid source contains no statements' });
    return { ok: false, kind: null, errors, stats: emptyStats };
  }

  const limits = {
    maxNodes: opts.maxNodes ?? MERMAID_LIMITS.MAX_NODES,
    maxEdges: opts.maxEdges ?? MERMAID_LIMITS.MAX_EDGES,
    maxParticipants: opts.maxParticipants ?? MERMAID_LIMITS.MAX_PARTICIPANTS,
    maxSteps: opts.maxSteps ?? MERMAID_LIMITS.MAX_STEPS,
  };

  /** @type {'flowchart' | 'state' | 'sequence' | null} */
  let kind = null;
  let stats = emptyStats;
  if (FLOW_HEADER_RE.test(lines[0])) { kind = 'flowchart'; stats = validateFlowchart(lines, limits, errors); }
  else if (STATE_HEADER_RE.test(lines[0])) { kind = 'state'; stats = validateStateDiagram(lines, limits, errors); }
  else if (SEQ_HEADER_RE.test(lines[0])) { kind = 'sequence'; stats = validateSequenceDiagram(lines, limits, errors); }
  else errors.push({ code: 'unsupported-header', line: 1, message: `Unsupported Mermaid diagram header: ${lines[0]}` });

  return { ok: errors.length === 0, kind, errors, stats };
}

/**
 * Sanitize a node/edge label for safe deterministic Mermaid synthesis.
 * @param {unknown} text
 * @param {string} [fallback]
 * @returns {string}
 */
export function sanitizeMermaidLabel(text, fallback = 'Node') {
  const cleaned = String(text ?? '')
    .replace(/<\s*\/?\s*script[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\b(?:javascript|vbscript)\s*:/gi, '')
    .replace(/["'`|[\]{}()\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

/** @param {unknown} rawId @param {number} index */
function sanitizeMermaidId(rawId, index) {
  const cleaned = String(rawId ?? '').trim().replace(/[^\p{L}\p{N}_.-]+/gu, '_').replace(/^[^_\p{L}\p{N}]+/u, '');
  if (!cleaned || /^(?:end|subgraph|graph|flowchart|state|participant|actor|note)$/i.test(cleaned)) return `n_${index + 1}`;
  return cleaned;
}

/**
 * Deterministically synthesize valid Mermaid markup from a `VisualIrBaselineV1`, `ArchetypePayload`,
 * or `{ archetype?, direction?, nodes, edges }` graph object.
 * @param {Record<string, unknown>} irOrGraph
 * @param {{ archetype?: 'flowchart' | 'state' | 'sequence', direction?: 'TD' | 'LR' | 'BT' | 'RL' }} [opts]
 * @returns {string}
 */
export function synthesizeMermaidFromIr(irOrGraph, opts = {}) {
  if (!isPlainObject(irOrGraph)) throw new TypeError('synthesizeMermaidFromIr requires a plain object');
  const container = /** @type {Record<string, unknown>} */ (irOrGraph);
  const payload = isPlainObject(container.payload) ? /** @type {Record<string, unknown>} */ (container.payload) : container;
  const graph = isPlainObject(payload.graph) ? /** @type {Record<string, unknown>} */ (payload.graph) : payload;

  const rawArchetype = opts.archetype ?? payload.archetype ?? container.archetype ?? 'flowchart';
  const archetype = rawArchetype === 'state' || rawArchetype === 'sequence' ? rawArchetype : 'flowchart';
  const direction = opts.direction === 'LR' || opts.direction === 'BT' || opts.direction === 'RL' ? opts.direction : 'TD';

  const rawNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const maxNodes = archetype === 'sequence' ? MERMAID_LIMITS.MAX_PARTICIPANTS : MERMAID_LIMITS.MAX_NODES;
  const maxEdges = archetype === 'sequence' ? MERMAID_LIMITS.MAX_STEPS : MERMAID_LIMITS.MAX_EDGES;

  /** @type {Map<string, { safeId: string, label: string, kind?: string }>} */
  const idMap = new Map();
  const usedSafeIds = new Set();

  /** @param {unknown} rawId @param {unknown} rawLabel @param {unknown} rawKind */
  const registerNode = (rawId, rawLabel, rawKind) => {
    const key = String(rawId ?? '').trim();
    if (!key) return null;
    const existing = idMap.get(key);
    if (existing) return existing;
    if (idMap.size >= maxNodes) return null;
    let safeId = sanitizeMermaidId(key, idMap.size);
    let suffix = 2;
    while (usedSafeIds.has(safeId)) { safeId = `${sanitizeMermaidId(key, idMap.size)}_${suffix}`; suffix += 1; }
    usedSafeIds.add(safeId);
    const entry = { safeId, label: sanitizeMermaidLabel(rawLabel ?? key, safeId), kind: typeof rawKind === 'string' ? rawKind : undefined };
    idMap.set(key, entry);
    return entry;
  };

  for (const item of rawNodes) {
    if (isPlainObject(item)) registerNode(item.id, item.label, item.kind);
  }

  /** @type {Array<{ from: string, to: string, guard: string, directed: boolean }>} */
  const cleanEdges = [];
  for (const item of rawEdges) {
    if (cleanEdges.length >= maxEdges || !isPlainObject(item)) continue;
    const fromEntry = registerNode(item.from, item.from, undefined);
    const toEntry = registerNode(item.to, item.to, undefined);
    if (!fromEntry || !toEntry) continue;
    cleanEdges.push({
      from: fromEntry.safeId,
      to: toEntry.safeId,
      guard: item.guard ? sanitizeMermaidLabel(item.guard, '') : '',
      directed: item.directed !== false,
    });
  }

  if (archetype === 'sequence') {
    const out = ['sequenceDiagram'];
    for (const node of idMap.values()) out.push(`  ${node.kind === 'actor' ? 'actor' : 'participant'} ${node.safeId} as ${node.label}`);
    for (const edge of cleanEdges) out.push(`  ${edge.from}${edge.directed ? '->>' : '-->'}${edge.to}: ${edge.guard || 'message'}`);
    return out.join('\n');
  }

  if (archetype === 'state') {
    const out = ['stateDiagram-v2'];
    if (direction !== 'TD') out.push(`  direction ${direction}`);
    for (const node of idMap.values()) {
      if (node.label !== node.safeId) out.push(`  state "${node.label}" as ${node.safeId}`);
    }
    for (const edge of cleanEdges) out.push(`  ${edge.from} --> ${edge.to}${edge.guard ? ` : ${edge.guard}` : ''}`);
    return out.join('\n');
  }

  const out = [`flowchart ${direction}`];
  for (const node of idMap.values()) {
    const q = `"${node.label}"`;
    if (node.kind === 'start' || node.kind === 'end') out.push(`  ${node.safeId}([${q}])`);
    else if (node.kind === 'decision') out.push(`  ${node.safeId}{${q}}`);
    else if (node.kind === 'state') out.push(`  ${node.safeId}(${q})`);
    else out.push(`  ${node.safeId}[${q}]`);
  }
  for (const edge of cleanEdges) {
    out.push(`  ${edge.from} ${edge.directed ? '-->' : '---'}${edge.guard ? `|"${edge.guard}"|` : ''} ${edge.to}`);
  }
  return out.join('\n');
}
