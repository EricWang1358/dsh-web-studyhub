import { enrichVisualSlides, hasVisualEvidence } from '../../../office/vision-slides.js';
import { leafSectionsFor } from '../../../coverage-state.js';
import { modelOfKey } from '../../../job-model.js';
import { recordEvent } from '../../../job-calls.js';
import { applyNotation } from './materials.js';

/* Visual-slide enrichment step before coverage weighting & planning (#2080):
   For any selected .pptx material that has skipped pure-image slides or low-text visual slides,
   runs the minimal visual channel (detect -> extract/render images -> vision model -> persist
   enriched slide sources), merges into existing section coverage, and surfaces an explicit
   degradation warning whenever the active model does not support images. */

function pptxDocumentsIn(sources, documents) {
  const byId = new Map((Array.isArray(documents) ? documents : []).map(doc => [doc.id, doc]));
  const grouped = new Map();
  for (const source of Array.isArray(sources) ? sources : []) {
    if (source?.document?.format !== 'pptx') continue;
    const docId = source.document?.materialId;
    if (!docId) continue;
    const doc = byId.get(docId);
    if (!doc) continue;
    let entry = grouped.get(docId);
    if (!entry) { entry = { document: doc, sources: [] }; grouped.set(docId, entry); }
    entry.sources.push(source);
  }
  return [...grouped.values()];
}

function activeVersionOf(document) {
  const versions = Array.isArray(document?.versions) ? document.versions : [];
  return versions.find(item => item.revision === document.currentRevision) || versions.at(-1) || null;
}

function mightNeedVisualPass(docSources, version) {
  if (Array.isArray(version?.skippedPages) && version.skippedPages.length > 0) return true;
  return docSources.some(source => (source.document?.hasImages === true || source.document?.omittedVisuals?.length > 0) && !hasVisualEvidence(source));
}

function replaceDocumentSources(list, oldIds, nextSources) {
  const removed = new Set(oldIds);
  const out = [];
  let inserted = false;
  for (const source of Array.isArray(list) ? list : []) {
    if (removed.has(source.id)) {
      if (!inserted) { out.push(...nextSources); inserted = true; }
      continue;
    }
    out.push(source);
  }
  if (!inserted) out.push(...nextSources);
  return out;
}

/**
 * Inspect selected PPTX materials in `run` before planning: enrich visual slides when the active
 * model supports images, or record an explicit degradation warning when it does not.
 */
export async function enrichRunVisualSlides(run) {
  const { job, control, controller, models, prep, host, plan } = run;
  if (!prep || prep.request?.case || prep.previous) return null;
  const selected = prep.fullSources || prep.sources || [];
  const latest = run.latest || await host.read();
  const pptxGroups = pptxDocumentsIn(selected, latest.documents);
  if (!pptxGroups.length) return null;

  const activeRoute = modelOfKey(control?.values?.model) || undefined;
  const combined = {
    detectedPages: [],
    extractedPages: [],
    unreadablePages: [],
    unrenderablePages: [],
    failedPages: [],
    degraded: false,
    reason: null,
    warnings: [],
    candidatesCount: 0,
    documents: [],
  };
  let sourcesUpdated = false;

  for (const { document, sources: docSources } of pptxGroups) {
    const version = activeVersionOf(document);
    if (!version || !mightNeedVisualPass(docSources, version)) continue;

    const visionCapable = typeof host.supportsImages === 'function' ? await host.supportsImages(activeRoute) : undefined;
    let pptxBytes = null;
    if (visionCapable === true && typeof host.readDocumentBytes === 'function') {
      const payload = await host.readDocumentBytes(document.id, version.revision).catch(() => null);
      if (payload?.dataBase64) pptxBytes = Buffer.from(payload.dataBase64, 'base64');
    }

    const askVision = typeof models?.call === 'function'
      ? (system, prompt, context = {}) => {
        job.stage = context.stage || `Vision reading slides of ${document.title}`;
        return models.call(system, prompt, {
          ...context,
          stage: job.stage,
          kind: 'plan',
          signal: controller.signal,
        });
      }
      : undefined;

    const enriched = await enrichVisualSlides({
      pptxBytes,
      sources: docSources,
      skippedPages: version.skippedPages || [],
      documentMeta: {
        documentId: document.id,
        revision: version.revision,
        title: document.title,
        filename: document.filename,
        format: document.format,
        totalPages: version.totalPages,
        courses: docSources[0]?.courses || [],
      },
      supportsImages: visionCapable,
      askVision,
      renderSlide: host.renderSlide,
      language: host.language,
      signal: controller.signal,
    });

    const { report } = enriched;
    if (!report.detectedPages.length) continue;

    combined.detectedPages.push(...report.detectedPages);
    combined.extractedPages.push(...report.extractedPages);
    combined.unreadablePages.push(...report.unreadablePages);
    combined.unrenderablePages.push(...report.unrenderablePages);
    combined.failedPages.push(...report.failedPages);
    combined.warnings.push(...report.warnings);
    combined.candidatesCount += enriched.candidates.length;
    if (report.degraded) combined.degraded = true;
    if (report.reason && !combined.reason) combined.reason = report.reason;
    combined.documents.push({
      documentId: document.id,
      title: document.title,
      status: report.status,
      detectedPages: report.detectedPages,
      extractedPages: report.extractedPages,
      ...(report.reason ? { reason: report.reason } : {}),
    });

    if (enriched.appliedSlides.length > 0 && typeof host.applyVisualSlides === 'function') {
      const applied = await host.applyVisualSlides({
        documentId: document.id,
        revision: version.revision,
        slides: enriched.appliedSlides,
      });
      if (Array.isArray(applied?.sources) && applied.sources.length) {
        const oldIds = docSources.map(source => source.id);
        prep.sources = replaceDocumentSources(prep.sources, oldIds, applied.sources);
        prep.fullSources = replaceDocumentSources(prep.fullSources, oldIds, applied.sources);
        prep.request.sourceIds = prep.fullSources.map(source => source.id);
        job.sourceIds = [...prep.request.sourceIds];
        sourcesUpdated = true;
      }
    }
  }

  if (!combined.detectedPages.length) return null;

  if (sourcesUpdated) {
    run.latest = await host.read();
    // Re-resolve auto notation now that visual slides may have introduced LaTeX formulas.
    applyNotation(prep.request, prep.sources);
    if (prep.coverageRun) {
      const leaves = leafSectionsFor(run.latest, prep.sources);
      prep.coverageRun.leaves = leaves;
      run.book?.know?.(leaves);
      if (plan?.cover) plan.cover.leaves = leaves.length;
    }
  }

  const visionReport = {
    status: combined.extractedPages.length > 0
      ? (combined.warnings.length > 0 ? 'partial' : 'enriched')
      : (combined.degraded ? 'degraded' : 'none'),
    detectedPages: [...new Set(combined.detectedPages)].sort((a, b) => a - b),
    extractedPages: [...new Set(combined.extractedPages)].sort((a, b) => a - b),
    unreadablePages: [...new Set(combined.unreadablePages)].sort((a, b) => a - b),
    unrenderablePages: [...new Set(combined.unrenderablePages)].sort((a, b) => a - b),
    failedPages: [...new Set(combined.failedPages)].sort((a, b) => a - b),
    candidatesCount: combined.candidatesCount,
    degraded: combined.degraded,
    ...(combined.reason ? { reason: combined.reason } : {}),
    warnings: combined.warnings,
    documents: combined.documents,
  };

  prep.vision = visionReport;
  job.vision = visionReport;
  if (visionReport.warnings.length > 0) {
    job.visionWarning = visionReport.warnings.join(' ');
    recordEvent(job, {
      level: 'warn',
      code: visionReport.reason === 'model-no-vision' ? 'vision-unsupported' : 'vision-partial',
      args: { detected: visionReport.detectedPages.length, extracted: visionReport.extractedPages.length, pages: visionReport.detectedPages },
      text: job.visionWarning,
    });
  } else if (visionReport.extractedPages.length > 0) {
    recordEvent(job, {
      level: 'info',
      code: 'vision-enriched',
      args: { count: visionReport.extractedPages.length, pages: visionReport.extractedPages, candidates: visionReport.candidatesCount },
    });
  }
  return visionReport;
}
