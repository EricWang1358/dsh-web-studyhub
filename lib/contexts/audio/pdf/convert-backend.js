import { locateMarker, parseMarkerWindow } from '../../../marker-local.js';
import { effectiveMarker } from '../../../marker-install.js';
import { effectiveMineru } from '../../../mineru-install.js';
import { MINERU, createMineruClient, normalizeBaseUrl } from '../mineru-api.js';
import { MINERU_ENDPOINT_CHANGED, NO_MINERU_ACK, NO_MINERU_TOKEN, hasMineruToken, readMineruSettings } from '../mineru-settings.js';
import { saveManifest } from '../../../mineru-job.js';
import { LocalMineruError, startServer } from '../../../mineru-local.js';
import { CONVERT_TEXT, stageText } from '../convert-support.js';

/** Start (or restart) the stopped/unhealthy local MinerU service before the first window: the card and the history say so (phase `start-service`), the log has a line for it,
 *  and a start that does not end with a service that can parse fails the run (retryable: Resume starts it again). */
export async function startService({ found, job, signal, history, log, restart = false, startFn = startServer }) {
  const basis = restart ? 'restart' : 'start';
  Object.assign(job, { phase: 'start-service', stage: stageText('start-service'), service: { state: 'starting', basis, at: new Date().toISOString() } });
  history.progress({ phase: 'start-service', done: job.done, chunk: job.chunk, chunks: job.chunks });
  log({ level: 'step', code: restart ? 'service-restart' : 'service-start' });
  let state;
  const down = () => { job.service = { state: 'stopped', basis, at: new Date().toISOString() }; };
  try { state = await startFn({ cli: found.cli, home: found.home, restart, signal }); }
  catch (error) {
    down();
    if (signal.aborted) throw signal.reason ?? error;
    // The card and the history say it in plain words; what the program printed goes to the log's block only (never a traceback in the sentence).
    const lines = String(error?.detail ?? '').split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean).slice(-12);
    throw Object.assign(new LocalMineruError('server-start-failed', CONVERT_TEXT.serviceFailed, { retryable: true }), lines.length ? { detail: { lines } } : {});
  }
  if (state?.state !== 'ready') { down(); throw new LocalMineruError('server-start-failed', CONVERT_TEXT.serviceFailed, { retryable: true }); }
  job.service = { state: 'running', basis, at: new Date().toISOString() };
  // Kept apart from job.service (the windows update that): the status read clears an older start failure once a start has worked since.
  job.serviceStartedAt = job.service.at;
  log({ level: 'step', code: restart ? 'service-restarted' : 'service-started', args: { tier: state.tier || null } });
}

/** Validate the manifest route and prepare either the local converter (marker or MinerU, auto-starting the local service if stopped/unhealthy) or the cloud MinerU client. */
export async function prepareBackend({ dir, manifest, job, signal, history, seam, instrument, log, onSecret }) {
  let client, local, program = {};
  // A route other than local or cloud (a manifest from a newer version) cannot run: said once, never retried. A manifest from before routes existed is a cloud one.
  if (manifest.route !== undefined && manifest.route !== 'local' && manifest.route !== 'cloud')
    throw Object.assign(new Error(CONVERT_TEXT.invalidRoute), { code: 'invalid-route', permanent: true });
  const isLocal = manifest.route === 'local';
  if (manifest.held) {
    /* the merged text is on disk: nothing is converted, so no program, service or client is needed */
    return { client, local, program, isLocal };
  }
  if (isLocal) {
    // Free and offline: no token, nothing uploaded. The program is looked for again now, in case it moved since the job was made.
    // (`parseWindow` and `now` are seams of a test or a preview: a stand-in machine of a chosen speed on a clock it owns.)
    const stand = seam.local && 'cli' in seam.local;
    if (manifest.converter === 'marker') {
      const found = !stand ? await effectiveMarker() : null;
      program = { origin: found ? found.origin : 'test', ...(found?.python ? { python: found.python } : {}) };
      local = { cli: stand ? seam.local.cli : locateMarker(found.settings), timeoutMs: seam.local?.timeoutMs, parseWindow: parseMarkerWindow, liveness: false };
    } else {
      const found = stand ? { cli: seam.local.cli, home: seam.local.home, origin: 'test' } : await effectiveMineru({ seams: seam.install || {} });
      program = { origin: found.origin || 'search' };
      local = { cli: found.cli, home: found.home, timeoutMs: seam.local?.timeoutMs, parseWindow: seam.local?.parseWindow, now: seam.local?.now,
        ...(seam.local?.probeService ? { probeService: seam.local.probeService } : {}),
        ...(seam.local?.startServer ? { startServer: seam.local.startServer } : {}) };
      // The service is started (or restarted when unhealthy) by the run when it was found stopped or unhealthy: local, no tokens, about a minute.
      if (local.cli && (manifest.autoStart || manifest.restartService || job.service?.state === 'stopped')) {
        await startService({
          found, job, signal, history, log,
          restart: !!manifest.restartService, startFn: seam.local?.startServer || startServer,
        });
        if (manifest.autoStart || manifest.restartService) {
          delete manifest.autoStart; delete manifest.restartService;
          await saveManifest(dir, manifest).catch(() => {});
        }
      }
    }
    if (instrument.local) local = instrument.local(local);
    return { client, local, program, isLocal };
  }
  const settings = await readMineruSettings();
  if (!hasMineruToken(settings)) throw Object.assign(new Error(NO_MINERU_TOKEN), { code: 'invalid-token', fix: 'settings' });
  // Every run asks again, not only mineru.import: a retry, 接着做 or a resume after a restart uploads only while the learner still allows it, and only to the
  // endpoint this job was made for, with the key set for that endpoint (the consent is kept per endpoint: mineru-settings.js). Both stay retryable.
  const endpoint = (() => { try { return normalizeBaseUrl(manifest.baseUrl || '') || MINERU.baseUrl; } catch { return ''; } })();
  if (!seam.baseUrl && endpoint !== settings.effectiveBaseUrl)
    throw Object.assign(new Error(MINERU_ENDPOINT_CHANGED), { code: 'endpoint-changed', fix: 'settings' });
  if (!settings.acknowledgedAt) throw Object.assign(new Error(NO_MINERU_ACK), { code: 'no-ack', fix: 'settings' });
  onSecret?.(settings.token);
  const baseUrl = seam.baseUrl || manifest.baseUrl || settings.effectiveBaseUrl;
  client = createMineruClient({ token: settings.token, baseUrl, ...(seam.fetch ? { fetch: seam.fetch } : {}) });
  if (instrument.client) client = instrument.client(client);
  return { client, local, program, isLocal };
}
