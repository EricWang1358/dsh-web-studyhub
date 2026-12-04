// npm run dev [-- --library=<dir>]: the study panel in a browser, served by
// scripts/preview-server.mjs through the real host handler.
//   PORT                 listen port (default 4178)
//   DSH_HOME             global study files (default output/preview-home, never ~/.dsh)
//   STUDY_FAKE_MODEL=1   deterministic fake model (scripts/fake-model.mjs);
//                        STUDY_FAKE_LATENCY_MS sets its delay (default 900)
//   STUDY_FAKE_RETRIEVAL=1  the preview plays a DSH that exposes a document-search tool (scripts/fake-retrieval.mjs)
//   STUDY_API_KEY        a real OpenAI-compatible model instead, with
//                        STUDY_BASE_URL (default DeepSeek) and STUDY_MODEL
// Run `npm run build` first: the page is dist/app.js and dist/app.css.
import { createPreviewServer, previewOptions } from "./preview-server.mjs";
import { formatRuntimeError, installProcessErrorGuards, isValidPort } from "../lib/runtime/process-errors.js";

if (process.env.PORT !== undefined && String(process.env.PORT).trim() !== "" && !isValidPort(process.env.PORT)) {
  console.error(`[study-dev] Invalid PORT "${process.env.PORT}": expected an integer between 0 and 65535.`);
  process.exit(1);
}

let preview = null;
const disposeGuards = installProcessErrorGuards({
  name: "study-dev",
  onFatal: async () => {
    await preview?.close();
  },
});

try {
  const options = previewOptions();
  preview = await createPreviewServer(options);
  const model = options.model === "fake" ? "fake model" : options.model ? `model ${options.model.model || "deepseek-chat"}` : "no model";
  console.log(`Study preview: ${preview.url} (library ${preview.libraryRoot}; home ${preview.home}; ${model}; no sample data loaded automatically)`);
} catch (error) {
  disposeGuards();
  console.error(`[study-dev] Failed to start preview server: ${formatRuntimeError(error, { fallback: "Startup failed" })}`);
  process.exit(1);
}

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  disposeGuards();
  Promise.resolve(preview?.close())
    .catch((error) => console.error(`[study-dev] Shutdown cleanup failed: ${formatRuntimeError(error, { fallback: "Cleanup failed" })}`))
    .finally(() => process.exit(0));
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
