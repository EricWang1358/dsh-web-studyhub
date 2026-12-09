/* The phase names reported by the local speech, loopback and PDF-conversion installers.
   The interface translates these names through its usual message catalogue. */
export const LIVE_LOCAL_STAGE_NAMES = Object.freeze({
  engine: '安装识别引擎',
  model: '下载识别模型',
  check: '检查能不能用',
});

export const LIVE_LOOPBACK_STAGE_NAMES = Object.freeze({
  compile: '生成采音组件',
  check: '自检声卡接口',
});

export const MINERU_STAGE_NAMES = Object.freeze({
  tools: '准备安装工具',
  python: '准备 Python',
  package: '安装 MinerU',
  models: '下载模型',
  enable: '启用本机服务',
  check: '检查能不能用',
});
