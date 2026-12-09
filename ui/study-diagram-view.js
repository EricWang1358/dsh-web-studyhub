import { safeDiagramSvg } from './document-preview/safe-html.js';
import { renderStudyDiagram } from './study-diagram-render.js';

/** The DOM-free renderer only emits fixed SVG geometry and XML-escaped labels. */
export function sanitizeGeneratedStudyDiagram(svg) {
  return typeof window === 'undefined' ? svg : safeDiagramSvg(svg);
}

export function renderStudyDiagramView(source) {
  const result = renderStudyDiagram(source);
  if (!result) return null;
  const svg = sanitizeGeneratedStudyDiagram(result.svg);
  return svg ? { ...result, svg } : null;
}
