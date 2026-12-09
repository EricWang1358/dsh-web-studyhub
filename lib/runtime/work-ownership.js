const workOwner = Symbol.for('studyhub.worker.owner.v1');

/** @template {object} Work @param {Work} work @param {unknown} owner @returns {Work} */
export function ownWork(work, owner) {
  Object.defineProperty(work, workOwner, { value: owner, configurable: true });
  return work;
}

/** @param {object} work @param {unknown} owner @returns {boolean} */
export function workOwnedBy(work, owner) {
  const owned = /** @type {{[workOwner]?: unknown}} */ (work);
  return owner === undefined || owned[workOwner] === owner;
}
