import { enrichVisualSlides, hasVisualEvidence, visionDegradationMessage } from '../../../office/vision-slides.js';
import { leafSectionsFor } from '../../../coverage-state.js';
import { modelOfKey } from '../../../job-model.js';
import { recordEvent } from '../../../job-calls.js';
import { sourceIdsOf } from './job-seed.js';
import { applyNotation, inputRefFor } from './materials.js';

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
    const docId = source.document?.materialId, doc = docId && byId.get(docId);
    if (!doc) continue;
    let entry = grouped.get(docId);
    if (!entry) { entry = { document: doc, sources: [] }; grouped.set(docId, entry); }
    entry.sources.push(source);
  }
  return [...grouped.values()];
}

const activeVersionOf = doc => doc.versions?.find(item => item.revision === doc.currentRevision);
const mightNeedVisualPass = (docSources, skippedPages) => skippedPages.length > 0
  || docSources.some(source => (source.document?.hasImages === true || source.document?.omittedVisuals?.length > 0) && !hasVisualEvidence(source));

/** Only an explicit whole-document selection can include the omitted pages of its current revision. */
function scopeOf(docSources, version, wholeDocument) {
  const currentIds = new Set(version?.sourceIds);
  if (docSources.some(source => !currentIds.has(source.id) || source.document.materialRevision !== version?.revision)) return null;
  const selectedIds = new Set(docSources.map(source => source.id));
  const skippedPages = wholeDocument && selectedIds.size === currentIds.size ? (version.skippedPages || []) : [];
  const pages = new Set([...docSources.map(source => source.document.page).filter(Number.isInteger), ...skippedPages]);
  return { pages, skippedPages, currentIds };
}

function replaceDocumentSources(list, scope, revised) {
  const picked = list.filter(source => scope.currentIds.has(source.id));
  const pages = new Set([...picked.map(source => source.document.page), ...scope.skippedPages]);
  const nextSources = revised.filter(source => pages.has(source.document?.page));
  const out = [];
  let inserted = false;
  for (const source of Array.isArray(list) ? list : []) {
    if (scope.currentIds.has(source.id)) {
      if (!inserted) { out.push(...nextSources); inserted = true; }
      continue;
    }
    out.push(source);
  }
  return out;
}

const uniqueSorted = pages => [...new Set(pages)].sort((a, b) => a - b);

function summarizeVision(combined) {
  return {
    status: combined.extractedPages.length > 0 ? (combined.warnings.length > 0 ? 'partial' : 'enriched') : (combined.degraded ? 'degraded' : 'none'),
    detectedPages: uniqueSorted(combined.detectedPages),
    extractedPages: uniqueSorted(combined.extractedPages),
    unreadablePages: uniqueSorted(combined.unreadablePages),
    unrenderablePages: uniqueSorted(combined.unrenderablePages),
    failedPages: uniqueSorted(combined.failedPages),
    ...(combined.limitedPages.length ? { limitedPages: uniqueSorted(combined.limitedPages) } : {}),
    candidatesCount: combined.candidatesCount,
    degraded: combined.degraded,
    ...(combined.reason ? { reason: combined.reason } : {}),
    warnings: combined.warnings,
    documents: combined.documents,
  };
}

/**
 * Inspect selected PPTX materials in `run` before planning: enrich visual slides when the active
 * model supports images, or record an explicit degradation warning when it does not.
 */
export async function enrichRunVisualSlides(run) {
  const { job, control, controller, models, prep, host, plan } = run;
  if (!prep || prep.request?.case || prep.previous || prep.covering || prep.narrowing?.retrieval?.used?.length) return null;
  const latest = run.latest || await host.read();
  const pptxGroups = pptxDocumentsIn(prep.sources, latest.documents);
  if (!pptxGroups.length) return null;

  const wholeDocuments = new Set(Array.isArray(prep.a?.wholeVisualDocumentIds) ? prep.a.wholeVisualDocumentIds : []);
  const activeRoute = modelOfKey(control?.values?.model) || undefined;
  const combined = {
    detectedPages: [], extractedPages: [], unreadablePages: [], unrenderablePages: [], failedPages: [], limitedPages: [],
    degraded: false, reason: null, warnings: [], candidatesCount: 0, documents: [],
  };
  let sourcesUpdated = false;

  for (const { document, sources: docSources } of pptxGroups) {
    controller.signal.throwIfAborted();
    const version = activeVersionOf(document);
    const scope = scopeOf(docSources, version, wholeDocuments.has(document.id));
    if (!scope || !mightNeedVisualPass(docSources, scope.skippedPages)) continue;

    const visionCapable = typeof host.supportsImages === 'function' ? await host.supportsImages(activeRoute) : undefined;
    let pptxBytes = null;
    if (visionCapable === true && typeof host.readDocumentBytes === 'function') {
      const payload = await host.readDocumentBytes(document.id, version.revision).catch(() => null);
      if (payload?.dataBase64) pptxBytes = Buffer.from(payload.dataBase64, 'base64');
    }
    const askVision = typeof models?.call === 'function'
      ? async (system, prompt, context = {}) => {
        await control?.waitIfPaused?.(controller.signal);
        job.stage = context.stage || `Vision reading slides of ${document.title}`;
        return models.call(system, prompt, { ...context, stage: job.stage, kind: 'plan', signal: controller.signal });
      }
      : undefined;

    const enriched = await enrichVisualSlides({
      pptxBytes,
      sources: docSources,
      skippedPages: scope.skippedPages,
      pages: scope.pages,
      documentMeta: { documentId: document.id, revision: version.revision, title: document.title, filename: document.filename, format: document.format,
        totalPages: version.totalPages, courses: docSources[0]?.courses || [] },
      supportsImages: visionCapable,
      askVision,
      renderSlide: host.renderSlide,
      language: host.language,
      signal: controller.signal,
    });

    const { report } = enriched;
    if (!report.detectedPages.length) continue;

    if (enriched.appliedSlides.length > 0 && typeof host.applyVisualSlides === 'function') {
      controller.signal.throwIfAborted();
      const applied = await host.applyVisualSlides({ documentId: document.id, revision: version.revision, slides: enriched.appliedSlides });
      if (applied?.status === 'stale') {
        report.warnings.push(visionDegradationMessage({ reason: 'revision-changed', pages: report.extractedPages, language: host.language }));
        Object.assign(report, { status: 'degraded', extractedPages: [], degraded: true, reason: 'revision-changed' });
      } else if (applied?.sources?.length) {
        prep.sources = replaceDocumentSources(prep.sources, scope, applied.sources);
        prep.fullSources = replaceDocumentSources(prep.fullSources, scope, applied.sources);
        prep.request.sourceIds = prep.fullSources.map(source => source.id);
        job.sourceIds = sourceIdsOf(prep);
        sourcesUpdated = true;
      }
    }

    combined.detectedPages.push(...report.detectedPages);
    combined.extractedPages.push(...report.extractedPages);
    combined.unreadablePages.push(...report.unreadablePages);
    combined.unrenderablePages.push(...report.unrenderablePages);
    combined.failedPages.push(...report.failedPages);
    combined.limitedPages.push(...(report.limitedPages || []));
    combined.warnings.push(...report.warnings);
    if (report.extractedPages.length) combined.candidatesCount += enriched.candidates.length;
    if (report.degraded) combined.degraded = true;
    if (report.reason && !combined.reason) combined.reason = report.reason;
    combined.documents.push({ documentId: document.id, title: document.title, status: report.status, detectedPages: report.detectedPages,
      extractedPages: report.extractedPages, ...(report.limitedPages?.length ? { limitedPages: report.limitedPages } : {}), ...(report.reason ? { reason: report.reason } : {}) });
  }

  if (!combined.detectedPages.length) return null;
  if (sourcesUpdated) {
    run.latest = await host.read();
    // Re-resolve auto notation now that visual slides may have introduced LaTeX formulas.
    applyNotation(prep.request, prep.sources);
    prep.inputRef = inputRefFor(prep);
    if (prep.coverageRun) {
      const leaves = leafSectionsFor(run.latest, prep.sources);
      prep.coverageRun.leaves = leaves;
      run.book?.know?.(leaves);
      if (plan?.cover) plan.cover.leaves = leaves.length;
    }
  }

  const visionReport = summarizeVision(combined);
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
    recordEvent(job, { level: 'info', code: 'vision-enriched', args: { count: visionReport.extractedPages.length, pages: visionReport.extractedPages,
      candidates: visionReport.candidatesCount } });
  }
  return visionReport;
}
