import { ui } from './i18n.js';

/** The gate's headline: the block names the first step, the smaller shapes state the fact. */
export const gateTitle = (variant = 'block') => (variant === 'block' ? ui('需要先配置一个 AI 模型') : ui('还没有可用的 AI 模型'));
