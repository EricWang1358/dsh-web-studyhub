import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export const SHARD_DIR = "shards";
/** Fields every reader may rely on; older libraries are missing newer ones. */
export const FIELDS = ["sources", "decks", "drafts", "attempts", "runs", "oralRuns", "teaching", "coach", "feedback", "prepared", "inbox", "skeletons", "topicGroups", "notes", "workflowTemplates", "workflowSessions", "courses"];
export const PER_ITEM = ["sources", "decks", "drafts", "runs", "oralRuns", "workflowTemplates", "workflowSessions", "courses"];
export const WHOLE = ["teaching", "coach", "feedback", "prepared", "inbox", "skeletons", "topicGroups", "notes"];
export const ATTEMPT_CHUNK = 1000;
export const BASE_COLLECTIONS = new Map([
  ...PER_ITEM.map(name => [name, { mode: "item" }]),
  ...WHOLE.map(name => [name, { mode: "whole" }]),
  ["attempts", { mode: "chunk", chunkSize: ATTEMPT_CHUNK }],
]);

export const validCollectionName = name => typeof name === "string" &&
  /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(name) &&
  !["__proto__", "prototype", "constructor", "version", "revision", "format", "shards", "collections"].includes(name);

export const normalizeCollectionDefinition = (descriptor = {}) => {
  const mode = descriptor.mode || "item";
  if (!["item", "whole", "chunk"].includes(mode)) throw new Error("Invalid collection mode");
  const definition = { mode, ...(mode === "chunk" ? { chunkSize: descriptor.chunkSize ?? ATTEMPT_CHUNK } : {}) };
  if (mode === "chunk" && (!Number.isSafeInteger(definition.chunkSize) || definition.chunkSize < 1))
    throw new Error("Invalid collection chunk size");
  return definition;
};

export const collectionDefinitions = (state, previous, registered = BASE_COLLECTIONS) => {
  const definitions = new Map(BASE_COLLECTIONS);
  const persisted = previous?.collections?.format === 'study-collections/v1' ? previous.collections.definitions : {};
  for (const [name, descriptor] of Object.entries(persisted || {}))
    if (validCollectionName(name) && ["item", "whole", "chunk"].includes(descriptor?.mode))
      definitions.set(name, normalizeCollectionDefinition(descriptor));
  for (const [name, descriptor] of registered) definitions.set(name, descriptor);
  // Collections contributed by an absent plugin must survive unrelated writes.
  for (const name of Object.keys(previous?.shards || {}))
    if (!definitions.has(name)) definitions.set(name,
      { mode: Array.isArray(previous.shards[name]) ? "item" : "whole" });
  for (const [name, value] of Object.entries(state))
    if (validCollectionName(name) && Array.isArray(value) && !definitions.has(name))
      definitions.set(name, { mode: "whole" });
  return definitions;
};

let restorePointsPromise;
/** Lazy-load restore-points helpers only on commits, GC sweeps, or explicit restore-point actions. */
export const loadRestorePoints = () => (restorePointsPromise ??= import("../contexts/library/restore-points.js")
  .catch((error) => {
    restorePointsPromise = null;
    throw error;
  }));

export const validShardName = (name) =>
  typeof name === "string" &&
  /^[A-Za-z][A-Za-z0-9_.-]{0,95}\/[A-Za-z0-9_.-]+\.json$/.test(name) &&
  !name.includes("..");

export const shardNames = (manifest) =>
  Object.values(manifest.shards)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter((x) => typeof x === "string");

/** Validate and resolve a shard path strictly inside `shardRoot` so tampered manifests cannot traverse outside `shards/`. */
export function resolveShardPath(shardRoot, name) {
  if (!validShardName(name)) {
    throw Object.assign(new Error(`Invalid library shard path ${name}`), { code: "EINVAL" });
  }
  const base = resolve(shardRoot);
  const target = resolve(base, name);
  if (!target.startsWith(`${base}${sep}`)) {
    throw Object.assign(new Error(`Invalid library shard path ${name}`), { code: "EINVAL" });
  }
  return target;
}

export function validateRestoredRecords(state) {
  for (const field of FIELDS)
    if (state[field].some((item) => !item || typeof item !== "object" || Array.isArray(item)))
      throw new Error(`备份中的 ${field} 包含无效记录`);
  const unique = (items, label) => {
    const seen = new Set();
    for (const item of items) {
      if (typeof item.id !== "string" || !item.id || seen.has(item.id))
        throw new Error(`备份中的 ${label} ID 缺失或重复`);
      seen.add(item.id);
    }
  };
  for (const field of PER_ITEM) unique(state[field], field);
  const cards = state.decks.flatMap((deck) => {
    if (!Array.isArray(deck.cards)) throw new Error("备份中有题组缺少题目列表");
    return deck.cards;
  });
  unique(cards, "题目");
  return state;
}

/** A downloaded full export, never a sharded manifest or an arbitrary deck JSON. */
export function restoreState(raw, { normalizeState }) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.format ||
      !Number.isInteger(raw.version) ||
      !["sources", "decks", "drafts", "attempts", "runs"].every((key) => Array.isArray(raw[key])))
    throw new Error("请选择由「导出学习库」生成的完整 JSON 备份");
  return validateRestoredRecords(normalizeState(raw));
}

export function filterDamagedPrevious(previous) {
  if (!previous.storageIssues?.length) return previous;
  const damaged = new Set(
    previous.storageIssues
      .map((issue) => issue?.file)
      .filter((file) => typeof file === "string" && file.startsWith(`${SHARD_DIR}/`))
      .map((file) => file.slice(SHARD_DIR.length + 1)),
  );
  const cleanFiles = new Map();
  for (const [name, text] of previous.files) {
    if (!damaged.has(name) && text !== undefined) cleanFiles.set(name, text);
  }
  return { ...previous, files: cleanFiles };
}

export async function backupPreUpgrade(root, previous, assemblePrevious) {
  const dir = join(root, "backups");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `study-workspace-v${previous.manifest.version}-${Date.now()}-${randomUUID()}.json`),
    JSON.stringify(assemblePrevious()),
    { encoding: "utf8", flag: "wx" },
  );
}

export async function backupV1Library(root, manifestPath) {
  await mkdir(join(root, "backups"), { recursive: true });
  await copyFile(manifestPath, join(root, "backups", `study-workspace-v1-${Date.now()}.json`));
}

/** Load current library for recovery, catching only malformed JSON on `study-workspace.json`. */
async function loadForRestore(ctx) {
  // Bypass in-process cache so in-place disk corruption is always detected before restore.
  ctx.evictCache();
  try {
    return await ctx.load();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {
      stamp: "corrupt",
      manifest: null,
      files: new Map(),
      raw: null,
      state: ctx.emptyState(),
      storageIssues: [{ file: "study-workspace.json", message: error.message }],
      corruptManifest: true,
    };
  }
}

/** Quarantine raw damaged manifest and existing damaged shard files before restore modifies the live library. */
async function preserveDamagedLibrary(ctx, current, tag) {
  const quarantineDir = join(ctx.root, "backups", `corrupt-before-restore-${tag}`);
  await mkdir(quarantineDir, { recursive: true });
  const manifestPath = join(quarantineDir, "study-workspace.json");
  await copyFile(ctx.path, manifestPath);
  const quarantineShardRoot = resolve(quarantineDir, SHARD_DIR);
  const seen = new Set();
  for (const issue of current.storageIssues || []) {
    if (typeof issue?.file !== "string" || !issue.file.startsWith(`${SHARD_DIR}/`)) continue;
    const name = issue.file.slice(SHARD_DIR.length + 1);
    if (seen.has(name)) continue;
    seen.add(name);
    let srcPath;
    try {
      srcPath = resolveShardPath(ctx.shardRoot, name);
    } catch (error) {
      if (error?.code === "EINVAL") continue;
      throw error;
    }
    try {
      await stat(srcPath);
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const destPath = resolve(quarantineShardRoot, name);
    if (!destPath.startsWith(`${quarantineShardRoot}${sep}`)) continue;
    await mkdir(dirname(destPath), { recursive: true });
    await copyFile(srcPath, destPath);
  }
  return { quarantineDir, manifestPath };
}

/** Save pre-restore safety copy, quarantining damaged live files first whenever the library has corruption. */
async function backupBeforeRestore(ctx, current, snapshot) {
  const tag = `${ctx.now()}-${randomUUID()}`;
  if (current.corruptManifest) {
    const quarantined = await preserveDamagedLibrary(ctx, current, tag);
    return quarantined.manifestPath;
  }
  if (current.storageIssues?.length) await preserveDamagedLibrary(ctx, current, tag);
  const backupDir = join(ctx.root, "backups");
  await mkdir(backupDir, { recursive: true });
  const backupPath = join(backupDir, `study-workspace-before-restore-${tag}.json`);
  await writeFile(backupPath, JSON.stringify(snapshot, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  return backupPath;
}

/** Replace the current library with a validated full export under the store lock. */
export async function restoreLibrary(ctx, backup, { prepareBackup, importOriginals, restoreSidecars } = {}) {
  const restored = restoreState(backup, ctx);
  return ctx.withLock(async () => {
    const current = await loadForRestore(ctx);
    const previous = !current.corruptManifest && prepareBackup ? await prepareBackup(current.state) : current.state;
    await importOriginals?.();
    const backupPath = await backupBeforeRestore(ctx, current, previous);
    restored.revision = Math.max(current.state.revision || 0, restored.revision || 0) + 1;
    ctx.syncCourseReferences(restored);
    ctx.evictCache();
    await ctx.commit(restored, current);
    await restoreSidecars?.();
    return { backupPath, sources: restored.sources.length, decks: restored.decks.length, attempts: restored.attempts.length };
  });
}

export async function listLibraryRestorePoints(ctx) {
  let manifest = null;
  try {
    manifest = (await ctx.load()).manifest;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const { listRestorePoints } = await loadRestorePoints();
  return listRestorePoints(ctx.root, { liveManifest: manifest });
}

/** Restore a sharded manifest snapshot from `restore-points/`, saving current state to `backups/` first. */
export async function restoreLibraryFromPoint(ctx, id) {
  return ctx.withLock(async () => {
    const { readRestorePointManifest } = await loadRestorePoints();
    const point = await readRestorePointManifest(ctx.root, id);
    if (!ctx.isManifest(point.manifest)) {
      throw Object.assign(new Error("恢复点格式无效，当前学习库保持不变"), { code: "restore-point-corrupt" });
    }
    const names = shardNames(point.manifest);
    const pointFiles = new Map();
    await Promise.all(names.map(async (name) => {
      if (!validShardName(name)) {
        throw Object.assign(new Error(`恢复点分片路径无效（${name}），当前学习库保持不变`), { code: "restore-point-corrupt" });
      }
      let text;
      try {
        text = await readFile(resolveShardPath(ctx.shardRoot, name), "utf8");
      } catch (error) {
        if (error.code === "ENOENT") {
          throw Object.assign(new Error(`恢复点缺少分片文件（${name}），当前学习库保持不变`), { code: "restore-point-corrupt" });
        }
        throw error;
      }
      pointFiles.set(name, text);
    }));
    const issues = [];
    const assembled = ctx.assemble(point.manifest, pointFiles, issues);
    if (issues.length > 0) {
      throw Object.assign(new Error(`恢复点分片已损坏（${issues[0].file}），当前学习库保持不变`), { code: "restore-point-corrupt" });
    }
    const restored = validateRestoredRecords(ctx.normalizeState(assembled));
    const current = await loadForRestore(ctx);
    // Degrade restored document versions whose retained original file was already pruned from disk (#1367-2).
    let missingAttachments = 0;
    for (const doc of restored.documents || []) {
      for (const version of doc?.versions || []) {
        const rel = version?.attachment?.path;
        if (!rel) continue;
        const onDisk = await stat(join(ctx.root, rel)).catch((err) => (err?.code === "ENOENT" ? null : err));
        if (onDisk === null) {
          version.attachment = null;
          delete version.originalCheck;
          missingAttachments += 1;
        }
      }
    }
    const backupPath = await backupBeforeRestore(ctx, current, current.state);
    restored.revision = Math.max(current.state.revision || 0, restored.revision || 0) + 1;
    ctx.syncCourseReferences(restored);
    ctx.evictCache();
    await ctx.commit(restored, current);
    return {
      id: point.id,
      date: point.date,
      backupPath,
      revision: restored.revision,
      courses: restored.courses.length,
      sources: restored.sources.length,
      decks: restored.decks.length,
      attempts: restored.attempts.length,
      ...(missingAttachments ? { missingAttachments } : {}),
    };
  });
}

/** Remove shards no longer referenced; failures only leave garbage behind. */
export async function collectUnreferencedShards(ctx, files, previous, { sweep = !previous.manifest || Math.random() < 0.05 } = {}) {
  const { protectedRestorePointShards } = await loadRestorePoints();
  const { protectedShards, releasedShards, skipCollect } = await protectedRestorePointShards(ctx.root);
  if (skipCollect) return;
  if (protectedShards.size) files = new Set([...files.keys(), ...protectedShards]);
  if (releasedShards.size) previous = { ...previous, files: new Map([...[...releasedShards].map((name) => [name, null]), ...previous.files]) };
  const stale = [...previous.files.keys()].filter((name) => !files.has(name));
  // Occasionally sweep for leftovers of interrupted commits too (including dynamically registered collections).
  if (sweep) {
    const dirs = new Set(["misc"]);
    for (const [name, descriptor] of ctx.collections) {
      if (descriptor.mode === "item" || descriptor.mode === "chunk") dirs.add(name);
    }
    for (const name of files.keys ? files.keys() : files) {
      const slash = name.indexOf("/");
      if (slash > 0) dirs.add(name.slice(0, slash));
    }
    for (const entry of await readdir(ctx.shardRoot, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && validCollectionName(entry.name)) dirs.add(entry.name);
    }
    for (const dir of dirs)
      for (const entry of await readdir(join(ctx.shardRoot, dir)).catch(() => []))
        if (!files.has(`${dir}/${entry}`)) stale.push(`${dir}/${entry}`);
  }
  await Promise.all([...new Set(stale)].filter(validShardName).map((name) => rm(resolveShardPath(ctx.shardRoot, name), { force: true }).catch(() => {})));
}
