// @ts-check
export const OPENCODE_GO_PRESET = Object.freeze({
  id: 'opencode-go',
  name: 'OpenCode Go',
  baseUrl: 'https://opencode.ai/inference/go/openai/v1',
  defaultModel: 'hy4-flash',
});

/** @param {unknown} baseUrl */
export function isOpenCodeGoBaseUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !URL.canParse(baseUrl)) return false;
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
  return openCodeChatRoute(url.href) === 'go';
}

const OPENCODE_CONSOLE_BASE_URL = 'https://opencode.ai/inference/openai/v1';

/**
 * Resolve only official OpenCode Chat Completions routes. Settings labels and
 * proxy hostnames do not grant permission to send OpenCode-specific headers.
 * @param {string} url
 * @returns {'go' | 'console' | null}
 */
export function openCodeChatRoute(url) {
  if (!URL.canParse(url)) return null;
  const { origin, pathname, username, password } = new URL(url);
  if (username || password) return null;
  const target = origin + pathname;
  if (target === OPENCODE_GO_PRESET.baseUrl + '/chat/completions') return 'go';
  if (target === OPENCODE_CONSOLE_BASE_URL + '/chat/completions') return 'console';
  return null;
}
