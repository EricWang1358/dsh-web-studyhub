import { AUDIO_TEXT, reviewName } from '../../audio-messages.js';
import { assertImportSettings, effectivePaidOnly, livePauseOf, NO_HOST_MODEL, NO_PAID_KEY, paidKeyProblem, partSecondsOf, publicAudioSettings, readAudioSettings, saveAudioSettings } from "../../audio-settings.js";
import { GeminiTiers } from "../../gemini.js";
import { assertTextModel, audioContext, courseTopics, jobTextModel } from "../../audio-job.js";
import { executeReviewJob, reviewTarget } from "../../audio-review.js";
import { executeSubtitleJob, prepareSubtitles } from "../../subtitle-job.js";
import { SUBTITLE_EXTENSIONS } from "../../subtitles.js";
import { prepareAudioBatch, prepareSingleAudioRecord, removeAudioBatch, readAudioBatch } from "../../audio-batch.js";
import { preflightAudio, probeAudioFile } from "../../audio-preflight.js";
import { isAbsolute, extname, basename } from "node:path";
import { AUDIO_EXTENSIONS } from "../../audio-file.js";
import { AUDIO_TIERS } from "../../audio-providers.js";
import { readSaved, LiveSession, writeSaved, deleteSaved, classPaidOnly } from "../../live.js";
import { resolveCourse, importCourses } from "../../source-courses.js";
import { currentCourse } from "../../focus.js";
import { buildVocabulary, termList } from "../../transcript.js";
import { defaultTitle as liveDefaultTitle, excerptText as liveExcerpt, digest as liveDigest, clock as liveClock } from "../../live-save.js";
import { RollingCorrection } from "../../live-correction.js";
import { executeLiveSaveJob, liveNotesModel } from "../../live-job.js";
import { executeLiveFinishSave, liveLeftToFinish, saveLiveQuick } from "../../live-finish.js";
import { LIVE_EXCERPT_MIN_CHARS, LIVE_EXCERPT_MAX_SEGMENTS } from "./live-excerpt-selection.js";
import { audioDashboard } from "../../audio-dashboard.js";
import { ownWork } from "../../runtime/work-ownership.js";
import { redactSecretText } from "../../runtime/diagnostic-log.js";
import { createConvertHandlers } from "./convert.js";
import { startSubtitles } from "./jobs/submit-subtitles.js";
import { startReview } from "./jobs/submit-review.js";
import { startLiveSave } from "./jobs/submit-live-save.js";
import { startLiveCorrection } from "./jobs/submit-live-correction.js";
import { retryInProcess, textOnRuntime } from "./jobs/submit-text.js";
import { LIVE_FIELD_LIMITS, SUBTITLE_FIELD_LIMITS, assertFileList, assertTerms, assertTextFields } from "./input-limits.js";
import { LIVE_PROVIDERS, resolveLiveProvider } from "../../live-local.js";
import { LIVE_PROVIDER_TEXT, LIVE_RESUME_TEXT } from "../../live-local-install-text.js";
import { liveLocalOf } from "./install/live-local-runs.js";
import { liveLoopbackOf } from "./install/live-loopback-runs.js";
import { DEFAULT_LOCAL_MODEL } from '../../live-local-models.js';
import { GENERATION_KINDS } from "../../generation-settings.js";
import { drainLocalClipPool, transcribeClip } from "./clip.js";



/** audio operations close over only the ports declared by this context. */
export function createOperations(ports) {
  const { startUpload, appendUpload, finishUpload, cancelUpload, dropUnclaimedUpload, claimUpload, releaseUpload, inspectUpload, discardUpload } = ports.worker.uploads;
  const { activeSession, registered, unregister, register, listSaved } = ports.worker.sessions;
  const { state: storagePort, worker, httpFetch: providedHttpFetch, fetch: legacyFetch, audioSettings: providedAudioSettings, complete: providedComplete, WebSocket: providedWebSocket, light: providedLight, workOwner: providedWorkOwner, audioStore: providedAudioStore, call: providedCall, language: providedLanguage } = ports;
  const providedFetch = providedHttpFetch ?? legacyFetch;
  const { jobs, retryable } = ports.work;
  const { activeJob } = ports.jobServices;
  const { startAudioJob, preparedAudioSettings, startBatch, startSingleAudio, liveTranslation, liveCorrector, liveSessionOf } = ports.audioServices;
  // 课堂实录's local engine (lib/live-local.js) and its one-click install (live.local.*).
  const liveLocal = liveLocalOf(ports);
  // 课堂实录's on-demand system-audio loopback helper (lib/live-loopback.js, live.loopback.*).
  const liveLoopback = liveLoopbackOf(ports);
// The console names a runtime job by its contract (job id or attempt id), the audio page by its card id; both reach the same job.
const namedJob = name => [...jobs.values()].find(job => job.root === storagePort.root && (job.contract?.attemptId === name || job.contract?.jobId === name));
// Whether a job of this library is still working on the text job named by `key` (a card field of the family: subtitleKey, reviewKey, liveKey).
const holdsKey = field => key => [...jobs.values()].some(job => job.root === storagePort.root && job[field] === key && activeJob(job));
const handlers = {
"audio.settings.get": async function () {
      return publicAudioSettings(await readAudioSettings());
    },
"audio.settings.set": async function (a) {
      if (a && Object.hasOwn(a, "liveLocalModel")) await drainLocalClipPool();
      const saved = await saveAudioSettings(a);
      return publicAudioSettings(saved);
    },
"audio.test": async function (a = {}) {
      if (a.tier !== undefined && !AUDIO_TIERS.includes(a.tier)) throw new Error("tier 只能是 free、siliconflow、groq 或 paid");
      const settings = await readAudioSettings(), tiers = new GeminiTiers({ httpFetch: providedFetch }), report = {};
      const allKeys = [settings.freeKey, settings.siliconflowKey, settings.groqKey, settings.paidKey].filter(Boolean);
      // A check proves the key and the network; it never sends audio.
      for (const tier of a.tier ? [a.tier] : AUDIO_TIERS) {
        const key = settings[`${tier}Key`];
        report[tier] = key ? await tiers.check(key, tier).catch((error) => {
          const reason = error?.message && error.message !== 'fetch failed'
            ? error.message
            : (error?.cause?.message || error?.message || error);
          return { ok: false, message: redactSecretText(reason, [key, ...allKeys]).slice(0, 200) };
        })
          : { ok: false, configured: false, message: "未配置" };
      }
      return report;
    },
"audio.preflight": async function (a = {}) {
      // Before any upload (no files) and again at submit (with them): nothing is sent to a provider here.
      const inputs = a.files === undefined ? [] : a.files;
      assertFileList(inputs);
      const files = inputs.map((input) => {
        try {
          if (input?.uploadId !== undefined) return inspectUpload(storagePort.root, input.uploadId);
          if (typeof input?.path !== "string" || !isAbsolute(input.path)) throw new Error("音频文件路径必须是绝对路径");
          return { path: input.path, name: basename(input.path) };
        } catch (error) { return { name: String(input?.name || ""), failure: redactSecretText(error?.message || error) }; }
      });
      const [localReady, loopbackReady, liveLocalModels] = await Promise.all([liveLocal.readiness(), liveLoopback.readiness(), liveLocal.readyModels()]);
      return { ...(await preflightAudio({ settings: await providedAudioSettings(), files, paidOnly: a.paidOnly === true, hostModel: !!providedComplete,
        liveLocal: localReady, liveLoopback: loopbackReady })), liveLocalModels };
    },
"audio.upload.start": async function (a) { return startUpload(storagePort.root, { name: a.name, size: a.size }); },
"audio.upload.chunk": async function (a) { return appendUpload(storagePort.root, { uploadId: a.uploadId, offset: a.offset, data: a.data }); },
"audio.upload.finish": async function (a) { return finishUpload(storagePort.root, a.uploadId); },
"audio.upload.cancel": async function (a) { return cancelUpload(storagePort.root, String(a.uploadId)); },
// A voice answer (#1031): one recorded clip, transcribed once and deleted (lib/contexts/audio/clip.js). The text goes back into the learner's box.
"audio.clip.transcribe": async function (a = {}) {
      return transcribeClip({ root: storagePort.root, uploadId: a.uploadId, uploads: { claimUpload, dropUnclaimedUpload, discardUpload },
        settings: await providedAudioSettings(), httpFetch: providedFetch, language: a.language ?? providedLanguage, ...(typeof a.paidOnly === "boolean" ? { paidOnly: a.paidOnly } : {}),
        local: async () => ((await liveLocal.readiness()).ready ? (await liveLocal.session()).WebSocketImpl : null) });
    },
"audio.import": async function (a) {
      const legacy = a.recoveryJobId === undefined ? null : jobs.get(String(a.recoveryJobId));
      if (a.recoveryJobId !== undefined && (!legacy?.legacy || legacy.root !== storagePort.root))
        throw new Error('旧任务已不可恢复，请刷新任务列表');
      if (a.files !== undefined) {
        if (legacy) throw new Error('旧版单音频任务请选择同一份录音文件');
        assertTextFields(a); assertTerms(a);
        const args = audioContext(await storagePort.read(), a);
        await preparedAudioSettings(worker, args);
        const batch = await prepareAudioBatch(storagePort.root, args, worker.uploads);
        return startBatch(worker, batch);
      }
      if (a.uploadId !== undefined && a.path !== undefined) throw new Error("path 和 uploadId 只能给一个");
      const upload = a.uploadId === undefined ? null : claimUpload(storagePort.root, a.uploadId);
      try {
        const args = audioContext(await storagePort.read(), upload ? { ...a, path: upload.path } : a);
        if (typeof args.path !== "string" || !isAbsolute(args.path)) throw new Error("音频文件路径必须是绝对路径");
        if (!AUDIO_EXTENSIONS.includes(extname(args.path).toLowerCase()))
          throw new Error(`不支持的音频格式；支持 ${AUDIO_EXTENSIONS.join("、")}`);
        assertTextFields(a); assertTerms(a);
        if (legacy && basename(args.path).toLowerCase() !== legacy.filename.toLowerCase())
          throw new Error('请选择原录音文件；文件名需与旧任务一致');
        const settings = assertImportSettings(await providedAudioSettings(), { paidOnly: a.paidOnly === true, hostModel: !!providedComplete });
        // A file that cannot be imported is refused now, in plain words, before a job or any request exists.
        const probe = await probeAudioFile(args.path, { partSeconds: partSecondsOf(settings) });
        if (probe.blocked) throw new Error(probe.issue.message);
        // Reuse the existing one-file pipeline and checkpoints; persist only its submitted context and job card.
        const record = await prepareSingleAudioRecord(storagePort.root, args, upload);
        let started;
        try { started = await startSingleAudio(worker, record); }
        catch (error) { await removeAudioBatch(storagePort.root, record.id); throw error; }
        if (legacy) {
          jobs.delete(legacy.id);
          await storagePort.update(s => { s.inbox = (s.inbox || []).filter(item => !(item.kind === 'audio-failed' && item.jobId === legacy.id)); })
            .catch(() => {}); // The new resumable job is already running; do not invalidate its manifest.
        }
        return started;
      } catch (error) {
        // The import never started: keep the upload so the learner can fix the form and try again.
        if (upload) releaseUpload(upload);
        throw error;
      }
    },
"audio.retry": async function (a) {
      const old = jobs.get(String(a.jobId)) || namedJob(String(a.jobId)), entry = retryable.get(old?.id ?? String(a.jobId));
      if (old?.contract?.contractVersion === 2 && old.contract.runtime.scopeId === 'audio.v1' && !old.singleId && !old.batchId && worker.runtimeJobs) {
        // A text-only job (a subtitle import, a review) lives in this process only: the same job, a new attempt (the failure letter is withdrawn like any other retry's).
        const previousId = old.id, started = await retryInProcess(worker, old.contract.jobId);
        await storagePort.update(state => { state.inbox = (state.inbox || []).filter(message => !(message.kind === 'audio-failed' && message.jobId === previousId)); });
        return started;
      }
      if (old?.contract?.contractVersion === 2 && old.contract.runtime.scopeId === 'audio.v1' && (old.singleId || old.batchId) && worker.runtimeJobs) {
        if (a.skip !== undefined && !old.batchId) throw new Error(AUDIO_TEXT.skipInvalid);
        const previousId = old.id;
        const started = old.batchId ? await startBatch(worker, await readAudioBatch(storagePort.root, old.batchId), { retry: true, skip: a.skip })
          : await startSingleAudio(worker, await readAudioBatch(storagePort.root, old.singleId), { retry: true });
        await storagePort.update(state => { state.inbox = (state.inbox || []).filter(message => !(message.kind === 'audio-failed' && message.jobId === previousId)); });
        return started;
      }
      if (!old || old.root !== storagePort.root || old.type !== "audio-import" || !entry) throw new Error(AUDIO_TEXT.notRetryable);
      if (activeJob(old)) throw new Error(AUDIO_TEXT.stillRunning);
      // "Skip this file and continue" only makes sense for a batch; startBatch leaves the files out and puts them back if the retry does not start.
      if (a.skip !== undefined && !old.batchId) throw new Error(AUDIO_TEXT.skipInvalid);
      jobs.delete(old.id);
      retryable.delete(old.id);
      let started;
      try { started = old.singleId
        ? await startSingleAudio(worker, await readAudioBatch(storagePort.root, old.singleId), { retry: true })
        : old.batchId
        ? await startBatch(worker, await readAudioBatch(storagePort.root, old.batchId), { retry: true, skip: a.skip })
        : startAudioJob(worker, entry.filename, entry.work, { cleanup: entry.cleanup }); }
      catch (error) { jobs.set(old.id, old); retryable.set(old.id, entry); throw error; }
      // The letter about the failure is superseded by the retry; if that fails too, it brings its own.
      await storagePort.update((s) => { if (Array.isArray(s.inbox)) s.inbox = s.inbox.filter((m) => !(m.kind === 'audio-failed' && m.jobId === old.id)); });
      return started;
    },
"audio.subtitles.import": async function (a) {
      assertTextFields(a, SUBTITLE_FIELD_LIMITS);
      if (typeof a.filename !== "string" || !SUBTITLE_EXTENSIONS.includes(extname(a.filename).toLowerCase()))
        throw new Error(`不支持的字幕格式；支持 ${SUBTITLE_EXTENSIONS.join("、")}`);
      if (typeof a.text !== "string") throw new Error("text 必须是字幕文件的文字内容");
      assertTerms(a);
      const input = prepareSubtitles({ text: a.text, filename: basename(a.filename) });
      const args = audioContext(await storagePort.read(), a);
      assertTextModel(await providedAudioSettings(), providedComplete);
      // Text only: no transcription slot to wait for, and the retained closure resumes from the proofread checkpoints.
      if (textOnRuntime(worker, 'audioSubtitles')) return startSubtitles(worker, { input, args }, holdsKey('subtitleKey'));
      return startAudioJob(worker, input.filename, async (job, signal) => {
        const settings = await providedAudioSettings();
        assertTextModel(settings, providedComplete);
        await executeSubtitleJob({ job, input, args, settings, store: providedAudioStore, complete: providedComplete, httpFetch: providedFetch, signal });
      }, { fields: { subtitle: true }, orchestrates: true });
    },
"audio.corrections.review": async function (a) {
      const state = await storagePort.read(), target = reviewTarget(state, String(a.sourceId || ""));
      if (!target.pending) throw new Error("这份逐字稿没有待复核的存疑处");
      // [C39] Preserve an explicit boolean paidOnly as issued; when omitted, resolve against live settings.paidOnlyByDefault on initial run and retry.
      const requestedPaidOnly = typeof a.paidOnly === 'boolean' ? a.paidOnly : undefined;
      const initialSettings = await providedAudioSettings();
      assertTextModel(initialSettings, providedComplete, { paidOnly: effectivePaidOnly(requestedPaidOnly, initialSettings) });
      const vocabulary = buildVocabulary({ topics: courseTopics(state, target.course) });
      if (textOnRuntime(worker, 'audioReview')) {
        return startReview(worker, { sourceId: target.ownerId, title: target.title, vocabulary, paidOnly: requestedPaidOnly }, holdsKey('reviewKey'));
      }
      return startAudioJob(worker, reviewName(target.title), async (job, signal) => {
        const settings = await providedAudioSettings();
        const paidOnly = effectivePaidOnly(requestedPaidOnly, settings);
        assertTextModel(settings, providedComplete, { paidOnly });
        const { model } = jobTextModel(job, settings, { complete: providedComplete, httpFetch: providedFetch, paidOnly });
        await executeReviewJob({ job, store: providedAudioStore, sourceId: target.ownerId, complete: model, vocabulary, signal });
      }, { fields: { review: { applied: 0, rejected: 0, unsure: 0 } }, orchestrates: true });
    },
"live.start": async function (a) {
      assertTextFields(a, LIVE_FIELD_LIMITS); assertTerms(a);
      const state = await storagePort.read();
      const settings = await providedAudioSettings();
      if (a.provider !== undefined && !LIVE_PROVIDERS.includes(a.provider)) throw new Error("provider 只能是 auto、local 或 gemini");
      if (a.audioSource !== undefined && a.audioSource !== "system") throw new Error("audioSource 只能是 system");
      // The engine the learner chose (or auto): never silently the other one (lib/live-local.js resolveLiveProvider). 接着录 keeps the class's own engine
      // unless the learner picks one; when that engine cannot run now it says so.
      const resumeClass = a.resumeId ? registered(storagePort.root, a.resumeId) || await readSaved(storagePort.root, a.resumeId).catch(() => null) : null;
      const resumeEngine = a.resumeId && a.provider === undefined ? resumeClass?.engine || 'gemini' : undefined;
      const localModel = resumeClass?.engine === 'local' ? resumeClass.localModel || DEFAULT_LOCAL_MODEL : await liveLocal.selectedModel();
      const { provider, reason } = resolveLiveProvider(settings, { localReady: !!(await liveLocal.engine(localModel)), asked: a.provider ?? resumeEngine });
      if (!provider) throw new Error(resumeEngine ? LIVE_RESUME_TEXT[resumeEngine] : LIVE_PROVIDER_TEXT[reason]);
      const local = provider === "local";
      // 只用付费密钥 is chosen once, when a class starts: 接着录 keeps it unless the request says otherwise (the saved class, or the one still open, remembers it).
      const askedPaidOnly = classPaidOnly(a.paidOnly, resumeClass?.paidOnly);
      const hostModel = providedLight || providedComplete;
      // Translation and context correction need a text model; on the local engine they are optional (without one a class is transcript only).
      const textModel = settings.textProvider === "host" ? !!hostModel : !!(settings.freeKey || settings.paidKey);
      if (!local) {
        if (askedPaidOnly && !settings.paidKey) throw new Error(NO_PAID_KEY);
        if (typeof providedWebSocket !== "function") throw new Error("这个 Node 版本没有内置 WebSocket，实时转录需要 Node 22 或更新");
        if (!textModel) throw new Error(NO_HOST_MODEL);
      }
      const root = storagePort.root;
      if (activeSession(root)) throw new Error("已经有一场实录在进行，请先结束它");
      const previous = a.resumeId ? registered(root, a.resumeId) : null;
      if (previous?.archivedAt) throw new Error('请先从归档中恢复这场课堂，再接着录');
      if (previous) await previous.retirePersistence();
      const saved = a.resumeId ? await readSaved(root, a.resumeId) : null;
      if (saved?.archivedAt) throw new Error('请先从归档中恢复这场课堂，再接着录');
      const course = saved ? saved.course ?? '' : resolveCourse(state, a, { preferred: currentCourse(state) });
      const subject = String(a.subject || saved?.subject || "").trim();
      const vocabulary = saved && a.terms === undefined
        ? saved.vocabulary || [] : buildVocabulary({ terms: termList(a.terms), topics: courseTopics(state, course) });
      const paidOnly = !local && askedPaidOnly;
      const text = textModel ? liveTranslation(worker, settings, { subject, vocabulary, paidOnly }) : { translate: null };
      const pause = livePauseOf(settings);
      const { tiers, WebSocketImpl } = local ? await liveLocal.session({ minSilenceSec: pause.minSilenceSec }, localModel) : { tiers: text.tiers, WebSocketImpl: providedWebSocket };
      if (activeSession(root)) throw new Error("已经有一场实录在进行，请先结束它");
      let session = null, capture = null;
      if (a.audioSource === "system") {
        capture = await liveLoopback.createCapture({
          onPcm: bytes => {
            if (!session || ["paused", "ended", "ending", "error"].includes(session.status)) return false;
            session.push(bytes);
            return true;
          },
          onUnexpectedError: msg => {
            if (session?.active) { session.pause(); session.message = msg; }
          },
        });
        await capture.start();
      }
      if (activeSession(root)) { await capture?.stop(); throw new Error("已经有一场实录在进行，请先结束它"); }
      session = new LiveSession({
        id: saved?.id, title: String(a.title || "").trim() || saved?.title || liveDefaultTitle(new Date(), providedLanguage), tiers, WebSocketImpl, translate: text.translate,
        correct: textModel ? liveCorrector(worker, settings, { subject, vocabulary, paidOnly }) : undefined,
        managedCorrection: textOnRuntime(worker, 'audioLiveCorrection'), save: (data) => writeSaved(root, data),
        vocabulary, subject, course, languageCodes: settings.languageCodes, model: settings.liveModel, paidOnly, saved, engine: provider, localModel,
        audioSource: a.audioSource || null, audioCapture: capture, timing: { idleFlushMs: pause.idleFlushMs },
      });
      ownWork(session, providedWorkOwner);
      unregister(root, session.id);
      register(root, session);
      const liveSecrets = [settings.freeKey, settings.siliconflowKey, settings.groqKey, settings.paidKey].filter(Boolean);
      try { await session.start(); }
      catch (error) { await capture?.stop(); unregister(root, session.id); throw new Error(redactSecretText(error?.message || error, liveSecrets).slice(0, 300)); }
      const captureError = capture?.snapshot().error;
      if (captureError) { session.pause(); session.message = captureError; }
      // A class on the runtime is corrected by a Job of its own; a class whose Job cannot start is simply not corrected (its card says why).
      if (session.correction.managed) await startLiveCorrection(worker, session).catch(error => { session.correction.error = redactSecretText(error?.message || error, liveSecrets).slice(0, 160); });
      return session.snapshot(0);
    },
"live.audio": async function (a) {
      const session = registered(storagePort.root, a.id);
      if (!session?.active) throw new Error("这场实录已经结束或不存在");
      if (typeof a.data !== "string" || a.data.length > 700000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data)) throw new Error("音频数据无效");
      const bytes = Buffer.from(a.data, "base64");
      session.push(bytes.subarray(0, bytes.length - (bytes.length % 2)));
      return { status: session.status, revision: session.rev };
    },
"live.poll": async function (a) {
      return (await liveSessionOf(worker, a.id)).snapshot(Number.isInteger(a.since) && a.since >= 0 ? a.since : 0);
    },
"live.get": async function (a) { return (await liveSessionOf(worker, a.id)).snapshot(0); },
"live.pause": async function (a) {
      const s = await liveSessionOf(worker, a.id);
      s.pause();
      await s.audioCapture?.pause();
      return { status: s.status, ...(s.audioCapture ? { inputAudio: s.audioCapture.snapshot(s.now()) } : {}) };
    },
"live.resume": async function (a) {
      const s = await liveSessionOf(worker, a.id);
      if (s.status === "paused" && s.audioCapture) {
        await s.audioCapture.resume();
        const input = s.audioCapture.snapshot();
        if (input.error || input.phase !== 'running') {
          s.message = input.error || '电脑声音采音未恢复，请重试';
          return { status: s.status, inputAudio: input };
        }
        s.message = "";
      }
      s.resume({ captureReady: !!s.audioCapture });
      return { status: s.status, ...(s.audioCapture ? { inputAudio: s.audioCapture.snapshot(s.now()) } : {}) };
    },
"live.retry": async function (a) {
      const s = await liveSessionOf(worker, a.id);
      if (!s.translate) {
        const settings = await providedAudioSettings(), problem = paidKeyProblem(settings, { paidOnly: s.paidOnly });
        if (problem) throw new Error(problem);
        const { tiers, translate } = liveTranslation(worker, settings, { subject: s.subject, vocabulary: s.vocabulary, paidOnly: s.paidOnly });
        // A class still running on the local engine keeps its own tiers: only its translator is new.
        if (!(s.active && s.tiers?.nativeChinese)) s.tiers = tiers;
        s.translate = translate;
      }
      s.retryFailed(); return { status: s.status };
    },
"live.stop": async function (a) {
      const session = await liveSessionOf(worker, a.id);
      await session.stop();
      void session.settled();
      return session.snapshot(Number.isInteger(a.since) && a.since >= 0 ? a.since : 0);
    },
"live.correct": async function (a) {
      const session = await liveSessionOf(worker, a.id);
      if (!session.correction.correct) {
        const settings = await providedAudioSettings();
        if (settings.textProvider === 'host' ? !(providedLight || providedComplete) : !settings.freeKey && !settings.paidKey) throw new Error('请先配置校正使用的模型');
        const problem = paidKeyProblem(settings, { paidOnly: session.paidOnly });
        if (problem) throw new Error(problem);
        session.correction = new RollingCorrection(session, liveCorrector(worker, settings, { subject: session.subject, vocabulary: session.vocabulary, paidOnly: session.paidOnly }),
          { saved: session.correction.saved(), managed: textOnRuntime(worker, 'audioLiveCorrection') });
      }
      // The learner's 重试待校正内容: also asks again for the sentences that were skipped as too long, and ends a wait after repeated failures.
      if (session.correction.managed) await startLiveCorrection(worker, session);
      void session.correction.retry();
      return session.snapshot();
    },
"live.correct.background": async function (a) {
      const session = await liveSessionOf(worker, a.id);
      const settings = await providedAudioSettings();
      // Refresh host capabilities when the user reconnects a conversation model.
      const correct = liveCorrector(worker, settings, { subject: session.subject, vocabulary: session.vocabulary, paidOnly: session.paidOnly });
      // A driven correction asks through its Job only: the service's own background model is never put on it.
      if (session.correction.correct) { if (!session.correction.managed) session.correction.correct.background = correct.background; }
      else session.correction = new RollingCorrection(session, correct, { saved: session.correction.saved(), managed: textOnRuntime(worker, 'audioLiveCorrection') });
      if (session.correction.managed) await startLiveCorrection(worker, session);
      void session.correction.retryBackground();
      return session.snapshot();
    },
"live.list": async function () { return { sessions: await listSaved(storagePort.root) }; },
"live.archive": async function (a) {
      if (typeof a.archived !== 'boolean') throw new Error('archived 必须为 true 或 false');
      const session = await liveSessionOf(worker, a.id);
      if (session.active) throw new Error('请先结束这场实录，再归档');
      session.archivedAt = a.archived ? session.archivedAt || new Date().toISOString() : null;
      await session.saveNow();
      if (session.storageError) throw new Error(session.storageError);
      return session.snapshot();
    },
"live.delete": async function (a) {
      const root = storagePort.root, session = registered(root, a.id);
      if (session?.active) throw new Error("这场实录还在进行，请先结束");
      if (session) await session.retirePersistence();
      if (registered(root, a.id) !== session || registered(root, a.id)?.active)
        throw new Error('这场实录状态已更新，请重新打开后再删除');
      unregister(root, String(a.id));
      await deleteSaved(root, a.id);
      return { deleted: a.id };
    },
"live.generate": async function (a) {
      const session = await liveSessionOf(worker, a.id);
      const wanted = a.segmentIds;
      if (!Array.isArray(wanted) || !wanted.length || wanted.length > LIVE_EXCERPT_MAX_SEGMENTS || wanted.some((n) => !Number.isInteger(n))) throw new Error("请先选中要出题的句子");
      const wantedIds = new Set(wanted);
      const chosen = session.segments.filter((s) => wantedIds.has(s.id) && s.en).sort((x, y) => x.id - y.id);
      if (chosen.length !== wantedIds.size) throw new Error("有选中的句子已经不存在，请重新选择");
      if (chosen.reduce((n, s) => n + s.en.length, 0) < LIVE_EXCERPT_MIN_CHARS) throw new Error("选中的内容太少，请多选几句再出题（至少约 120 个字符）");
      if (!providedComplete) throw new Error("当前没有可用的生成模型，无法出题；请先连接模型");
      // No language asked: the run resolves the 出题语言 setting as every run does (lib/generation-settings.js), not the interface language (#1002).
      const kind = a.kind ?? "mixed", difficulty = a.difficulty ?? "mixed", language = a.language, count = Number(a.count ?? 5);
      if (!GENERATION_KINDS.includes(kind)) throw new Error("不支持的题型");
      if (!["mixed", "foundation", "application", "advanced"].includes(difficulty)) throw new Error("不支持的难度");
      if (language !== undefined && !["中文", "English", "中英双语"].includes(language)) throw new Error("不支持的题目语言");
      if (!Number.isInteger(count) || count < 1 || count > 15) throw new Error("课堂出题每次 1–15 道");
      if (a.focus !== undefined && (typeof a.focus !== "string" || a.focus.length > 300)) throw new Error("focus 必须是不超过 300 字的字符串");
      const text = liveExcerpt(session.title, chosen, { includeChinese: a.includeChinese !== false });
      const sourceId = `live-${session.id.slice(0, 8)}-${liveDigest(text)}`, range = `${liveClock(chosen[0].t)}–${liveClock(chosen.at(-1).t)}`;
      const liveExcerptSource = { id: sourceId, title: `${session.title} · 片段 ${range}`, text, createdAt: new Date().toISOString(),
        courses: importCourses({ course: session.course }), live: { sessionId: session.id, segmentIds: chosen.map((x) => x.id) } };
      // The generation job reads this frozen copy and publishes the source with its first useful draft.
      const job = await providedCall("generate", { sourceIds: [sourceId], liveExcerptSource, count, kind, difficulty, ...(language === undefined ? {} : { language }),
        course: a.course === undefined ? session.course : a.course,
        ...(a.focus ? { focus: a.focus } : {}), title: String(a.title || "").trim() || `${session.title} · ${range}`, ...(a.folder ? { folder: a.folder } : {}) });
      session.markGenerated(chosen.map((x) => x.id));
      return { sourceId, jobId: job.jobId, status: job.status, queuedBehind: job.queuedBehind, chars: text.length, segments: chosen.length };
    },
"live.save": async function (a) {
      const session = await liveSessionOf(worker, a.id);
      if (session.active) throw new Error("请先结束这场实录，再保存为资料");
      // Saving a class that has ended is never refused for what is unfinished: the quick save finishes it first (below), the proofread save works on the text as it is.
      const segments = session.segments.filter((s) => s.en);
      if (!segments.length) throw new Error("这场实录没有内容");
      // The class remembers whether it was recorded on paid keys only; a save never quietly goes to the free key because the page forgot.
      const paidOnly = classPaidOnly(a.paidOnly, session.paidOnly);
      if (a.proofread === true) {
        const prepare = async () => {
          const settings = await providedAudioSettings();
          assertTextModel(settings, providedComplete, { paidOnly });
          return settings;
        };
        await prepare();
        if (textOnRuntime(worker, 'audioLiveSave')) return startLiveSave(worker, { session, paidOnly }, holdsKey('liveKey'));
        return startAudioJob(worker, session.title, async (job, signal) =>
          executeLiveSaveJob({ job, session, args: { ...a, paidOnly }, settings: await prepare(), store: providedAudioStore, complete: providedComplete, httpFetch: providedFetch, signal }));
      }
      const settings = await providedAudioSettings();
      // Notes are the one model request of a save that finishes nothing first: with no paid key to make them on, the class is saved without them and the learner is told why.
      const notesProblem = paidKeyProblem(settings, { paidOnly });
      const notesModel = notesProblem ? null : liveNotesModel({ settings, complete: providedComplete, httpFetch: providedFetch, paidOnly });
      const canPolish = settings.textProvider === 'host' ? !!(providedLight || providedComplete) : !!(settings.freeKey || settings.paidKey);
      const left = liveLeftToFinish(session, { model: canPolish });
      // Something to finish first (polish not reached, translations failed): one job of the task console does it, then saves; the transcript is saved whatever fails.
      if (left.polish || left.translations) return startAudioJob(worker, session.title, async (job, signal) => {
        const { model } = jobTextModel(job, settings, { complete: providedComplete, httpFetch: providedFetch, paidOnly });
        await executeLiveFinishSave({ job, session, call: providedCall, store: providedAudioStore, language: job.language, complete: notesModel ? model : null, signal });
      });
      const { ids, noteSourceId } = await saveLiveQuick({ store: providedAudioStore, session, language: providedLanguage, complete: notesModel });
      return { sourceIds: [...ids, ...(noteSourceId ? [noteSourceId] : [])], noteSourceId, proofread: false, ...(notesProblem && !noteSourceId ? { notesProblem } : {}) };
    },
"audio.usage": async function (a) { return audioDashboard(await readAudioSettings(), { timeZone: a?.timeZone }); }
};
// Local PDF conversion (mineru.*, marker.*): the one-click install, the local service, upload, plan, import, retry, history.
Object.assign(handlers, createConvertHandlers(ports));
// The local engine of 课堂实录 (live.local.*): its one-click install.
Object.assign(handlers, liveLocal.handlers);
// The on-demand system-audio loopback helper of 课堂实录 (live.loopback.*): its hot-install and uninstall.
Object.assign(handlers, liveLoopback.handlers);
const mutations = {

};
  return { handlers, mutations };
}
