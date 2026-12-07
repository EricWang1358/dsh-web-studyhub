import { SAMPLE_COMPANION_DEFS, getSampleCompanionBundle } from './sample-companions.js';

// Derived live from web-demo/sample-companions.js in Node/tests and replaced with
// precomputed JSON constants at browser build time by scripts/build-demo.mjs so
// first-visit seeding never bundles or runs the companion HTML/TemML compiler.
export const SAMPLE_COMPANION_META = Object.freeze(
  SAMPLE_COMPANION_DEFS.map(def => {
    const bundle = getSampleCompanionBundle(def.id, 'en');
    return Object.freeze({
      id: bundle.id,
      title: bundle.title,
      lessonId: bundle.lessonId,
      bytes: bundle.bytes,
      sha256: bundle.sha256,
      slideCount: bundle.lesson.slides.length,
      projectedSource: bundle.projectedSource,
    });
  }),
);
