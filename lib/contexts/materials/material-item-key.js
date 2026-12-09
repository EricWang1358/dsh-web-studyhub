const DAMAGED_PDF_KEY = /^pdf:document-([a-f0-9]{64})-pdf(?::[^#@~:]+)?((?:[#@~].*)?)$/;
const DAMAGED_LEGACY_KEY = /^pdf:legacy-([a-f0-9]{64})(?::[^#@~:]+)?((?:[#@~].*)?)$/;
const DAMAGED_CONVERTED_KEY = /^pdf:(document-([a-f0-9]{64})-(?:json|md|txt)):[^#@~:]+((?:[#@~].*)?)$/;

/** Normalize legacy damaged synced PDF/legacy/converted keys back to their canonical form while preserving #/@/~ suffixes. */
export function canonicalSourceItemKey(key) {
  if (typeof key !== 'string') return key;
  const pdfMatch = DAMAGED_PDF_KEY.exec(key);
  if (pdfMatch) return `pdf:${pdfMatch[1]}${pdfMatch[2] || ''}`;
  const legacyMatch = DAMAGED_LEGACY_KEY.exec(key);
  if (legacyMatch) return `pdf:${legacyMatch[1]}${legacyMatch[2] || ''}`;
  const convMatch = DAMAGED_CONVERTED_KEY.exec(key);
  if (convMatch) return `pdf:${convMatch[1]}:${convMatch[2]}${convMatch[3] || ''}`;
  return key;
}
