import { ACTIONS } from '../../jobs/constants.js';

/** A contract nobody can act on: every action unavailable because the job is archived, no settings, and the moment it was put away (lib/job-archive.js; the console's quick path uses it too). */
export function archivedContract(contract, at) {
  /** @type {Record<string, any>} */
  const actions = Object.fromEntries(ACTIONS.map((name) => [name, { available: false, reason: { code: 'archived' } }]));
  actions.pause.mode = contract.actions?.pause?.mode ?? 'unsupported';
  return { ...contract, actions, archivedAt: at };
}
