function fmtInt(n) {
  return Number(n ?? 0).toLocaleString('en-US');
}

function fmtPct(n) {
  return `${Number(n ?? 0).toFixed(2)}%`;
}

const BUCKET_LABELS = {
  after_model_switch: '跨模型切换（after_model_switch）',
  same_model_gap_gt_5m: '同模型停顿 >5 分钟（TTL 失效）',
  same_model_gap_1_5m: '同模型停顿 1–5 分钟（TTL 衰减）',
  same_model_fast_lt_1m: '同模型连续快步 <1 分钟',
  first_step: '会话首步冷启动（first_step）',
  after_checkpoint: 'Checkpoint 压缩后首步',
};

const SWITCH_REASON_LABELS = {
  plan_to_exec_handoff: 'Plan → Execute 自动交接（exit_plan_mode）',
  new_user_turn_auto_plan: '新用户回合自动切回规划模型',
  user_model_selection: '用户手动切换模型',
  exec_to_plan_review: 'Execute → Plan Review 自动交接',
  mid_turn_other: '回合内其他模型切换',
};

function renderCacheAttributionSection(ca) {
  if (!ca) return '';
  const L = [];
  L.push('## 三、Antigravity 缓存未命中四维拆账（H1 深度，仅主会话）');
  L.push('');
  L.push('| 归因维度 | 规划步数 | 步占比 | 未命中输入 Token | 占总未命中比 | 缓存命中率 | 0% 零命中步 |');
  L.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const b of ca.buckets) {
    L.push(
      `| ${BUCKET_LABELS[b.bucket] ?? b.bucket} | ${fmtInt(b.steps)} | ${fmtPct(b.stepPct)} | ${fmtInt(b.uncachedInput)} | **${fmtPct(b.uncachedSharePct)}** | ${fmtPct(b.cacheHitPct)} | ${fmtInt(b.zeroCacheSteps)} |`,
    );
  }
  L.push('');

  const auto = ca.modelSwitchBreakdown.planExecAuto;
  const man = ca.modelSwitchBreakdown.manualSelection;
  L.push(
    `- **跨模型切换细分**：内置 Plan/Execute 自动交接共 **${fmtInt(auto.steps)}** 步，消耗未命中输入 ${fmtInt(auto.uncachedInput)}（占全量未命中 **${fmtPct(auto.uncachedShareOfAllPct)}**，命中率 ${fmtPct(auto.cacheHitPct)}）；用户手动切模型仅 **${fmtInt(man.steps)}** 步，未命中 ${fmtInt(man.uncachedInput)}（占全量 **${fmtPct(man.uncachedShareOfAllPct)}**，命中率 ${fmtPct(man.cacheHitPct)}）。`,
  );
  if (ca.modelSwitchBreakdown.byReason.length > 0) {
    L.push('');
    L.push('| 切换触发源 | 步数 | 未命中输入 Token | 占全量未命中比 | 缓存命中率 |');
    L.push('|---|---:|---:|---:|---:|');
    for (const r of ca.modelSwitchBreakdown.byReason) {
      L.push(
        `| ${SWITCH_REASON_LABELS[r.reason] ?? r.reason} | ${fmtInt(r.steps)} | ${fmtInt(r.uncachedInput)} | ${fmtPct(r.uncachedShareOfAllPct)} | ${fmtPct(r.cacheHitPct)} |`,
      );
    }
  }
  L.push('');

  const p = ca.sessionProfiles;
  L.push('**会话形态分组对照（四互斥分桶占比之和 = 100%，另附 Orchestrator 汇总）**：');
  L.push('');
  L.push('| 会话形态 | 会话数 | 未命中输入（含 Checkpoint） | 占全部主会话未命中比 | 整体缓存命中率 |');
  L.push('|---|---:|---:|---:|---:|');
  L.push(`| Orchestrator 规划-执行双模型接力（\`orchestratorPlanExec\`） | ${p.orchestratorPlanExec.sessions} | ${fmtInt(p.orchestratorPlanExec.uncachedInput)} | **${fmtPct(p.orchestratorPlanExec.uncachedSharePct)}** | ${fmtPct(p.orchestratorPlanExec.cacheHitPct)} |`);
  L.push(`| Orchestrator 单路由会话（\`orchestratorRouted\`） | ${p.orchestratorRouted.sessions} | ${fmtInt(p.orchestratorRouted.uncachedInput)} | ${fmtPct(p.orchestratorRouted.uncachedSharePct)} | ${fmtPct(p.orchestratorRouted.cacheHitPct)} |`);
  L.push(`| 仅手动 / 其他多模型切换（\`manualSwitchOnly\`） | ${p.manualSwitchOnly.sessions} | ${fmtInt(p.manualSwitchOnly.uncachedInput)} | ${fmtPct(p.manualSwitchOnly.uncachedSharePct)} | ${fmtPct(p.manualSwitchOnly.cacheHitPct)} |`);
  L.push(`| 全程单模型（\`singleModelOnly\`） | ${p.singleModelOnly.sessions} | ${fmtInt(p.singleModelOnly.uncachedInput)} | ${fmtPct(p.singleModelOnly.uncachedSharePct)} | **${fmtPct(p.singleModelOnly.cacheHitPct)}** |`);
  L.push(`| **Orchestrator 合计（汇总视图，\`orchestratorAll\`）** | **${p.orchestratorAll.sessions}** | **${fmtInt(p.orchestratorAll.uncachedInput)}** | **${fmtPct(p.orchestratorAll.uncachedSharePct)}** | **${fmtPct(p.orchestratorAll.cacheHitPct)}** |`);
  L.push('');
  L.push(
    `- **口徑说明**：\`orchestratorPlanExec\` 与 \`orchestratorRouted\` 合计占总未命中输入 **${fmtPct(p.orchestratorAll.uncachedSharePct)}**（重度长工程主要经由双模型接力完成）；其中接力组内部命中率达 **${fmtPct(p.orchestratorPlanExec.cacheHitPct)}**（明显高于单路由 \`orchestratorRouted\` 的 ${fmtPct(p.orchestratorRouted.cacheHitPct)}），说明主要增量成本集中在交接切档步与长停顿 TTL 衰减。`,
  );
  L.push('');

  const drops = ca.fastStepDropsLt50;
  const predText = drops.byPredecessor.map((x) => `\`${x.type}\`=${x.count}`).join('、') || '无';
  L.push(
    `- **同模型 <1 分钟偶发掉缓存核查**：命中率突降至 \`<50%\` 共 **${drops.total}** 步（其中 0% 缓存 ${drops.zeroCache} 步），紧邻前驱事件分布：${predText}。`,
  );
  L.push('');
  return L.join('\n');
}

function renderSkillPolarizationSection(dshMain, agyMain) {
  const dk = dshMain.skills.byKind;
  const ak = agyMain.skills.byKind;
  const L = [];
  L.push('## 四、Skill 自主调用两极分化（具象任务 vs 反本能纪律，仅主会话）');
  L.push('');
  L.push('| 平台 | Skill 类别 | 显式 `/slash` 触发 | 显式名称加载 | 显式去重口径 | Agent 主动拉取 | 主动触发占比 |');
  L.push('|---|---|---:|---:|---:|---:|---:|');
  const rows = [
    ['DSH', '具象名词 / 领域任务型 (`domain_task`)', dk.domain_task],
    ['DSH', '反本能工程纪律型 (`discipline`)', dk.discipline],
    ['Antigravity', '具象名词 / 内置指南型 (`domain_task`)', ak.domain_task],
    ['Antigravity', '反本能工程纪律型 (`discipline`)', ak.discipline],
  ];
  for (const [plat, label, st] of rows) {
    L.push(
      `| ${plat} | ${label} | ${st.explicitTriggers} | ${st.explicitLoads} | ${st.explicitEffective} | **${st.proactiveLoads}** | **${fmtPct(st.proactiveRatePct)}** |`,
    );
  }
  L.push('');
  L.push(
    `> 注：已自动过滤读取项目源码/归档目录中 \`SKILL.md\` 的研究性读盘（DSH 剔除 ${dshMain.skills.nonInstalledSkillReadsExcluded} 次，Antigravity 剔除 ${agyMain.skills.nonInstalledSkillReadsExcluded} 次），仅统计真实 \`skill\` 工具及已安装 Skill 目录调用。`,
  );
  L.push('');
  return L.join('\n');
}

function renderPlatformSection(label, agg) {
  const o = agg.overview;
  const t = agg.tokens;
  const rw = agg.tools.readVsWrite;
  const sh = agg.tools.shell;
  const sk = agg.skills;
  const st = agg.stability;
  const sc = agg.scale;

  const L = [];
  L.push(`### ${label}`);
  L.push('');
  L.push(`- **会话数**：${o.sessions}（主会话 ${o.roles.main ?? 0}，子代理 ${o.roles.subagent ?? 0}，seeded ${o.roles.seeded ?? 0}）`);
  L.push(`- **事件 / 回合 / 工具调用**：${fmtInt(o.events)} 事件 / ${fmtInt(o.turns)} 回合 / ${fmtInt(o.toolCalls)} 次调用（平均 ${o.callsPerTurn} calls/turn）`);
  L.push(`- **协议级工具错误**：${fmtInt(o.protocolErrors)}（${fmtPct(o.protocolErrorRatePct)}）；扣除护栏拦截与用户取消后为 ${fmtInt(o.actionableErrors)}（${fmtPct(o.actionableErrorRatePct)}）`);
  if (o.hookInvokedCount > 0) {
    L.push(`- **DSH Hook 触发次数（平台独有）**：${fmtInt(o.hookInvokedCount)}`);
  }
  if (agg.thinking) {
    L.push(`- **Antigravity Thinking（平台独有，字符口径）**：${agg.thinking.stepsWithThinking}/${agg.thinking.totalAssistantSteps} 步含 thinking（${fmtPct(agg.thinking.coveragePct)}），共 ${fmtInt(agg.thinking.totalChars)} 字符（均值 ${fmtInt(agg.thinking.avgCharsWhenPresent)} 字符/步）`);
  }
  L.push('');

  L.push('#### Token 构成与模型分布');
  L.push('');
  L.push('| 类别 | Token 数 | 占总 Token 比 |');
  L.push('|---|---:|---:|');
  L.push(`| 未命中输入（含 AGY Checkpoint） | ${fmtInt(t.uncachedInput)} | ${fmtPct(t.pctOfTotal.uncachedInput)} |`);
  L.push(`| 缓存读（Cache Read） | ${fmtInt(t.cacheRead)} | ${fmtPct(t.pctOfTotal.cacheRead)} |`);
  if (t.cacheWrite > 0) {
    L.push(`| 缓存写（Cache Write） | ${fmtInt(t.cacheWrite)} | ${fmtPct(t.pctOfTotal.cacheWrite)} |`);
  }
  L.push(`| 输出（Output） | ${fmtInt(t.output)} | ${fmtPct(t.pctOfTotal.output)} |`);
  L.push(`| **合计**（输入缓存命中率：${fmtPct(t.cacheHitRateOfInputPct)}） | **${fmtInt(t.total)}** | **100.00%** |`);
  if (t.checkpointTokens.total > 0) {
    L.push('');
    L.push(`> 其中 CHECKPOINT 压缩事件计费单列：输入 ${fmtInt(t.checkpointTokens.input)} / 缓存读 ${fmtInt(t.checkpointTokens.cacheRead)} / 输出 ${fmtInt(t.checkpointTokens.output)}（合计 ${fmtInt(t.checkpointTokens.total)}）。`);
  }
  L.push('');

  L.push(`**模型步数分布**（会话内多模型切换率：${fmtPct(agg.models.multiModelSwitchRatePct)}，${agg.models.sessionsWithModelSwitch}/${agg.models.sessionsWithModelInfo} 会话）：`);
  L.push('');
  L.push('| 公开模型归类 | 步数 | 占比 |');
  L.push('|---|---:|---:|');
  for (const m of agg.models.stepsByModel) {
    L.push(`| \`${m.model}\` | ${fmtInt(m.steps)} | ${fmtPct(m.pct)} |`);
  }
  L.push('');

  L.push('#### 读写对比、错误归因与稳定性');
  L.push('');
  L.push(`- **读工具**（read/grep/glob）：${fmtInt(rw.readCalls)} 次调用，错误 ${rw.readErrors}（${fmtPct(rw.readErrorRatePct)}）`);
  L.push(`- **写工具**（edit/write）：${fmtInt(rw.writeCalls)} 次调用，错误 ${rw.writeErrors}（${fmtPct(rw.writeErrorRatePct)}），**写/读失败率倍差 = ${rw.writeToReadRatio ?? 'N/A'}x**`);
  L.push(`- **Shell 工具**（${fmtInt(sh.calls)} 次）：协议标记错误 ${sh.protocolErrors}，正文非零退出码 **${sh.nonZeroExitCount}**（${fmtPct(sh.nonZeroExitRatePct)}）${sh.backgroundedCount ? `，后台化运行 ${sh.backgroundedCount} 次` : ''}`);
  L.push(`- **运行稳定性**：服务端重启通知 ${st.serverRestartCount} 次（波及 ${st.sessionsWithServerRestart} 会话）；系统/流式重试异常 ${st.systemErrorsTotal} 次（波及 ${st.sessionsWithSystemError} 会话）`);
  L.push('');
  L.push('| 失败归因分类 | 次数 | 占比 |');
  L.push('|---|---:|---:|');
  for (const f of agg.tools.failureAttribution) {
    L.push(`| \`${f.category}\` | ${f.count} | ${fmtPct(f.pct)} |`);
  }
  if (agg.tools.failureSubtypes.length > 0) {
    L.push('');
    L.push(`细分错误子码：${agg.tools.failureSubtypes.map((x) => `\`${x.subtype}\`=${x.count}`).join('、')}。`);
  }
  if (st.systemErrorsByType.length > 0) {
    L.push('');
    L.push(`系统/API 级异常事件明细：${st.systemErrorsByType.map((x) => `\`${x.type}\`=${x.count}`).join('、')}。`);
  }
  L.push('');

  L.push('#### Skill 触发与会话规模长尾');
  L.push('');
  L.push(`- **Skill**：显式 \`/slash\` 触发 ${sk.explicitTriggers} 次；显式加载 ${sk.explicitLoads} 次；**Agent 主动拉取 ${sk.proactiveLoads} 次**（主动覆盖会话 ${sk.sessionsWithProactiveSkill}/${o.sessions} = ${fmtPct(sk.proactiveSkillSessionPct)}；剔除源码误读 ${sk.nonInstalledSkillReadsExcluded} 次）`);
  L.push(`- **事件数分位数**：Min ${sc.events.min} / P50 ${sc.events.p50} / P90 ${sc.events.p90} / Max ${sc.events.max}`);
  L.push(`- **时长分位数（分钟）**：Min ${sc.durationMin.min} / P50 ${sc.durationMin.p50} / P90 ${sc.durationMin.p90} / Max ${sc.durationMin.max}`);
  L.push('');
  return L.join('\n');
}

/**
 * Render clean dual-platform comparison report in Markdown (mainOnly primary).
 */
export function renderMarkdown(report) {
  const agyAll = report.platforms.antigravity.all;
  const agyMain = report.platforms.antigravity.mainOnly;
  const dshAll = report.platforms.dsh.all;
  const dshMain = report.platforms.dsh.mainOnly;
  const h = report.hypotheses;

  const L = [];
  L.push(`# 双平台 Agent 工作流实测对照报告（${report.mode === 'public' ? '公开脱敏版' : '本地复盘版'}）`);
  L.push('');
  L.push(`> 生成时间：${report.generatedAt} | Schema v${report.schemaVersion} | 主口径：仅主会话（\`mainOnly\`，同时保留 \`all\` 全部会话对照）`);
  L.push('');

  L.push('## 一、双平台核心指标对照总表');
  L.push('');
  L.push('| 维度 | DSH（仅主会话） | Antigravity（仅主会话） | DSH（全部） | Antigravity（全部） |');
  L.push('|---|---:|---:|---:|---:|');
  L.push(`| 会话数 | ${dshMain.overview.sessions} | ${agyMain.overview.sessions} | ${dshAll.overview.sessions} | ${agyAll.overview.sessions} |`);
  L.push(`| 总事件数 | ${fmtInt(dshMain.overview.events)} | ${fmtInt(agyMain.overview.events)} | ${fmtInt(dshAll.overview.events)} | ${fmtInt(agyAll.overview.events)} |`);
  L.push(`| 总回合数 | ${fmtInt(dshMain.overview.turns)} | ${fmtInt(agyMain.overview.turns)} | ${fmtInt(dshAll.overview.turns)} | ${fmtInt(agyAll.overview.turns)} |`);
  L.push(`| 工具调用总数 | ${fmtInt(dshMain.overview.toolCalls)} | ${fmtInt(agyMain.overview.toolCalls)} | ${fmtInt(dshAll.overview.toolCalls)} | ${fmtInt(agyAll.overview.toolCalls)} |`);
  L.push(`| 均值 Calls/Turn | ${dshMain.overview.callsPerTurn} | ${agyMain.overview.callsPerTurn} | ${dshAll.overview.callsPerTurn} | ${agyAll.overview.callsPerTurn} |`);
  L.push(`| 总 Token | ${fmtInt(dshMain.tokens.total)} | ${fmtInt(agyMain.tokens.total)} | ${fmtInt(dshAll.tokens.total)} | ${fmtInt(agyAll.tokens.total)} |`);
  L.push(`| 输入缓存命中率 | ${fmtPct(dshMain.tokens.cacheHitRateOfInputPct)} | ${fmtPct(agyMain.tokens.cacheHitRateOfInputPct)} | ${fmtPct(dshAll.tokens.cacheHitRateOfInputPct)} | ${fmtPct(agyAll.tokens.cacheHitRateOfInputPct)} |`);
  L.push(`| 协议级工具错误率 | ${fmtPct(dshMain.overview.protocolErrorRatePct)} | ${fmtPct(agyMain.overview.protocolErrorRatePct)} | ${fmtPct(dshAll.overview.protocolErrorRatePct)} | ${fmtPct(agyAll.overview.protocolErrorRatePct)} |`);
  L.push(`| 写/读失败率倍差 | ${dshMain.tools.readVsWrite.writeToReadRatio ?? 'N/A'}x | ${agyMain.tools.readVsWrite.writeToReadRatio ?? 'N/A'}x | ${dshAll.tools.readVsWrite.writeToReadRatio ?? 'N/A'}x | ${agyAll.tools.readVsWrite.writeToReadRatio ?? 'N/A'}x |`);
  L.push(`| Shell 非零退出码率 | ${fmtPct(dshMain.tools.shell.nonZeroExitRatePct)} | ${fmtPct(agyMain.tools.shell.nonZeroExitRatePct)} | ${fmtPct(dshAll.tools.shell.nonZeroExitRatePct)} | ${fmtPct(agyAll.tools.shell.nonZeroExitRatePct)} |`);
  L.push(`| Skill 主动拉取次数 | ${dshMain.skills.proactiveLoads} | ${agyMain.skills.proactiveLoads} | ${dshAll.skills.proactiveLoads} | ${agyAll.skills.proactiveLoads} |`);
  L.push(`| P50 事件数 / 时长(分) | ${dshMain.scale.events.p50} / ${dshMain.scale.durationMin.p50} | ${agyMain.scale.events.p50} / ${agyMain.scale.durationMin.p50} | ${dshAll.scale.events.p50} / ${dshAll.scale.durationMin.p50} | ${agyAll.scale.events.p50} / ${agyAll.scale.durationMin.p50} |`);
  L.push('');

  L.push('## 二、待检验假设对照读数（H1–H6，仅主会话主口径）');
  L.push('');
  L.push(`1. **H1（缓存结构与多模型切换）**：DSH 缓存读占总 Token **${fmtPct(h.h1_cache_and_models.dshCacheReadSharePct)}**（输入命中率 ${fmtPct(h.h1_cache_and_models.dshCacheHitOfInputPct)}）；Antigravity 缓存读占总 Token **${fmtPct(h.h1_cache_and_models.agyCacheReadSharePct)}**（输入命中率 ${fmtPct(h.h1_cache_and_models.agyCacheHitOfInputPct)}），会话内多模型切换率 **${fmtPct(h.h1_cache_and_models.agyMultiModelSwitchRatePct)}**，Thinking 步覆盖率 **${fmtPct(h.h1_cache_and_models.agyThinkingCoveragePct)}**。`);
  L.push(`2. **H2（写/读倍差与归因拆分）**：DSH 写错误率 ${fmtPct(h.h2_write_vs_read_and_attribution.dshWriteErrRatePct)} vs 读 ${fmtPct(h.h2_write_vs_read_and_attribution.dshReadErrRatePct)}（**${h.h2_write_vs_read_and_attribution.dshWriteToReadRatio ?? 'N/A'}x**），护栏占比 ${fmtPct(h.h2_write_vs_read_and_attribution.dshGuardrailPct)} / 协议摩擦占比 ${fmtPct(h.h2_write_vs_read_and_attribution.dshFrictionPct)}；Antigravity 写错误率 ${fmtPct(h.h2_write_vs_read_and_attribution.agyWriteErrRatePct)} vs 读 ${fmtPct(h.h2_write_vs_read_and_attribution.agyReadErrRatePct)}（**${h.h2_write_vs_read_and_attribution.agyWriteToReadRatio ?? 'N/A'}x**），护栏占比 ${fmtPct(h.h2_write_vs_read_and_attribution.agyGuardrailPct)} / 协议摩擦占比 ${fmtPct(h.h2_write_vs_read_and_attribution.agyFrictionPct)}。`);
  L.push(`3. **H3（Shell 非零退出码盲区）**：DSH \`pwsh/bash\` 共 ${fmtInt(h.h3_shell_nonzero_blindspot.dshShellCalls)} 次调用中，协议级 \`isError\` 为 ${h.h3_shell_nonzero_blindspot.dshShellProtocolErrors} 次，正文非零退出码 **${h.h3_shell_nonzero_blindspot.dshShellNonZeroCount}** 次（${fmtPct(h.h3_shell_nonzero_blindspot.dshShellNonZeroRatePct)}）；Antigravity \`run_command\` 共 ${fmtInt(h.h3_shell_nonzero_blindspot.agyShellCalls)} 次调用中，协议错误 ${h.h3_shell_nonzero_blindspot.agyShellProtocolErrors} 次，正文非零退出码 **${h.h3_shell_nonzero_blindspot.agyShellNonZeroCount}** 次（${fmtPct(h.h3_shell_nonzero_blindspot.agyShellNonZeroRatePct)}）。`);
  L.push(`4. **H4（Skill 两极分化：具象任务 vs 反本能纪律）**：DSH 具象/任务型主动率 **${fmtPct(h.h4_skill_pull_vs_explicit.skillPolarization.dsh.domain_task.proactiveRatePct)}** vs 纪律型 **${fmtPct(h.h4_skill_pull_vs_explicit.skillPolarization.dsh.discipline.proactiveRatePct)}**；Antigravity 具象/内置型主动率 **${fmtPct(h.h4_skill_pull_vs_explicit.skillPolarization.agy.domain_task.proactiveRatePct)}** vs 纪律型 **${fmtPct(h.h4_skill_pull_vs_explicit.skillPolarization.agy.discipline.proactiveRatePct)}**。`);
  L.push(`5. **H5（长尾与 fork/subagent 剥离）**：DSH 全量 vs 仅主会话 P50 事件数为 ${h.h5_scale_main_vs_all.dshAllP50Events} vs ${h.h5_scale_main_vs_all.dshMainP50Events}（\`seeded\` fork 占全量 DSH Token **${fmtPct(h.h5_scale_main_vs_all.dshSeededTokenSharePct)}**）；Antigravity 全量 vs 仅主会话 P50 事件数为 ${h.h5_scale_main_vs_all.agyAllP50Events} vs ${h.h5_scale_main_vs_all.agyMainP50Events}（主会话 ${h.h5_scale_main_vs_all.agyMainCallsPerTurn} calls/turn）。`);
  const stAgy = h.h6_stability_and_interruptions.agy;
  const stDsh = h.h6_stability_and_interruptions.dsh;
  L.push(`6. **H6（运行稳定性与网络重试）**：Antigravity 主会话记录 **${stAgy.systemErrorsTotal}** 次系统/流式异常（${stAgy.sessionsWithSystemError} 会话）与 **${stAgy.serverRestartCount}** 次服务端重启通知（${stAgy.sessionsWithServerRestart} 会话）；DSH 主会话记录 **${stDsh.systemErrorsTotal}** 次 \`llm/retry\`（${stDsh.sessionsWithSystemError} 会话）。`);
  L.push('');

  L.push(renderCacheAttributionSection(agyMain.cacheAttribution));
  L.push(renderSkillPolarizationSection(dshMain, agyMain));

  L.push('## 五、各平台详细读数（仅主会话主口径）');
  L.push('');
  L.push(renderPlatformSection('DSH（仅主会话）', dshMain));
  L.push(renderPlatformSection('Antigravity（仅主会话）', agyMain));

  L.push('## 六、统计边界与声明');
  L.push('');
  for (const b of report.boundaries) {
    L.push(`- ${b}`);
  }
  L.push('');

  return `${L.join('\n')}\n`;
}
