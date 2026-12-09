import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  DEFAULT_LIMIT, countLines, isArtifactFilename, isExcludedPath, isSourceFile, resolveCommit, runGit,
} from './file-size-guardrail.mjs';

const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;
const ALLOW_LIST = new URL('./file-size-allow.txt', import.meta.url);

function gitOutput(cwd, args, options) {
  const result = runGit(args, cwd, options);
  if (result.status !== 0) {
    throw new Error('git ' + args[0] + ' failed: ' + String(result.stderr).trim());
  }
  return result.stdout;
}

function sourceEntries(cwd, sha) {
  const entries = gitOutput(cwd, ['ls-tree', '-r', '-l', '-z', '--full-tree', sha]).split('\0');
  return entries.flatMap(entry => {
    const match = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t([\s\S]+)$/.exec(entry);
    if (!match) return [];
    const [, hash, size, path] = match;
    return isSourceFile(path) && !isExcludedPath(path) && !isArtifactFilename(path) ? [{ path, hash, size: Number(size) }] : [];
  });
}

function blobSizes(cwd, entries) {
  const sizes = new Map();
  const blobs = new Map(entries.map(({ hash, size }) => [hash, size]));
  if (!blobs.size) return sizes;
  // Reserve exactly the content and batch framing advertised by ls-tree, one entry per blob hash.
  const maxBuffer = [...blobs].reduce((sum, [hash, size]) => sum + hash.length + String(size).length + 8 + size, 0);
  const batch = gitOutput(cwd, ['cat-file', '--batch'], { input: [...blobs.keys()].join('\n') + '\n', encoding: null, maxBuffer });
  let offset = 0;
  for (const [hash, size] of blobs) {
    const newline = batch.indexOf(10, offset);
    const header = batch.toString('utf8', offset, newline);
    const start = newline + 1;
    const end = start + size;
    if (header !== hash + ' blob ' + size || batch[end] !== 10) {
      throw new Error('Unexpected git cat-file output for ' + hash);
    }
    sizes.set(hash, countLines(batch.toString('utf8', start, end)));
    offset = end + 1;
  }
  return sizes;
}

function churnByPath(cwd, sha, from, to) {
  const shallow = gitOutput(cwd, ['rev-parse', '--is-shallow-repository']).trim() === 'true';
  if (shallow) return null;
  const commits = gitOutput(cwd, ['log', sha, '--no-merges', '--no-show-signature', '--format=%H %ct', '--']);
  const inWindow = commits.trim().split('\n').filter(Boolean).flatMap(line => {
    const [hash, seconds] = line.trim().split(' ');
    const timestamp = Number(seconds) * 1000;
    return timestamp >= from.getTime() && timestamp <= to.getTime() ? [hash] : [];
  });
  const counts = new Map();
  if (!inWindow.length) return counts;
  const names = gitOutput(cwd, [
    'diff-tree', '--stdin', '--no-commit-id', '--root', '-r', '--no-renames', '--name-only', '-z',
  ], { input: inWindow.join('\n') + '\n' });
  for (const path of names.split('\0')) {
    if (path) counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  return counts;
}

export function parseAllowList(text) {
  const entries = new Map();
  for (const line of text.split(/\r?\n/).map(value => value.trim())) {
    if (!line || line.startsWith('#')) continue;
    const [path, reason, review, ...extra] = line.split('|').map(value => value.trim());
    const date = new Date(review);
    if (!path || !reason || !/^\d{4}-\d{2}-\d{2}$/.test(review) || extra.length
      || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== review || entries.has(path)) {
      throw new Error('Invalid file-size exception: ' + line);
    }
    entries.set(path, { reason, review });
  }
  return entries;
}

export function inventory({ cwd = process.cwd(), ref = 'HEAD', asOf = new Date(), exceptions = new Map() } = {}) {
  const sha = resolveCommit(ref, cwd);
  if (!sha) throw new Error('Cannot resolve git ref ' + ref);
  const until = new Date(asOf);
  const since = new Date(until.getTime() - WINDOW_DAYS * DAY_MS);
  const entries = sourceEntries(cwd, sha);
  const sizes = blobSizes(cwd, entries);
  const churn = churnByPath(cwd, sha, since, until);
  const rows = entries.map(({ path, hash }) => ({
    path,
    lines: sizes.get(hash),
    commits: churn === null ? null : churn.get(path) ?? 0,
  })).filter(row => row.lines > DEFAULT_LIMIT)
    .sort((left, right) => right.lines - left.lines || (left.path < right.path ? -1 : 1));
  const over = new Set(rows.map(row => row.path));
  return { sha, since, until, files: entries.length, rows, exceptions, unused: [...exceptions.keys()].filter(path => !over.has(path)), shallow: churn === null };
}

function report(result) {
  const today = result.until.toISOString().slice(0, 10);
  const output = [
    'File-size inventory (advisory, over ' + DEFAULT_LIMIT + ' lines)',
    'Commit ' + result.sha,
    'Churn window ' + result.since.toISOString() + ' through ' + result.until.toISOString(),
    'Tracked sources: ' + result.files + ', over limit: ' + result.rows.length,
    'Lines\tCommits\tPath',
  ];
  if (result.shallow) output.push('Shallow clone: churn is unknown. Fetch complete history and rerun.');
  for (const { path, lines, commits } of result.rows) {
    const exception = result.exceptions.get(path);
    const notes = exception
      ? '\t' + exception.reason + ' (review ' + exception.review + (exception.review <= today ? ', due' : '') + ')'
      : '';
    output.push(lines + '\t' + (commits ?? 'unknown') + '\t' + path + notes);
  }
  for (const path of result.unused) output.push('Review exception for file outside the over-limit inventory: ' + path);
  return output.join('\n');
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { values } = parseArgs({
      options: { ref: { type: 'string' }, 'as-of': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
    if (values.help) {
      console.log('Usage: node scripts/qa/file-size.mjs [--ref <git-ref>] [--as-of <UTC ISO timestamp>]');
    } else {
      const date = values['as-of'];
      if (date !== undefined && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(date)
        || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().replace('.000', '') !== date)) {
        throw new Error('--as-of requires a valid UTC timestamp such as 2026-12-09T09:00:00Z');
      }
      const exceptions = parseAllowList(readFileSync(ALLOW_LIST, 'utf8'));
      console.log(report(inventory({ ref: values.ref, asOf: date, exceptions })));
    }
  } catch (error) {
    console.error('File-size inventory error: ' + error.message);
    process.exitCode = 2;
  }
}
