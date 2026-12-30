export { ACTIONS } from '../contract.js';

export const TERMINAL = Object.freeze(['complete', 'failed', 'cancelled', 'interrupted']);
/** @param {(typeof import('../constants.js').STATUSES)[number]} status */
export const terminal = status => TERMINAL.includes(status);
/** @param {string} code @param {string} [message] */
export const errorOf = (code, message = code) => Object.assign(new Error(message), { code });
export const checkpointPause = Symbol('checkpoint pause');
export const iso = () => new Date().toISOString();
/** @param {string} code */
export const denied = code => ({ available: false, reason: { code } });

/** The session's model route as it is now, resolved once. A host without a route (or one that fails to answer) leaves it to the call.
 * @param {{route?: unknown} | null | undefined} host */
export const routeNow = host => {
  try { const route = typeof host?.route === 'function' ? host.route() : host?.route; return route ? structuredClone(route) : undefined; }
  catch { return undefined; }
};
