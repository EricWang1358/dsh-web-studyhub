import { registerHooks, syncBuiltinESMExports } from 'node:module';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';

const peer = /(?:^|\/)@deepseek-ai\//;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (peer.test(specifier)) throw new Error('Offline core proof encountered a DSH import: ' + specifier);
    const result = nextResolve(specifier, context);
    if (peer.test(decodeURIComponent(result.url))) throw new Error('Offline core proof resolved a DSH module.');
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
