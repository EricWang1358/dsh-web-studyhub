- **收敛 36 个库模块中的 5 组重复工具函数。** 将 `sha256Json` 与 `shortSha1Json` 收敛至 `lib/shared/hash.js`，将 `objectSchema`、`say`、`written` 与 `formatRequestPrompt` 收敛至 `lib/contexts/generation/shared.js`，保留已有公共重导出并补齐行为测试，不改变任何既有行为。
  未验证：全仓完整测试套件（`node scripts/test.mjs`）及 Electron/浏览器端到端界面测试；已运行新增工具函数行为测试、边界/模块图/顶层计数/变更日志/测试审计/类型检查/ESLint 与相关非浏览器领域测试。
