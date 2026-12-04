// @ts-check
const OPENCODE_GO_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';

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
  if (target === OPENCODE_GO_BASE_URL + '/chat/completions') return 'go';
  if (target === OPENCODE_CONSOLE_BASE_URL + '/chat/completions') return 'console';
  return null;
}
