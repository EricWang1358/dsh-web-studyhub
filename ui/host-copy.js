/* What a host with no main chat (the desktop edition: `host.capabilities.chat === false`) reads, decided here:
     hasChatHost(host)                which of the two this host is.
     forHost(row, canChat)            a row of a static table (the tour, 找功能, the guidance list, the model gate): its `desktop` fields replace the chat's own.
     hostWords(canChat, chat, copy)   one sentence of a hand-off: the place's own copy words; without them the chat's sentence stays only when it names
                                      neither the main chat nor DSH, so a place that has no copy words yet shows nothing rather than a button that is not there. */

/** Does this host have a main chat? Here, in the leaf both sides import: asking must not bring the hand-off and every prompt builder into a first load. */
export const hasChatHost = (host) => host?.capabilities?.chat !== false;

export const forHost = (row, canChat = true) => (canChat === false && row?.desktop ? { ...row, ...row.desktop } : row);

const NAMES_THE_CHAT = /主会话|DSH|main chat/i;
export const hostWords = (canChat, chat = '', copy = '') => {
  if (canChat) return chat;
  return copy || (NAMES_THE_CHAT.test(chat) ? '' : chat);
};
