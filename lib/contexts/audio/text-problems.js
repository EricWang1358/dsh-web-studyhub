/* The sentences that say why proofreading and translation cannot run yet, said by the host (lib/audio-settings.js) and, when an older host
   sends no sentence, by the import panel (ui/audio/preflight.js): one text, so the two never name the place differently. The place is the
   path the settings list shows (ui/settings-groups.js: 资料解析与检索扩展 holds 音频转写). */
export const NO_HOST_MODEL = "当前没有可用的生成模型；请在「设置 › 资料解析与检索扩展 › 音频转写 › 高级」里把校对与翻译改为 Gemini";
export const NO_TEXT_KEY = "硅基流动只用于转写：校对和翻译需要生成模型，或在「设置 › 资料解析与检索扩展 › 音频转写」里另配 Gemini / Groq 密钥。";
export const NO_GEMINI_KEY = "还没有配置 Gemini API 密钥（或 Groq 密钥）：请在「设置 › 资料解析与检索扩展 › 音频转写」里填写";
