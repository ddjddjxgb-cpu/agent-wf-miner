# Decisions: `agent-wf-miner` 架构、分析口径与脱敏策略

- **记录日期**：2026-11-27
- **状态**：Phase 1 立项定案（数据先行，不预设假设结论）
- **运行要求**：Node.js `>=22.15.0`（ESM，零第三方依赖，仅用内置 `node:fs` / `node:path` / `node:os` / `node:zlib` / `node:crypto` / `node:test` / `node:assert`）

---

## 1. 研究目标与 5 条待检验假设

本项目以统一口径对比 **DSH** 与 **Antigravity** 两套本地 Agent 运行日志，用纯机器可复算指标检验从 DSH 工程实践中总结的历史经验在迁移后是否依然成立：

| 编号 | 待检验假设 | 检验口径（纯统计，不含主观评价） |
|---|---|---|
| **H1** | **缓存成本结构与多模型切换影响** | 对比两平台未命中输入 / 缓存读 / 输出占比与缓存命中率；统计 Antigravity 多模型/多推理档位切换率与 `thinking` 字符覆盖度 |
| **H2** | **写/读失败率倍差与协议摩擦结构** | 对比读工具 vs 写工具的协议级失败率及倍差，并将全部失败拆分为 `guardrail_block`、`user_cancel`、`protocol_friction`、`service_error`、`other_error` |
| **H3** | **Shell 非零退出码观测盲区** | 对比协议级报错（`isError` / `status=ERROR`）与 Shell 工具正文中提取的非零退出码频次，核验下界差异 |
| **H4** | **Skill「拉模式」失灵假说** | 区分「用户显式 `/slash` 触发」与「Agent 主动读取 `SKILL.md` / 调用 `skill` 工具」，统计双平台覆盖会话占比与频次 |
| **H5** | **会话长尾分布与编排形态** | 输出「全部会话」与「仅主会话（剔除 subagent / seeded）」双视角下的事件数、回合数、时长分位数（P50 / P90 / Max）及调用密度 |

---

## 2. 双平台实测字段与已验证解析陷阱

### 2.1 Antigravity (`transcript.jsonl`)
- **输入源**：`<agy-root>/<conversation-id>/.system_generated/logs/transcript.jsonl`
- **关键结构与陷阱**：
  1. **互斥 Token 口径**：实测 `cache_read_tokens` 与 `input_tokens` 互斥（多数步中 `cache_read_tokens > input_tokens`），即 `input_tokens` 为未命中输入，总输入 = `input_tokens + cache_read_tokens`。
  2. **`CHECKPOINT` 独立计费**：`CHECKPOINT` 事件同样携带 `input_tokens` / `cache_read_tokens` / `output_tokens`，适配器将其单列并在总计中明确标示。
  3. **`thinking` 仅落字符量**：存在 `thinking` 文本字段但无独立 `thinking_tokens`，归为平台独有指标，按步覆盖率与字符量统计。
  4. **`tool_calls[].args` 嵌套 JSON 字符串**：实测 `args` 内字符串属性（如 `Path`、`TypeName`）常携带外层 JSON 引号转义，必须先经 `safeUnwrapJsonString()` 拆壳再做路径或 Skill 匹配。
  5. **工具结果 1:1 顺序配对**：`PLANNER_RESPONSE.tool_calls[]` 按顺序对应后续 `GENERIC` 步骤；`GENERIC` 的 `status === 'RUNNING'` 对应后台化的 `run_command`。
  6. **子代理会话隔离**：通过解析 `invoke_subagent` 产出的 `conversationId` 自动将对应子目录标记为 `sessionRole: 'subagent'`，支持主会话与全量双视角对照。
  7. **Skill 显式 vs 主动拆口径**：`USER_INPUT` 中的 `/command` 与 `<SKILL>` 元数据标记当轮显式触发；`PLANNER_RESPONSE` 中 `read_file` 读取 `SKILL.md` 时若命中当轮显式集合则归为 `explicitLoad`，否则归为 `proactiveLoad`。

### 2.2 DSH (`session.v4.jsonl.zstd` / `session.v3.jsonl.zstd` + `projcache`)
- **输入源**：`<dsh-root>/sessions/<cwd-slug>/<session-id>/session.v{4,3}.jsonl.zstd` 与 `<dsh-root>/storages/session_projcache/sessions/<id>.json`
- **关键结构与陷阱**：
  1. **v4 优先兼容 v3**：同一会话目录下可能并存 `v3` 与 `v4`、或仅含 `v4`。适配器优先读取 `session.v4.jsonl.zstd` 并回落 `session.v3.jsonl.zstd`，避免重复计数或漏读。
  2. **多帧 zstd 容器**：日志为拼接 zstd 帧，必须按 magic `28 b5 2f fd` 切帧并用 `zlib.zstdDecompressSync` 逐帧解压拼接。
  3. **目录名两种形态**：会话 ID 兼有 `session-<uuid>` 与 `<uuid>`，查询 `projcache` 需尝试剥离与补全前缀。
  4. **错误标志位置与自指排除**：工具协议级错误位于 `data.message.content[].isError`（或 `type === 'tool/result/error'`），需递归提取正文并排除「讨论报错文本」造成的自指假阳性（`self_reference`）。
  5. **`isSeeded` 标记**：依据 `projcache.identity.isSeeded` 区分派生/种子会话与普通主会话。

---

## 3. 统一中间模型与分类口径

- **`NormalizedSession`**：统一收敛 `platform`、`sessionKey`、`projectKey`、`sessionRole`（`main | subagent | seeded`）、时间与规模计数、Token/缓存/Thinking/模型分布、工具调用与错误归因、Skill 显式与主动计数。
- **工具分组（`classifyTool`）**：统一归为 `read` / `write` / `shell` / `plan` / `subagent` / `skill` / `web` / `meta` / `other`。
- **失败归因五分法（`classifyToolFailure`）**：
  - `guardrail_block`：Hook 或沙箱/Plan 模式拦截（护栏生效，非模型失误）
  - `user_cancel`：用户取消或中断
  - `protocol_friction`：机制约定摩擦（如 `FS_NOT_OBSERVED`、`FS_STALE_VERSION`、`EDIT_TARGET_NOT_FOUND`、二进制只读拒读、已结束任务状态错配）
  - `service_error`：上游 503 / 流式断开重试 / 格式异常
  - `other_error`：其他未归入以上四类的标记错误（独立排除 `self_reference`）
  - **Shell 非零退出码**：从工具输出正文单独提取（`shellNonZeroCount`），作为可观测补充指标单列，不与协议级 `isError`/`status=ERROR` 混算。

---

## 4. 脱敏红线与模型公开映射策略

1. **双层防御**：
   - **第一层（结构化白名单）**：`--public` 模式仅输出脱敏聚合指标与映射标识（`proj_NN`、`agy_NN`/`dsh_NN`），物理隔离对话正文、工具参数、文件路径、原始报错、会话标题与原始 UUID。
   - **第二层（终稿门禁 `assertPublicSafe`）**：对生成的 `report.json`、`report.md`、`dashboard.html` 全文执行静态 + 动态黑名单扫描（OS 用户名、盘符/POSIX 路径、UUID、内部 API 端点特征、版本号型内部模型串、运行时收集到的真实项目目录名与未脱敏模型串、以及可选 `WF_MINER_REDACT_TERMS` 环境变量），任一命中即阻断输出并返回非零退出码。
2. **结构化模型归类（不在源码硬编码未公开代号）**：
   - 将未知/内部实验型号按系列与推理档位在运行时确定性映射为公开桶标签（如 `gemini-tierA-high`、`gemini-tierA-xhigh`、`gemini-fast`、`gemini-orchestrator`、`claude-frontier`、`deepseek-flash`、`deepseek-vision`、`minimax-m3` 等），并把所有重映射的原始串注入动态黑名单用于门禁自检。

---

## 5. 统计边界声明

1. **快照性质**：统计结果仅反映运行当下磁盘上的日志快照，随会话继续产生而变化。
2. **下界统计**：协议级失败率仅覆盖显式标记为错误的工具返回；Shell 非零退出码依赖输出文本正则提取；模型侧未显式调用工具的内部纠错不可见。
3. **仅报统计事实，不主张因果**：双平台架构与任务类型不同，对照数字用于检验经验假设的成立边界，不直接推断因果关系。
4. **平台独有指标**：Antigravity `thinking` 字符量、模型多档位切换、DSH `hook/invoked` 与 `compaction` 等独有字段在报告中均标注所属平台与统计范围。

---

## 6. v0.2 排雷修复与指标升级记录（2026-11-29）

1. **修复 DSH `v4` 工具报错字段上移（找回 87 条漏检报错）**：DSH `v3` 将 `isError` 置于 `data.message.content[].isError`，而 `v4` 上移至 `data.message.isError`（部分伴随 `data.error`）。`resultIsError()` 改为四源并集判断，并兼容 `data.message.toolCallId`。
2. **修复 DSH `skill` 工具参数二次转义与斜杠误判**：直接解析字符串态 `data.arguments`（取消外层冗余 `JSON.stringify`）；用户触发正则收紧为行首斜杠并屏蔽 `/tmp`、`/grant`、`/inheritance`、`/permission` 等系统路径/参数词，区分用户点名/斜杠加载与 Agent 无提示主动拉取。
3. **仅统计已安装 Skill 目录并拆分两极类别**：Antigravity 限定 `.gemini/antigravity/builtin/skills/` 与 `.gemini/config/skills/`，DSH 仅计 `skill` 工具调用及标准隐藏 Skill 目录读取，剔除研究性读盘（`nonInstalledSkillReadsExcluded`）；通过 `classifySkillKind()` 拆分为 `domain_task` 与 `discipline`。
4. **收敛主口径至 `mainOnly`（规避 DSH `seeded` fork 继承重复计数）**：实测 `seeded` fork 会话在 `projcache` 继承父级累计 Token，占 DSH 全量 Token 约 1/3。H1–H6 与报告主视角统一切换为 `mainOnly`（看板仍保留 `全部会话` 一键对照）。
5. **新增 Antigravity 缓存未命中四维归因与稳定性统计（H6）**：将全部 `PLANNER_RESPONSE` 步互斥归入首步、跨模型切换（Plan/Exec 自动交接 vs 手动切换）、Checkpoint 重置及同模型时间间隔三桶（`>5m`、`1–5m`、`<1m`），并追踪 `<1m` 快步骤降 `<50%` 的紧邻前驱事件；单列 `stream_eof`、`tcp_disconnect`、`llm_retry` 与 `server_restart`。
6. **增强多源路径脱敏门禁**：从 `--agy-root` 与 `--dsh-root` 动态抽取账号段并阻断 WSL UNC 路径，源码内严禁硬编码个人用户名或内部代号。
7. **v0.2.1 修正 Antigravity Orchestrator 会话分组口径**：不再仅按模型名包含 `orchestrator` 识别编排器会话，改为按 `orchestratorPlanExec`（发生 `plan_to_exec_handoff`/`exec_to_plan_review`/`new_user_turn_auto_plan` 双模型接力）、`orchestratorRouted`（单路由 `orchestrator`）、`manualSwitchOnly`、`singleModelOnly` 四个互斥分桶统计（四者未命中占比之和严格等于 100%），并单列非互斥汇总字段 `orchestratorAll`。
