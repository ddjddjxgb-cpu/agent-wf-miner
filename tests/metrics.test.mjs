import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { buildReport } from '../src/aggregate.mjs';
import { renderHtml } from '../src/render/html.mjs';
import { renderJson } from '../src/render/json.mjs';
import { renderMarkdown } from '../src/render/markdown.mjs';
import { createEmptySession, PLATFORMS } from '../src/schema.mjs';

test('Metrics invariants: schema 1.1.0, cache buckets 100%, skill polarization, stability & offline renderers', () => {
  const agyMain = createEmptySession({
    platform: PLATFORMS.ANTIGRAVITY,
    rawId: '11111111-1111-1111-1111-111111111111',
    rawProject: 'proj-alpha',
    sessionRole: 'main',
  });
  agyMain.eventCount = 100;
  agyMain.turnCount = 5;
  agyMain.assistantStepCount = 10;
  agyMain.durationMs = 600000;
  agyMain.tokens = { uncachedInput: 1000, cacheRead: 8000, cacheWrite: 0, output: 1000, checkpointInput: 0, checkpointCacheRead: 0, checkpointOutput: 0, projcacheHit: null };
  agyMain.thinking = { stepsWithThinking: 8, totalChars: 4000 };
  agyMain.models = { stepsByRawModel: { 'gemini-4-sampleA-high': 7, 'gemini-4-sampleB-xhigh': 3 }, sequence: ['gemini-4-sampleA-high', 'gemini-4-sampleB-xhigh'], distinctCount: 2, switchCount: 1, primaryRawModel: 'gemini-4-sampleA-high' };
  agyMain.cacheAttribution.buckets.first_step = { steps: 1, uncachedInput: 200, cacheRead: 0, zeroCacheSteps: 1 };
  agyMain.cacheAttribution.buckets.after_model_switch = { steps: 2, uncachedInput: 500, cacheRead: 500, zeroCacheSteps: 1 };
  agyMain.cacheAttribution.buckets.same_model_fast_lt_1m = { steps: 7, uncachedInput: 300, cacheRead: 7500, zeroCacheSteps: 0 };
  agyMain.cacheAttribution.modelSwitchBreakdown.plan_to_exec_handoff = { steps: 2, uncachedInput: 500, cacheRead: 500 };
  agyMain.tools = {
    callsTotal: 20,
    callsByTool: { read_file: 10, edit_file: 10 },
    callsByCategory: { read: 10, write: 10 },
    protocolErrorsTotal: 5,
    protocolErrorsByTool: { read_file: 1, edit_file: 4 },
    protocolErrorsByCategory: { read: 1, write: 4 },
    failuresByCategory: { guardrail_block: 1, protocol_friction: 4 },
    failureSubtypes: { PLAN_MODE_HOOK: 1, EDIT_TARGET_NOT_FOUND: 4 },
    selfRefExcluded: 0,
    shellCalls: 0,
    shellNonZeroCount: 0,
    shellBgCount: 0,
    hookInvokedCount: 0,
    serverRestartCount: 1,
    systemErrorCounts: { stream_eof: 2 },
  };
  agyMain.skills = {
    explicitTriggers: 1,
    explicitLoads: 1,
    proactiveLoads: 1,
    nonInstalledSkillReadsExcluded: 2,
    bySkill: {
      'prove-it': { explicitTriggers: 1, explicitLoads: 1, proactiveLoads: 0, scope: 'user_config', kind: 'discipline' },
      'antigravity-guide': { explicitTriggers: 0, explicitLoads: 0, proactiveLoads: 1, scope: 'builtin', kind: 'domain_task' },
    },
  };

  const agySub = createEmptySession({
    platform: PLATFORMS.ANTIGRAVITY,
    rawId: '22222222-2222-2222-2222-222222222222',
    rawProject: 'proj-alpha',
    sessionRole: 'subagent',
    subagentType: 'browser',
  });
  agySub.eventCount = 20;
  agySub.turnCount = 1;
  agySub.assistantStepCount = 2;
  agySub.durationMs = 60000;
  agySub.tokens = { uncachedInput: 500, cacheRead: 500, cacheWrite: 0, output: 0, checkpointInput: 0, checkpointCacheRead: 0, checkpointOutput: 0, projcacheHit: null };
  agySub.models = { stepsByRawModel: { 'gemini-3.8-flash-high': 2 }, sequence: ['gemini-3.8-flash-high'], distinctCount: 1, switchCount: 0, primaryRawModel: 'gemini-3.8-flash-high' };

  const dshMain = createEmptySession({
    platform: PLATFORMS.DSH,
    rawId: '33333333-3333-3333-3333-333333333333',
    rawProject: 'proj-beta',
    sessionRole: 'main',
  });
  dshMain.eventCount = 60;
  dshMain.turnCount = 3;
  dshMain.assistantStepCount = 6;
  dshMain.durationMs = 300000;
  dshMain.tokens = { uncachedInput: 200, cacheRead: 9600, cacheWrite: 0, output: 200, checkpointInput: 0, checkpointCacheRead: 0, checkpointOutput: 0, projcacheHit: true };
  dshMain.models = { stepsByRawModel: { 'deepseek-flash': 6 }, sequence: ['deepseek-flash'], distinctCount: 1, switchCount: 0, primaryRawModel: 'deepseek-flash' };
  dshMain.tools.callsTotal = 10;
  dshMain.tools.callsByTool = { pwsh: 5, read: 5 };
  dshMain.tools.callsByCategory = { shell: 5, read: 5 };
  dshMain.tools.shellCalls = 5;
  dshMain.tools.shellNonZeroCount = 2;
  dshMain.tools.systemErrorCounts = { llm_retry: 1 };
  dshMain.skills = {
    explicitTriggers: 0,
    explicitLoads: 1,
    proactiveLoads: 1,
    nonInstalledSkillReadsExcluded: 0,
    bySkill: {
      'agent-workflow-discipline': { explicitTriggers: 0, explicitLoads: 1, proactiveLoads: 0, scope: 'dsh_skill', kind: 'discipline' },
      'drawai-canvas': { explicitTriggers: 0, explicitLoads: 0, proactiveLoads: 1, scope: 'dsh_skill', kind: 'domain_task' },
    },
  };

  const { report } = buildReport({
    antigravitySessions: [agyMain, agySub],
    dshSessions: [dshMain],
    mode: 'public',
  });

  const aAll = report.platforms.antigravity.all;
  const aMain = report.platforms.antigravity.mainOnly;
  assert.equal(report.schemaVersion, '1.1.0');
  assert.equal(aAll.overview.sessions, 2);
  assert.equal(aMain.overview.sessions, 1);

  const pctSum = aAll.tokens.pctOfTotal.uncachedInput + aAll.tokens.pctOfTotal.cacheRead + aAll.tokens.pctOfTotal.cacheWrite + aAll.tokens.pctOfTotal.output;
  assert.ok(Math.abs(pctSum - 100) < 0.05, `Expected pctSum ~100, got ${pctSum}`);
  assert.equal(aMain.tokens.cacheHitRateOfInputPct, 88.89);
  assert.equal(aMain.tools.readVsWrite.writeToReadRatio, 4);
  assert.equal(aMain.overview.actionableErrors, 4);
  assert.equal(report.platforms.dsh.mainOnly.tools.shell.nonZeroExitRatePct, 40);

  // Cache attribution bucket sum & session profiles
  const caShareSum = aMain.cacheAttribution.buckets.reduce((acc, b) => acc + b.uncachedSharePct, 0);
  assert.ok(Math.abs(caShareSum - 100) < 0.05, `Expected cache bucket shares ~100, got ${caShareSum}`);
  assert.equal(aMain.cacheAttribution.sessionProfiles.orchestratorPlanExec.sessions, 1);
  assert.equal(aMain.cacheAttribution.sessionProfiles.orchestratorAll.sessions, 1);
  assert.equal(aMain.cacheAttribution.sessionProfiles.orchestratorAll.uncachedSharePct, 100);

  // Skill polarization & stability
  assert.equal(aMain.skills.byKind.discipline.proactiveRatePct, 0);
  assert.equal(aMain.skills.byKind.domain_task.proactiveRatePct, 100);
  assert.equal(report.hypotheses.h6_stability_and_interruptions.dsh.systemErrorsTotal, 1);
  assert.equal(report.hypotheses.h6_stability_and_interruptions.agy.serverRestartCount, 1);

  const json = renderJson(report);
  const md = renderMarkdown(report);
  const html = renderHtml(report);
  assert.ok(JSON.parse(json).schemaVersion === '1.1.0');
  assert.ok(md.includes('Antigravity 缓存未命中四维拆账'));
  assert.ok(md.includes('orchestratorPlanExec'));
  assert.ok(md.includes('orchestratorRouted'));
  assert.ok(md.includes('manualSwitchOnly'));
  assert.ok(md.includes('singleModelOnly'));
  assert.ok(md.includes('orchestratorAll'));
  assert.ok(!md.includes('multiModelNoOrch') && !md.includes('withOrchestrator'));
  assert.ok(md.includes('同模型 <1 分钟偶发掉缓存核查'));
  assert.ok(!md.includes('\nfalse\n'));
  assert.ok(md.includes('Skill 自主调用两极分化'));
  assert.ok(html.includes('id="btn-main" class="active"'));
  assert.ok(html.includes('chart-cache-attr'));
  assert.ok(html.includes('Orchestrator 合计'));
  assert.ok(!html.includes('https://') && !html.includes('http://'), 'Offline HTML must not reference external URLs');
  assert.ok(!html.includes('NaN%'));
});

test('Session profiles: 4 mutually exclusive buckets sum to 100% and orchestratorAll aggregates cleanly', () => {
  const mkAgy = (id, { uIn, cRead, model, switchCount = 0, planExec = false, orchModel = false }) => {
    const s = createEmptySession({
      platform: PLATFORMS.ANTIGRAVITY,
      rawId: id,
      rawProject: 'proj-gamma',
      sessionRole: 'main',
    });
    s.assistantStepCount = 4;
    s.tokens = { uncachedInput: uIn, cacheRead: cRead, cacheWrite: 0, output: 100, checkpointInput: 0, checkpointCacheRead: 0, checkpointOutput: 0, projcacheHit: null };
    s.models = { stepsByRawModel: { [model]: 4 }, sequence: [model], distinctCount: switchCount > 0 ? 2 : 1, switchCount, primaryRawModel: model };
    s.cacheAttribution.usesOrchestratorPlanExec = planExec;
    s.cacheAttribution.usesOrchestratorModel = orchModel;
    s.cacheAttribution.usesOrchestrator = planExec || orchModel;
    if (planExec) {
      s.cacheAttribution.modelSwitchBreakdown.plan_to_exec_handoff = { steps: 2, uncachedInput: uIn, cacheRead: cRead };
    }
    return s;
  };

  const sPlanExec = mkAgy('aaaa1111-1111-1111-1111-111111111111', { uIn: 5000, cRead: 45000, model: 'gemini-4-sampleA-high', switchCount: 2, planExec: true });
  const sRouted = mkAgy('bbbb2222-2222-2222-2222-222222222222', { uIn: 2000, cRead: 2000, model: 'gemini-orchestrator', switchCount: 0, orchModel: true });
  const sManual = mkAgy('cccc3333-3333-3333-3333-333333333333', { uIn: 1000, cRead: 1000, model: 'gemini-4-sampleA-high', switchCount: 1 });
  const sSingle = mkAgy('dddd4444-4444-4444-4444-444444444444', { uIn: 2000, cRead: 18000, model: 'gemini-4-sampleA-high', switchCount: 0 });

  const { report } = buildReport({
    antigravitySessions: [sPlanExec, sRouted, sManual, sSingle],
    dshSessions: [],
    mode: 'public',
  });

  const sp = report.platforms.antigravity.mainOnly.cacheAttribution.sessionProfiles;
  assert.equal(sp.orchestratorPlanExec.sessions, 1);
  assert.equal(sp.orchestratorPlanExec.uncachedSharePct, 50);
  assert.equal(sp.orchestratorPlanExec.cacheHitPct, 90);

  assert.equal(sp.orchestratorRouted.sessions, 1);
  assert.equal(sp.orchestratorRouted.uncachedSharePct, 20);
  assert.equal(sp.orchestratorRouted.cacheHitPct, 50);

  assert.equal(sp.manualSwitchOnly.sessions, 1);
  assert.equal(sp.manualSwitchOnly.uncachedSharePct, 10);

  assert.equal(sp.singleModelOnly.sessions, 1);
  assert.equal(sp.singleModelOnly.uncachedSharePct, 20);

  const exclusiveSum =
    sp.orchestratorPlanExec.uncachedSharePct +
    sp.orchestratorRouted.uncachedSharePct +
    sp.manualSwitchOnly.uncachedSharePct +
    sp.singleModelOnly.uncachedSharePct;
  assert.ok(Math.abs(exclusiveSum - 100) < 0.05, `Expected exclusive shares=100, got ${exclusiveSum}`);

  assert.equal(sp.orchestratorAll.sessions, sp.orchestratorPlanExec.sessions + sp.orchestratorRouted.sessions);
  assert.equal(sp.orchestratorAll.uncachedInput, sp.orchestratorPlanExec.uncachedInput + sp.orchestratorRouted.uncachedInput);
  assert.equal(sp.orchestratorAll.uncachedSharePct, 70);
  assert.equal(sp.orchestratorAll.cacheHitPct, 87.04);
});

test('Real out/public/report.json invariants: 4 exclusive sessionProfiles = 100% & orchestratorAll consistent', () => {
  const reportJsonPath = join(process.cwd(), 'out', 'public', 'report.json');
  const reportMdPath = join(process.cwd(), 'out', 'public', 'report.md');
  if (!existsSync(reportJsonPath)) return;

  const r = JSON.parse(readFileSync(reportJsonPath, 'utf8'));
  const exclusiveKeys = ['orchestratorPlanExec', 'orchestratorRouted', 'manualSwitchOnly', 'singleModelOnly'];

  for (const view of ['mainOnly', 'all']) {
    const agy = r.platforms.antigravity[view];
    const sp = agy.cacheAttribution.sessionProfiles;
    const sumSess = exclusiveKeys.reduce((acc, k) => acc + sp[k].sessions, 0);
    const sumUnc = exclusiveKeys.reduce((acc, k) => acc + sp[k].uncachedInput, 0);
    const sumPct = exclusiveKeys.reduce((acc, k) => acc + sp[k].uncachedSharePct, 0);

    assert.equal(sumSess, agy.overview.sessions, `${view}: exclusive sessions must equal total AGY sessions`);
    assert.equal(sumUnc, agy.tokens.uncachedInput, `${view}: exclusive uncachedInput must equal total AGY uncached`);
    assert.ok(Math.abs(sumPct - 100) <= 0.05, `${view}: exclusive share sum ~100, got ${sumPct}`);

    assert.equal(sp.orchestratorAll.sessions, sp.orchestratorPlanExec.sessions + sp.orchestratorRouted.sessions);
    assert.equal(sp.orchestratorAll.uncachedInput, sp.orchestratorPlanExec.uncachedInput + sp.orchestratorRouted.uncachedInput);
    assert.equal(sp.orchestratorAll.cacheRead, sp.orchestratorPlanExec.cacheRead + sp.orchestratorRouted.cacheRead);

    const bucketSteps = agy.cacheAttribution.buckets.reduce((acc, b) => acc + b.steps, 0);
    const bucketPct = agy.cacheAttribution.buckets.reduce((acc, b) => acc + b.uncachedSharePct, 0);
    assert.equal(bucketSteps, agy.overview.assistantSteps, `${view}: bucket steps must equal assistantSteps`);
    assert.ok(Math.abs(bucketPct - 100) <= 0.05, `${view}: bucket share sum ~100, got ${bucketPct}`);
  }

  if (existsSync(reportMdPath)) {
    const md = readFileSync(reportMdPath, 'utf8');
    assert.ok(md.includes('口径说明'), 'report.md must contain simplified Chinese 口径说明');
    assert.ok(!md.includes('口徑'), 'report.md must not contain traditional Chinese typo 口徑');
    assert.ok(!/\b(withOrchestrator|multiModelNoOrch)\b/.test(md), 'report.md must not contain legacy keys');
  }
});
