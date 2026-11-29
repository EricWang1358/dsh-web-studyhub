import { loneBackgrounds, normalizeVisuals } from '../contexts/materials/unread-visuals.js';

/**
 * The last step of both PowerPoint readers. slides: [{ number, text, visuals: Set, background: id | null }], `background` what identifies the picture of
 * a slide's own background. -> [{ number, text, omittedVisuals? }]; a background picture counts only on the one slide that has it.
 */
export function withVisuals(slides) {
  const lone = loneBackgrounds(slides.map(slide => slide.background));
  return slides.map(({ number, text, visuals, background: _background }, index) => {
    const omittedVisuals = normalizeVisuals([...visuals, ...(lone[index] ? ['image'] : [])]);
    return { number, text, ...(omittedVisuals.length ? { omittedVisuals } : {}) };
  });
}
