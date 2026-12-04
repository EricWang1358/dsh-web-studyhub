import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { StudyService } from "../lib/service.js";
import { extractOffice } from "../lib/office/index.js";
import { extractPptx, resolveTarget } from "../lib/office/pptx.js";
import { readZip } from "../lib/office/zip.js";
import { csdnRecentIds, lookupCsdnArticle } from "../lib/adapters/csdn-public.js";
import { markerSettingsPath, readMarkerSettings } from "../lib/marker-settings.js";
import { ARCHIVE, archiveRecordOf, createJobArchive } from "../lib/job-archive.js";
import { apara, shape, zipFiles } from "./helpers/office.mjs";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function buildSlideXml(titleText, bodyText) {
  return `${XML}<p:sld ${P_NS}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${
    shape([apara(titleText)], { ph: "title", id: 2 })}${
    shape([apara(bodyText)], { ph: "body", id: 3 })}</p:spTree></p:cSld></p:sld>`;
}

function buildNotesXml(notesText) {
  return `${XML}<p:notes ${P_NS}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${
    shape([apara("")], { ph: "sldImg", id: 2 })}${
    shape([apara(notesText)], { ph: "body", id: 3 })}</p:spTree></p:cSld></p:notes>`;
}

test("chunked backup restore accepts UTF-8 BOM-prefixed JSON via uploadId", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "study-bom-restore-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = new StudyService(root);
  await service.call("deck.import", {
    text: JSON.stringify({
      title: "Windows BOM Deck",
      course: "CrossPlatform",
      cards: [{ id: "c-bom-1", kind: "flashcard", topic: "Encoding", prompt: "What is BOM?", answer: "U+FEFF" }],
    }),
  });
  const backup = await service.call("export");
  const bomBytes = Buffer.from(`\uFEFF${JSON.stringify(backup)}`, "utf8");

  const started = await service.call("backup.upload.start", { name: "win-backup.json", size: bomBytes.length });
  const mid = Math.max(1, Math.floor(bomBytes.length / 2));
  await service.call("backup.upload.chunk", { uploadId: started.uploadId, offset: 0, data: bomBytes.subarray(0, mid).toString("base64") });
  await service.call("backup.upload.chunk", { uploadId: started.uploadId, offset: mid, data: bomBytes.subarray(mid).toString("base64") });
  await service.call("backup.upload.finish", { uploadId: started.uploadId });

  await service.call("deck.import", {
    text: JSON.stringify({
      title: "Temporary Extra Deck",
      course: "Temp",
      cards: [{ id: "c-temp-1", kind: "flashcard", topic: "Temp", prompt: "Q", answer: "A" }],
    }),
  });
  assert.equal((await service.store.read()).decks.length, 2);

  await service.call("restore", { uploadId: started.uploadId });
  const restoredDecks = (await service.store.read()).decks;
  assert.equal(restoredDecks.length, 1);
  assert.equal(restoredDecks[0].title, "Windows BOM Deck");
});

test("resolveTarget and extractPptx handle Windows backslash, parent, and leading-slash targets", async () => {
  assert.equal(resolveTarget("ppt/", "..\\slides\\slide1.xml"), "slides/slide1.xml");
  assert.equal(resolveTarget("ppt/", "\\ppt\\slides\\slide2.xml"), "ppt/slides/slide2.xml");
  assert.equal(resolveTarget("ppt/slides/", "..\\notesSlides\\notesSlide1.xml"), "ppt/notesSlides/notesSlide1.xml");
  assert.equal(resolveTarget("ppt\\", "slides\\slide1.xml"), "ppt/slides/slide1.xml");

  const bytes = zipFiles([
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` },
    {
      name: "ppt/presentation.xml",
      data: `${XML}<p:presentation ${P_NS}><p:sldMasterIdLst/><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/></p:sldIdLst></p:presentation>`,
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
        `<Relationship Id="rId1" Type="${REL_NS}/slide" Target="..\\slides\\slide1.xml"/>`}${
        `<Relationship Id="rId2" Type="${REL_NS}/slide" Target="\\ppt\\slides\\slide2.xml"/>`}${
        `<Relationship Id="rId3" Type="${REL_NS}/slide" Target="slides\\slide3.xml"/>`}</Relationships>`,
    },
    { name: "slides/slide1.xml", data: buildSlideXml("Relative Parent Slide", "From ..\\slides") },
    {
      name: "slides/_rels/slide1.xml.rels",
      data: `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${REL_NS}/notesSlide" Target="..\\ppt\\notesSlides\\notesSlide1.xml"/></Relationships>`,
    },
    { name: "ppt/notesSlides/notesSlide1.xml", data: buildNotesXml("Windows rels note") },
    { name: "ppt/slides/slide2.xml", data: buildSlideXml("Root Slash Slide", "From \\ppt\\slides") },
    { name: "ppt/slides/slide3.xml", data: buildSlideXml("Nested Relative Slide", "From slides\\slide3") },
  ]);

  const direct = extractPptx(readZip(bytes));
  assert.equal(direct.length, 3);
  assert.match(direct[0].text, /Relative Parent Slide/);
  assert.match(direct[0].text, /Windows rels note/);
  assert.match(direct[1].text, /Root Slash Slide/);
  assert.match(direct[2].text, /Nested Relative Slide/);

  const projected = await extractOffice(bytes, { format: "pptx", filename: "windows-deck.pptx" });
  assert.equal(projected.sources.length, 3);
  assert.deepEqual(projected.sources.map((s) => s.document.page), [1, 2, 3]);
});

test("CSDN public lookup and recent IDs handle offline/timeout fetch rejections gracefully", async (t) => {
  const home = "https://blog.csdn.net/example";

  const offlineLookup = await lookupCsdnArticle(home, "My Note", async () => {
    throw new TypeError("fetch failed");
  });
  assert.deepEqual(offlineLookup, {
    matches: [],
    reason: "公开主页暂时无法读取，请手动粘贴文章链接",
  });

  const timeoutLookup = await lookupCsdnArticle(home, "My Note", async () => {
    throw new DOMException("The operation timed out", "TimeoutError");
  });
  assert.deepEqual(timeoutLookup, {
    matches: [],
    reason: "公开主页暂时无法读取，请手动粘贴文章链接",
  });

  const bodyDropLookup = await lookupCsdnArticle(home, "My Note", async () => ({
    ok: true,
    text: async () => { throw new TypeError("terminated"); },
  }));
  assert.deepEqual(bodyDropLookup, {
    matches: [],
    reason: "公开主页暂时无法读取，请手动粘贴文章链接",
  });

  await assert.rejects(
    () => csdnRecentIds(home, async () => { throw new TypeError("fetch failed"); }),
    (err) => err instanceof Error && err.message === "公开主页暂时无法读取，发布后可手动关联文章链接",
  );

  await assert.rejects(
    () => csdnRecentIds(home, async () => { throw new DOMException("The operation timed out", "TimeoutError"); }),
    (err) => err instanceof Error && err.message === "公开主页暂时无法读取，发布后可手动关联文章链接",
  );

  await assert.rejects(
    () => lookupCsdnArticle("https://example.com/bad", "Title", async () => { throw new TypeError("fetch failed"); }),
    /公开主页/,
  );

  const root = await mkdtemp(join(tmpdir(), "study-csdn-offline-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  await service.store.update((state) => {
    state.decks.push({ id: "d1", title: "Deck", cards: [{ id: "c1", prompt: "Q" }] });
  });
  const note = await service.call("note.create", { title: "Offline Note", cards: [{ deckId: "d1", cardId: "c1" }] });
  await service.call("note.home", { home });

  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed");
  };
  try {
    await assert.rejects(
      () => service.call("note.preparePublish", { id: note.id }),
      (err) => err.message === "公开主页暂时无法读取，发布后可手动关联文章链接",
    );
    const lookedUp = await service.call("note.lookup", { id: note.id });
    assert.deepEqual(lookedUp.matches, []);
    assert.equal(lookedUp.matched, false);
    assert.equal(lookedUp.reason, "公开主页暂时无法读取，请手动粘贴文章链接");
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("readMarkerSettings preserves settings from UTF-8 BOM-prefixed marker.json", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "study-marker-bom-"));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = join(root, "home");
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });

  const settingsFile = markerSettingsPath();
  await mkdir(dirname(settingsFile), { recursive: true });
  await writeFile(
    settingsFile,
    `\uFEFF${JSON.stringify({ version: 1, command: "/opt/marker/marker_single", futureDevice: "mps" })}`,
    "utf8",
  );

  const settings = await readMarkerSettings();
  assert.equal(settings.command, "/opt/marker/marker_single");
  assert.equal(settings.futureDevice, "mps");
});

test("createJobArchive preserves records from UTF-8 BOM-prefixed job-archive.json", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "study-archive-bom-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const now = Date.parse("2026-10-06T00:00:00Z");
  const writer = createJobArchive(root, { now: () => now });
  const record = archiveRecordOf({
    id: "job-bom-1",
    root,
    type: "audio-import",
    batchId: "batch-00000001",
    filename: "lecture-bom.mp3",
    status: "complete",
    startedAt: "2026-10-05T08:00:00.000Z",
    finishedAt: "2026-10-05T09:00:00.000Z",
    sourceIds: ["src-bom-1"],
    warnings: [],
  }, { at: "2026-10-05T10:00:00.000Z" });

  await writer.add([record]);
  const archiveFile = join(root, ARCHIVE.file);
  const raw = await readFile(archiveFile, "utf8");
  await writeFile(archiveFile, `\uFEFF${raw}`, "utf8");

  const reader = createJobArchive(root, { now: () => now });
  const list = await reader.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "batch-00000001");
  assert.equal(await reader.has("job-bom-1"), true);
});
