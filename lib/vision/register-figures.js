/* Node-only registration of the converter-figure extractor (Luxury Vision PR 1.1).
   `lib/converted-document.js` is reachable from the browser bundle (ui/ImportHub.jsx reads
   `looksLikeConvertedJson` from it), so it cannot import `converted-figures.js` — that module reads
   figures from disk with node:fs. Node entrypoints that want `parseConvertedDocument(..., { visionMode:
   'luxury' })` or `includeFigures: true` import this module once and the extractor is wired in.
   Importing this from ui/ is a bug: the browser build fails on node:fs by design. */

import { registerConvertedFigureExtractor } from '../converted-document.js';
import { extractConvertedFigures } from './converted-figures.js';

registerConvertedFigureExtractor(extractConvertedFigures);
