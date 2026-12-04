import { randomUUID } from 'node:crypto';
import { openCodeChatRoute } from '../../domain/opencode-policy.js';
import { resolveChatCompletionsUrl } from './openai-stream.mjs';

function conversationUuid(value, fallback) {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) ? value : fallback;
}

export function createChatRequest({ baseUrl, apiKey }, httpFetch) {
  const url = resolveChatCompletionsUrl(baseUrl);
  const goSession = openCodeChatRoute(url) === 'go' ? randomUUID() : '';
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
  return (body, signal, conversationId) => httpFetch(url, {
    method: 'POST',
    signal,
    body,
    ...(goSession
      ? {
          redirect: 'error',
          headers: {
            ...headers,
            'x-opencode-session': 'ses_' + conversationUuid(conversationId, goSession),
            'user-agent': 'StudyHub',
          },
        }
      : { headers }),
  });
}
