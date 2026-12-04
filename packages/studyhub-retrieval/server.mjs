import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBatchRAGServer } from './batch-server.js';
import { formatRetrievalError, sanitizeErrorText } from './error-text.js';

const MAX_ERROR_LENGTH = 400;
const GUARD_KEY = Symbol.for('studyhub.retrieval.server.errorGuards');
let handlingFatal = false;

function exitWithError(prefix, error) {
  if (handlingFatal) return;
  handlingFatal = true;
  let exited = false;
  const finish = () => {
    if (exited) return;
    exited = true;
    process.exit(1);
  };
  const timer = setTimeout(finish, 150);
  try {
    process.stderr.write(`${prefix}: ${formatRetrievalError(error, MAX_ERROR_LENGTH)}\n`, () => {
      clearTimeout(timer);
      finish();
    });
  } catch {
    clearTimeout(timer);
    finish();
  }
}

function installProcessGuards() {
  if (process[GUARD_KEY]) return;
  process[GUARD_KEY] = true;
  process.on('uncaughtException', (error) => exitWithError('StudyHub search server uncaught error', error));
  process.on('unhandledRejection', (reason) => exitWithError('StudyHub search server unhandled rejection', reason));
}

installProcessGuards();

try {
  const entry = process.argv[2] || createRequire(import.meta.url).resolve('mcp-local-rag');
  const require = createRequire(entry), dist = dirname(entry);
  const [{ RAGServer }, { resolveServerConfig }, { parseIngestDataInput }, sdk] = await Promise.all([
    import(pathToFileURL(join(dist, 'server/index.js')).href),
    import(pathToFileURL(join(dist, 'server-main.js')).href),
    import(pathToFileURL(join(dist, 'server/tool-input.js')).href),
    import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/types.js')).href),
  ]);
  const Server = createBatchRAGServer(RAGServer, {
    parseIngestDataInput,
    invalidInput: message => new sdk.McpError(sdk.ErrorCode.InvalidParams, message),
  });
  const config = await resolveServerConfig(process.env, process.cwd());
  if (config.configWarnings?.length) {
    process.stderr.write(`Configuration warnings: ${sanitizeErrorText(config.configWarnings.join(' | '))}\n`);
  }
  const server = new Server(config);
  await server.initialize();
  await server.run();
} catch (error) {
  exitWithError('Failed to start StudyHub search server', error);
}
