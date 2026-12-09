import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { extname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const DEFAULT_LIMIT = 800;
export const MAX_SINGLE_LINE_LENGTH = 4000;

const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.css']);
const EXCLUDED_DIR_RE = /(?:^|\/)(?:docs|dist|build|bundles|node_modules|tests\/fixtures)\//;
const FIXTURE_OR_DOCS_RE = /(?:^|\/)(?:docs|node_modules|tests\/fixtures)\//;
const MINIFIED_FILE_RE = /\.min\.[^/]+$/i;
const ARTIFACT_BASENAME_RE = /^(?:desktop\.js|client\.workspace(?:\.[^/]+)?)$/i;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export function toPosixPath(filePath) {
  return String(filePath).replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isSourceFile(filePath) {
  return SOURCE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isExcludedPath(filePath) {
  const normalized = toPosixPath(filePath);
  return EXCLUDED_DIR_RE.test(normalized) || MINIFIED_FILE_RE.test(normalized);
}

export function isArtifactFilename(filePath) {
  const normalized = toPosixPath(filePath);
  if (FIXTURE_OR_DOCS_RE.test(normalized)) return false;
  return ARTIFACT_BASENAME_RE.test(posix.basename(normalized));
}

export function countLines(text) {
  if (!text) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return text.endsWith('\n') ? count : count + 1;
}

export function findLongestLine(text) {
  if (!text) return { maxLength: 0, lineNumber: 0 };
  let maxLength = 0;
  let maxLine = 1;
  let currentLength = 0;
  let lineNumber = 1;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      if (currentLength > maxLength) {
        maxLength = currentLength;
        maxLine = lineNumber;
      }
      currentLength = 0;
      lineNumber++;
    } else if (code !== 13) {
      currentLength++;
    }
  }
  if (currentLength > maxLength) {
    maxLength = currentLength;
    maxLine = lineNumber;
  }
  return { maxLength, lineNumber: maxLine };
}

export function parseLimit(cliLimit, envLimit) {
  const raw = cliLimit !== undefined ? cliLimit : envLimit;
  if (raw === undefined || raw === '') return DEFAULT_LIMIT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid file size limit "${raw}": expected a positive integer.`);
  }
  return parsed;
}

export function parseCliArgs(argv, env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' },
      files: { type: 'string', multiple: true },
      limit: { type: 'string' },
      'warn-only': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  const files = (values.files || [])
    .flatMap(item => item.split(','))
    .map(item => toPosixPath(item.trim()))
    .filter(Boolean);

  const defaultBase = `origin/${env.GITHUB_BASE_REF || 'main'}`;
  return {
    base: values.base || defaultBase,
    baseProvided: values.base !== undefined,
    files,
    limit: parseLimit(values.limit, env.FILE_SIZE_LIMIT),
    warnOnly: Boolean(values['warn-only']),
    help: Boolean(values.help),
  };
}

export function runGit(args, cwd, { encoding = 'utf8', input, maxBuffer = GIT_MAX_BUFFER } = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding,
    input,
    maxBuffer,
  });
  if (result.error) throw result.error;
  return result;
}

export function resolveCommit(ref, cwd) {
  const res = runGit(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], cwd);
  if (res.status !== 0) return null;
  return res.stdout.trim();
}

export function resolveCompareRef(baseRef, cwd) {
  const headSha = resolveCommit('HEAD', cwd);
  if (!headSha) {
    throw new Error(`Cannot resolve HEAD commit in "${cwd}".`);
  }
  const baseSha = resolveCommit(baseRef, cwd);
  if (!baseSha) {
    throw new Error(`Cannot resolve base git ref "${baseRef}" in "${cwd}".`);
  }
  const mergeBase = runGit(['merge-base', baseSha, headSha], cwd);
  if (mergeBase.status === 0 && mergeBase.stdout.trim()) {
    return { baseRef, compareRef: mergeBase.stdout.trim(), usedMergeBase: true };
  }
  return { baseRef, compareRef: baseSha, usedMergeBase: false };
}

export function parseNameStatusZ(raw) {
  if (!raw) return [];
  const tokens = raw.split('\0');
  if (tokens.length && tokens[tokens.length - 1] === '') tokens.pop();
  const entries = [];
  for (let i = 0; i < tokens.length;) {
    const statusToken = tokens[i++];
    if (!statusToken) continue;
    const status = statusToken[0];
    if (status === 'R' || status === 'C') {
      const oldPath = toPosixPath(tokens[i++] || '');
      const newPath = toPosixPath(tokens[i++] || '');
      entries.push({ status, oldPath, path: newPath });
    } else {
      const filePath = toPosixPath(tokens[i++] || '');
      entries.push({ status, oldPath: status === 'A' ? null : filePath, path: filePath });
    }
  }
  return entries;
}

function readGitBlob(ref, filePath, cwd) {
  const res = runGit(['show', `${ref}:${filePath}`], cwd);
  if (res.status !== 0) return null;
  return res.stdout;
}

function formatDelta(delta) {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

export function evaluateEntry({
  status,
  path: filePath,
  beforeContent,
  afterContent,
  limit = DEFAULT_LIMIT,
}) {
  const violations = [];
  let debtReduction = null;
  let checkedSource = false;
  let beforeLines = null;
  let afterLines = null;
  let delta = 0;

  if (status === 'D') {
    return { checkedSource, beforeLines, afterLines, delta, violations, debtReduction };
  }

  if (isArtifactFilename(filePath)) {
    violations.push({
      path: filePath,
      kind: 'artifact',
      beforeLines: null,
      afterLines: null,
      delta: null,
      reason: `疑似误提交构建产物 (${posix.basename(filePath)})`,
      hint: '请从提交中移除构建产物并确认 .gitignore 规则',
    });
  }

  if (!isSourceFile(filePath) || isExcludedPath(filePath)) {
    return { checkedSource, beforeLines, afterLines, delta, violations, debtReduction };
  }

  checkedSource = true;
  afterLines = countLines(afterContent);
  beforeLines = beforeContent === null ? null : countLines(beforeContent);
  delta = beforeLines === null ? afterLines : afterLines - beforeLines;

  const longest = findLongestLine(afterContent);
  if (longest.maxLength > MAX_SINGLE_LINE_LENGTH) {
    violations.push({
      path: filePath,
      kind: 'minified-line',
      beforeLines,
      afterLines,
      delta,
      reason: `第 ${longest.lineNumber} 行长达 ${longest.maxLength} 字符 (>${MAX_SINGLE_LINE_LENGTH})，疑似 minified 构建产物`,
      hint: '勿提交打包压缩产物；若为内联数据请拆出至 fixture/json 或格式化',
    });
  }

  if (beforeLines === null && afterLines > limit) {
    violations.push({
      path: filePath,
      kind: 'new-oversize',
      beforeLines: 0,
      afterLines,
      delta: afterLines,
      reason: `新增源码文件超过 ${limit} 行上限 (${afterLines} > ${limit})`,
      hint: '请按职责拆分为多个子模块，保持单文件 <= ' + limit + ' 行',
    });
  } else if (beforeLines !== null && beforeLines <= limit && afterLines > limit) {
    violations.push({
      path: filePath,
      kind: 'crossed-limit',
      beforeLines,
      afterLines,
      delta,
      reason: `原 <=${limit} 行文件改动后超出上限 (${beforeLines} -> ${afterLines})`,
      hint: '请先拆子模块落位，避免文件跨过 ' + limit + ' 行阈值',
    });
  } else if (beforeLines !== null && beforeLines > limit && afterLines > beforeLines) {
    violations.push({
      path: filePath,
      kind: 'grew-oversize',
      beforeLines,
      afterLines,
      delta,
      reason: `已超 ${limit} 行的大文件只许减不许增，请先拆子模块落位 (${beforeLines} -> ${afterLines})`,
      hint: '请先抽离独立子模块或 helper，使原大文件行数净减或持平',
    });
  } else if (beforeLines !== null && beforeLines > limit && afterLines < beforeLines) {
    debtReduction = {
      path: filePath,
      beforeLines,
      afterLines,
      delta,
    };
  }

  return { checkedSource, beforeLines, afterLines, delta, violations, debtReduction };
}

function formatLineLabel(value) {
  return value === null ? '-' : String(value);
}

export function formatConsoleReport(result, { emitAnnotations = false } = {}) {
  const modeNote = result.warnOnly ? ', warn-only' : '';
  const lines = [
    `File-size guardrail (limit: ${result.limit} lines${modeNote}, mode: ${result.mode})`,
    `Changed entries: ${result.changedFilesCount} | Source files checked: ${result.checkedSourceCount} | Net line delta: ${formatDelta(result.netLineDelta)}`,
  ];

  if (result.debtReductions.length > 0) {
    lines.push('Debt reductions (还债):');
    for (const item of result.debtReductions) {
      lines.push(`  [还债] ${item.path}: ${item.beforeLines} -> ${item.afterLines} (${formatDelta(item.delta)})`);
    }
  }

  if (result.violations.length > 0) {
    lines.push(`Violations (${result.violations.length}):`);
    for (const v of result.violations) {
      const beforeStr = formatLineLabel(v.beforeLines);
      const afterStr = formatLineLabel(v.afterLines);
      const deltaStr = v.delta === null ? '-' : formatDelta(v.delta);
      lines.push(`  [ALERT] ${v.path}: ${beforeStr} -> ${afterStr} (${deltaStr}) | ${v.reason} | 建议: ${v.hint}`);
      if (emitAnnotations) {
        lines.push(`::warning file=${v.path}::${v.reason} (${beforeStr} -> ${afterStr}, ${deltaStr}). ${v.hint}`);
      }
    }
  } else {
    lines.push('PASS: No file-size or build-artifact guardrail violations.');
  }

  return lines.join('\n');
}

export function escapeCell(text) {
  return String(text).replaceAll('|', '\\|').replace(/\r\n?|\n/g, ' ');
}

export function formatStepSummaryMarkdown(result) {
  const statusText = result.violations.length > 0 ? 'ALERT (non-blocking observation)' : 'PASS';
  const lines = [
    `### File-Size Guardrail (limit: ${result.limit} lines) — ${statusText}`,
    '',
    `- Changed files in diff: **${result.changedFilesCount}** (source files checked: **${result.checkedSourceCount}**)`,
    `- Net source line delta: **${formatDelta(result.netLineDelta)}**`,
    `- Violations: **${result.violations.length}** | Debt reductions (还债): **${result.debtReductions.length}**`,
    '',
  ];

  if (result.violations.length > 0 || result.debtReductions.length > 0) {
    lines.push('| File | Outcome | Before | After | Delta | Reason / Note |');
    lines.push('| --- | --- | ---: | ---: | ---: | --- |');
    for (const v of result.violations) {
      const deltaStr = v.delta === null ? '-' : formatDelta(v.delta);
      lines.push(`| \`${escapeCell(v.path)}\` | ALERT | ${formatLineLabel(v.beforeLines)} | ${formatLineLabel(v.afterLines)} | ${deltaStr} | ${escapeCell(v.reason)} |`);
    }
    for (const item of result.debtReductions) {
      lines.push(`| \`${escapeCell(item.path)}\` | 还债 | ${item.beforeLines} | ${item.afterLines} | ${formatDelta(item.delta)} | 大文件行数净减 |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function appendStepSummary(summaryFile, markdown) {
  if (!summaryFile) return false;
  let prefix = '';
  if (existsSync(summaryFile)) {
    const existing = readFileSync(summaryFile, 'utf8');
    if (existing.length > 0 && !/(?:\r?\n){2}$/.test(existing)) {
      prefix = /\r?\n$/.test(existing) ? '\n' : '\n\n';
    }
  }
  const suffix = markdown.endsWith('\n') ? '' : '\n';
  appendFileSync(summaryFile, `${prefix}${markdown}${suffix}`, 'utf8');
  return true;
}

function collectGitEntries(baseRef, cwd) {
  const { compareRef, usedMergeBase } = resolveCompareRef(baseRef, cwd);
  const diff = runGit(['diff', '--name-status', '-M', '-z', compareRef, 'HEAD'], cwd);
  if (diff.status !== 0) {
    throw new Error(`git diff failed comparing ${compareRef}..HEAD: ${diff.stderr}`);
  }
  const entries = parseNameStatusZ(diff.stdout);
  return {
    mode: usedMergeBase ? `git merge-base (${compareRef.slice(0, 7)}..HEAD)` : `git direct (${compareRef.slice(0, 7)}..HEAD)`,
    entries: entries.map(entry => {
      if (entry.status === 'D') return { ...entry, beforeContent: null, afterContent: null };
      const shouldReadSource = isSourceFile(entry.path) && !isExcludedPath(entry.path);
      if (!shouldReadSource) return { ...entry, beforeContent: null, afterContent: null };
      const afterContent = readGitBlob('HEAD', entry.path, cwd);
      const oldUsable = entry.oldPath && isSourceFile(entry.oldPath) && !isExcludedPath(entry.oldPath);
      const beforeContent = oldUsable ? readGitBlob(compareRef, entry.oldPath, cwd) : null;
      return { ...entry, beforeContent, afterContent: afterContent ?? '' };
    }),
  };
}

function collectExplicitFileEntries(files, baseRef, baseProvided, cwd) {
  let compareRef = null;
  const resolvedCompare = resolveCommit('HEAD', cwd) ? resolveCommit(baseRef, cwd) : null;
  if (baseProvided && !resolvedCompare) {
    throw new Error(`Cannot resolve base git ref "${baseRef}" in "${cwd}".`);
  }
  if (resolvedCompare) {
    const headSha = resolveCommit('HEAD', cwd);
    const mergeBase = runGit(['merge-base', resolvedCompare, headSha], cwd);
    compareRef = mergeBase.status === 0 && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : resolvedCompare;
  }

  return {
    mode: compareRef ? `files + base (${compareRef.slice(0, 7)})` : 'files',
    entries: files.map(filePath => {
      const absPath = resolve(cwd, filePath);
      if (!existsSync(absPath)) {
        throw new Error(`File not found for --files check: "${filePath}".`);
      }
      const shouldReadSource = isSourceFile(filePath) && !isExcludedPath(filePath);
      const afterContent = shouldReadSource ? readFileSync(absPath, 'utf8') : null;
      const beforeContent = shouldReadSource && compareRef ? readGitBlob(compareRef, filePath, cwd) : null;
      return {
        status: beforeContent === null ? 'A' : 'M',
        oldPath: beforeContent === null ? null : filePath,
        path: filePath,
        beforeContent,
        afterContent,
      };
    }),
  };
}

export function runGuardrail({
  cwd = process.cwd(),
  base,
  baseProvided = false,
  files = [],
  limit = DEFAULT_LIMIT,
  warnOnly = false,
  env = process.env,
} = {}) {
  const effectiveBase = base || `origin/${env.GITHUB_BASE_REF || 'main'}`;
  const collected = files.length > 0
    ? collectExplicitFileEntries(files, effectiveBase, baseProvided, cwd)
    : collectGitEntries(effectiveBase, cwd);

  const violations = [];
  const debtReductions = [];
  let checkedSourceCount = 0;
  let netLineDelta = 0;

  for (const entry of collected.entries) {
    const evaluated = evaluateEntry({ ...entry, limit });
    if (evaluated.checkedSource) {
      checkedSourceCount++;
      netLineDelta += evaluated.delta;
    }
    violations.push(...evaluated.violations);
    if (evaluated.debtReduction) debtReductions.push(evaluated.debtReduction);
  }

  const result = {
    mode: collected.mode,
    limit,
    warnOnly,
    changedFilesCount: collected.entries.length,
    checkedSourceCount,
    netLineDelta,
    violations,
    debtReductions,
    exitCode: violations.length > 0 && !warnOnly ? 1 : 0,
  };

  const emitAnnotations = env.GITHUB_ACTIONS === 'true';
  const output = formatConsoleReport(result, { emitAnnotations });
  const markdown = formatStepSummaryMarkdown(result);
  return { ...result, output, markdown };
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  try {
    const options = parseCliArgs(process.argv.slice(2), process.env);
    if (options.help) {
      console.log('Usage: node scripts/qa/file-size-guardrail.mjs [--base <git-ref>] [--files <p1,p2>] [--limit <n>] [--warn-only]');
    } else {
      const result = runGuardrail({ ...options, cwd: process.cwd(), env: process.env });
      console.log(result.output);
      if (process.env.GITHUB_STEP_SUMMARY) {
        try {
          appendStepSummary(process.env.GITHUB_STEP_SUMMARY, result.markdown);
        } catch (summaryError) {
          console.warn(`File-size guardrail: failed writing GITHUB_STEP_SUMMARY (${summaryError.message}).`);
        }
      }
      process.exitCode = result.exitCode;
    }
  } catch (error) {
    console.error(`File-size guardrail error: ${error.message}`);
    process.exitCode = 2;
  }
}
