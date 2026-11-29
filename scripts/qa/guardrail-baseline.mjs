/* UI guard-rail scanner and baseline updater (ui-consistency wave 1, tracker #161).
   tests/ui-guardrails.test.mjs imports `scanUi`; this file is also a CLI:
     node scripts/qa/guardrail-baseline.mjs                    show the diff against the baseline
     node scripts/qa/guardrail-baseline.mjs --update           lower counts in the baseline (refuses increases)
     node scripts/qa/guardrail-baseline.mjs --update --allow-increase   also accept increases (coordinator at integration)
   The baseline lives in tests/fixtures/ui-guardrail-baseline.json. */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const BASELINE_FILE = join(ROOT, 'tests/fixtures/ui-guardrail-baseline.json');

/* Per-file ratchets: each count may only fall. `why` is shown when one rises. */
export const RULES = {
  rawButton: { issue: '#135', why: 'raw <button> outside ui/components', fix: 'use <Button> or <IconButton> from ui/components' },
  legacyButtonClass: { issue: '#135', why: 'legacy button class (primary|link-btn|ghost-btn|pill|danger-text|wf-danger) in a className', fix: 'use <Button variant="primary|quiet|link|danger">' },
  glyphIcon: { issue: '#145', why: 'JSX text node that is a single icon glyph', fix: 'use <Icon name=...> (or <IconButton>) from ui/components' },
  fontSizePx: { issue: '#147', why: 'raw px font-size', fix: 'use var(--fs-xs|sm|md|lg|xl|2xl|3xl)' },
  fontWeightNumeric: { issue: '#147', why: 'numeric font-weight', fix: 'use var(--fw-light|regular|medium|strong)' },
  radiusPx: { issue: '#148', why: 'raw px border-radius', fix: 'use var(--radius-xs|sm|radius|radius-card|radius-pill) or 50%' },
  radius999: { issue: '#148', why: 'border-radius: 999px', fix: 'use var(--radius-pill)' },
  zIndexNumeric: { issue: '#76', why: 'numeric z-index above 2', fix: 'use var(--z-raised|sticky|toast|popover|overlay|tour|fullscreen)' },
  important: { issue: '#136', why: '!important outside the allow-list', fix: 'raise specificity or fix the cascade instead (allow-list: CodeMirror overrides in blog-notes.css, reduced-motion blocks)' },
  rawColor: { issue: '#156', why: 'raw #hex / rgb() / hsl() outside token definitions', fix: 'use a colour token or color-mix() of tokens (only #000 inside mask-image is allowed)' },
  spacingPx: { issue: '#148', why: 'raw px padding/margin/gap', fix: 'use var(--space-*)' },
  longLine: { issue: '#156', why: 'CSS line longer than 400 characters (minified)', fix: 'format the stylesheet (one declaration per line)' },
  bareBusyDisabled: { issue: '#153', why: '<Button> or <IconButton> disabled by a busy flag (disabled={busy}, disabled={!ok || saving}; a raw <button> is the rawButton ratchet): the pressed one gets no spinner, no aria-busy, no held width',
    fix: '<Button lock={busy}>: it disables while the flag is up and shows the spinner only on the button that was pressed' },
  hostTitle: { issue: '#86', why: 'title="..." on a plain text element (span, div, li, small, p ...): it never shows on touch or keyboard focus', fix: '<Tooltip layer content={...}><span tabIndex={0}>...</span></Tooltip>; a title that only repeats a truncated label may stay on its Button' },
  busyLabelSwap: { issue: '#153', why: '<Button> whose label swaps to a working text without the busy prop (no spinner, no aria-busy, no held width)', fix: '<Button busy={working} busyLabel={ui(\'正在…\')}>' },
  radiusCard: { issue: '#143', why: 'border-radius: var(--radius-card) in a feature sheet (it is the physical paper card\'s corner, spelled once as --paper-radius in ui/paper.css)', fix: 'use var(--radius) for a desk panel, or the paper card: class="sh-paper-card" / <Panel tone="paper">' },
  rawChoiceInput: { issue: '#140', why: 'hand-written <input type="checkbox|radio"> outside ui/components', fix: 'use <Checkbox>, <Switch> or <RadioCard> from ui/components' },
  handSwitch: { issue: '#140', why: 'a hand-written switch (role="switch" on an element) outside ui/components', fix: 'use <Switch> from ui/components: a labelled row with a track' },
  legacySwitchClass: { issue: '#140', why: 'a retired switch-row class (inline-check, experimental-switch, jev-switch, usage-switch, mineru-privacy__check) is back in a stylesheet or a className', fix: 'use <Checkbox> / <Switch> from ui/components; the class was deleted with the rows that copied it' },
  elementSelector: { issue: '#137', why: 'rule that targets a bare button / input / select / textarea / label element outside base.css and ui/components', fix: 'give the element a class (or use <Button>, <Field>, <Checkbox>) and style that class' },
  serviceHandoff: { issue: '#113', why: 'call / act / askInChat / busy handed to a child component as a prop (busy on Button, Dialog and the like is a display prop and not counted)',
    fix: 'read it with useStudy() (ui/study-context.jsx) in the component that uses it' },
  chatHandOff: { issue: 'hand-off S2b', why: 'askInChat used outside the shared 发给主会话 unit (a hard rule: only the files that wire the service, CHAT_HANDOFF_HOMES, and ui/hand-off/ may; ALLOW.chatHandOff lists the rest)',
    fix: 'use useHandOff() / <HandOff> from ui/hand-off/ with an id of ui/agent-prompts/index.js' },
  chatOldWording: { issue: 'hand-off S2b', why: 'an old name for the main chat in UI code (主对话 / 对话中 / 在对话里 / 发到对话 / 让对话 / AI 归并 / 对话里的 AI / 对话里出题); a hard rule (ALLOW.chatOldWording lists the rest)',
    fix: 'say 主会话 (the button is 发给主会话); English stays "the main chat"' },
  accentFill: { issue: '#658', why: 'a background, border or inset edge painted in the accent (var(--accent), --accent-soft or --accent-glow, also inside color-mix): the accent is the primary action, progress, a drop target, the card head rule and the heatmap, nothing else',
    fix: 'selection is var(--bg-selected) plus a neutral check or edge (var(--line-strong), var(--text-muted)); "just imported", "new" and the like are a <Badge>; a focus ring keeps the accent' },
  lintDisable: { issue: 'code audit 2026-11', why: 'a lint rule switched off in a comment (the old ones are react-hooks/exhaustive-deps): the rule goes on reporting nothing there, whatever the code becomes',
    fix: 'fix what the rule points at (for an effect: list the real dependencies, read a changing value through a ref, or useLiveEffect from ui/use-async.js); one that is really needed carries its reason after `--` in the comment and is accepted by the coordinator (--update --allow-increase)' },
};

/* A comment that switches lint rules off: the line, next-line and block forms (the matching enable comment is not one). tests/lint-guard.test.mjs holds lib/, scripts/, tests/ and
   packages/ at zero with the same pattern. */
const LINT_DISABLE = /(?:\/\/|\/\*)\s*eslint-disable(?:-next-line|-line)?(?![\w-])/g;
export const countLintDisables = (source) => (source.match(LINT_DISABLE) || []).length;

/* The accent fills DESIGN.md allows (the accent table: "the single primary action, the card head rule / progress, the heatmap"), by file and selector. A declaration that matches one is
   not counted; an entry that matches nothing is stale. A focus ring (:focus*, outline) and ::selection are never counted: they are not a fill. */
const ACCENT_FILL_ALLOW = [
  { file: 'ui/components/components.css', selector: /\.sh-btn--primary/, why: 'the primary button' },
  { file: 'ui/views.css', selector: /\.dash-heat-cell/, why: 'the heatmap' },
  { file: 'ui/study-map/desk.css', selector: /\.today-card-head/, why: 'the card head rule' },
  { file: 'ui/exam-setup.css', selector: /\.es-head\b/, why: 'the card head rule' },
  { file: 'ui/document-preview/reader/reader.css', selector: /\.reader-progress|\.reader-assist__bar/, why: 'progress' },
  { file: 'ui/book/book-bar.css', selector: /\.book-bar__line/, why: 'progress' },
  { file: 'ui/focus.css', selector: /\.course-route-bar/, why: 'progress' },
  { file: 'ui/tasks/task-console.css', selector: /\.tc-segment|\.tc-legend i|\.tc-callbar|\.tc-cells|\.tc-steps__mark|\.tc-dot\[data-state='run'\]|\.tc-output__caret/, why: 'progress and the running call of a job' },
  { file: 'ui/tasks/compact-card.css', selector: /\.cjc__dot\[data-state='run'\]/, why: 'progress (the running dot)' },
  // #658 (owner, 2026-11-05): the accent also marks where a dragged file will land, and the step you are on.
  { file: 'ui/components/components.css', selector: /\.sh-drop\.is-over/, why: 'a drop target while a file is dragged over it' },
  { file: 'ui/board/board.css', selector: /\.board-column\.is-over|\.board-drop-line/, why: 'a drop target while a card is dragged' },
  { file: 'ui/audio-settings.css', selector: /\.audio-subtitle-only\[data-over\]/, why: 'a drop target while a file is dragged over it' },
  { file: 'ui/book/book-plan.css', selector: /\.book-plan__phase\[data-current\]/, why: 'progress (the phase you are in)' },
  { file: 'ui/document-preview/document-preview.css', selector: /\.selection-job__phases li\[data-state="current"\]/, why: 'progress (the running phase)' },
  { file: 'ui/mineru.css', selector: /\.pdf-env__service\[data-state="starting"\] \.pdf-env__dot/, why: 'progress (a service starting)' },
  { file: 'ui/setup-checklist.css', selector: /\.setup-step\[data-next="true"\] \.setup-mark/, why: 'progress (the next setup step)' },
  { file: 'ui/skeleton.css', selector: /\.sqc-step--current/, why: 'progress (the step you are on)' },
  { file: 'ui/workflows.css', selector: /\.wf-portal-step\.is-current/, why: 'progress (the step you are on)' },
  { file: 'ui/study-map/catalog.css', selector: /\.map-play:hover/, why: 'the primary action (play) on hover' },
];
const ACCENT_PAINT_PROP = /^(background(-color|-image)?|border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-color)?|box-shadow)$/;
const ACCENT_TOKEN = /var\(\s*--accent(?:-soft|-glow)?\s*[,)]/;
/* A shadow counts only through an inset layer (an edge drawn inside the box); an outer glow is not a fill. */
const paintsAccent = (prop, value) => (prop === 'box-shadow' ? value.split(/,(?![^(]*\))/).filter((layer) => /\binset\b/.test(layer)).join(',') : value).match(ACCENT_TOKEN) !== null;
const accentFillAllowed =(file, selector) => ACCENT_FILL_ALLOW.find((entry) => entry.file === file && entry.selector.test(selector));

/* The files that may name askInChat (the hand-off plan, section 1.2) because they WIRE the service, none of them hands anything over:
     ui/app/use-app-core.js   the one writer: askInChat -> deliverToChat (the notices, the clipboard)
     ui/host/workspace.jsx    the host adapter: the DSH composer behind host.askInChat
     ui/study-context.jsx     the list of services a page may read with useStudy()
     ui/App.jsx               puts core.askInChat into that list (the services bag every page reads)
     ui/hand-off/             the shared unit itself (useHandOff().send is the only caller) */
const CHAT_HANDOFF_HOMES = /^ui\/(?:App\.jsx|app\/use-app-core\.js|host\/workspace\.jsx|study-context\.jsx|hand-off\/)/;
/* The old names for the main chat (the hand-off plan, section 1: one fact, one wording). 「在新对话中打开」 names a new conversation, not the main chat. */
const CHAT_OLD_WORDING = /主对话|(?<!新)对话中|在对话里|发到对话|让对话|AI ?归并|对话里(?:的 AI|出题)/g;

/* `busy={busy}` on these is the component's own "working" look, not the study services being threaded down. */
const DISPLAY_BUSY_TAGS = new Set(['Button', 'IconButton', 'Dialog', 'ConfirmDialog', 'PermanentDeleteDialog']);
const HANDOFF = /\b(call|act|askInChat|busy)=\{(?:call|act|askInChat|busy|core\.call|core\.act|core\.busy)\}/g;

/* Hard rules: allow-listed exceptions live here with the issue that removes them. */
export const ALLOW = {
  /* No exceptions: host webviews may block the browser's own dialogs, so ui/ never calls them. */
  dialogCalls: [],
  /* No exceptions: CSS-generated text cannot be translated (the follow-up fold label is rendered in JSX, #160). */
  cjkContent: [],
  /* No exceptions (hand-off S3): the empty home's workspace-file link, the last one, is import.file of the shared unit since 3.6.1. */
  chatHandOff: [],
  chatOldWording: [],
  /* Custom properties that no ui CSS or JS defines because the host or the runtime provides them. */
  undefinedVars: [
    /* Provided by the DSH host shell, never by StudyHub CSS (each use has a fallback). */
    { name: '--dsh-windows-titlebar-height', reason: 'host-provided' },
    { name: '--dsh-composer-height', reason: 'host-provided' },
    { name: '--dsh-frame-top-clearance', reason: 'host-provided' },
    /* Set by Base UI on the positioner of a Select / Combobox popup (ui/components/select.css), in the interface's own pixels. */
    { name: '--anchor-width', reason: 'Base UI positioner variable' },
    { name: '--available-width', reason: 'Base UI positioner variable' },
    { name: '--available-height', reason: 'Base UI positioner variable' },
    { name: '--transform-origin', reason: 'Base UI positioner variable' },
    /* Optional overrides: the default sits in the var() fallback on purpose. */
    { name: '--dur-leave', reason: 'optional override, ui/components/feedback.css fallback is the default' },
  ],
};

const ICON_GLYPHS = '×✕−＋↑↓▸▾▶‹›✓♫✧♧◌';
const LEGACY_BUTTON = /(?<![\w-])(primary|link-btn|ghost-btn|pill|danger-text|wf-danger)(?![\w-])/g;
/* The switch rows #140 replaced with <Checkbox> / <Switch>: the class names are deleted, so one of them is always a copy of an old
   row coming back. `jev-switches` (the fieldset around the switches) is a live class and must not match. */
const LEGACY_SWITCH = /(?<![\w-])(?:inline-check|experimental-switch|jev-switch|usage-switch|mineru-privacy__check)(?![\w-])/;
const LEGACY_SWITCH_ALL = new RegExp(LEGACY_SWITCH.source, 'g');
const CJK = /[　-鿿＀-￯]/;

const toRel = (file) => relative(ROOT, file).split(sep).join('/');

export function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, exts, out);
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

/* Replace comment text with spaces, keeping newlines so line numbers stay true. */
export const stripCssComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n\r]/g, ' '));
export const stripJsComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n\r]/g, ' '))
  .replace(/(^|[^:\\'"`])\/\/[^\n\r]*/g, (m, lead) => lead + ' '.repeat(m.length - lead.length));

/* Minimal CSS reader: walks braces, strings and parentheses and returns every
   declaration with the chain of enclosing preludes, plus the at-rule preludes. */
export function parseCss(source) {
  const text = stripCssComments(source);
  const declarations = [], blocks = [], stack = [];
  let cur = '', curLine = 1, line = 1, paren = 0, quote = '';
  const emit = () => {
    const raw = cur.trim();
    cur = '';
    if (!raw) return;
    const colon = raw.indexOf(':');
    if (colon < 1) return;
    const prop = raw.slice(0, colon).trim().toLowerCase();
    let value = raw.slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/!\s*important\s*$/i, '').trim();
    declarations.push({ prop, value, important, line: curLine, ctx: stack.map((s) => s.prelude) });
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') line++;
    if (quote) {
      cur += ch;
      if (ch === '\\') { cur += text[++i] ?? ''; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { if (!cur.trim()) curLine = line; quote = ch; cur += ch; continue; }
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    if (paren === 0 && ch === '{') {
      const prelude = cur.trim().replace(/\s+/g, ' ');
      stack.push({ prelude, line: curLine });
      if (prelude.startsWith('@')) blocks.push({ prelude, line: curLine, ctx: stack.slice(0, -1).map((s) => s.prelude) });
      cur = '';
      continue;
    }
    if (paren === 0 && ch === ';') { emit(); continue; }
    if (paren === 0 && ch === '}') { emit(); stack.pop(); continue; }
    if (!cur.trim() && !/\s/.test(ch)) curLine = line;
    cur += ch;
  }
  return { declarations, blocks };
}

const stripUrlAndStrings = (value) => value.replace(/url\([^)]*\)/gi, 'url()').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
const PX = /(?<![\w.-])-?\d*\.?\d+px\b/g;
const nonZeroPx = (value) => (stripUrlAndStrings(value).match(PX) || []).filter((m) => parseFloat(m) !== 0);

function isAllowedImportant(file, decl) {
  const ctx = decl.ctx.join(' | ');
  if (/prefers-reduced-motion/.test(ctx) || /data-motion/.test(ctx) || /forced-colors/.test(ctx)) return true;
  return file === 'ui/blog-notes.css' && /\.cm-|CodeMirror/.test(ctx);
}

/** The theme files: their custom properties are the palette itself (base tokens, accent presets, high-contrast / OLED / paper themes). */
const TOKEN_FILES = new Set(['ui/tokens.css', 'ui/paper.css', 'ui/accent.css', 'ui/appearance-themes.css']);

function isTokenDefinition(file, decl) {
  return TOKEN_FILES.has(file) && decl.prop.startsWith('--');
}

/* A rule whose selector names a form element by tag (`.row button`, `& label small`); attribute, :not()/:is() contents and sh- primitives do not count. */
const ELEMENT_TYPE = /(^|[\s>+~(&])(button|input|select|textarea|label)(?![\w-])/;
export const targetsFormElement = (selector) => selector.split(',').some((part) => {
  const probe = part.replace(/\[[^\]]*\]/g, '[]').replace(/:(?:not|is|where|has)\([^)]*\)/g, '').trim();
  return ELEMENT_TYPE.test(probe) && !/\.sh-/.test(probe);
});

function scanCssFile(file, source, metrics, found) {
  const bump = (name, n = 1) => { if (n) (metrics[name][file] = (metrics[name][file] || 0) + n); };
  const { declarations, blocks } = parseCss(source);
  const ruleSeen = new Set(), legacySeen = new Set();
  for (const decl of declarations) {
    const { prop, value } = decl;
    const rule = decl.ctx.join('|'), selector = decl.ctx[decl.ctx.length - 1] || '';
    if (!ruleSeen.has(rule) && selector && !selector.startsWith('@') && file !== 'ui/base.css' && !file.startsWith('ui/components/')) {
      ruleSeen.add(rule);
      if (targetsFormElement(selector)) bump('elementSelector');
    }
    if (selector && !selector.startsWith('@') && !legacySeen.has(selector) && LEGACY_SWITCH.test(selector)) { legacySeen.add(selector); bump('legacySwitchClass'); }
    if (prop.startsWith('--')) {
      (found.defined ||= new Set()).add(prop);
    }
    if (decl.important && !isAllowedImportant(file, decl)) bump('important');
    if ((prop === 'font-size' || prop === 'font') && nonZeroPx(value).length) bump('fontSizePx');
    if ((prop === 'font-weight' && /^\d{3}$/.test(value)) || (prop === 'font' && /^\d{3}(?=\s)/.test(value))) bump('fontWeightNumeric');
    if (prop === 'border-radius') {
      if (/(?<![\w.-])9{3,}px\b/.test(value)) bump('radius999');
      else if (nonZeroPx(value).length) bump('radiusPx');
    }
    if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop) && /var\(--radius-card\)/.test(value) && !file.startsWith('ui/components/')) bump('radiusCard');
    if (prop === 'z-index' &&/^\d+$/.test(value) && Number(value) > 2) bump('zIndexNumeric');
    if (/^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/.test(prop) && nonZeroPx(value).length) bump('spacingPx');
    if (!isTokenDefinition(file, decl)) {
      let probe = stripUrlAndStrings(value);
      if (/^(-webkit-)?mask(-image)?$/.test(prop)) probe = probe.replace(/#000(000)?\b/g, '');
      const hits = (probe.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length + (probe.match(/\b(rgba?|hsla?)\(/gi) || []).length;
      bump('rawColor', hits);
    }
    if (ACCENT_PAINT_PROP.test(prop) && paintsAccent(prop, value) && !/:focus|::selection/.test(selector)) {
      const allowed = accentFillAllowed(file, selector);
      if (allowed) (found.accentAllowed ||= new Set()).add(allowed);
      else bump('accentFill');
    }
    if (prop === 'content' && CJK.test(value)) {
      const selector = decl.ctx[decl.ctx.length - 1] || '';
      found.cjk.push({ file, line: decl.line, selector, value });
    }
    for (const m of value.matchAll(/var\(\s*(--[\w-]+)/g)) found.used.push({ name: m[1], file, line: decl.line });
  }
  for (const block of blocks) {
    const m = block.prelude.match(/^@(?:-webkit-|-moz-)?keyframes\s+([\w-]+)/);
    if (m) found.keyframes.push({ name: m[1], file, line: block.line });
  }
  source.split(/\r?\n/).forEach((text) => { if (text.length > 400) bump('longLine'); });
}

/* Extract the source text of every attribute expression after `className=`. */
function classNameStrings(source) {
  const out = [];
  const re = /className\s*=\s*/g;
  while (re.exec(source)) {
    const i = re.lastIndex;
    const first = source[i];
    let body = '';
    if (first === '"' || first === "'") {
      const end = source.indexOf(first, i + 1);
      body = source.slice(i + 1, end < 0 ? i + 1 : end);
      out.push(body);
    } else if (first === '{') {
      let depth = 0, j = i, quote = '';
      for (; j < source.length; j++) {
        const c = source[j];
        if (quote) { if (c === '\\') j++; else if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
        if (c === '{') depth++;
        else if (c === '}' && --depth === 0) break;
      }
      body = source.slice(i + 1, j);
      for (const s of body.matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g)) out.push(s[1] ?? s[2] ?? s[3] ?? '');
    }
  }
  return out;
}

/* Each <Button> / <IconButton> element of a source text: its opening tag (balanced braces and quotes) and its body up to the closing tag. */
function* buttonElements(text, tags = 'Button|IconButton') {
  const re = new RegExp(`<(${tags})(?=[\\s>])`, 'g');
  let m;
  while ((m = re.exec(text))) {
    let i = re.lastIndex, depth = 0, quote = '';
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const open = text.slice(m.index, i + 1);
    const end = open.endsWith('/>') ? -1 : text.indexOf(`</${m[1]}>`, i);
    yield { open, body: open.endsWith('/>') || end < 0 ? '' : text.slice(i + 1, end) };
  }
}
/* The expression of `disabled={...}` in an opening tag (balanced braces), or '' when there is none. */
function disabledExpression(open) {
  const start = /\bdisabled=\{/.exec(open);
  if (!start) return '';
  let depth = 1, i = start.index + start[0].length;
  const from = i;
  for (; i < open.length && depth; i++) depth += open[i] === '{' ? 1 : open[i] === '}' ? -1 : 0;
  return open.slice(from, i - 1);
}
const WORKING_WORD = '(?:busy|pending|saving|working|loading|starting|checking|searching|matching|reading|proposing|installing|updating|connecting|running|generating)';
/* Does a disabled expression wait on a working flag (busy, core.busy, !!pending, saving)? A string literal is not a flag (`status === 'running'`), and a single
   `!` is not waiting (`!running` is a Stop button, disabled when nothing runs). */
const FLAG = new RegExp(`(?<![\\w$!.])(?:[\\w$]+\\??\\.)*${WORKING_WORD}(?![\\w$])`);
const waitsOnFlag = (expression) => FLAG.test(expression.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/!!/g, ''));
const LABEL_SWAP = new RegExp(`\\b${WORKING_WORD}\\b[\\w.!=\\s&|'"]*\\?\\s*(?:ui|uiFormat)\\(`);

// A frame needs a document name. Native controls have their own labeling contract.
const NATIVE_TITLE_HOSTS = new Set(['iframe', 'button', 'input', 'select', 'textarea']);

// Native control and title rules inspect JSX attributes. A tag in sample text is not a control, and an arrow in a prop does not end the tag.
function scanNativeElements(file, source, bump) {
  if (!/<button\b|\btitle\s*=/.test(source)) return;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JSX);
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName)) {
      const tag = node.tagName.text;
      if (tag === 'button') bump('rawButton');
      if (/^[a-z]/.test(tag) && !NATIVE_TITLE_HOSTS.has(tag)
          && node.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.text === 'title')) bump('hostTitle');
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

function scanJsxFile(file, source, metrics) {
  const bump = (name, n = 1) => { if (n) (metrics[name][file] = (metrics[name][file] || 0) + n); };
  const text = stripJsComments(source);
  if (!file.startsWith('ui/components/')) {
    scanNativeElements(file, source, bump);
    bump('handSwitch', (text.match(/\brole=(?:"switch"|'switch'|\{\s*['"]switch['"]\s*\})/g) || []).length);
    let legacy = 0, switchRows = 0;
    for (const body of classNameStrings(text)) { legacy += (body.match(LEGACY_BUTTON) || []).length; switchRows += (body.match(LEGACY_SWITCH_ALL) || []).length; }
    bump('legacyButtonClass', legacy);
    bump('legacySwitchClass', switchRows);
    let swaps = 0;
    for (const el of buttonElements(text)) if (!/\bbusy=/.test(el.open) && LABEL_SWAP.test(el.body)) swaps++;
    bump('busyLabelSwap', swaps);
    let bare = 0;
    for (const el of buttonElements(text)) if (!/\b(?:busy|lock)=/.test(el.open) && waitsOnFlag(disabledExpression(el.open))) bare++;
    bump('bareBusyDisabled', bare);
    bump('rawChoiceInput', (text.match(/\btype=(?:"(?:checkbox|radio)"|'(?:checkbox|radio)'|\{\s*['"](?:checkbox|radio)['"]\s*\})/g) || []).length);
  }
  const glyph = new RegExp(`>\\s*(?:[${ICON_GLYPHS}]|\\{\\s*['"\`][${ICON_GLYPHS}]['"\`]\\s*\\})\\s*<`, 'g');
  bump('glyphIcon', (text.match(glyph) || []).length);
  let handoffs = 0;
  for (const match of text.matchAll(HANDOFF)) {
    if (match[1] === 'busy' && DISPLAY_BUSY_TAGS.has(/^<([\w.]+)/.exec(text.slice(text.lastIndexOf('<', match.index)))?.[1])) continue;
    handoffs++;
  }
  bump('serviceHandoff', handoffs);
}

function scanJsFile(file, source, found) {
  const text = stripJsComments(source);
  const call = /(?<![\w$.])(window\.|globalThis\.)?(confirm|alert|prompt)\s*\(/g;
  /* A function the file declares itself (RemoveDialog's confirm()) is not the browser dialog. */
  const local = new Set([...text.matchAll(/\b(?:function\s+|(?:const|let|var)\s+)(confirm|alert|prompt)\b/g)].map((d) => d[1]));
  let m;
  while ((m = call.exec(text))) {
    if (!m[1] && local.has(m[2])) continue;
    const line = text.slice(0, m.index).split('\n').length;
    found.dialogs.push({ file, line, call: m[0].trim() });
  }
  for (const d of source.matchAll(/(--[\w-]+)\s*['"`]?\s*:/g)) (found.defined ||= new Set()).add(d[1]);
  for (const d of source.matchAll(/['"`](--[\w-]+)['"`]/g)) (found.defined ||= new Set()).add(d[1]);
}

/* Scan ui/**: returns the ratchet counts and the hard-rule violations. */
export function scanUi(root = ROOT) {
  const metrics = Object.fromEntries(Object.keys(RULES).map((name) => [name, {}]));
  const found = { keyframes: [], cjk: [], dialogs: [], used: [], defined: new Set() };
  const ui = join(root, 'ui');
  for (const abs of walk(ui, ['.css', '.js', '.jsx']).sort()) {
    const file = relative(root, abs).split(sep).join('/');
    const source = readFileSync(abs, 'utf8');
    if (file.endsWith('.css')) scanCssFile(file, source, metrics, found);
    else {
      if (file.endsWith('.jsx')) scanJsxFile(file, source, metrics);
      scanJsFile(file, source, found);
      const disables = countLintDisables(source);
      if (disables) metrics.lintDisable[file] = disables;
      if (!CHAT_HANDOFF_HOMES.test(file)) {
        const asks = (stripJsComments(source).match(/\baskInChat\b/g) || []).length;
        if (asks) metrics.chatHandOff[file] = asks;
      }
      const old = (stripJsComments(source).match(CHAT_OLD_WORDING) || []).length;
      if (old) metrics.chatOldWording[file] = old;
    }
  }
  const byName = new Map();
  for (const k of found.keyframes) byName.set(k.name, [...(byName.get(k.name) || []), k]);
  const duplicateKeyframes = [...byName].filter(([, list]) => list.length > 1).map(([name, list]) => ({ name, sites: list.map((k) => `${k.file}:${k.line}`) }));
  const cjkContent = found.cjk.filter((hit) => !ALLOW.cjkContent.some((a) => a.file === hit.file && hit.selector.includes(a.selector)));
  const dialogCalls = found.dialogs.filter((hit) => !ALLOW.dialogCalls.some((a) => a.file === hit.file));
  const allowedVars = new Set(ALLOW.undefinedVars.map((a) => a.name));
  const undefinedVars = [];
  const seen = new Set();
  for (const use of found.used) {
    if (found.defined.has(use.name) || allowedVars.has(use.name) || seen.has(use.name)) continue;
    seen.add(use.name);
    undefinedVars.push({ name: use.name, site: `${use.file}:${use.line}` });
  }
  for (const rule of Object.values(metrics)) for (const file of Object.keys(rule)) if (!rule[file]) delete rule[file];
  /* The hard rules about the main chat: a listed file is left out of the counts (so nothing is baselined), and a listed file that has nothing left is stale. */
  const staleChat = [];
  for (const rule of ['chatHandOff', 'chatOldWording']) {
    for (const allowed of ALLOW[rule]) {
      if (metrics[rule][allowed.file]) delete metrics[rule][allowed.file];
      else staleChat.push(`${rule} ${allowed.file} (${allowed.issue})`);
    }
  }
  /* An allow-list entry that no longer matches anything must be deleted so the rule stays tight. */
  const usedNames = new Set(found.used.map((use) => use.name));
  const staleAllow = [
    ...ALLOW.dialogCalls.filter((a) => !found.dialogs.some((hit) => hit.file === a.file)).map((a) => `dialogCalls ${a.file} (${a.issue})`),
    ...ALLOW.cjkContent.filter((a) => !found.cjk.some((hit) => hit.file === a.file && hit.selector.includes(a.selector))).map((a) => `cjkContent ${a.file} ${a.selector} (${a.issue})`),
    ...ALLOW.undefinedVars.filter((a) => found.defined.has(a.name) || !usedNames.has(a.name)).map((a) => `undefinedVars ${a.name}`),
    ...(root === ROOT ? staleChat : []),
    ...(root === ROOT ? ACCENT_FILL_ALLOW.filter((entry) => !found.accentAllowed?.has(entry)).map((entry) => `accentFill ${entry.file} ${entry.selector} (${entry.why})`) : []),
  ];
  return { metrics, duplicateKeyframes, cjkContent, dialogCalls, undefinedVars, staleAllow };
}

export function readBaseline() {
  return existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')).metrics : {};
}

/* Compare current counts with a baseline: lists regressions (up) and gains (down). */
export function diffMetrics(current, baseline) {
  const regressions = [], gains = [];
  for (const rule of Object.keys(RULES)) {
    const now = current[rule] || {}, was = baseline[rule] || {};
    for (const file of new Set([...Object.keys(now), ...Object.keys(was)])) {
      const a = now[file] || 0, b = was[file] || 0;
      if (a > b) regressions.push({ rule, file, was: b, now: a });
      else if (a < b) gains.push({ rule, file, was: b, now: a });
    }
  }
  return { regressions, gains };
}

export const describe = ({ rule, file, was, now }) => `  ${rule.padEnd(18)} ${file}  ${was} -> ${now}  (${RULES[rule].issue}: ${RULES[rule].why}; fix: ${RULES[rule].fix})`;

function sortedMetrics(metrics) {
  return Object.fromEntries(Object.keys(RULES).map((rule) => [rule,
    Object.fromEntries(Object.keys(metrics[rule] || {}).sort().map((file) => [file, metrics[rule][file]]))]));
}

export function writeBaseline(metrics) {
  const payload = {
    note: 'Per-file counts may only fall. Regenerate with node scripts/qa/guardrail-baseline.mjs --update (lowers only; --allow-increase for the coordinator).',
    metrics: sortedMetrics(metrics),
  };
  writeFileSync(BASELINE_FILE, `${JSON.stringify(payload, null, 2)}\n`);
}

function main() {
  const args = new Set(process.argv.slice(2));
  const { metrics } = scanUi();
  const baseline = readBaseline();
  const { regressions, gains } = diffMetrics(metrics, baseline);
  const totals = Object.keys(RULES).map((rule) => `${rule}=${Object.values(metrics[rule]).reduce((a, b) => a + b, 0)}`).join(' ');
  console.log(`current totals: ${totals}`);
  if (regressions.length) console.log(`\nIncreases vs baseline (${regressions.length}):\n${regressions.map(describe).join('\n')}`);
  if (gains.length) console.log(`\nDecreases vs baseline (${gains.length}):\n${gains.map(describe).join('\n')}`);
  if (!regressions.length && !gains.length) console.log('Baseline matches the tree.');
  if (!args.has('--update')) { process.exitCode = regressions.length ? 1 : 0; return; }
  if (regressions.length && !args.has('--allow-increase')) {
    console.error('\nRefusing to update: counts went up. Fix the new raw values, or pass --allow-increase (coordinator only).');
    process.exitCode = 1;
    return;
  }
  const next = args.has('--allow-increase') ? metrics : mergeLowered(metrics, baseline);
  writeBaseline(next);
  console.log(`\nBaseline written: ${toRel(BASELINE_FILE)}`);
}

/* Keep each baseline count unless the tree now has fewer; files absent from the baseline stay absent. */
export function mergeLowered(current, baseline) {
  const out = {};
  for (const rule of Object.keys(RULES)) {
    out[rule] = {};
    for (const file of Object.keys(current[rule] || {})) {
      const was = (baseline[rule] || {})[file];
      out[rule][file] = was === undefined ? current[rule][file] : Math.min(was, current[rule][file]);
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
