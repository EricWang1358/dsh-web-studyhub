import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { NO_GEMINI_KEY, NO_HOST_MODEL, NO_PAID_KEY, NO_TEXT_KEY, textModelProblem } from "../lib/audio-settings.js";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nativeSelects } from './helpers/native-selects.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

/* Audio onboarding in the panel (P44–P49): a setup gate instead of the drop zone, per-file pre-flight with one-click
   fixes, plain errors where the learner looks, one card per provider in settings, a usage console that waits for the
   first transcription, and a live class that checks its provider before asking for the microphone. */

const compiled = await build({
  stdin: { contents: `export { default as AudioImport } from './ui/AudioImport.jsx'; export { AudioJobs, textStepsRan } from './ui/audio/AudioJobs.jsx'; export { usageLine } from './ui/tasks/task-facts.js'; export { preflightNotes, textBlockedMessage } from './ui/audio/preflight.js';
    export { default as AudioSettings, AudioSetupGate, providerOrder } from './ui/AudioSettings.jsx';
    export { default as AudioDashboard, AudioDashboardPanel, dashboardVisible } from './ui/AudioDashboard.jsx';
    export { default as LiveClass } from './ui/LiveClass.jsx';
    export { describeCaptureError, captureAudio } from './ui/live-audio.js';
    export { setUiLanguage, uiMessage } from './ui/i18n.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "cjs", external: ["react"], plugins: [nativeSelects], loader: { ".json": "json", ".css": "text" },
});
const module = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { AudioImport, AudioJobs, usageLine, preflightNotes, textBlockedMessage, textStepsRan, AudioSettings, AudioSetupGate, providerOrder,
  AudioDashboardPanel, dashboardVisible, LiveClass, describeCaptureError, captureAudio, setUiLanguage, uiMessage } = module.exports;

const HAN = /[\u3400-\u9fff]/;
const noop = () => {};
const data = { root: "lib", decks: [], jobs: [], focus: { course: "", courses: [] } };
const NOT_READY = { transcription: false, text: true, live: false, reason: "no-provider", first: null, providers: { free: false, siliconflow: false, groq: false, paid: false } };
const READY = { transcription: true, text: true, live: false, reason: null, first: "siliconflow", providers: { free: false, siliconflow: true, groq: false, paid: false } };
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const inLanguage = (language, run) => { try { setUiLanguage(language); return run(); } finally { setUiLanguage("zh"); } };

test("with no transcription provider the audio tab shows a setup card instead of the drop zone (zh: SiliconFlow first)", () => {
  const page = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: NOT_READY, onOpenSettings: noop });
  assert.match(page, /转写服务还没配置 · 约 2 分钟/);
  assert.match(page, /硅基流动/);
  assert.match(page, /免费 · 国内直连/);
  assert.match(page, /href="https:\/\/cloud\.siliconflow\.cn"/);
  assert.match(page, /打开音频设置/);
  assert.doesNotMatch(page, /把音频文件拖到这里/, "no audio drop zone before a provider is configured");
  assert.match(page, /字幕/, "subtitles need no transcription and stay available");
  assert.match(page, /accept="\.srt,\.vtt,\.json,\.txt"/);
});

test("in English the setup card recommends Groq or Gemini free, fully translated", () => inLanguage("en", () => {
  const page = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: NOT_READY, onOpenSettings: noop });
  assert.match(page, /Transcription is not set up yet · about 2 minutes/);
  assert.match(page, /Groq/);
  assert.match(page, /href="https:\/\/console\.groq\.com\/keys"/);
  assert.match(page, /aistudio\.google\.com/);
  assert.match(page, /Open audio settings/);
  assert.doesNotMatch(page, HAN);
}));

test("the setup card offers the recommended key right there, and the full settings as a second way", () => {
  const gate = html(AudioSetupGate, { language: "zh", onOpenSettings: noop, call: noop });
  assert.match(gate, /type="password"/);
  assert.match(gate, /保存并验证/);
  assert.equal((gate.match(/sh-btn--primary/g) || []).length, 1, "one primary action");
});

test("once a provider is ready the drop zone is back", () => {
  const page = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: READY });
  assert.match(page, /把音频文件拖到这里，或点击选择/);
  assert.doesNotMatch(page, /转写服务还没配置/);
});

const SF_NO_TEXT = { transcription: true, text: false, live: false, reason: null, first: "siliconflow", textProvider: "gemini",
  providers: { free: false, siliconflow: true, groq: false, paid: false } };

test("when transcription is ready but text processing is not, AudioImport shows clear guidance and disables audio submit in zh and en", () => {
  const page = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: SF_NO_TEXT, onOpenSettings: noop });
  assert.match(page, /硅基流动只用于转写/);
  assert.match(page, /打开音频设置/);
  assert.doesNotMatch(page, /带时间戳字幕/, "subtitle hint is hidden when text processing is unavailable");
  const withAudio = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: SF_NO_TEXT,
    initialFiles: [{ key: "a", kind: "path", path: "/lecture.mp3", name: "lecture.mp3", size: 1024 }], onOpenSettings: noop });
  assert.match(withAudio, /<button[^>]*type="submit"[^>]*disabled=""/);
  const withSub = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: SF_NO_TEXT,
    initialFiles: [{ key: "s1", kind: "subtitle", name: "lecture.srt", size: 120, text: "1\n00:00:01,000 --> 00:00:03,000\nHello.\n" }], onOpenSettings: noop });
  assert.match(withSub, /<button[^>]*type="submit"[^>]*disabled=""/);
  inLanguage("en", () => {
    const english = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: SF_NO_TEXT, onOpenSettings: noop });
    assert.match(english, /SiliconFlow only transcribes/);
    assert.match(english, /Open audio settings/);
    assert.doesNotMatch(english, HAN);
  });
});

test("AudioImport interactively blocks audio upload, path pick, and submit when status.text is false, while allowing text=true and subtitles", async () => {
  const interactive = await loadInteractiveUi(`
    export { default as AudioImport } from './ui/AudioImport.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { resetHostQueries } from './ui/host-query.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const h = interactive.React.createElement;
  const { AudioImport: InteractiveAudioImport, StudyServicesContext, resetHostQueries, setUiLanguage: setInteractiveLanguage } = interactive.exports;
  await withBrowserGlobals(async () => {
    setInteractiveLanguage("zh");
    resetHostQueries();

    // 1. text === false blocks audio file selection BEFORE upload, blocks path pick, and blocks form submit.
    const calls = [], acts = [];
    const callBlocked = async (action, args) => {
      calls.push([action, args]);
      if (action === "audio.preflight") return { ...SF_NO_TEXT, files: (args.files || []).map((f) => ({ name: f.path || f.uploadId || "a.mp3", blocked: false, issue: null })) };
      return {};
    };
    const actBlocked = async (action, args) => { acts.push([action, args]); };
    const mountedBlocked = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: { call: callBlocked, busy: false, act: actBlocked } },
      h(InteractiveAudioImport, { data, initialReadiness: SF_NO_TEXT, onOpenSettings: noop }),
    ));
    try {
      await mountedBlocked.flush(3);
      const fileInput = mountedBlocked.find((node) => node.type === "input" && node.props?.type === "file");
      const fakeAudio = { name: "lecture.mp3", size: 2048, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(16) }) };
      await mountedBlocked.act(async () => {
        fileInput.props.onChange({ target: { files: [fakeAudio], value: "lecture.mp3" } });
      });
      await mountedBlocked.flush(3);
      assert.equal(calls.some(([action]) => action === "audio.upload.start"), false, "no upload started when text === false");
      assert.match(mountedBlocked.text(), /硅基流动只用于转写/);
      assert.match(mountedBlocked.text(), /打开音频设置/);

      // Path pick is also blocked.
      const pathInput = mountedBlocked.find((node) => node.type === "input" && node.props?.className === "audio-path-input");
      await mountedBlocked.act(async () => { pathInput.props.onChange({ target: { value: "/tmp/lecture.mp3" } }); });
      await mountedBlocked.flush(2);
      const pickBtn = mountedBlocked.find((node) => node.type === "button" && /\baudio-path-pick\b/.test(String(node.props?.className || "")));
      await mountedBlocked.act(async () => { click(pickBtn); });
      await mountedBlocked.flush(2);
      assert.equal(mountedBlocked.findAll((node) => node.type === "form").length, 0, "path pick did not add blocked audio file");

      // Subtitle selection is also blocked when text === false.
      const fakeSub = { name: "lecture.srt", size: 120, text: async () => "1\n00:00:01,000 --> 00:00:03,000\nHello.\n" };
      await mountedBlocked.act(async () => {
        fileInput.props.onChange({ target: { files: [fakeSub], value: "lecture.srt" } });
      });
      await mountedBlocked.flush(3);
      assert.equal(mountedBlocked.findAll((node) => node.type === "form").length, 0, "subtitle pick blocked when text === false");
    } finally { mountedBlocked.unmount(); }

    // 1b. refreshReadiness forwards paidOnly=true when paidOnlyByDefault is set, preventing upload when paid key is missing.
    calls.length = 0; acts.length = 0;
    const callPaidDefault = async (action, args) => {
      calls.push([action, args]);
      if (action === "audio.settings.get") return { paidOnlyByDefault: true };
      if (action === "audio.preflight") return args?.paidOnly
        ? { transcription: false, text: false, reason: "paid-missing", providers: { siliconflow: true } }
        : { ...READY };
      return {};
    };
    const mountedPaid = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: { call: callPaidDefault, busy: false, act: async () => {} } },
      h(InteractiveAudioImport, { data, onOpenSettings: noop }),
    ));
    try {
      await mountedPaid.flush(5);
      assert.ok(calls.some(([action, args]) => action === "audio.preflight" && args?.paidOnly === true), "refreshReadiness passed paidOnly: true");
    } finally { mountedPaid.unmount(); }

    // 2. Submit recheck catching status.text === false (e.g. readiness became text=false on recheck) blocks audio.import and shows submitError + 打开音频设置.
    calls.length = 0; acts.length = 0;
    const mountedSubmit = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: { call: callBlocked, busy: false, act: actBlocked } },
      h(InteractiveAudioImport, {
        data,
        initialReadiness: READY,
        initialFiles: [{ key: "k1", kind: "path", path: "/tmp/lecture.mp3", name: "lecture.mp3", size: 2048 }],
        initialChecks: { k1: { name: "lecture.mp3", blocked: false, issue: null, seconds: 60, parts: 1, requests: 1 } },
        onOpenSettings: noop,
      }),
    ));
    try {
      await mountedSubmit.flush(3);
      const form = mountedSubmit.find((node) => node.type === "form");
      await mountedSubmit.act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
      await mountedSubmit.flush(3);
      assert.equal(acts.length, 0, "audio.import must not be called when recheck reports text === false");
      assert.match(mountedSubmit.text(), /硅基流动只用于转写/);
      assert.match(mountedSubmit.text(), /打开音频设置/);
    } finally { mountedSubmit.unmount(); }

    // 3. When status.text === true, audio submit proceeds normally to audio.import.
    calls.length = 0; acts.length = 0;
    const callReady = async (action, args) => {
      calls.push([action, args]);
      if (action === "audio.preflight") return { ...READY, files: (args.files || []).map((f) => ({ name: f.path || "lecture.mp3", blocked: false, issue: null, seconds: 60, parts: 1, requests: 1 })) };
      return {};
    };
    const mountedReady = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: { call: callReady, busy: false, act: async (action, args) => { acts.push([action, args]); } } },
      h(InteractiveAudioImport, {
        data,
        initialReadiness: READY,
        initialFiles: [{ key: "k1", kind: "path", path: "/tmp/lecture.mp3", name: "lecture.mp3", size: 2048 }],
        initialChecks: { k1: { name: "lecture.mp3", blocked: false, issue: null, seconds: 60, parts: 1, requests: 1 } },
        onOpenSettings: noop,
      }),
    ));
    try {
      await mountedReady.flush(3);
      const form = mountedReady.find((node) => node.type === "form");
      await mountedReady.act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
      await mountedReady.flush(3);
      assert.equal(acts.length, 1);
      assert.equal(acts[0][0], "audio.import");
    } finally { mountedReady.unmount(); }

    // 4. Subtitle import remains preserved (even when transcription === false, text === true).
    acts.length = 0;
    const mountedSub = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: { call: async () => NOT_READY, busy: false, act: async (action, args) => { acts.push([action, args]); } } },
      h(InteractiveAudioImport, {
        data,
        initialReadiness: NOT_READY,
        initialFiles: [{ key: "s1", kind: "subtitle", name: "lecture.srt", size: 120, text: "1\n00:00:01,000 --> 00:00:03,000\nHello.\n" }],
        onOpenSettings: noop,
      }),
    ));
    try {
      await mountedSub.flush(3);
      const form = mountedSub.find((node) => node.type === "form");
      await mountedSub.act(async () => { await form.props.onSubmit({ preventDefault() {} }); });
      await mountedSub.flush(3);
      assert.equal(acts.length, 1);
      assert.equal(acts[0][0], "audio.subtitles.import");
    } finally { mountedSub.unmount(); }
  });
});

const files = [{ key: "pe1", kind: "upload", uploadId: "u1", name: "PE1.m4a", size: 70e6 }, { key: "a", kind: "upload", uploadId: "u2", name: "A.mp3", size: 9e6 }, { key: "b", kind: "upload", uploadId: "u3", name: "B.mp3", size: 9e6 }];
const longSplit = { name: "PE1.m4a", format: "m4a", seconds: 4560, parts: 2, requests: 2, blocked: false, issue: { code: "long-split", minutes: 76, parts: 2, requests: 2 } };
const fine = (name) => ({ name, format: "mp3", seconds: 1800, parts: 1, requests: 1, blocked: false, issue: null });
const broken = { name: "PE1.m4a", blocked: true, issue: { code: "AUDIO_UNSPLITTABLE", message: "这份 M4A 是分片格式（fragmented MP4），不能在本地无损切分" } };

test('pre-flight notes show the configured request duration for recordings below one hour', () => {
  const check = { ...longSplit, issue: { code: 'long-split', minutes: 45, parts: 3, requests: 3, partMinutes: 20 } };
  const zh = preflightNotes(files, { pe1: check }).pe1.text;
  assert.match(zh, /20/);
  assert.doesNotMatch(zh, /1 小时/);
  inLanguage('en', () => {
    const en = preflightNotes(files, { pe1: check }).pe1.text;
    assert.match(en, /20/);
    assert.doesNotMatch(en, /one.hour|1 hour/);
  });
});

test("pre-flight notes: a long recording offers a lossless split, its siblings say what they wait for", () => {
  const notes = preflightNotes(files, { pe1: longSplit, a: fine("A.mp3"), b: fine("B.mp3") }, new Set());
  assert.equal(notes.pe1.kind, "split");
  assert.equal(notes.pe1.text, "约 76 分钟 → 无损分成 2 段转写（占用 2 次请求）");
  assert.deepEqual([notes.a.kind, notes.a.text], ["waiting", "等待「PE1.m4a」处理"]);
  const confirmed = preflightNotes(files, { pe1: longSplit, a: fine("A.mp3"), b: fine("B.mp3") }, new Set(["pe1"]));
  assert.equal(confirmed.pe1.kind, "split-confirmed");
  assert.equal(confirmed.a.kind, "ok");
  const blocked = preflightNotes(files, { pe1: broken, a: fine("A.mp3"), b: fine("B.mp3") }, new Set());
  assert.equal(blocked.pe1.kind, "blocked");
  assert.deepEqual([blocked.b.kind, blocked.b.text], ["held", "因「PE1.m4a」未通过预检尚未开始"]);
});

test("the chosen files show their pre-flight; the one start button does the split and says so, in both languages", () => {
  const props = { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: READY, initialFiles: files };
  const split = html(AudioImport, { ...props, initialChecks: { pe1: longSplit, a: fine("A.mp3"), b: fine("B.mp3") } });
  assert.match(split, /无损分成 2 段转写（占用 2 次请求）/);
  assert.doesNotMatch(split, /分段并继续/, "no second button to press for the split");
  assert.doesNotMatch(split, /等待「PE1.m4a」处理/, "nothing waits for a confirmation any more");
  assert.match(split, /开始（约 136 分钟，分 4 段，4 次请求；3 个录音合成 1 份逐字稿）/);
  const held = html(AudioImport, { ...props, initialChecks: { pe1: broken, a: fine("A.mp3"), b: fine("B.mp3") } });
  assert.match(held, /跳过此文件继续/);
  assert.match(held, /换一个文件/);
  assert.match(held, /因「PE1.m4a」未通过预检尚未开始/);
  inLanguage("en", () => {
    const english = html(AudioImport, { ...props, initialChecks: { pe1: longSplit, a: fine("A.mp3"), b: fine("B.mp3") } }).replace(/PE1\.m4a|A\.mp3|B\.mp3/g, "");
    assert.match(english, /Will be split losslessly into 2 parts \(2 requests\)/);
    assert.match(english, /Start \(about 136 min, 4 parts, 4 requests; 3 recordings merged into 1 transcript\)/);
    assert.doesNotMatch(english, /Split and continue/);
    assert.doesNotMatch(english, HAN);
    const blocked = html(AudioImport, { ...props, initialChecks: { pe1: broken, a: fine("A.mp3"), b: fine("B.mp3") } }).replace(/PE1\.m4a|A\.mp3|B\.mp3/g, "");
    assert.match(blocked, /This M4A is a fragmented MP4 and cannot be split losslessly here/);
    assert.match(blocked, /Skip this file and continue/);
    assert.doesNotMatch(blocked, HAN);
  });
});

const batch = { type: "audio-import", id: "b1", status: "failed", batchId: "batch-1", filename: "Week 5", phase: "batch", retryable: true, warnings: [],
  stage: "「PE1.mp3」未通过预检，其余文件尚未开始；可以跳过它继续", blocked: { index: 1, filename: "PE1.mp3" },
  members: [{ index: 0, filename: "A.wav", status: "waiting", waitingFor: "PE1.mp3" }, { index: 1, filename: "PE1.mp3", status: "blocked", stage: "没有在文件里找到可识别的 MP3 音频帧" },
    { index: 2, filename: "B.wav", status: "waiting", waitingFor: "PE1.mp3" }] };

test("a batch held by one file says why on its card and offers the way on; the file's own row and its skip button are in the console", () => {
  const card = html(AudioJobs, { data: { jobs: [batch] }, busy: false, act: noop });
  assert.match(card, /未通过预检，其余文件尚未开始/);
  assert.match(card, /看原因并继续/);
  assert.doesNotMatch(card, /已取消/, "no sibling is reported as cancelled");
  inLanguage("en", () => {
    const english = html(AudioJobs, { data: { jobs: [{ ...batch, stage: "\"PE1.mp3\" did not pass the pre-flight check; the other files have not started. You can skip it and continue" }] }, busy: false, act: noop })
      .replace(/PE1\.mp3|A\.wav|B\.wav|Week 5/g, "");
    assert.match(english, /did not pass the pre-flight check/);
    assert.match(english, /See why and continue/);
    assert.doesNotMatch(english, HAN);
  });
});

test("the 'proofread by the DSH model' part appears only when those steps ran; SiliconFlow has its own usage part", () => {
  const base = { type: "audio-import", id: "j", status: "failed", filename: "x.m4a", phase: "transcribe", textProvider: "host", warnings: [],
    usage: { free: { requests: 0 }, siliconflow: { requests: 2, audioSeconds: 4560 }, groq: { requests: 0 }, paid: { requests: 0 } } };
  const notRun = usageLine(base);
  assert.doesNotMatch(notRun, /校对和翻译由 DSH 模型完成/);
  assert.equal(textStepsRan(base), false);
  const ran = { ...base, status: "complete", phase: "done", sourceIds: ["s"], steps: { transcribe: { done: 2, total: 2 }, proofread: { done: 3, total: 3 }, translate: { done: 2, total: 2 } } };
  assert.equal(textStepsRan(ran), true);
  assert.match(usageLine(ran), /校对和翻译由 DSH 模型完成/);
  assert.match(notRun, /硅基流动 2（免费）/);
  assert.equal(textStepsRan({ members: [{ steps: { proofread: { done: 1, total: 4 } } }] }), true);
});

const view = {
  freeKey: { set: false, hint: "" }, paidKey: { set: true, hint: "••••PAID" }, groqKey: { set: false, hint: "" }, siliconflowKey: { set: true, hint: "••••0004" },
  settingsFile: "D:\\Users\\me\\.dsh-test\\study\\audio.json", textProvider: "auto", mode: "SMART", partMinutes: 59, textConcurrency: 3,
  proofreadReasoning: "default", translateReasoning: "low", transcribeModel: "gemini-3.5-transcribe", textModel: "gemini-3.8-flash",
  groqTranscribeModel: "whisper-large-v3", groqTextModel: "openai/gpt-oss-120b", siliconflowTranscribeModel: "FunAudioLLM/SenseVoiceSmall",
  liveModel: "live", liveTranslateModel: "lite", liveCorrectionReasoning: "low", dailyLimits: {},
};

test("audio settings: one card per provider, SiliconFlow first in Chinese, real links, the real storage path, an anchor for the tour", () => {
  const page = html(AudioSettings, { busy: false, act: noop, call: noop, setNotice: noop, initialView: view });
  assert.match(page, /data-tour="settings-audio"/);
  const at = (text) => page.indexOf(text);
  assert.ok(at("硅基流动 SenseVoice") > 0 && at("硅基流动 SenseVoice") < at("Groq Whisper") && at("Groq Whisper") < at("Google Gemini"), "zh order: SiliconFlow, Groq, Gemini");
  for (const link of ["https://cloud.siliconflow.cn", "https://console.groq.com/keys", "https://aistudio.google.com/apikey"]) assert.ok(page.includes(`href="${link}"`), link);
  assert.match(page, /已保存 ••••0004/);
  assert.ok(page.includes("D:\\Users\\me\\.dsh-test\\study\\audio.json"), "the path the keys are really stored at");
  assert.doesNotMatch(page, /~\/\.dsh\/study\/audio\.json/);
  assert.ok(at("高级") > at("Google Gemini"), "advanced comes after the provider cards");
  for (const text of ["校对与翻译的推理强度", "付费密钥", "转写模型", "校对与翻译的并行数"]) assert.ok(at(text) > at("高级"), `${text} is under 高级`);
  assert.equal((page.match(/name="audio-key"/g) || []).length, 4, "one key field per provider, the paid key under advanced");
  assert.deepEqual(providerOrder("zh"), ["siliconflow", "groq", "free"]);
  assert.deepEqual(providerOrder("en"), ["groq", "free", "siliconflow"]);
});

test("audio settings in English are complete, with Groq first", () => inLanguage("en", () => {
  const page = html(AudioSettings, { busy: false, act: noop, call: noop, setNotice: noop, initialView: view });
  const at = (text) => page.indexOf(text);
  assert.ok(at("Groq Whisper") < at("Google Gemini") && at("Google Gemini") < at("SiliconFlow SenseVoice"));
  for (const text of ["Reasoning strength of proofreading and translation", "Save and verify", "Advanced"]) assert.ok(page.includes(text), text);
  assert.doesNotMatch(page.replace(/D:\\Users\\me\\\.dsh-test\\study\\audio\.json/, ""), HAN);
}));

test("each reasoning setting has one control (no presets, no matrix beside the selects)", () => {
  const page = html(AudioSettings, { busy: false, act: noop, call: noop, setNotice: noop, initialView: view });
  assert.equal((page.match(/<select/g) || []).length >= 2, true);
  assert.equal((page.match(/id="audio-reasoning-title"/g) || []).length, 1, "one reasoning section");
  assert.doesNotMatch(page, /audio-reasoning-grid|更快|更准/);
});

test("no audio text is set below 12 px", async () => {
  for (const file of ["ui/audio-dashboard.css", "ui/audio-settings.css", "ui/live-class.css"]) {
    const css = await readFile(file, "utf8");
    for (const [, size] of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(size) >= 12, `${file}: ${size}px`);
  }
});

test("the usage console waits for the first transcription and starts collapsed", () => {
  const usage = { since: null, providers: [], trend: [], timings: [] };
  assert.equal(dashboardVisible({ freeKey: { set: false }, siliconflowKey: { set: false }, groqKey: { set: false }, paidKey: { set: false } }, { ...usage, since: 1 }), false, "nothing configured: the setup card replaces it");
  assert.equal(dashboardVisible(view, usage), false, "configured but nothing transcribed yet");
  assert.equal(dashboardVisible(view, { ...usage, since: Date.now() - 1000 }), true);
  const providers = ["free", "groq", "paid", "siliconflow"].map((tier) => ({ tier, configured: tier === "siliconflow", today: { requests: tier === "siliconflow" ? 3 : 0, success: 0, failures: 0, limited: 0, inputTokens: 0, outputTokens: 0, outputUnknown: 0, audioSeconds: 0 }, total: {}, models: [] }));
  const panel = html(AudioDashboardPanel, { data: { since: 1, providers, trend: [], timings: [] }, settings: view, busy: false, refresh: noop, save: noop });
  assert.match(panel, /<details[^>]*class="[^"]*audio-usage-panel/);
  assert.doesNotMatch(panel.match(/<details[^>]*>/)[0], /open/, "collapsed");
  assert.match(panel, /今日 3 次请求/);
});

test("live class checks its provider before the microphone: without Gemini the form is replaced by a setup card", () => {
  const props = { data: { root: "r", focus: { course: "", courses: [] } }, call: noop, visible: true, onSettings: noop };
  const gated = html(LiveClass, { ...props, initialReadiness: { live: false } });
  assert.match(gated, /课堂实录需要 Gemini 密钥/);
  assert.match(gated, /aistudio\.google\.com\/apikey/);
  assert.doesNotMatch(gated, /开始实录/, "the start button (and so the microphone prompt) is not reachable");
  assert.match(html(LiveClass, { ...props, initialReadiness: { live: true } }), /开始实录/);
  inLanguage("en", () => {
    const english = html(LiveClass, { ...props, initialReadiness: { live: false } });
    assert.match(english, /Live class needs a Gemini key/);
    assert.doesNotMatch(english, HAN);
  });
});

test("microphone and tab-sharing failures become localized guidance", async () => {
  const named = (name, message = "Not supported") => Object.assign(new Error(message), { name });
  assert.match(describeCaptureError(named("NotAllowedError", "Permission denied"), "microphone").message, /没有允许使用麦克风/);
  assert.match(describeCaptureError(named("NotFoundError"), "microphone").message, /没有找到麦克风/);
  assert.match(describeCaptureError(named("NotSupportedError"), "tab").message, /Chrome 或 Edge/);
  assert.match(describeCaptureError(named("NotReadableError"), "microphone").message, /被其他程序占用/);
  assert.match(describeCaptureError(named("NotAllowedError"), "tab").message, /没有共享标签页/, "no timing, no claim about the cause (tests/live-capture-guidance.test.mjs covers the causes)");
  const plain = new Error("Permission denied");
  assert.equal(describeCaptureError(plain, "microphone"), plain, "unknown errors pass through unchanged");
  // The live class shows these through uiMessage(), which translates them.
  inLanguage("en", () => {
    for (const name of ["NotAllowedError", "NotFoundError", "NotSupportedError", "NotReadableError", "AbortError", "OverconstrainedError", "SecurityError", "TypeError"])
      for (const kind of ["microphone", "tab"]) assert.doesNotMatch(uiMessage(describeCaptureError(named(name), kind).message), HAN, `${name} ${kind}`);
  });
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator"), savedContext = globalThis.AudioContext;
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: async () => { throw named("NotSupportedError"); } } } });
    globalThis.AudioContext = function AudioContext() {};
    await assert.rejects(captureAudio("microphone", noop), (error) => /Chrome 或 Edge/.test(error.message) && error.message !== "Not supported");
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved); else delete globalThis.navigator;
    if (savedContext) globalThis.AudioContext = savedContext; else delete globalThis.AudioContext;
  }
});

test("the fallback sentence of the audio tab is the host's sentence, word for word, in zh and en (one source: lib/contexts/audio/text-problems.js)", () => {
  const cases = [[{ textProvider: "host" }, NO_HOST_MODEL], [{ textProvider: "gemini", providers: { siliconflow: true } }, NO_TEXT_KEY], [{ textProvider: "gemini", providers: {} }, NO_GEMINI_KEY]];
  for (const [status, sentence] of cases) {
    assert.equal(textBlockedMessage(status), sentence);
    inLanguage("en", () => assert.equal(textBlockedMessage(status), uiMessage(sentence)));
  }
  inLanguage("en", () => assert.doesNotMatch(textBlockedMessage(cases[1][0]) + textBlockedMessage(cases[2][0]), HAN));
  assert.match(NO_TEXT_KEY + NO_GEMINI_KEY, /设置 › 资料解析与检索扩展 › 音频转写/);
});

test("the text-model problem the host reports is what the audio tab says, in zh and en, in one word: 生成模型", () => {
  const blocked = problem => ({ transcription: true, text: false, textProblem: problem, textProvider: "host", live: false, reason: null, first: "siliconflow",
    providers: { free: false, siliconflow: true, groq: false, paid: false } });
  const file = { key: "a", kind: "path", path: "/lecture.mp3", name: "lecture.mp3", size: 1024 };
  const problems = [textModelProblem({ textProvider: "host" }, { hostModel: false }), textModelProblem({ textProvider: "gemini", siliconflowKey: "sk-x" }),
    textModelProblem({ textProvider: "gemini", freeKey: "k" }, { paidOnly: true })];
  assert.deepEqual(problems, [NO_HOST_MODEL, NO_TEXT_KEY, NO_PAID_KEY]);
  for (const problem of problems) {
    const zh = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: blocked(problem), initialFiles: [file], onOpenSettings: noop });
    assert.ok(zh.includes(problem.replaceAll("&", "&amp;")), `zh says what the host reported: ${problem}`);
    assert.doesNotMatch(zh, /对话模型/);
    assert.match(zh, /<button[^>]*type="submit"[^>]*disabled=""/, "nothing can be submitted");
    inLanguage("en", () => {
      const english = html(AudioImport, { data, busy: false, act: noop, call: noop, setNotice: noop, initialReadiness: blocked(problem), initialFiles: [file], onOpenSettings: noop });
      assert.doesNotMatch(english, HAN, `en is complete: ${problem}`);
      assert.doesNotMatch(english, /conversation model/i);
      if (problem !== NO_PAID_KEY) assert.match(english, /generation model|SiliconFlow only transcribes/);
    });
  }
});
