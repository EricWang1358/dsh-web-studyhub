// @ts-check
/* Fast-Path 0 native vector bypass detection (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports.
   Strictly enforces closed-loop completeness (02-algo-eval-tuning.md §1.1); non-closed composites
   return `eligible: false` with a `structuralScaffoldHint` for Dual-View VLM extraction. */

import { isPlainObject } from '../shared/primitives.js';
import { synthesizeMermaidFromIr } from './mermaid-check.js';
import { sha256Hex } from './schema.js';
import { canonicalJson } from './tuned-defaults.js';

/** @param {Record<string, unknown>} core */
const digestBaseline = (core) => sha256Hex(canonicalJson(core));

/**
 * Parse simple LaTeX tikzpicture nodes/edges; falls back to spatial_schematic when no edges exist.
 * @param {string} latex
 */
function buildLatexTikzIr(latex) {
  /** @type {Array<{ id: string, label: string }>} */
  const nodes = [];
  const seen = new Set();
  const nodeRe = /\\node(?:\[[^\]]*\])?\s*\(([^)]+)\)[^{;]*\{([^}]*)\}/g;
  let m;
  while ((m = nodeRe.exec(latex)) !== null) {
    const id = m[1].trim();
    const label = m[2].replace(/\s+/g, ' ').trim() || id;
    if (id && !seen.has(id)) {
      seen.add(id);
      nodes.push({ id, label });
    }
  }
  /** @type {Array<{ from: string, to: string, guard?: string, directed: boolean }>} */
  const edges = [];
  const drawRe = /\\draw(?:\[[^\]]*\])?\s*\(([^)]+)\)\s*--(?:\s*node(?:\[[^\]]*\])?\s*\{([^}]*)\})?\s*\(([^)]+)\)/g;
  while ((m = drawRe.exec(latex)) !== null) {
    const from = m[1].trim();
    const guard = (m[2] || '').replace(/\s+/g, ' ').trim();
    const to = m[3].trim();
    if (!seen.has(from)) { seen.add(from); nodes.push({ id: from, label: from }); }
    if (!seen.has(to)) { seen.add(to); nodes.push({ id: to, label: to }); }
    edges.push({ from, to, ...(guard ? { guard } : {}), directed: true });
  }

  const payload = edges.length > 0
    ? {
        archetype: /** @type {'flowchart'} */ ('flowchart'),
        mermaid: synthesizeMermaidFromIr({ archetype: 'flowchart', nodes, edges }),
        graph: { nodes, edges },
      }
    : {
        archetype: /** @type {'spatial_schematic'} */ ('spatial_schematic'),
        components: nodes.length > 0 ? nodes : [{ id: 'tikz_1', label: 'TikZ Vector Diagram' }],
        spatialRelations: [],
        callouts: [],
      };

  const summary1L = nodes.length > 0
    ? `TikZ vector diagram (${nodes.length} elements, ${edges.length} edges)`.slice(0, 160)
    : 'TikZ native vector diagram';
  const assertions = edges.slice(0, 6).map((e, idx) => ({
    id: `A${idx + 1}`,
    statement: `${e.from} connects to ${e.to}${e.guard ? ` when ${e.guard}` : ''}`,
    highlightPath: `${e.from} --[${e.guard || 'edge'}]--> ${e.to}`,
  }));
  const core = { confidence: 0.95, summary1L, assertions, payload };
  return { ...core, digest: digestBaseline(core) };
}

/**
 * Parse numeric series from OOXML `<c:chart>` XML.
 * @param {string} xml
 */
function parseOoxmlChartSeries(xml) {
  /** @type {Array<{ name: string, points: Array<{ x: string | number, y: number }> }>} */
  const series = [];
  const serRe = /<c:ser\b[^>]*>([\s\S]*?)<\/c:ser>/gi;
  let serMatch;
  let sIdx = 0;
  while ((serMatch = serRe.exec(xml)) !== null) {
    sIdx += 1;
    const block = serMatch[1];
    const nameMatch = /<c:tx\b[^>]*>[\s\S]*?<c:v>([^<]+)<\/c:v>[\s\S]*?<\/c:tx>/i.exec(block);
    const name = nameMatch ? nameMatch[1].trim() : `Series ${sIdx}`;
    /** @type {string[]} */
    const cats = [];
    const catBlock = /<c:cat\b[^>]*>([\s\S]*?)<\/c:cat>/i.exec(block);
    if (catBlock) {
      for (const cm of catBlock[1].matchAll(/<c:v>([^<]+)<\/c:v>/gi)) cats.push(cm[1].trim());
    }
    const valBlock = /<c:val\b[^>]*>([\s\S]*?)<\/c:val>/i.exec(block);
    if (!valBlock) return null;
    /** @type {Array<{ x: string | number, y: number }>} */
    const points = [];
    let pIdx = 0;
    for (const vm of valBlock[1].matchAll(/<c:v>([^<]+)<\/c:v>/gi)) {
      const num = Number(vm[1].trim());
      if (!Number.isFinite(num)) return null;
      points.push({ x: cats[pIdx] ?? pIdx + 1, y: num });
      pIdx += 1;
    }
    if (!points.length) return null;
    series.push({ name, points });
  }
  return series.length > 0 ? series : null;
}

/**
 * Fast-Path 0 native vector bypass detection (02-algo-eval-tuning.md §1.1):
 * 1. LaTeX pure `tikzpicture` without `\includegraphics`
 * 2. OOXML `<c:chart>` with complete numeric series
 * 3. PPTX closed vector flowchart (`cxnSp >= 1 && unconnectedArrowOrLineShapes === 0 && embeddedRasters === 0 && allTextBoxesBound === true`)
 * @param {Record<string, unknown>} input
 */
export function detectFastPath0(input) {
  if (!isPlainObject(input)) {
    return { eligible: false, reason: 'invalid-input', structuralScaffoldHint: null };
  }

  if (input.kind === 'latex' || typeof input.latex === 'string') {
    const latex = typeof input.latex === 'string' ? input.latex : '';
    const hasTikz = /\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/.test(latex);
    const hasIncludeGraphics = input.hasIncludeGraphics === true || /\\includegraphics\b/.test(latex);
    if (hasTikz && !hasIncludeGraphics) {
      return {
        eligible: true,
        sourceKind: 'latex-tikzpicture',
        extractionPath: 'fast-path-0',
        viewMode: 'fast-path-0',
        ir: buildLatexTikzIr(latex),
      };
    }
    return {
      eligible: false,
      reason: hasIncludeGraphics ? 'latex-contains-includegraphics' : 'latex-not-tikzpicture',
      structuralScaffoldHint: hasTikz ? { kind: 'latex-composite', hasIncludeGraphics } : null,
    };
  }

  if (input.kind === 'ooxml-chart' || typeof input.chartXml === 'string' || Array.isArray(input.chartSeries)) {
    const xml = typeof input.chartXml === 'string' ? input.chartXml : '';
    const hasChartRoot = xml ? /<c:chart\b/i.test(xml) : true;
    const rawSeries = Array.isArray(input.chartSeries)
      ? input.chartSeries
      : (hasChartRoot && xml ? parseOoxmlChartSeries(xml) : null);
    const hasFullNumericSeries = Boolean(
      hasChartRoot && Array.isArray(rawSeries) && rawSeries.length > 0
      && rawSeries.every((s) => isPlainObject(s) && Array.isArray(s.points) && s.points.length > 0
        && s.points.every((pt) => isPlainObject(pt) && typeof pt.y === 'number' && Number.isFinite(pt.y))),
    );
    if (hasFullNumericSeries && rawSeries) {
      const series = rawSeries.map((s, idx) => ({
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Series ${idx + 1}`,
        points: s.points.map((pt, pIdx) => ({
          x: typeof pt.x === 'string' || (typeof pt.x === 'number' && Number.isFinite(pt.x)) ? pt.x : pIdx + 1,
          y: Number(pt.y),
        })),
      }));
      /** @type {Array<{ series: string, kind: 'min' | 'max' | 'inflection', x: string | number, y: number }>} */
      const extrema = [];
      for (const s of series) {
        let minPt = s.points[0];
        let maxPt = s.points[0];
        for (const pt of s.points) {
          if (pt.y < minPt.y) minPt = pt;
          if (pt.y > maxPt.y) maxPt = pt;
        }
        extrema.push({ series: s.name, kind: 'min', x: minPt.x, y: minPt.y });
        extrema.push({ series: s.name, kind: 'max', x: maxPt.x, y: maxPt.y });
      }
      const axesIn = isPlainObject(input.axes) ? /** @type {Record<string, unknown>} */ (input.axes) : {};
      const payload = {
        archetype: /** @type {'chart_plot'} */ ('chart_plot'),
        axes: {
          xLabel: typeof axesIn.xLabel === 'string' ? axesIn.xLabel : 'X',
          ...(typeof axesIn.xUnit === 'string' ? { xUnit: axesIn.xUnit } : {}),
          yLabel: typeof axesIn.yLabel === 'string' ? axesIn.yLabel : 'Y',
          ...(typeof axesIn.yUnit === 'string' ? { yUnit: axesIn.yUnit } : {}),
        },
        series,
        extrema,
        trends: [],
        readouts: extrema.slice(0, 4).map((ex) => ({ label: `${ex.series} ${ex.kind}`, value: `${ex.y} @ ${ex.x}` })),
      };
      const core = {
        confidence: 1,
        summary1L: `OOXML chart with ${series.length} numeric series`.slice(0, 160),
        assertions: extrema.slice(0, 4).map((ex, i) => ({
          id: `A${i + 1}`,
          statement: `${ex.series} reaches ${ex.kind} ${ex.y} at ${ex.x}`,
        })),
        payload,
      };
      return { eligible: true, sourceKind: 'ooxml-chart', extractionPath: 'fast-path-0', viewMode: 'fast-path-0', ir: { ...core, digest: digestBaseline(core) } };
    }
    return {
      eligible: false,
      reason: 'ooxml-chart-incomplete',
      structuralScaffoldHint: { kind: 'ooxml-chart', hasChartRoot, seriesCount: Array.isArray(rawSeries) ? rawSeries.length : 0 },
    };
  }

  if (input.kind === 'pptx-vector' || input.cxnSp !== undefined) {
    const cxnSp = Number(input.cxnSp ?? 0);
    const unconnectedArrowOrLineShapes = Number(input.unconnectedArrowOrLineShapes ?? 0);
    const embeddedRasters = Number(input.embeddedRasters ?? 0);
    const allTextBoxesBound = input.allTextBoxesBound === true;
    const nodes = Array.isArray(input.nodes) ? input.nodes : [];
    const edges = Array.isArray(input.edges) ? input.edges : [];
    const isClosed = cxnSp >= 1 && unconnectedArrowOrLineShapes === 0 && embeddedRasters === 0 && allTextBoxesBound;
    if (isClosed) {
      const cleanNodes = nodes.length > 0
        ? nodes.map((n, i) => ({
            id: typeof n?.id === 'string' && n.id.trim() ? n.id.trim() : `n_${i + 1}`,
            label: typeof n?.label === 'string' ? n.label : String(n?.id ?? `Node ${i + 1}`),
            ...(typeof n?.kind === 'string' ? { kind: n.kind } : {}),
          }))
        : [{ id: 'n_1', label: 'Start' }, { id: 'n_2', label: 'End' }];
      const cleanEdges = edges.length > 0
        ? edges.map((e) => ({
            from: String(e?.from ?? cleanNodes[0].id),
            to: String(e?.to ?? cleanNodes[cleanNodes.length - 1].id),
            ...(typeof e?.guard === 'string' && e.guard.trim() ? { guard: e.guard.trim() } : {}),
            directed: e?.directed !== false,
          }))
        : [{ from: cleanNodes[0].id, to: cleanNodes[cleanNodes.length - 1].id, directed: true }];
      const payload = {
        archetype: /** @type {'flowchart'} */ ('flowchart'),
        mermaid: synthesizeMermaidFromIr({ archetype: 'flowchart', nodes: cleanNodes, edges: cleanEdges }),
        graph: { nodes: cleanNodes, edges: cleanEdges },
      };
      const core = {
        confidence: 0.98,
        summary1L: `PPTX vector flowchart (${cleanNodes.length} nodes, ${cleanEdges.length} edges)`.slice(0, 160),
        assertions: cleanEdges.slice(0, 6).map((e, idx) => ({
          id: `A${idx + 1}`,
          statement: `${e.from} leads to ${e.to}${e.guard ? ` under ${e.guard}` : ''}`,
          highlightPath: `${e.from} --[${e.guard || 'next'}]--> ${e.to}`,
        })),
        payload,
      };
      return { eligible: true, sourceKind: 'pptx-vector', extractionPath: 'fast-path-0', viewMode: 'fast-path-0', ir: { ...core, digest: digestBaseline(core) } };
    }
    return {
      eligible: false,
      reason: 'pptx-non-closed-composite',
      structuralScaffoldHint: {
        kind: 'pptx-composite',
        cxnSp,
        unconnectedArrowOrLineShapes,
        embeddedRasters,
        allTextBoxesBound,
        nodes,
        edges,
        textLabels: Array.isArray(input.textLabels) ? input.textLabels : [],
      },
    };
  }

  return { eligible: false, reason: 'unsupported-fast-path-source', structuralScaffoldHint: null };
}
