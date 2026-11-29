import { classifySkillKind, classifyTool } from './classify.mjs';
import { ERROR_CATEGORIES, PLATFORMS, TOOL_CATEGORIES } from './schema.mjs';
import { buildDynamicDenylist, createSkillSanitizer, ModelMapper } from './sanitize.mjs';

const CACHE_BUCKET_ORDER = [
  'after_model_switch',
  'same_model_gap_gt_5m',
  'same_model_gap_1_5m',
  'same_model_fast_lt_1m',
  'first_step',
  'after_checkpoint',
];

const SWITCH_REASONS = [
  'plan_to_exec_handoff',
  'exec_to_plan_review',
  'new_user_turn_auto_plan',
  'user_model_selection',
  'mid_turn_other',
];

const PLAN_EXEC_AUTO_REASONS = new Set([
  'plan_to_exec_handoff',
  'exec_to_plan_review',
  'new_user_turn_auto_plan',
]);

const EXCLUSIVE_PROFILE_KEYS = [
  'orchestratorPlanExec',
  'orchestratorRouted',
  'manualSwitchOnly',
  'singleModelOnly',
];

function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

function summarizeDist(values) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!clean.length) return { count: 0, min: 0, p50: 0, p90: 0, max: 0 };
  return {
    count: clean.length,
    min: Number(clean[0].toFixed(2)),
    p50: Number(percentile(clean, 0.5).toFixed(2)),
    p90: Number(percentile(clean, 0.9).toFixed(2)),
    max: Number(clean[clean.length - 1].toFixed(2)),
  };
}

function ratioPct(num, den) {
  if (!den) return 0;
  return Number(((num / den) * 100).toFixed(2));
}

function aggregateSlice(sessions, platform, { modelMapper, sanitizeSkill, mode, projectMap, sessionMap }) {
  const totalSessions = sessions.length;
  const roleCounts = { main: 0, subagent: 0, seeded: 0 };
  const versionCounts = {};

  let totalEvents = 0;
  let totalTurns = 0;
  let totalAssistantSteps = 0;
  let totalCompactions = 0;
  let totalCalls = 0;
  let totalProtocolErrors = 0;
  let totalSelfRefExcluded = 0;
  let shellCalls = 0;
  let shellNonZeroCount = 0;
  let shellBgCount = 0;
  let hookInvokedCount = 0;

  let uncachedInput = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  let checkpointInput = 0;
  let checkpointCacheRead = 0;
  let checkpointOutput = 0;
  let projcacheHits = 0;

  let thinkingSteps = 0;
  let thinkingChars = 0;

  const modelStepCounts = {};
  const modelPrimarySessionCounts = {};
  let sessionsWithModelSwitch = 0;
  let sessionsWithModelInfo = 0;

  const callsByTool = {};
  const errorsByTool = {};
  const callsByCategory = Object.fromEntries(TOOL_CATEGORIES.map((c) => [c, 0]));
  const errorsByCategory = Object.fromEntries(TOOL_CATEGORIES.map((c) => [c, 0]));
  const failuresByCategory = Object.fromEntries(ERROR_CATEGORIES.map((c) => [c, 0]));
  const failureSubtypes = {};
  const systemErrorCounts = {};

  let explicitTriggers = 0;
  let explicitLoads = 0;
  let proactiveLoads = 0;
  let nonInstalledSkillReadsExcluded = 0;
  let sessionsWithAnySkill = 0;
  let sessionsWithExplicitSkill = 0;
  let sessionsWithProactiveSkill = 0;
  const skillStats = {};
  const byKind = {
    domain_task: { explicitTriggers: 0, explicitLoads: 0, explicitEffective: 0, proactiveLoads: 0 },
    discipline: { explicitTriggers: 0, explicitLoads: 0, explicitEffective: 0, proactiveLoads: 0 },
  };
  const byScope = {};

  let serverRestartCount = 0;
  let sessionsWithServerRestart = 0;
  let sessionsWithSystemError = 0;

  const cacheBucketsAcc = Object.fromEntries(
    CACHE_BUCKET_ORDER.map((k) => [k, { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 }]),
  );
  const switchBreakdownAcc = Object.fromEntries(
    SWITCH_REASONS.map((k) => [k, { steps: 0, uncachedInput: 0, cacheRead: 0 }]),
  );
  let fastDropsTotal = 0;
  let fastDropsZeroCache = 0;
  const fastDropsPredecessor = {};
  const sessionProfilesAcc = Object.fromEntries(
    EXCLUSIVE_PROFILE_KEYS.map((k) => [k, { sessions: 0, uncachedInput: 0, cacheRead: 0 }]),
  );

  const sizeBuckets = { lt50: 0, b50_199: 0, b200_499: 0, ge500: 0 };
  const durationsMin = [];
  const eventsArr = [];
  const turnsArr = [];
  const sessionRows = [];

  for (const s of sessions) {
    roleCounts[s.sessionRole] = (roleCounts[s.sessionRole] ?? 0) + 1;
    if (s.logVersion) versionCounts[s.logVersion] = (versionCounts[s.logVersion] ?? 0) + 1;

    totalEvents += s.eventCount;
    totalTurns += s.turnCount;
    totalAssistantSteps += s.assistantStepCount;
    totalCompactions += s.compactionCount;
    totalCalls += s.tools.callsTotal;
    totalProtocolErrors += s.tools.protocolErrorsTotal;
    totalSelfRefExcluded += s.tools.selfRefExcluded;
    shellCalls += s.tools.shellCalls;
    shellNonZeroCount += s.tools.shellNonZeroCount;
    shellBgCount += s.tools.shellBgCount;
    hookInvokedCount += s.tools.hookInvokedCount;

    uncachedInput += s.tokens.uncachedInput;
    cacheRead += s.tokens.cacheRead;
    cacheWrite += s.tokens.cacheWrite;
    output += s.tokens.output;
    checkpointInput += s.tokens.checkpointInput;
    checkpointCacheRead += s.tokens.checkpointCacheRead;
    checkpointOutput += s.tokens.checkpointOutput;
    if (s.tokens.projcacheHit) projcacheHits += 1;

    thinkingSteps += s.thinking.stepsWithThinking;
    thinkingChars += s.thinking.totalChars;

    if (s.models.distinctCount > 0) {
      sessionsWithModelInfo += 1;
      if (s.models.switchCount > 0) sessionsWithModelSwitch += 1;
    }
    const pubPrimary = modelMapper.toPublicLabel(s.models.primaryRawModel);
    modelPrimarySessionCounts[pubPrimary] = (modelPrimarySessionCounts[pubPrimary] ?? 0) + 1;
    for (const [rawM, cnt] of Object.entries(s.models.stepsByRawModel)) {
      const pubM = modelMapper.toPublicLabel(rawM);
      modelStepCounts[pubM] = (modelStepCounts[pubM] ?? 0) + cnt;
    }

    for (const [t, cnt] of Object.entries(s.tools.callsByTool)) {
      callsByTool[t] = (callsByTool[t] ?? 0) + cnt;
      const cat = classifyTool(t);
      callsByCategory[cat] = (callsByCategory[cat] ?? 0) + cnt;
    }
    for (const [t, cnt] of Object.entries(s.tools.protocolErrorsByTool)) {
      errorsByTool[t] = (errorsByTool[t] ?? 0) + cnt;
      const cat = classifyTool(t);
      errorsByCategory[cat] = (errorsByCategory[cat] ?? 0) + cnt;
    }
    for (const [k, cnt] of Object.entries(s.tools.failuresByCategory)) {
      failuresByCategory[k] = (failuresByCategory[k] ?? 0) + cnt;
    }
    for (const [k, cnt] of Object.entries(s.tools.failureSubtypes)) {
      failureSubtypes[k] = (failureSubtypes[k] ?? 0) + cnt;
    }
    for (const [k, cnt] of Object.entries(s.tools.systemErrorCounts)) {
      systemErrorCounts[k] = (systemErrorCounts[k] ?? 0) + cnt;
    }
    const sRestarts = s.tools.serverRestartCount ?? 0;
    serverRestartCount += sRestarts;
    if (sRestarts > 0) sessionsWithServerRestart += 1;
    const sSysErrs = Object.values(s.tools.systemErrorCounts).reduce((a, b) => a + b, 0);
    if (sSysErrs > 0) sessionsWithSystemError += 1;

    if (platform === PLATFORMS.ANTIGRAVITY && s.cacheAttribution) {
      for (const bkName of CACHE_BUCKET_ORDER) {
        const srcB = s.cacheAttribution.buckets?.[bkName];
        if (!srcB) continue;
        cacheBucketsAcc[bkName].steps += srcB.steps;
        cacheBucketsAcc[bkName].uncachedInput += srcB.uncachedInput;
        cacheBucketsAcc[bkName].cacheRead += srcB.cacheRead;
        cacheBucketsAcc[bkName].zeroCacheSteps += srcB.zeroCacheSteps;
      }
      for (const rName of SWITCH_REASONS) {
        const srcR = s.cacheAttribution.modelSwitchBreakdown?.[rName];
        if (!srcR) continue;
        switchBreakdownAcc[rName].steps += srcR.steps;
        switchBreakdownAcc[rName].uncachedInput += srcR.uncachedInput;
        switchBreakdownAcc[rName].cacheRead += srcR.cacheRead;
      }
      fastDropsTotal += s.cacheAttribution.fastStepDropsLt50?.total ?? 0;
      fastDropsZeroCache += s.cacheAttribution.fastStepDropsLt50?.zeroCache ?? 0;
      for (const [pred, cnt] of Object.entries(s.cacheAttribution.fastStepDropsLt50?.byPredecessor ?? {})) {
        fastDropsPredecessor[pred] = (fastDropsPredecessor[pred] ?? 0) + cnt;
      }
      let planExecSteps = 0;
      for (const rName of PLAN_EXEC_AUTO_REASONS) {
        planExecSteps += s.cacheAttribution.modelSwitchBreakdown?.[rName]?.steps ?? 0;
      }
      const hasPlanExec = s.cacheAttribution.usesOrchestratorPlanExec === true || planExecSteps > 0;
      const hasOrchModel =
        s.cacheAttribution.usesOrchestratorModel === true ||
        Object.keys(s.models.stepsByRawModel).some((m) => m.toLowerCase().includes('orchestrator'));

      let profileKey;
      if (hasPlanExec) profileKey = 'orchestratorPlanExec';
      else if (hasOrchModel) profileKey = 'orchestratorRouted';
      else if (s.models.switchCount > 0) profileKey = 'manualSwitchOnly';
      else profileKey = 'singleModelOnly';

      sessionProfilesAcc[profileKey].sessions += 1;
      sessionProfilesAcc[profileKey].uncachedInput += s.tokens.uncachedInput + s.tokens.checkpointInput;
      sessionProfilesAcc[profileKey].cacheRead += s.tokens.cacheRead + s.tokens.checkpointCacheRead;
    }

    explicitTriggers += s.skills.explicitTriggers;
    explicitLoads += s.skills.explicitLoads;
    proactiveLoads += s.skills.proactiveLoads;
    nonInstalledSkillReadsExcluded += s.skills.nonInstalledSkillReadsExcluded ?? 0;
    const hasExplicit = s.skills.explicitTriggers > 0 || s.skills.explicitLoads > 0;
    const hasProactive = s.skills.proactiveLoads > 0;
    if (hasExplicit) sessionsWithExplicitSkill += 1;
    if (hasProactive) sessionsWithProactiveSkill += 1;
    if (hasExplicit || hasProactive) sessionsWithAnySkill += 1;

    for (const [rawSk, st] of Object.entries(s.skills.bySkill)) {
      const sk = sanitizeSkill(rawSk);
      const kind = st.kind ?? classifySkillKind(rawSk, st.scope);
      const scope = st.scope ?? (platform === PLATFORMS.DSH ? 'dsh_skill' : 'unknown');
      if (!skillStats[sk]) {
        skillStats[sk] = { explicitTriggers: 0, explicitLoads: 0, proactiveLoads: 0, sessions: 0, scope, kind };
      } else if (skillStats[sk].scope === 'unknown' && scope !== 'unknown') {
        skillStats[sk].scope = scope;
      }
      skillStats[sk].explicitTriggers += st.explicitTriggers;
      skillStats[sk].explicitLoads += st.explicitLoads;
      skillStats[sk].proactiveLoads += st.proactiveLoads;
      skillStats[sk].sessions += 1;

      const bk = byKind[kind] ?? byKind.domain_task;
      bk.explicitTriggers += st.explicitTriggers;
      bk.explicitLoads += st.explicitLoads;
      bk.explicitEffective += Math.max(st.explicitTriggers, st.explicitLoads);
      bk.proactiveLoads += st.proactiveLoads;

      if (!byScope[scope]) {
        byScope[scope] = { explicitTriggers: 0, explicitLoads: 0, proactiveLoads: 0 };
      }
      byScope[scope].explicitTriggers += st.explicitTriggers;
      byScope[scope].explicitLoads += st.explicitLoads;
      byScope[scope].proactiveLoads += st.proactiveLoads;
    }

    eventsArr.push(s.eventCount);
    turnsArr.push(s.turnCount);
    if (typeof s.durationMs === 'number' && s.durationMs >= 0) {
      durationsMin.push(s.durationMs / 60000);
    }

    if (s.eventCount < 50) sizeBuckets.lt50 += 1;
    else if (s.eventCount < 200) sizeBuckets.b50_199 += 1;
    else if (s.eventCount < 500) sizeBuckets.b200_499 += 1;
    else sizeBuckets.ge500 += 1;

    sessionRows.push({
      sessionKey: mode === 'public' ? sessionMap.get(s.rawId) : s.rawId,
      projectKey: mode === 'public' ? projectMap.get(s.rawProject) : s.rawProject,
      role: s.sessionRole,
      events: s.eventCount,
      turns: s.turnCount,
      calls: s.tools.callsTotal,
      protocolErrors: s.tools.protocolErrorsTotal,
      shellNonZero: s.tools.shellNonZeroCount,
      durationMin: typeof s.durationMs === 'number' ? Number((s.durationMs / 60000).toFixed(1)) : null,
      primaryModel: pubPrimary,
    });
  }

  const allUncachedInput = uncachedInput + checkpointInput;
  const allCacheRead = cacheRead + checkpointCacheRead;
  const allOutput = output + checkpointOutput;
  const totalInput = allUncachedInput + allCacheRead + cacheWrite;
  const totalTokens = totalInput + allOutput;

  const readCalls = callsByCategory.read;
  const readErrors = errorsByCategory.read;
  const writeCalls = callsByCategory.write;
  const writeErrors = errorsByCategory.write;
  const readRate = readCalls ? readErrors / readCalls : 0;
  const writeRate = writeCalls ? writeErrors / writeCalls : 0;

  // Exclude guardrail & user_cancel for "friction + real mistake" rate
  const guardrailErrors = failuresByCategory.guardrail_block;
  const userCancelErrors = failuresByCategory.user_cancel;
  const actionableErrors = totalProtocolErrors - guardrailErrors - userCancelErrors;

  const systemErrorsList = Object.entries(systemErrorCounts)
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
  const systemErrorsTotal = systemErrorsList.reduce((acc, x) => acc + x.count, 0);

  let cacheAttribution = null;
  if (platform === PLATFORMS.ANTIGRAVITY) {
    const plannerStepsTotal = CACHE_BUCKET_ORDER.reduce((acc, k) => acc + cacheBucketsAcc[k].steps, 0);
    const plannerUncachedTotal = CACHE_BUCKET_ORDER.reduce((acc, k) => acc + cacheBucketsAcc[k].uncachedInput, 0);
    const buckets = CACHE_BUCKET_ORDER.map((k) => {
      const b = cacheBucketsAcc[k];
      return {
        bucket: k,
        steps: b.steps,
        stepPct: ratioPct(b.steps, plannerStepsTotal),
        uncachedInput: b.uncachedInput,
        uncachedSharePct: ratioPct(b.uncachedInput, plannerUncachedTotal),
        cacheRead: b.cacheRead,
        cacheHitPct: ratioPct(b.cacheRead, b.uncachedInput + b.cacheRead),
        zeroCacheSteps: b.zeroCacheSteps,
      };
    });

    const swByReason = SWITCH_REASONS
      .map((reason) => {
        const r = switchBreakdownAcc[reason];
        return {
          reason,
          steps: r.steps,
          uncachedInput: r.uncachedInput,
          uncachedShareOfAllPct: ratioPct(r.uncachedInput, plannerUncachedTotal),
          cacheRead: r.cacheRead,
          cacheHitPct: ratioPct(r.cacheRead, r.uncachedInput + r.cacheRead),
        };
      })
      .filter((r) => r.steps > 0)
      .sort((a, b) => b.uncachedInput - a.uncachedInput);

    const sumSwitchGroup = (pred) => {
      let steps = 0;
      let u = 0;
      let c = 0;
      for (const r of SWITCH_REASONS) {
        if (!pred(r)) continue;
        steps += switchBreakdownAcc[r].steps;
        u += switchBreakdownAcc[r].uncachedInput;
        c += switchBreakdownAcc[r].cacheRead;
      }
      return {
        steps,
        uncachedInput: u,
        uncachedShareOfAllPct: ratioPct(u, plannerUncachedTotal),
        cacheRead: c,
        cacheHitPct: ratioPct(c, u + c),
      };
    };

    const profileUncachedSum = EXCLUSIVE_PROFILE_KEYS.reduce(
      (acc, k) => acc + sessionProfilesAcc[k].uncachedInput,
      0,
    );
    const toProfileRow = (p) => ({
      sessions: p.sessions,
      uncachedInput: p.uncachedInput,
      cacheRead: p.cacheRead,
      cacheHitPct: ratioPct(p.cacheRead, p.uncachedInput + p.cacheRead),
      uncachedSharePct: ratioPct(p.uncachedInput, profileUncachedSum),
    });
    const sessionProfiles = Object.fromEntries(
      EXCLUSIVE_PROFILE_KEYS.map((k) => [k, toProfileRow(sessionProfilesAcc[k])]),
    );
    const orchPe = sessionProfilesAcc.orchestratorPlanExec;
    const orchRt = sessionProfilesAcc.orchestratorRouted;
    sessionProfiles.orchestratorAll = toProfileRow({
      sessions: orchPe.sessions + orchRt.sessions,
      uncachedInput: orchPe.uncachedInput + orchRt.uncachedInput,
      cacheRead: orchPe.cacheRead + orchRt.cacheRead,
    });

    cacheAttribution = {
      plannerStepsTotal,
      plannerUncachedTotal,
      buckets,
      modelSwitchBreakdown: {
        byReason: swByReason,
        planExecAuto: sumSwitchGroup((r) => PLAN_EXEC_AUTO_REASONS.has(r)),
        manualSelection: sumSwitchGroup((r) => r === 'user_model_selection'),
      },
      fastStepDropsLt50: {
        total: fastDropsTotal,
        zeroCache: fastDropsZeroCache,
        byPredecessor: Object.entries(fastDropsPredecessor)
          .map(([type, count]) => ({ type, count }))
          .sort((a, b) => b.count - a.count),
      },
      sessionProfiles,
    };
  }

  const formattedByKind = Object.fromEntries(
    Object.entries(byKind).map(([k, v]) => [
      k,
      {
        explicitTriggers: v.explicitTriggers,
        explicitLoads: v.explicitLoads,
        explicitEffective: v.explicitEffective,
        proactiveLoads: v.proactiveLoads,
        proactiveRatePct: ratioPct(v.proactiveLoads, v.explicitEffective + v.proactiveLoads),
      },
    ]),
  );

  return {
    platform,
    overview: {
      sessions: totalSessions,
      roles: roleCounts,
      logVersions: versionCounts,
      events: totalEvents,
      turns: totalTurns,
      assistantSteps: totalAssistantSteps,
      compactions: totalCompactions,
      toolCalls: totalCalls,
      callsPerTurn: totalTurns ? Number((totalCalls / totalTurns).toFixed(2)) : 0,
      protocolErrors: totalProtocolErrors,
      protocolErrorRatePct: ratioPct(totalProtocolErrors, totalCalls),
      actionableErrors,
      actionableErrorRatePct: ratioPct(actionableErrors, totalCalls),
      selfRefExcluded: totalSelfRefExcluded,
      hookInvokedCount,
    },
    tokens: {
      uncachedInput: allUncachedInput,
      cacheRead: allCacheRead,
      cacheWrite,
      output: allOutput,
      total: totalTokens,
      pctOfTotal: {
        uncachedInput: ratioPct(allUncachedInput, totalTokens),
        cacheRead: ratioPct(allCacheRead, totalTokens),
        cacheWrite: ratioPct(cacheWrite, totalTokens),
        output: ratioPct(allOutput, totalTokens),
      },
      cacheHitRateOfInputPct: ratioPct(allCacheRead, allUncachedInput + allCacheRead),
      checkpointTokens: {
        input: checkpointInput,
        cacheRead: checkpointCacheRead,
        output: checkpointOutput,
        total: checkpointInput + checkpointCacheRead + checkpointOutput,
      },
      projcacheHitSessions: platform === PLATFORMS.DSH ? projcacheHits : null,
    },
    cacheAttribution,
    thinking: platform === PLATFORMS.ANTIGRAVITY
      ? {
          platformSpecific: true,
          stepsWithThinking: thinkingSteps,
          totalAssistantSteps,
          coveragePct: ratioPct(thinkingSteps, totalAssistantSteps),
          totalChars: thinkingChars,
          avgCharsWhenPresent: thinkingSteps ? Math.round(thinkingChars / thinkingSteps) : 0,
        }
      : null,
    models: {
      stepsByModel: Object.entries(modelStepCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([model, steps]) => ({ model, steps, pct: ratioPct(steps, Object.values(modelStepCounts).reduce((x, y) => x + y, 0)) })),
      sessionsByPrimaryModel: Object.entries(modelPrimarySessionCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([model, count]) => ({ model, sessions: count })),
      sessionsWithModelSwitch,
      sessionsWithModelInfo,
      multiModelSwitchRatePct: ratioPct(sessionsWithModelSwitch, sessionsWithModelInfo),
    },
    tools: {
      byCategory: Object.entries(callsByCategory)
        .filter(([, cnt]) => cnt > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([category, calls]) => ({
          category,
          calls,
          sharePct: ratioPct(calls, totalCalls),
          errors: errorsByCategory[category] ?? 0,
          errorRatePct: ratioPct(errorsByCategory[category] ?? 0, calls),
        })),
      topTools: Object.entries(callsByTool)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 15)
        .map(([tool, calls]) => ({
          tool,
          category: classifyTool(tool),
          calls,
          errors: errorsByTool[tool] ?? 0,
          errorRatePct: ratioPct(errorsByTool[tool] ?? 0, calls),
        })),
      readVsWrite: {
        readCalls,
        readErrors,
        readErrorRatePct: ratioPct(readErrors, readCalls),
        writeCalls,
        writeErrors,
        writeErrorRatePct: ratioPct(writeErrors, writeCalls),
        writeToReadRatio: readRate > 0 ? Number((writeRate / readRate).toFixed(2)) : null,
      },
      failureAttribution: Object.entries(failuresByCategory)
        .map(([category, count]) => ({ category, count, pct: ratioPct(count, totalProtocolErrors) }))
        .sort((a, b) => b.count - a.count),
      failureSubtypes: Object.entries(failureSubtypes)
        .map(([subtype, count]) => ({ subtype, count }))
        .sort((a, b) => b.count - a.count),
      shell: {
        calls: shellCalls,
        protocolErrors: errorsByCategory.shell ?? 0,
        nonZeroExitCount: shellNonZeroCount,
        nonZeroExitRatePct: ratioPct(shellNonZeroCount, shellCalls),
        backgroundedCount: shellBgCount,
      },
      systemErrors: systemErrorsList,
    },
    stability: {
      serverRestartCount,
      sessionsWithServerRestart,
      systemErrorsTotal,
      sessionsWithSystemError,
      systemErrorsByType: systemErrorsList,
    },
    skills: {
      explicitTriggers,
      explicitLoads,
      proactiveLoads,
      totalLoads: explicitLoads + proactiveLoads,
      nonInstalledSkillReadsExcluded,
      sessionsWithAnySkill,
      sessionsWithExplicitSkill,
      sessionsWithProactiveSkill,
      anySkillSessionPct: ratioPct(sessionsWithAnySkill, totalSessions),
      proactiveSkillSessionPct: ratioPct(sessionsWithProactiveSkill, totalSessions),
      byKind: formattedByKind,
      byScope,
      topSkills: Object.entries(skillStats)
        .map(([skill, st]) => ({ skill, ...st }))
        .sort((a, b) => (b.explicitTriggers + b.explicitLoads + b.proactiveLoads) - (a.explicitTriggers + a.explicitLoads + a.proactiveLoads))
        .slice(0, 15),
    },
    scale: {
      events: summarizeDist(eventsArr),
      turns: summarizeDist(turnsArr),
      durationMin: summarizeDist(durationsMin),
      sizeBuckets,
      topSessionsByEvents: [...sessionRows].sort((a, b) => b.events - a.events).slice(0, 10),
    },
  };
}

/**
 * Aggregate normalized Antigravity and DSH sessions into a complete dual-platform report.
 */
export function buildReport({ antigravitySessions, dshSessions, mode = 'public', extraRedactTerms = [] }) {
  const allSessions = [...antigravitySessions, ...dshSessions];

  // Collect global raw model step counts so tierA/tierB/tierC assignment is consistent across views
  const globalModelSteps = {};
  const projectCounts = {};
  for (const s of allSessions) {
    for (const [m, c] of Object.entries(s.models.stepsByRawModel)) {
      globalModelSteps[m] = (globalModelSteps[m] ?? 0) + c;
    }
    const p = s.rawProject || 'unknown';
    projectCounts[p] = (projectCounts[p] ?? 0) + 1;
  }

  const modelMapper = new ModelMapper(globalModelSteps);
  const sanitizeSkill = createSkillSanitizer(mode);

  const projectMap = new Map();
  Object.keys(projectCounts)
    .sort((a, b) => projectCounts[b] - projectCounts[a] || a.localeCompare(b))
    .forEach((p, idx) => {
      projectMap.set(p, `proj_${String(idx + 1).padStart(2, '0')}`);
    });

  const sessionMap = new Map();
  antigravitySessions.forEach((s, idx) => sessionMap.set(s.rawId, `agy_${String(idx + 1).padStart(2, '0')}`));
  dshSessions.forEach((s, idx) => sessionMap.set(s.rawId, `dsh_${String(idx + 1).padStart(2, '0')}`));

  const agyMain = antigravitySessions.filter((s) => s.sessionRole === 'main');
  const dshMain = dshSessions.filter((s) => s.sessionRole === 'main');

  const ctx = { modelMapper, sanitizeSkill, mode, projectMap, sessionMap };
  const agyAllAgg = aggregateSlice(antigravitySessions, PLATFORMS.ANTIGRAVITY, ctx);
  const agyMainAgg = aggregateSlice(agyMain, PLATFORMS.ANTIGRAVITY, ctx);
  const dshAllAgg = aggregateSlice(dshSessions, PLATFORMS.DSH, ctx);
  const dshMainAgg = aggregateSlice(dshMain, PLATFORMS.DSH, ctx);

  // Trigger model mapper on any remaining raw strings if slices were empty, then build denylist
  const dynamicDenylist = buildDynamicDenylist(allSessions, modelMapper, extraRedactTerms);

  const dshSeededTokens = Math.max(0, dshAllAgg.tokens.total - dshMainAgg.tokens.total);

  const report = {
    schemaVersion: '1.1.0',
    generatedAt: new Date().toISOString(),
    mode,
    platforms: {
      antigravity: { all: agyAllAgg, mainOnly: agyMainAgg },
      dsh: { all: dshAllAgg, mainOnly: dshMainAgg },
    },
    hypotheses: {
      h1_cache_and_models: {
        dshCacheReadSharePct: dshMainAgg.tokens.pctOfTotal.cacheRead,
        dshCacheHitOfInputPct: dshMainAgg.tokens.cacheHitRateOfInputPct,
        agyCacheReadSharePct: agyMainAgg.tokens.pctOfTotal.cacheRead,
        agyCacheHitOfInputPct: agyMainAgg.tokens.cacheHitRateOfInputPct,
        agyMultiModelSwitchRatePct: agyMainAgg.models.multiModelSwitchRatePct,
        agyThinkingCoveragePct: agyMainAgg.thinking?.coveragePct ?? 0,
        agyCacheDecomposition: agyMainAgg.cacheAttribution,
      },
      h2_write_vs_read_and_attribution: {
        dshWriteErrRatePct: dshMainAgg.tools.readVsWrite.writeErrorRatePct,
        dshReadErrRatePct: dshMainAgg.tools.readVsWrite.readErrorRatePct,
        dshWriteToReadRatio: dshMainAgg.tools.readVsWrite.writeToReadRatio,
        agyWriteErrRatePct: agyMainAgg.tools.readVsWrite.writeErrorRatePct,
        agyReadErrRatePct: agyMainAgg.tools.readVsWrite.readErrorRatePct,
        agyWriteToReadRatio: agyMainAgg.tools.readVsWrite.writeToReadRatio,
        dshGuardrailPct: dshMainAgg.tools.failureAttribution.find((x) => x.category === 'guardrail_block')?.pct ?? 0,
        dshFrictionPct: dshMainAgg.tools.failureAttribution.find((x) => x.category === 'protocol_friction')?.pct ?? 0,
        agyGuardrailPct: agyMainAgg.tools.failureAttribution.find((x) => x.category === 'guardrail_block')?.pct ?? 0,
        agyFrictionPct: agyMainAgg.tools.failureAttribution.find((x) => x.category === 'protocol_friction')?.pct ?? 0,
      },
      h3_shell_nonzero_blindspot: {
        dshShellCalls: dshMainAgg.tools.shell.calls,
        dshShellProtocolErrors: dshMainAgg.tools.shell.protocolErrors,
        dshShellNonZeroCount: dshMainAgg.tools.shell.nonZeroExitCount,
        dshShellNonZeroRatePct: dshMainAgg.tools.shell.nonZeroExitRatePct,
        agyShellCalls: agyMainAgg.tools.shell.calls,
        agyShellProtocolErrors: agyMainAgg.tools.shell.protocolErrors,
        agyShellNonZeroCount: agyMainAgg.tools.shell.nonZeroExitCount,
        agyShellNonZeroRatePct: agyMainAgg.tools.shell.nonZeroExitRatePct,
      },
      h4_skill_pull_vs_explicit: {
        dshExplicitTriggers: dshMainAgg.skills.explicitTriggers,
        dshExplicitLoads: dshMainAgg.skills.explicitLoads,
        dshProactiveLoads: dshMainAgg.skills.proactiveLoads,
        dshProactiveSessionPct: dshMainAgg.skills.proactiveSkillSessionPct,
        agyExplicitTriggers: agyMainAgg.skills.explicitTriggers,
        agyExplicitLoads: agyMainAgg.skills.explicitLoads,
        agyProactiveLoads: agyMainAgg.skills.proactiveLoads,
        agyProactiveSessionPct: agyMainAgg.skills.proactiveSkillSessionPct,
        skillPolarization: {
          dsh: dshMainAgg.skills.byKind,
          agy: agyMainAgg.skills.byKind,
        },
      },
      h5_scale_main_vs_all: {
        dshAllP50Events: dshAllAgg.scale.events.p50,
        dshMainP50Events: dshMainAgg.scale.events.p50,
        agyAllP50Events: agyAllAgg.scale.events.p50,
        agyMainP50Events: agyMainAgg.scale.events.p50,
        agyMainCallsPerTurn: agyMainAgg.overview.callsPerTurn,
        dshMainCallsPerTurn: dshMainAgg.overview.callsPerTurn,
        dshSeededTokenSharePct: ratioPct(dshSeededTokens, dshAllAgg.tokens.total),
      },
      h6_stability_and_interruptions: {
        dsh: dshMainAgg.stability,
        agy: agyMainAgg.stability,
      },
    },
    boundaries: [
      '样本为截止生成时刻的本机日志快照（仅主会话 mainOnly 作为主对照口径，同时保留全部会话 all 视角），非静态终值。',
      'DSH seeded（fork 派生）会话在 projcache 中存在继承父会话累计 Token 的现象，故主对比表及假设 H1–H6 均采用剔除 seeded / subagent 后的 mainOnly 口径。',
      '工具协议错误率兼容 DSH v3（content[].isError）与 v4（message.isError / data.isError）以及 Antigravity（GENERIC status=ERROR/CANCELED），属显式标记下界；Shell 非零退出码由输出正文提取，单独列示。',
      'Skill 统计仅计入真实 skill 工具调用及已安装 Skill 目录下的 SKILL.md 读取，自动剔除对项目/归档源码内 SKILL.md 的研究性读取。',
      'Antigravity 日志无独立 thinking_tokens 字段，仅统计 thinking 步覆盖率与字符量；CHECKPOINT 计费已单独列出；stream_eof 与 server_restart 受本机代理与网络路由稳定性直接影响。',
      '本报告仅陈述可复算统计事实，不主张跨平台因果归因；双平台任务复杂度与时间窗口存在差异。',
    ],
  };

  return { report, dynamicDenylist };
}
