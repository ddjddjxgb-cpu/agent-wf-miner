# agent-wf-miner

零第三方依赖的 Node.js ESM 本地 CLI（`v0.2.0`），用统一口径解析 **Antigravity** 与 **DSH（Windows + WSL 多目录合并）** 两套 Agent 运行日志，输出可复算的工作流度量报告与离线单文件 HTML 看板。

![agent-wf-miner 离线实测看板预览](docs/assets/dashboard-overview.png)

> 深度实测解读：《[Antigravity 真是“破缓存屎山”？从国产 Coding CLI 迁移的真实代价与红利](docs/article-dsh-to-antigravity.md)》

## 环境要求

- Node.js `>= 22.15.0`（使用内置 `node:zlib.zstdDecompressSync`、零 `npm install`）

## 快速运行

```powershell
# 生成严格公开脱敏版报告（默认 --public）→ out/public/{report.json, report.md, dashboard.html}
node src/cli.mjs --public

# 合并多个 DSH 日志目录（例如同时纳入桌面与 WSL2 日志）
node src/cli.mjs --public --dsh-root "C:\path\to\dsh-win" --dsh-root "\\wsl.localhost\Distro\home\<user>\.dsh"

# 生成本地复盘版报告（含项目原名等本地标识，已被 .gitignore 屏蔽）→ out/local/
node src/cli.mjs --local

# 运行全部单元测试与脱敏反证门禁
node --test tests/*.test.mjs
```

## 核心指标与 v0.2 分析维度

- **Token 构成与 Antigravity 缓存四维拆账（H1）**：区分未命中输入、缓存读、输出与 `CHECKPOINT` 独立计费；将 Antigravity 规划步拆解为「跨模型切换（Plan/Exec 自动交接 vs 手动切换） / 短 TTL 停顿（1–5m、>5m） / 同模型连续快步（<1m 及 `SYSTEM_MESSAGE` 前驱掉缓存核查） / 首步与压缩重置」，并按四互斥会话形态（`orchestratorPlanExec`、`orchestratorRouted`、`manualSwitchOnly`、`singleModelOnly`）及汇总字段 `orchestratorAll` 分组对照。
- **读写对比、四类失败归因与 Shell 盲区（H2–H3）**：同时兼容 DSH `v3`（`content[].isError`）与 `v4`（`message.isError`），将失败拆分为 `guardrail_block`、`user_cancel`、`protocol_friction`、`service_error` 与 `other_error`，并单列 Shell 非零退出码。
- **Skill 触发两极分化（H4）**：过滤项目/归档源码中的 `SKILL.md` 误读，仅统计真实 `skill` 工具与已安装 Skill 目录，拆分「具象任务/内置型（`domain_task`）」与「反本能工程纪律型（`discipline`）」。
- **主会话公平口径与稳定性观测（H5–H6）**：默认主视图采用 `mainOnly`（剔除 Antigravity `subagent` 与存在父会话 Token 继承的 DSH `seeded` fork），同时支持看板一键切换 `全部会话`；单列 `stream_eof`、`tcp_disconnect`、`llm_retry` 与 `server_restart` 稳定性计数。

详细架构决策、字段陷阱与边界说明见 [docs/decisions-agent-wf-miner.md](docs/decisions-agent-wf-miner.md)。

## 脱敏保证（`--public`）与开源协议

- 严格结构化白名单生成公开产物，物理剥离对话正文、工具参数、真实路径、原始报错与内部模型代号。
- 自动从 `--agy-root` / `--dsh-root` 动态提取 Windows/WSL 账号名与路径前缀，并结合 `assertPublicSafe()` 终稿门禁执行 0 泄漏拦截（另可通过 `WF_MINER_REDACT_TERMS` 追加自定义屏蔽词）。
- 本仓库保留的 `out/public/` 样板报告已通过全量脱敏门禁自检；开源协议见 [LICENSE](LICENSE)（MIT）。
