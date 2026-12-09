import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';

const peer = /(?:^|\/)@deepseek-ai\//;
const root = realpathSync(new URL('../../', import.meta.url));
const graphPath = process.env.STUDYHUB_CORE_GRAPH;
const edges = graphPath ? new Set() : null;

function moduleName(url) {
  if (!url || !url.startsWith('file:')) return url || '(entry)';
  const path = relative(root, realpathSync(fileURLToPath(url)));
  if (path === '..' || /^\.\.[/\\]/.test(path) || isAbsolute(path)) {
    throw new Error('Offline core proof resolved a module outside its checkout: ' + url);
  }
  return path.replaceAll('\\', '/');
}

if (edges) process.on('exit', () => writeFileSync(graphPath, JSON.stringify([...edges].sort().map(edge => JSON.parse(edge)))));

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (peer.test(specifier)) throw new Error('Offline core proof encountered a DSH import: ' + specifier);
    const result = nextResolve(specifier, context);
    if (peer.test(decodeURIComponent(result.url))) throw new Error('Offline core proof resolved a DSH module.');
    const target = moduleName(result.url);
    if (edges) edges.add(JSON.stringify([moduleName(context.parentURL), specifier, target]));
    return result;
  },
});

export function denyNetwork() {
  throw new Error('Offline core proof attempted a network request.');
}

globalThis.fetch = denyNetwork;
http.request = http.get = https.request = https.get = denyNetwork;
net.connect = net.createConnection = net.Socket.prototype.connect = tls.connect = dgram.createSocket = denyNetwork;
syncBuiltinESMExports();
