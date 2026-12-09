/* ---------- Deterministic Pre-Repair & Scientific Sandbox Math Expression Normalizer ---------- */

const normToolKey = value => String(value ?? '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

function resolveCanonicalTool(rawPick, tools) {
  if (typeof rawPick !== 'string' || !Array.isArray(tools) || !tools.length) return null;
  if (tools.includes(rawPick)) return { tool: rawPick, changed: false };
  const trimmed = rawPick.trim();
  if (!trimmed) return null;
  if (tools.includes(trimmed)) return { tool: trimmed, changed: true };

  const lower = trimmed.toLowerCase();
  const ciHit = tools.find(t => typeof t === 'string' && t.trim().toLowerCase() === lower);
  if (ciHit) return { tool: ciHit, changed: true };

  const key = normToolKey(trimmed);
  if (key) {
    const keyHits = tools.filter(t => typeof t === 'string' && normToolKey(t) === key);
    if (keyHits.length === 1) return { tool: keyHits[0], changed: true };
  }

  if (trimmed.length >= 3) {
    const subHits = tools.filter(t => {
      if (typeof t !== 'string') return false;
      const tl = t.trim().toLowerCase();
      return tl.includes(lower) || lower.includes(tl);
    });
    if (subHits.length === 1) return { tool: subHits[0], changed: true };
  }
  return null;
}

function clampOffByOneLines(lines, lineCount, fixes, label) {
  if (!Array.isArray(lines) || lineCount < 1) return lines;
  const out = [];
  for (const raw of lines) {
    const coerced = typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
    if (!Number.isInteger(coerced)) {
      out.push(coerced);
      continue;
    }
    if (coerced === 0) {
      out.push(1);
      fixes.push(`${label}: clamped 0 -> 1`);
    } else if (coerced === lineCount + 1) {
      out.push(lineCount);
      fixes.push(`${label}: clamped ${coerced} -> ${lineCount}`);
    } else {
      out.push(coerced);
      if (coerced !== raw) fixes.push(`${label}: coerced string line "${raw}" -> ${coerced}`);
    }
  }
  return [...new Set(out)];
}

/**
 * Normalize common scientific LLM syntax quirks in `sandbox` expressions (`expr`, `xExpr`, `yExpr`, `dxExpr`, `dyExpr`):
 * Unicode minus/multiply/divide/pi/superscripts, `$...$` wrappers, `y = ...` prefixes, `Math.*` / `np.*` / `math.*` calls,
 * and LaTeX `\frac` / `\sqrt` / `\cdot` / `\times` / `\sin` tokens into pure `math-eval.js` syntax.
 */
export function normalizeSandboxMathExpr(rawExpr) {
  if (typeof rawExpr !== 'string') return rawExpr;
  let expr = rawExpr.trim();
  if (!expr) return expr;

  // Strip accidental `$...$` or `` `...` `` wrappers
  const dollarWrap = /^\$\$?([^$]+)\$\$?$/.exec(expr);
  if (dollarWrap) expr = dollarWrap[1].trim();
  const tickWrap = /^`([^`]+)`$/.exec(expr);
  if (tickWrap) expr = tickWrap[1].trim();

  // Strip accidental LHS assignment prefix like `y = ...`, `x(t) = ...`, or `dx/dt = ...`
  expr = expr
    .replace(/^\s*d[A-Za-z_]\w*\s*\/\s*d[A-Za-z_]\w*\s*=\s*(?!=)/, '')
    .replace(/^\s*[A-Za-z_]\w*(?:\s*\(\s*[A-Za-z_]\w*\s*\))?\s*=\s*(?!=)/, '');

  // Convert simple LaTeX `\frac{a}{b}`, `\sqrt{a}`, `\left(`, `\right)`, `\cdot`, `\times`, `\pi`
  for (let pass = 0; pass < 2; pass++) {
    expr = expr.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '(($1)/($2))');
    expr = expr.replace(/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)');
  }
  expr = expr
    .replace(/\\left\s*\(/g, '(')
    .replace(/\\right\s*\)/g, ')')
    .replace(/\\(?:cdot|times)\b/g, '*')
    .replace(/\\div\b/g, '/')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\tau\b/g, 'tau')
    .replace(/\\(arcsin|arccos|arctan|sin|cos|tan|sec|csc|cot|asin|acos|atan|sinh|cosh|tanh|exp|ln|log|sqrt|min|max)\b/g, '$1')
    .replace(/\^\s*\{([^{}]+)\}/g, '^($1)');

  // Unicode operators, dashes, superscripts, and Greek constants
  expr = expr
    .replace(/[\u2212\u2010\u2011\u2012\u2013\u2014\uff0d]/g, '-')
    .replace(/[\u00d7\u00b7\u22c5\u2217\uff0a]/g, '*')
    .replace(/[\u00f7\u2215\uff0f]/g, '/')
    .replace(/＋/g, '+')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/\u207b\u00b9/g, '^(-1)')
    .replace(/\u00b2/g, '^2')
    .replace(/\u00b3/g, '^3')
    .replace(/\u2074/g, '^4')
    .replace(/(\d|\))\s*\u03c0/g, '$1*pi')
    .replace(/\u03c0/g, 'pi')
    .replace(/(\d|\))\s*\u03c4/g, '$1*tau')
    .replace(/\u03c4/g, 'tau');

  // JS `Math.*` and Python `np.*` / `numpy.*` / `math.*` constants and functions
  expr = expr
    .replace(/\bMath\.SQRT2\b/g, 'sqrt(2)')
    .replace(/\bMath\.SQRT1_2\b/g, '(1/sqrt(2))')
    .replace(/\bMath\.LN2\b/g, 'ln(2)')
    .replace(/\bMath\.LN10\b/g, 'ln(10)')
    .replace(/\bMath\.LOG2E\b/g, '(1/ln(2))')
    .replace(/\bMath\.LOG10E\b/g, '(1/ln(10))')
    .replace(/\b(?:Math|np|numpy|math)\.(?:PI|pi)\b/g, 'pi')
    .replace(/\b(?:Math|np|numpy|math)\.(?:E|e)\b/g, 'e')
    .replace(/\b(?:Math|np|numpy|math)\.(sin|cos|tan|sec|csc|cot|asin|acos|atan|atan2|arcsin|arccos|arctan|arctan2|sinh|cosh|tanh|exp|ln|log|log10|log2|sqrt|cbrt|hypot|abs|fabs|floor|ceil|round|sign|min|max|pow|erf)\s*\(/g, '$1(')
    .replace(/\barcsin\s*\(/g, 'asin(')
    .replace(/\barccos\s*\(/g, 'acos(')
    .replace(/\barctan2\s*\(/g, 'atan2(')
    .replace(/\barctan\s*\(/g, 'atan(')
    .replace(/\bsgn\s*\(/g, 'sign(')
    .replace(/\bfabs\s*\(/g, 'abs(');

  return expr.trim();
}

function trimOverlong(value, maxChars, fixes, label) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) return trimmed;
  fixes.push(`${label}: trimmed overlong text (${trimmed.length} -> ${maxChars})`);
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Deterministically normalize trivial mechanical & scientific syntax glitches (off-by-one line indices,
 * Unicode/`Math.*` sandbox expressions, missing 1D `domain`/`xRange`/`steps`, `field.grid` clamping,
 * case-mismatched `decide.branches[].pick` vs `cases.tools`, duplicate `predict.id`s / `reveal.of` casing,
 * and overlong `beats`/`eyebrow`/`label` strings) BEFORE spending a Stage 3 model repair call.
 */
export function preRepairLessonWithReport(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { lesson: raw, fixes: [] };
  }
  const lesson = structuredClone(raw);
  const fixes = [];

  if (Array.isArray(lesson.beats)) {
    for (const beat of lesson.beats) {
      if (!beat || typeof beat !== 'object') continue;
      if (typeof beat.id === 'string') beat.id = beat.id.trim();
      if (typeof beat.label === 'string') beat.label = trimOverlong(beat.label, 36, fixes, `beat "${beat.id || '?'}" label`);
    }
  }

  const slides = Array.isArray(lesson.slides) ? lesson.slides : [];
  const seenPredictIds = new Set();
  const latestPredictByKey = new Map();
  const unrevealedPredicts = [];
  let predictSeq = 0;

  for (const [sIdx, slide] of slides.entries()) {
    if (!slide || typeof slide !== 'object' || !Array.isArray(slide.blocks)) continue;
    const sTag = `Slide ${sIdx + 1}`;
    if (typeof slide.title === 'string') slide.title = trimOverlong(slide.title, 160, fixes, `${sTag} title`);
    if (typeof slide.eyebrow === 'string') slide.eyebrow = trimOverlong(slide.eyebrow, 48, fixes, `${sTag} eyebrow`);

    for (const b of slide.blocks) {
      if (b && typeof b === 'object' && !b.t && typeof b.type === 'string') {
        b.t = b.type.trim();
        fixes.push(`${sTag}: mapped block.type "${b.t}" -> block.t`);
      }
    }

    const casesBlock = slide.blocks.find(b => b?.t === 'cases' && Array.isArray(b.tools) && b.tools.length >= 2);
    if (casesBlock) {
      casesBlock.tools = casesBlock.tools.map(t => (typeof t === 'string' ? t.trim() : t));
      if (Array.isArray(casesBlock.items) && casesBlock.items.length) {
        for (const it of casesBlock.items) {
          if (!it || typeof it !== 'object') continue;
          if (typeof it.answer === 'string') {
            if (/^\d+$/.test(it.answer.trim())) {
              it.answer = Number(it.answer.trim());
              fixes.push(`${sTag} cases: coerced string answer index`);
            } else {
              const matched = resolveCanonicalTool(it.answer, casesBlock.tools);
              if (matched) {
                it.answer = casesBlock.tools.indexOf(matched.tool);
                fixes.push(`${sTag} cases: mapped tool name "${matched.tool}" to index ${it.answer}`);
              }
            }
          }
        }
        const allOneBased = casesBlock.items.every(it => Number.isInteger(it?.answer) && it.answer >= 1 && it.answer <= casesBlock.tools.length)
          && casesBlock.items.some(it => it.answer === casesBlock.tools.length);
        if (allOneBased) {
          for (const it of casesBlock.items) it.answer -= 1;
          fixes.push(`${sTag} cases: shifted 1-based answer indices to 0-based`);
        }
      }
    }

    for (const [bIdx, block] of slide.blocks.entries()) {
      if (!block || typeof block !== 'object') continue;
      const bTag = `${sTag} block ${bIdx + 1} (${block.t || '?'})`;

      if ((block.t === 'spot' || block.t === 'code' || block.t === 'inside') && typeof block.source === 'string' && block.source.trim()) {
        const cleanedSource = block.source.replace(/\r\n/g, '\n').replace(/\n+$/, '');
        if (cleanedSource !== block.source) block.source = cleanedSource;
        const lineCount = block.source.split('\n').length;

        if (block.t === 'spot' && Array.isArray(block.answerLines)) {
          block.answerLines = clampOffByOneLines(block.answerLines, lineCount, fixes, `${bTag} answerLines`);
        }
        if (block.t === 'code') {
          if (Array.isArray(block.focusLines)) {
            block.focusLines = clampOffByOneLines(block.focusLines, lineCount, fixes, `${bTag} focusLines`);
          }
          if (Array.isArray(block.walk)) {
            for (const step of block.walk) {
              if (step && Array.isArray(step.focusLines)) {
                step.focusLines = clampOffByOneLines(step.focusLines, lineCount, fixes, `${bTag} walk.focusLines`);
              }
            }
          }
        }
        if (block.t === 'inside' && Array.isArray(block.walk)) {
          for (const step of block.walk) {
            if (!step || typeof step !== 'object') continue;
            if (typeof step.label === 'string') step.label = trimOverlong(step.label, 48, fixes, `${bTag} inside.label`);
            if (Array.isArray(step.focusLines)) {
              step.focusLines = clampOffByOneLines(step.focusLines, lineCount, fixes, `${bTag} inside.focusLines`);
            }
          }
        }
      }

      if (block.t === 'sandbox') {
        const xr = Array.isArray(block.xRange) && block.xRange.length >= 2 ? block.xRange : null;
        if (!block.domain || typeof block.domain !== 'object' || Array.isArray(block.domain)) {
          const dMin = xr && Number.isFinite(Number(xr[0])) ? Number(xr[0]) : 0;
          const dMax = xr && Number.isFinite(Number(xr[1])) && Number(xr[1]) > dMin ? Number(xr[1]) : dMin + 10;
          block.domain = { variable: 'x', min: dMin, max: dMax, steps: 80, label: 'x' };
          fixes.push(`${bTag}: initialized default sandbox.domain [${dMin}, ${dMax}]`);
        } else {
          if (typeof block.domain.variable !== 'string' || !block.domain.variable.trim()) {
            block.domain.variable = 'x';
            fixes.push(`${bTag}: defaulted sandbox.domain.variable -> "x"`);
          } else {
            block.domain.variable = block.domain.variable.trim();
          }
          if (!Number.isFinite(Number(block.domain.min))) {
            block.domain.min = xr && Number.isFinite(Number(xr[0])) ? Number(xr[0]) : 0;
            fixes.push(`${bTag}: repaired sandbox.domain.min`);
          } else {
            block.domain.min = Number(block.domain.min);
          }
          if (!Number.isFinite(Number(block.domain.max)) || Number(block.domain.max) <= block.domain.min) {
            block.domain.max = xr && Number.isFinite(Number(xr[1])) && Number(xr[1]) > block.domain.min ? Number(xr[1]) : block.domain.min + 10;
            fixes.push(`${bTag}: repaired sandbox.domain.max`);
          } else {
            block.domain.max = Number(block.domain.max);
          }
          const rawSteps = Number(block.domain.steps);
          const clampedSteps = Number.isFinite(rawSteps) && rawSteps > 0 ? Math.max(16, Math.min(240, Math.round(rawSteps))) : 80;
          if (block.domain.steps !== clampedSteps) {
            if (block.domain.steps !== undefined) fixes.push(`${bTag}: normalized sandbox.domain.steps -> ${clampedSteps}`);
            block.domain.steps = clampedSteps;
          }
        }

        const knobBounds = new Map();
        const knobBoundsByLower = new Map();
        if (Array.isArray(block.knobs)) {
          for (const [kIdx, knob] of block.knobs.entries()) {
            if (!knob || typeof knob !== 'object') continue;
            knob.id = typeof knob.id === 'string' && knob.id.trim() ? knob.id.trim() : `k${kIdx + 1}`;
            const hasMin = knob.min !== undefined && knob.min !== null && knob.min !== '' && Number.isFinite(Number(knob.min));
            const hasMax = knob.max !== undefined && knob.max !== null && knob.max !== '' && Number.isFinite(Number(knob.max));
            let kMin = hasMin ? Number(knob.min) : 0;
            let kMax = hasMax ? Number(knob.max) : kMin + 1;
            if (hasMin && hasMax && kMin > kMax) {
              [kMin, kMax] = [kMax, kMin];
              fixes.push(`${bTag}: swapped inverted min/max on knob "${knob.id}" -> [${kMin}, ${kMax}]`);
            } else if (kMax <= kMin) {
              kMax = kMin + 1;
              fixes.push(`${bTag}: expanded degenerate max on knob "${knob.id}" -> [${kMin}, ${kMax}]`);
            } else if (knob.min !== kMin || knob.max !== kMax) {
              fixes.push(`${bTag}: normalized knob "${knob.id}" min/max`);
            }
            knob.min = kMin;
            knob.max = kMax;

            if ((knob.default === undefined || knob.default === null || knob.default === '')
              && knob.value !== undefined && knob.value !== null && knob.value !== '' && Number.isFinite(Number(knob.value))) {
              knob.default = Number(knob.value);
              fixes.push(`${bTag}: mapped knob "${knob.id}" value -> default`);
            }
            const hasDef = knob.default !== undefined && knob.default !== null && knob.default !== '' && Number.isFinite(Number(knob.default));
            const rawDef = hasDef ? Number(knob.default) : kMin;
            const kDef = Math.min(kMax, Math.max(kMin, rawDef));
            if (!hasDef) {
              fixes.push(`${bTag}: defaulted knob "${knob.id}" default -> ${kDef}`);
            } else if (kDef !== rawDef) {
              fixes.push(`${bTag}: clamped knob "${knob.id}" default ${rawDef} -> ${kDef}`);
            }
            knob.default = kDef;

            if (knob.step !== undefined && Number.isFinite(Number(knob.step)) && Number(knob.step) > 0) {
              knob.step = Number(knob.step);
            }
            const boundEntry = { id: knob.id, min: kMin, max: kMax };
            knobBounds.set(knob.id, boundEntry);
            knobBoundsByLower.set(knob.id.toLowerCase(), boundEntry);
          }
        }

        if (block.presets !== undefined && block.presets !== null) {
          if (!Array.isArray(block.presets) && typeof block.presets === 'object') {
            block.presets = Object.entries(block.presets).map(([label, values]) => ({ label, values }));
            fixes.push(`${bTag}: converted sandbox.presets map -> array`);
          }
          if (Array.isArray(block.presets)) {
            const cleanedPresets = [];
            for (const [pIdx, pr] of block.presets.entries()) {
              if (!pr || typeof pr !== 'object' || Array.isArray(pr)) {
                fixes.push(`${bTag}: dropped non-object sandbox.presets[${pIdx}]`);
                continue;
              }
              if ((!pr.label || !String(pr.label).trim()) && typeof (pr.name || pr.title) === 'string' && String(pr.name || pr.title).trim()) {
                pr.label = String(pr.name || pr.title).trim();
                fixes.push(`${bTag}: mapped sandbox.presets[${pIdx}] name/title -> label`);
              }
              const label = typeof pr.label === 'string' ? trimOverlong(pr.label, 48, fixes, `${bTag} preset.label`) : '';
              const rawValues = (pr.values && typeof pr.values === 'object' && !Array.isArray(pr.values))
                ? pr.values
                : (pr.set && typeof pr.set === 'object' && !Array.isArray(pr.set))
                  ? pr.set
                  : null;
              if (pr.values === undefined && rawValues) {
                fixes.push(`${bTag}: mapped sandbox.presets[${pIdx}].set -> values`);
              }
              if (!label || /^(?:todo|tbd|placeholder|\.{3,}|待补充|略|此处略)$/i.test(label) || !rawValues) {
                fixes.push(`${bTag}: dropped invalid/empty sandbox.presets[${pIdx}]`);
                continue;
              }
              const nextValues = {};
              for (const [rawKey, rawVal] of Object.entries(rawValues)) {
                const target = knobBounds.get(rawKey) || knobBoundsByLower.get(rawKey.trim().toLowerCase());
                if (!target) {
                  fixes.push(`${bTag} preset "${label}": dropped unknown knob "${rawKey}"`);
                  continue;
                }
                if (rawVal === '' || rawVal === null || rawVal === undefined || !Number.isFinite(Number(rawVal))) {
                  fixes.push(`${bTag} preset "${label}": dropped non-numeric value for "${target.id}"`);
                  continue;
                }
                const num = Number(rawVal);
                const clamped = Math.min(target.max, Math.max(target.min, num));
                if (target.id !== rawKey) {
                  fixes.push(`${bTag} preset "${label}": aligned knob key "${rawKey}" -> "${target.id}"`);
                }
                if (clamped !== num) {
                  fixes.push(`${bTag} preset "${label}": clamped "${target.id}" ${num} -> ${clamped}`);
                }
                nextValues[target.id] = clamped;
              }
              if (!Object.keys(nextValues).length) {
                fixes.push(`${bTag}: dropped empty preset "${label}"`);
                continue;
              }
              cleanedPresets.push({ ...pr, label, values: nextValues });
            }
            block.presets = cleanedPresets;
          }
        }

        if (Array.isArray(block.series)) {
          for (const [srIdx, sr] of block.series.entries()) {
            if (!sr || typeof sr !== 'object') continue;
            sr.id ||= `s${srIdx + 1}`;
            sr.label = typeof sr.label === 'string' && sr.label.trim() ? trimOverlong(sr.label, 64, fixes, `${bTag} series.label`) : sr.id;
            for (const exprKey of ['expr', 'xExpr', 'yExpr']) {
              if (typeof sr[exprKey] === 'string') {
                const normExpr = normalizeSandboxMathExpr(sr[exprKey]);
                if (normExpr !== sr[exprKey]) {
                  fixes.push(`${bTag} series.${exprKey}: normalized math syntax`);
                  sr[exprKey] = normExpr;
                }
              }
            }
          }
        }

        if (block.field && typeof block.field === 'object' && !Array.isArray(block.field)) {
          for (const boundKey of ['xMin', 'xMax', 'yMin', 'yMax']) {
            if (typeof block.field[boundKey] === 'string' && Number.isFinite(Number(block.field[boundKey]))) {
              block.field[boundKey] = Number(block.field[boundKey]);
            }
          }
          const rawGrid = Number(block.field.grid);
          const clampedGrid = Number.isFinite(rawGrid) && rawGrid > 0 ? Math.max(4, Math.min(24, Math.round(rawGrid))) : 12;
          if (block.field.grid !== clampedGrid) {
            if (block.field.grid !== undefined) fixes.push(`${bTag} field.grid: clamped ${block.field.grid} -> ${clampedGrid}`);
            block.field.grid = clampedGrid;
          }
          for (const exprKey of ['dxExpr', 'dyExpr']) {
            if (typeof block.field[exprKey] === 'string') {
              const normExpr = normalizeSandboxMathExpr(block.field[exprKey]);
              if (normExpr !== block.field[exprKey]) {
                fixes.push(`${bTag} field.${exprKey}: normalized math syntax`);
                block.field[exprKey] = normExpr;
              }
            }
          }
        }

        if (Array.isArray(block.markers)) {
          for (const [mIdx, mk] of block.markers.entries()) {
            if (!mk || typeof mk !== 'object') continue;
            mk.id ||= `marker-${mIdx + 1}`;
            mk.label = typeof mk.label === 'string' && mk.label.trim() ? trimOverlong(mk.label, 48, fixes, `${bTag} marker.label`) : mk.id;
            for (const exprKey of ['xExpr', 'yExpr']) {
              if (typeof mk[exprKey] === 'string') {
                const normExpr = normalizeSandboxMathExpr(mk[exprKey]);
                if (normExpr !== mk[exprKey]) {
                  fixes.push(`${bTag} markers.${exprKey}: normalized math syntax`);
                  mk[exprKey] = normExpr;
                }
              }
            }
          }
        }

        if (Array.isArray(block.readouts)) {
          for (const [rIdx, rd] of block.readouts.entries()) {
            if (!rd || typeof rd !== 'object') continue;
            rd.id ||= `r${rIdx + 1}`;
            if (typeof rd.label === 'string') rd.label = trimOverlong(rd.label, 64, fixes, `${bTag} readout.label`);
            if (typeof rd.expr === 'string') {
              const normExpr = normalizeSandboxMathExpr(rd.expr);
              if (normExpr !== rd.expr) {
                fixes.push(`${bTag} readouts.expr: normalized math syntax`);
                rd.expr = normExpr;
              }
            }
          }
        }
      }

      if (block.t === 'decide' && Array.isArray(block.branches) && casesBlock) {
        for (const br of block.branches) {
          if (!br || typeof br.pick !== 'string') continue;
          const resolved = resolveCanonicalTool(br.pick, casesBlock.tools);
          if (resolved && resolved.changed) {
            fixes.push(`${bTag}: aligned branch.pick "${br.pick}" -> "${resolved.tool}"`);
            br.pick = resolved.tool;
          }
        }
      }

      if (block.t === 'predict') {
        predictSeq++;
        const rawId = typeof block.id === 'string' ? block.id.trim() : '';
        let nextId = rawId || `pred-${predictSeq}`;
        if (seenPredictIds.has(nextId)) {
          let suffix = 2;
          while (seenPredictIds.has(`${nextId}-${suffix}`)) suffix++;
          const deduped = `${nextId}-${suffix}`;
          fixes.push(`${bTag}: deduplicated predict.id "${nextId}" -> "${deduped}"`);
          nextId = deduped;
        } else if (nextId !== block.id) {
          fixes.push(`${bTag}: normalized predict.id "${block.id ?? ''}" -> "${nextId}"`);
        }
        block.id = nextId;
        seenPredictIds.add(nextId);
        unrevealedPredicts.push(nextId);
        if (rawId) latestPredictByKey.set(rawId.toLowerCase(), nextId);
        latestPredictByKey.set(nextId.toLowerCase(), nextId);
        if (typeof block.answer === 'string' && /^\d+$/.test(block.answer.trim())) {
          block.answer = Number(block.answer.trim());
          fixes.push(`${bTag}: coerced predict.answer to integer`);
        }
      }

      if (block.t === 'reveal') {
        const rawOf = typeof block.of === 'string' ? block.of.trim() : '';
        if (rawOf) {
          const mapped = latestPredictByKey.get(rawOf.toLowerCase());
          if (mapped && mapped !== block.of) {
            fixes.push(`${bTag}: aligned reveal.of "${block.of}" -> "${mapped}"`);
            block.of = mapped;
          } else if (rawOf !== block.of) {
            block.of = rawOf;
          }
        } else if (unrevealedPredicts.length > 0) {
          const fallbackId = unrevealedPredicts[unrevealedPredicts.length - 1];
          block.of = fallbackId;
          fixes.push(`${bTag}: bound empty reveal.of -> "${fallbackId}"`);
        }
        const idx = unrevealedPredicts.lastIndexOf(block.of);
        if (idx >= 0) unrevealedPredicts.splice(idx, 1);
      }

      if (block.t === 'quiz') {
        if ((!block.q || !String(block.q).trim()) && typeof (block.question || block.prompt) === 'string' && String(block.question || block.prompt).trim()) {
          block.q = String(block.question || block.prompt).trim();
          fixes.push(`${bTag}: mapped quiz question/prompt -> q`);
        }
        const repairQuizList = (list, isChoicesField) => {
          for (const opt of list) {
            if (!opt || typeof opt !== 'object') continue;
            if (!opt.label || !String(opt.label).trim()) {
              const aliasLabel = isChoicesField ? (opt.text ?? opt.choice ?? opt.option) : (opt.choice ?? opt.option);
              if (typeof aliasLabel === 'string' && aliasLabel.trim()) {
                opt.label = aliasLabel.trim();
                if (!opt.text || !String(opt.text).trim()) opt.text = opt.label;
                fixes.push(`${bTag}: mapped quiz choice text/choice -> label`);
              } else if (!isChoicesField && typeof opt.text === 'string' && opt.text.trim()) {
                opt.label = opt.text.trim();
                if (opt.ok === undefined && opt.correct === undefined
                  && (opt.isCorrect !== undefined || opt.answer !== undefined || block.answerIndex !== undefined || block.correctIndex !== undefined)) {
                  fixes.push(`${bTag}: mapped quiz option.text -> label`);
                }
              }
            } else if (!opt.text || !String(opt.text).trim()) {
              opt.text = String(opt.label).trim();
            }

            if (opt.correct === undefined) {
              if (typeof opt.isCorrect === 'boolean') {
                opt.correct = opt.isCorrect;
                if (opt.ok === undefined) opt.ok = opt.isCorrect;
                fixes.push(`${bTag}: mapped quiz choice.isCorrect -> correct`);
              } else if (typeof opt.answer === 'boolean') {
                opt.correct = opt.answer;
                if (opt.ok === undefined) opt.ok = opt.answer;
                fixes.push(`${bTag}: mapped quiz choice.answer -> correct`);
              } else if (typeof opt.ok === 'boolean') {
                opt.correct = opt.ok;
                if (isChoicesField) fixes.push(`${bTag}: mapped quiz choice.ok -> correct`);
              }
            } else if (typeof opt.correct === 'boolean' && opt.ok === undefined) {
              opt.ok = opt.correct;
            }

            if ((!opt.why || !String(opt.why).trim())) {
              const aliasWhy = opt.feedback ?? opt.explanation;
              if (typeof aliasWhy === 'string' && aliasWhy.trim()) {
                opt.why = aliasWhy.trim();
                fixes.push(`${bTag}: mapped quiz choice feedback/explanation -> why`);
              }
            }
          }

          const hasMarkedRight = list.some(o => o && typeof o === 'object' && (o.correct === true || o.ok === true));
          if (!hasMarkedRight && list.length >= 2) {
            const hasExplicitAnswerIdx = block.answerIndex !== undefined || block.correctIndex !== undefined;
            const allObjects = list.every(o => o && typeof o === 'object');
            const rawIdx = hasExplicitAnswerIdx ? (block.answerIndex ?? block.correctIndex) : (allObjects ? block.answer : undefined);
            let ansIdx = -1;
            if (Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < list.length) {
              ansIdx = rawIdx;
            } else if (typeof rawIdx === 'string' && /^\d+$/.test(rawIdx.trim())) {
              const parsed = Number(rawIdx.trim());
              if (parsed >= 0 && parsed < list.length) ansIdx = parsed;
            } else if (typeof rawIdx === 'string' && /^[A-Fa-f]$/.test(rawIdx.trim())) {
              const letterIdx = rawIdx.trim().toUpperCase().charCodeAt(0) - 65;
              if (letterIdx >= 0 && letterIdx < list.length) ansIdx = letterIdx;
            }
            if (ansIdx >= 0) {
              for (let i = 0; i < list.length; i++) {
                const item = list[i];
                const isWinner = i === ansIdx;
                if (typeof item === 'string') {
                  const trimmed = item.trim();
                  list[i] = { label: trimmed, text: trimmed, correct: isWinner, ok: isWinner };
                } else if (item && typeof item === 'object') {
                  if (isWinner || item.correct === undefined) item.correct = isWinner;
                  if (isWinner || item.ok === undefined) item.ok = isWinner;
                }
              }
              fixes.push(`${bTag}: marked choice[${ansIdx}] correct from block answerIndex`);
            }
          }
        };
        if (Array.isArray(block.choices)) repairQuizList(block.choices, true);
        if (Array.isArray(block.options)) repairQuizList(block.options, false);
      }

      if (block.t === 'recall' && Array.isArray(block.items)) {
        for (const it of block.items) {
          if (!it || typeof it !== 'object') continue;
          if (typeof it.answer === 'string' && /^\d+$/.test(it.answer.trim())) {
            it.answer = Number(it.answer.trim());
            fixes.push(`${bTag}: coerced recall.answer to integer`);
          }
        }
      }

      if (block.t === 'matrix' && Array.isArray(block.frameworks) && Array.isArray(block.scenarios) && Array.isArray(block.walk)) {
        const scMap = new Map(block.scenarios.filter(s => typeof s?.id === 'string').map(s => [s.id.trim().toLowerCase(), s.id.trim()]));
        const fwMap = new Map(block.frameworks.filter(f => typeof f?.id === 'string').map(f => [f.id.trim().toLowerCase(), f.id.trim()]));
        for (const step of block.walk) {
          if (!step || typeof step !== 'object') continue;
          if (typeof step.scenario === 'string') {
            const hit = scMap.get(step.scenario.trim().toLowerCase());
            if (hit && hit !== step.scenario) { step.scenario = hit; fixes.push(`${bTag}: aligned matrix walk.scenario`); }
          }
          if (typeof step.focus === 'string') {
            const hit = fwMap.get(step.focus.trim().toLowerCase());
            if (hit && hit !== step.focus) { step.focus = hit; fixes.push(`${bTag}: aligned matrix walk.focus`); }
          }
        }
      }

      if (block.t === 'schematic' && Array.isArray(block.nodes)) {
        for (const nd of block.nodes) {
          if (!nd || typeof nd !== 'object') continue;
          if (typeof nd.id === 'string') nd.id = nd.id.trim();
          if (typeof nd.label === 'string') nd.label = trimOverlong(nd.label, 64, fixes, `${bTag} node.label`);
        }
        const validNodeSet = new Set(block.nodes.filter(n => typeof n?.id === 'string' && n.id).map(n => n.id));
        const nodeIds = new Map([...validNodeSet].map(id => [id.toLowerCase(), id]));
        if (Array.isArray(block.edges)) {
          for (const edge of block.edges) {
            if (!edge || typeof edge !== 'object') continue;
            if ((!edge.from || !String(edge.from).trim()) && typeof edge.source === 'string' && edge.source.trim()) {
              edge.from = edge.source.trim();
              fixes.push(`${bTag}: mapped schematic edge.source -> from`);
            }
            if ((!edge.to || !String(edge.to).trim()) && typeof edge.target === 'string' && edge.target.trim()) {
              edge.to = edge.target.trim();
              fixes.push(`${bTag}: mapped schematic edge.target -> to`);
            }
            if (typeof edge.from === 'string') {
              const hit = nodeIds.get(edge.from.trim().toLowerCase());
              if (hit && hit !== edge.from) { edge.from = hit; fixes.push(`${bTag}: aligned schematic edge.from`); }
            }
            if (typeof edge.to === 'string') {
              const hit = nodeIds.get(edge.to.trim().toLowerCase());
              if (hit && hit !== edge.to) { edge.to = hit; fixes.push(`${bTag}: aligned schematic edge.to`); }
            }
          }
          const validEdges = block.edges.filter(edge => edge && typeof edge === 'object' && validNodeSet.has(edge.from) && validNodeSet.has(edge.to));
          if (validEdges.length >= 1 && validEdges.length < block.edges.length) {
            const droppedCount = block.edges.length - validEdges.length;
            const keptEdgeIds = new Set(validEdges.map(e => e.id).filter(Boolean));
            block.edges = validEdges;
            fixes.push(`${bTag}: dropped ${droppedCount} schematic edge(s) referencing non-existent node ids`);
            if (Array.isArray(block.walk)) {
              for (const w of block.walk) {
                if (w && Array.isArray(w.edges)) {
                  w.edges = w.edges.filter(eid => typeof eid === 'number' ? eid >= 0 && eid < validEdges.length : keptEdgeIds.has(eid));
                }
                if (w && Array.isArray(w.nodes)) {
                  w.nodes = w.nodes.filter(nid => validNodeSet.has(nid));
                }
              }
            }
          }
        }
      }
    }
  }

  return { lesson, fixes };
}

export function preRepairLessonSpec(raw) {
  return preRepairLessonWithReport(raw).lesson;
}
