// @ts-check
/* The draft editor and its import dialog load these authoring helpers on demand.
   The coverage and progress readers can load before any editor opens. */
export { repairSourcesForCard } from '../repair-evidence.js';
export { embeddedImagesAsAlt } from '../study-image-markdown.js';
export { importExample } from '../deck-format.js';
