# AGENTS.md — agent-wf-miner 工程纪律

纯 Node.js ESM（`>=22.15.0`，**零第三方依赖**），用统一中间模型解析 Antigravity 与 DSH 会话日志，输出可复算的 `--public`（默认）与 `--local` 对照报告。

## 常用命令

```powershell
node --test tests/*.test.mjs       # 运行全部单元测试与脱敏反证门禁
node src/cli.mjs --public          # 生成公开级脱敏报告 → out/public/
node src/cli.mjs --local           # 生成本地复盘报告 → out/local/（已 gitignore）
```

## 目录约定

- `docs/decisions-agent-wf-miner.md`：架构、双平台映射、指标边界与脱敏策略决策记录
- `src/schema.mjs`、`src/classify.mjs`：统一会话/事件模型与工具/错误归因分类器
- `src/adapters/antigravity.mjs`、`src/adapters/dsh.mjs`：平台适配器（只读源目录）
- `src/aggregate.mjs`、`src/sanitize.mjs`：统计聚合与双层脱敏门禁
- `src/render/{json,markdown,html}.mjs`：独立渲染层（离线单文件 SVG 看板，零外链）
- `tests/`：合成脱敏夹具与单测（禁止把真实日志、个人路径或内部模型代号写进仓库）

## 硬红线

1. **数据源绝对只读**：严禁修改任何外部日志源目录（Antigravity `brain/`、DSH `sessions/` 与 `storages/`）。
2. **零外部依赖与零外链**：禁止引入 npm 依赖；`dashboard.html` 严禁引用任何外部 CDN 或字体链接。
3. **公开产物严格脱敏**：`--public` 产物（`out/public/`）必须经过字段白名单和 `assertPublicSafe()` 门禁扫描，不得出现用户名、绝对路径、项目原名、UUID、原始对话正文、工具参数明文或未公开内部模型代号。
4. **实事求是标明边界**：报告只陈述可复算统计与统计下界，不做因果推断，对平台独有指标显式标记。

## 验收表（`/prove-it`）

| 规则 | 由什么拦住 |
|---|---|
| 双适配器与统计口径可复算 | `node --test tests/adapters.test.mjs tests/metrics.test.mjs` |
| Antigravity Orchestrator 四互斥分桶（含双模型接力）与汇总口径一致 | `node --test tests/adapters.test.mjs tests/metrics.test.mjs` |
| `--public` 脱敏门禁（注入必拦 + 实产物 0 命中） | `node --test tests/sanitize.test.mjs` + `src/sanitize.mjs` |
| 离线 HTML 看板渲染无报错且可交互 | `browser` subagent 打开 `dashboard.html` 实测并附截图 |
| 本地未脱敏产物与工程约定不违规 | `.gitignore` 屏蔽 `out/local/`；本文件保持 ≤100 行 |
