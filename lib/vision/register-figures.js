/* Node-only registration of the converter-figure extractor (Luxury Vision PR 1.1).
   The browser's import dialog uses the separate converted JSON detector. This module registers
   disk-backed figure extraction. Node entrypoints using `visionMode: 'luxury'` or
   `includeFigures: true` can load this module once before parsing.
   Importing this from ui/ is a bug: the browser build fails on node:fs by design. */

import { registerConvertedFigureExtractor } from '../converted-document.js';
import { extractConvertedFigures } from './converted-figures.js';

registerConvertedFigureExtractor(extractConvertedFigures);
