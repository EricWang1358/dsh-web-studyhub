import { SAMPLE_COMPANION_DEFS } from './sample-companions.js';

// Derived live from web-demo/sample-companions.js in Node/tests and replaced with
// precomputed JSON constants at browser build time by scripts/build-demo.mjs so
// web-demo/transport.js can localize companion titles without loading sample-companions.js.
export const SAMPLE_COMPANION_TITLES = Object.freeze(
  Object.fromEntries(SAMPLE_COMPANION_DEFS.map(def => [def.id, def.titles])),
);

export function sampleCompanionTitle(id, language = 'en') {
  const titles = SAMPLE_COMPANION_TITLES[id];
  if (!titles) return null;
  return titles[language === 'zh' ? 'zh' : 'en'];
}
