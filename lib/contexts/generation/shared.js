/** Build a JSON Schema object descriptor defaulting `additionalProperties` to `true`, with optional `extra` overrides. */
export const objectSchema = (properties, extra = {}) => ({ type: 'object', additionalProperties: true, properties, ...extra });

/** Select English wording only when `language === 'en'`, otherwise return the Chinese wording. */
export const say = (language, zh, en) => (language === 'en' ? en : zh);

/** Return the prompt-facing written language name for `'en'` vs fallback (`'Simplified Chinese'`). */
export const written = language => (language === 'en' ? 'English' : 'Simplified Chinese');

/** Format generation prompt rules followed by a `REQUEST DATA:` JSON payload. */
export const formatRequestPrompt = (rules, data) => `${rules.join('\n- ')}\n\nREQUEST DATA:\n${JSON.stringify(data)}`;
