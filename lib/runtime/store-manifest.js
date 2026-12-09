/* Metadata shared by opening, committing and restoring a sharded library. */

export const LATEST_VERSION = 5;
export const SHARD_FORMAT = "study-sharded";
export const SHARD_DIR = "shards";
/** Fields every reader may rely on; older libraries are missing newer ones. */
export const FIELDS = ["sources", "decks", "drafts", "attempts", "runs", "oralRuns", "teaching", "coach", "feedback", "prepared", "inbox", "skeletons", "topicGroups", "notes", "workflowTemplates", "workflowSessions", "courses"];
export const PER_ITEM = ["sources", "decks", "drafts", "runs", "oralRuns", "workflowTemplates", "workflowSessions", "courses"];
export const WHOLE = ["teaching", "coach", "feedback", "prepared", "inbox", "skeletons", "topicGroups", "notes"];
export const ATTEMPT_CHUNK = 1000;

/** @typedef {{mode: 'item' | 'whole', chunkSize?: never} | {mode: 'chunk', chunkSize: number}} CollectionDefinition */
/** @typedef {{mode?: unknown, chunkSize?: unknown}} CollectionInput */
/** @typedef {Record<string, unknown>} StoredRecord */
/** @typedef {{shards?: unknown, collections?: unknown}} CollectionMetadata */
/** @typedef {StoredRecord & {format: typeof SHARD_FORMAT, shards: StoredRecord}} LibraryManifest */

/** @type {Map<string, CollectionDefinition>} */
export const BASE_COLLECTIONS = new Map([
  ...PER_ITEM.map(/** @returns {[string, CollectionDefinition]} */ name => [name, { mode: "item" }]),
  ...WHOLE.map(/** @returns {[string, CollectionDefinition]} */ name => [name, { mode: "whole" }]),
  ["attempts", { mode: "chunk", chunkSize: ATTEMPT_CHUNK }],
]);

/** The legacy manifest test accepts object-like shard tables, including arrays. @param {unknown} value @returns {value is StoredRecord} */
export const isStoredRecord = (value) => value !== null && typeof value === "object";

/** @param {unknown} value @returns {value is LibraryManifest} */
export const isManifest = (value) => isStoredRecord(value) && value.format === SHARD_FORMAT && isStoredRecord(value.shards);

/** Settings can be absent before or after a legacy migration. @param {unknown} value */
export const storedSettings = (value) => isStoredRecord(value) && !Array.isArray(value) ? value : {};

/** Check the library header before migrating or accepting any of its contents.
 * @param {unknown} state @returns {{state: StoredRecord, version: number}}
 */
export function readLibraryMetadata(state) {
  if (!isStoredRecord(state) || Array.isArray(state))
    throw new Error("Invalid library: expected an object");
  const { version, revision, settings } = state;
  if (version !== undefined && (typeof version !== "number" || !Number.isInteger(version) || version < 1))
    throw new Error("Invalid library version");
  if (revision !== undefined && (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0))
    throw new Error("Invalid library revision");
  if (settings !== undefined && (!isStoredRecord(settings) || Array.isArray(settings)))
    throw new Error("Invalid library settings");
  const sourceVersion = version ?? 1;
  if (sourceVersion > LATEST_VERSION)
    throw new Error(
      `Library version ${sourceVersion} is newer than this build supports (up to ${LATEST_VERSION}); update the plugin`,
    );
  return { state, version: sourceVersion };
}

/** @param {unknown} name @returns {name is string} */
export const validCollectionName = name => typeof name === "string" &&
  /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(name) &&
  !["__proto__", "prototype", "constructor", "version", "revision", "format", "shards", "collections"].includes(name);

/** @param {CollectionInput} [descriptor] @returns {CollectionDefinition} */
export const normalizeCollectionDefinition = (descriptor = {}) => {
  const mode = descriptor.mode || "item";
  if (mode === "item" || mode === "whole") return { mode };
  if (mode !== "chunk") throw new Error("Invalid collection mode");
  const chunkSize = descriptor.chunkSize ?? ATTEMPT_CHUNK;
  if (typeof chunkSize !== "number" || !Number.isSafeInteger(chunkSize) || chunkSize < 1)
    throw new Error("Invalid collection chunk size");
  return { mode, chunkSize };
};

/** @param {StoredRecord} state @param {CollectionMetadata | null | undefined} previous
 * @param {ReadonlyMap<string, CollectionDefinition>} [registered]
 */
export const collectionDefinitions = (state, previous, registered = BASE_COLLECTIONS) => {
  const definitions = new Map(BASE_COLLECTIONS);
  const collections = previous?.collections;
  const persisted = isStoredRecord(collections) && collections.format === 'study-collections/v1' && isStoredRecord(collections.definitions)
    ? collections.definitions : {};
  for (const [name, descriptor] of Object.entries(persisted))
    if (validCollectionName(name) && isStoredRecord(descriptor) && (descriptor.mode === "item" || descriptor.mode === "whole" || descriptor.mode === "chunk"))
      definitions.set(name, normalizeCollectionDefinition(descriptor));
  for (const [name, descriptor] of registered) definitions.set(name, descriptor);
  // Collections contributed by an absent plugin must survive unrelated writes.
  const shards = previous?.shards;
  if (isStoredRecord(shards)) for (const [name, names] of Object.entries(shards))
    if (!definitions.has(name)) definitions.set(name, { mode: Array.isArray(names) ? "item" : "whole" });
  for (const [name, value] of Object.entries(state))
    if (validCollectionName(name) && Array.isArray(value) && !definitions.has(name))
      definitions.set(name, { mode: "whole" });
  return definitions;
};

/** @param {{shards: StoredRecord}} manifest @returns {string[]} */
export const shardNames = (manifest) =>
  Object.values(manifest.shards)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter((x) => typeof x === "string");
