import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { loadAntigravitySessions } from '../src/adapters/antigravity.mjs';
import { decodeZstdFrames, loadDshSessions } from '../src/adapters/dsh.mjs';

function makeTempDir(prefix) {
  return mkdtempSync(join(os.tmpdir(), prefix));
}

test('DSH adapter: multi-frame zstd, v4 message.isError, skill args JSON, slash noise filtering & seeded', () => {
  const tmp = makeTempDir('awm-dsh-');
  try {
    const sess1Dir = join(tmp, 'sessions', '--D-demo-proj--', 'session-11111111-1111-1111-1111-111111111111');
    const sess2Dir = join(tmp, 'sessions', '--home-samplewsluser-workplace-demo--', '22222222-2222-2222-2222-222222222222');
    const pcDir = join(tmp, 'storages', 'session_projcache', 'sessions');
    mkdirSync(sess1Dir, { recursive: true });
    mkdirSync(sess2Dir, { recursive: true });
    mkdirSync(pcDir, { recursive: true });

    // Session 1 has BOTH v3 (decoy) and v4 (authoritative) in 2 concatenated zstd frames
    const v3Decoy = JSON.stringify({ type: 'turn/start', time: 1000 }) + '\n';
    writeFileSync(join(sess1Dir, 'session.v3.jsonl.zstd'), zstdCompressSync(Buffer.from(v3Decoy)));

    const frame1Events = [
      { type: 'turn/start', time: 1000 },
      {
        type: 'user/message',
        time: 1100,
        data: { content: [{ type: 'text', text: '/prove-it check /tmp/test.log and icacls /grant /inheritance:r or /permission' }] },
      },
      { type: 'assistant/message', time: 1200 },
      // v4 skill tool stores JSON string directly in data.arguments (must not double-escape)
      { type: 'tool/call', time: 1205, data: { name: 'skill', callId: 'c0', arguments: '{"name":"agent-workflow-discipline"}' } },
      { type: 'tool/result', time: 1206, data: { message: { source: { callId: 'c0' }, content: [{ type: 'text', text: 'ok' }], isError: false } } },
      { type: 'tool/call', time: 1210, data: { name: 'skill', message: { content: [{ id: 'c1', arguments: '{"name":"prove-it"}' }] } } },
      { type: 'tool/result', time: 1220, data: { message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'ok' }], isError: false } } },
      { type: 'tool/call', time: 1230, data: { name: 'edit', callId: 'c2' } },
      // DSH v4 stores isError on data.message.isError rather than content[].isError
      { type: 'tool/result', time: 1240, data: { message: { source: { callId: 'c2' }, content: [{ type: 'text', text: 'Error: cannot modify: file has not been read' }], isError: true } } },
      { type: 'llm/retry', time: 1245 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n';

    const frame2Events = [
      { type: 'hook/invoked', time: 1250 },
      { type: 'tool/call', time: 1260, data: { name: 'pwsh', callId: 'c3' } },
      { type: 'tool/result', time: 1300, data: { message: { source: { callId: 'c3' }, content: [{ type: 'text', text: 'exited with code 2' }], isError: false } } },
      { type: 'tool/call', time: 1310, data: { name: 'read', message: { content: [{ id: 'c4', arguments: '{"file_path":"/home/user/.dsh/skills/tidy/SKILL.md"}' }] } } },
      { type: 'tool/result', time: 1320, data: { message: { source: { callId: 'c4' }, content: [{ type: 'text', text: 'skill body' }], isError: false } } },
      // Repo SKILL.md read must be excluded from proactive skill loads
      { type: 'tool/call', time: 1330, data: { name: 'read', message: { content: [{ id: 'c5', arguments: '{"file_path":"D:/repo/docs/skills/draft-guide/SKILL.md"}' }] } } },
      { type: 'tool/result', time: 1340, data: { message: { source: { callId: 'c5' }, content: [{ type: 'text', text: 'draft body' }], isError: false } } },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n';

    const multiFrame = Buffer.concat([
      zstdCompressSync(Buffer.from(frame1Events)),
      zstdCompressSync(Buffer.from(frame2Events)),
    ]);
    const decoded = decodeZstdFrames(multiFrame);
    assert.equal(decoded.frames, 2);
    assert.equal(decoded.truncatedFrames, 0);
    writeFileSync(join(sess1Dir, 'session.v4.jsonl.zstd'), multiFrame);

    writeFileSync(join(pcDir, '11111111-1111-1111-1111-111111111111.json'), JSON.stringify({
      record: {
        identity: { isSeeded: false },
        rows: {
          tokenUsage: { val: { totals: { uncachedInputTokens: 1000, cacheReadTokens: 9000, cacheWriteTokens: 0, outputTokens: 500 } } },
          modelSelection: { val: { lastUsed: { model: 'deepseek-flash' } } },
        },
      },
    }));

    // Session 2: v3-only, seeded fork, WSL slug stripping, self-reference exclusion
    const s2Events = [
      { type: 'turn/start', time: 2000 },
      { type: 'tool/call', time: 2010, data: { name: 'edit', callId: 's2c1' } },
      { type: 'tool/result', time: 2020, data: { message: { source: { callId: 's2c1' }, content: [{ type: 'text', text: 'discussion seq=5 type=tool/result cannot modify cannot modify', isError: true }] } } },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n';
    writeFileSync(join(sess2Dir, 'session.v3.jsonl.zstd'), zstdCompressSync(Buffer.from(s2Events)));
    writeFileSync(join(pcDir, 'session-22222222-2222-2222-2222-222222222222.json'), JSON.stringify({
      record: {
        identity: { isSeeded: true },
        rows: {
          tokenUsage: { val: { totals: { uncachedInputTokens: 200, cacheReadTokens: 800, outputTokens: 100 } } },
          modelSelection: { val: { lastUsed: { model: 'MiniMax-M3' } } },
        },
      },
    }));

    const res = loadDshSessions(tmp);
    assert.equal(res.sessions.length, 2);

    const s1 = res.sessions[0];
    assert.equal(s1.logVersion, 'v4');
    assert.equal(s1.sessionRole, 'main');
    assert.equal(s1.tools.callsTotal, 6);
    assert.equal(s1.tools.protocolErrorsTotal, 1);
    assert.equal(s1.tools.failuresByCategory.protocol_friction, 1);
    assert.equal(s1.tools.failureSubtypes.FS_NOT_OBSERVED, 1);
    assert.equal(s1.tools.shellNonZeroCount, 1);
    assert.equal(s1.tools.hookInvokedCount, 1);
    assert.equal(s1.tools.systemErrorCounts.llm_retry, 1);
    assert.equal(s1.tokens.cacheRead, 9000);
    // Only /prove-it matched; /tmp, /grant, /inheritance, /permission filtered out
    assert.equal(s1.skills.explicitTriggers, 1);
    assert.equal(s1.skills.explicitLoads, 1);
    // agent-workflow-discipline (skill tool) + tidy (installed .dsh/skills)
    assert.equal(s1.skills.proactiveLoads, 2);
    assert.equal(s1.skills.nonInstalledSkillReadsExcluded, 1);
    assert.equal(s1.skills.bySkill['agent-workflow-discipline']?.proactiveLoads, 1);
    assert.equal(s1.skills.bySkill.unknown, undefined);

    const s2 = res.sessions[1];
    assert.equal(s2.logVersion, 'v3');
    assert.equal(s2.sessionRole, 'seeded');
    assert.equal(s2.rawProject, 'demo');
    assert.equal(s2.tools.selfRefExcluded, 1);
    assert.equal(s2.tools.protocolErrorsTotal, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Antigravity adapter: installed-only skills, 4-dim cache attribution, server restart & pairing', () => {
  const tmp = makeTempDir('awm-agy-');
  try {
    const parentId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const childId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const parentLogs = join(tmp, parentId, '.system_generated', 'logs');
    const childLogs = join(tmp, childId, '.system_generated', 'logs');
    mkdirSync(parentLogs, { recursive: true });
    mkdirSync(childLogs, { recursive: true });

    const parentLines = [
      {
        step_index: 0,
        source: 'USER_EXPLICIT',
        type: 'USER_INPUT',
        status: 'DONE',
        created_at: '2026-11-20T10:00:00.000Z',
        content: '<USER_REQUEST>\n/prove-it check /tmp/log.txt\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n<SKILL>.gemini\\config\\skills\\prove-it\\SKILL.md</SKILL>\n</ADDITIONAL_METADATA>',
      },
      // Step 1 -> first_step
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:00:05.000Z',
        model: 'gemini-4-sampleA-high',
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 200,
        thinking: 'Analyzing plan...',
        tool_calls: [
          { name: 'read_file', args: { Path: '"C:\\\\Users\\\\sample\\\\.gemini\\\\config\\\\skills\\\\prove-it\\\\SKILL.md"' } },
          { name: 'read_file', args: { Path: '"C:\\\\Users\\\\sample\\\\.gemini\\\\antigravity\\\\builtin\\\\skills\\\\antigravity_guide\\\\SKILL.md"' } },
          { name: 'read_file', args: { Path: '"D:\\\\archive\\\\skills\\\\legacy\\\\SKILL.md"' } },
          { name: 'write_file', args: { Path: '"D:\\\\workspace\\\\code\\\\demo-proj\\\\a.txt"' } },
          { name: 'run_command', args: { CommandLine: '"npm test"' } },
          { name: 'invoke_subagent', args: { TypeName: '"browser"', Role: '"Verifier"' } },
        ],
      },
      { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:00:06.000Z', content: 'ok' },
      { step_index: 3, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:00:07.000Z', content: 'ok' },
      { step_index: 4, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:00:08.000Z', content: 'ok' },
      { step_index: 5, source: 'MODEL', type: 'GENERIC', status: 'ERROR', created_at: '2026-11-20T10:00:09.000Z', error: 'tool call denied by pre-tool hook: Plan mode is on, and write_file changes the workspace.' },
      { step_index: 6, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:00:10.000Z', content: 'Command exited with code 1.' },
      { step_index: 7, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:00:11.000Z', content: `Created subagent ${childId}` },
      { step_index: 8, source: 'SYSTEM', type: 'ERROR_MESSAGE', status: 'DONE', created_at: '2026-11-20T10:00:12.000Z', error: 'API error (attempt 1): unexpected EOF' },
      { step_index: 9, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', status: 'DONE', created_at: '2026-11-20T10:00:13.000Z', content: '[Notice] stopped due to server restart.' },
      // Step 2 -> same_model_fast_lt_1m (gap=30s) & drop <50% immediately preceded by SYSTEM_MESSAGE
      {
        step_index: 10,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:00:35.000Z',
        model: 'gemini-4-sampleA-high',
        input_tokens: 900,
        cache_read_tokens: 100,
        output_tokens: 100,
        tool_calls: [],
      },
      // Step 3 -> same_model_gap_1_5m (gap=2m) calling exit_plan_mode
      {
        step_index: 11,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:02:35.000Z',
        model: 'gemini-4-sampleA-high',
        input_tokens: 400,
        cache_read_tokens: 1600,
        output_tokens: 80,
        tool_calls: [{ name: 'exit_plan_mode', args: {} }],
      },
      { step_index: 12, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-11-20T10:02:36.000Z', content: 'Plan mode is off' },
      // Step 4 -> after_model_switch (plan_to_exec_handoff)
      {
        step_index: 13,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:02:45.000Z',
        model: 'gemini-4-sampleB-xhigh',
        input_tokens: 500,
        cache_read_tokens: 500,
        output_tokens: 120,
        tool_calls: [],
      },
      // Step 5 -> same_model_gap_gt_5m (gap=6m15s)
      {
        step_index: 14,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:09:00.000Z',
        model: 'gemini-4-sampleB-xhigh',
        input_tokens: 800,
        cache_read_tokens: 200,
        output_tokens: 90,
        tool_calls: [{ name: 'edit_file', args: { Path: '"D:\\\\workspace\\\\code\\\\demo-proj\\\\a.txt"' } }],
      },
      { step_index: 15, source: 'MODEL', type: 'GENERIC', status: 'ERROR', created_at: '2026-11-20T10:09:01.000Z', error: 'target content not found in the file' },
      { step_index: 16, source: 'MODEL', type: 'CHECKPOINT', status: 'DONE', created_at: '2026-11-20T10:09:05.000Z', input_tokens: 300, cache_read_tokens: 700, output_tokens: 50, content: 'summary' },
      // Step 6 -> after_checkpoint
      {
        step_index: 17,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:09:10.000Z',
        model: 'gemini-4-sampleB-xhigh',
        input_tokens: 200,
        cache_read_tokens: 0,
        output_tokens: 60,
        tool_calls: [],
      },
      { step_index: 18, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-20T10:09:15.000Z', content: 'Model Selection switched model' },
      // Step 7 -> after_model_switch (user_model_selection -> orchestrator)
      {
        step_index: 19,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-11-20T10:09:20.000Z',
        model: 'gemini-orchestrator',
        input_tokens: 600,
        cache_read_tokens: 0,
        output_tokens: 80,
        tool_calls: [],
      },
    ];
    writeFileSync(join(parentLogs, 'transcript.jsonl'), parentLines.map((x) => JSON.stringify(x)).join('\n'));

    const childLines = [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-11-20T10:00:10.000Z', content: 'verify page' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-11-20T10:00:15.000Z', model: 'gemini-3.8-flash-high', input_tokens: 100, cache_read_tokens: 400, output_tokens: 50, tool_calls: [] },
    ];
    writeFileSync(join(childLogs, 'transcript.jsonl'), childLines.map((x) => JSON.stringify(x)).join('\n'));

    const res = loadAntigravitySessions(tmp);
    assert.equal(res.sessions.length, 2);

    const parent = res.sessions.find((s) => s.rawId === parentId);
    const child = res.sessions.find((s) => s.rawId === childId);
    assert.equal(parent.sessionRole, 'main');
    assert.equal(child.sessionRole, 'subagent');
    assert.equal(child.subagentType, 'browser');
    assert.equal(parent.rawProject, 'demo-proj');

    // Cache attribution verification
    const ca = parent.cacheAttribution;
    assert.equal(ca.usesOrchestratorPlanExec, true);
    assert.equal(ca.usesOrchestratorModel, true);
    assert.equal(ca.usesOrchestrator, true);
    assert.equal(ca.buckets.first_step.steps, 1);
    assert.equal(ca.buckets.same_model_fast_lt_1m.steps, 1);
    assert.equal(ca.buckets.same_model_gap_1_5m.steps, 1);
    assert.equal(ca.buckets.after_model_switch.steps, 2);
    assert.equal(ca.buckets.same_model_gap_gt_5m.steps, 1);
    assert.equal(ca.buckets.after_checkpoint.steps, 1);
    assert.equal(ca.buckets.after_checkpoint.zeroCacheSteps, 1);
    assert.equal(ca.modelSwitchBreakdown.plan_to_exec_handoff.steps, 1);
    assert.equal(ca.modelSwitchBreakdown.user_model_selection.steps, 1);
    assert.equal(ca.fastStepDropsLt50.total, 1);
    assert.equal(ca.fastStepDropsLt50.byPredecessor.SYSTEM_MESSAGE, 1);

    // Skills: prove-it is explicitLoad (user_config), antigravity-guide is proactiveLoad (builtin), legacy archive excluded
    assert.equal(parent.skills.explicitTriggers, 1);
    assert.equal(parent.skills.explicitLoads, 1);
    assert.equal(parent.skills.proactiveLoads, 1);
    assert.equal(parent.skills.nonInstalledSkillReadsExcluded, 1);
    assert.equal(parent.skills.bySkill['antigravity-guide']?.scope, 'builtin');
    assert.equal(parent.skills.bySkill['antigravity-guide']?.kind, 'domain_task');
    assert.equal(parent.skills.bySkill['prove-it']?.kind, 'discipline');

    // Errors & stability
    assert.equal(parent.tools.protocolErrorsTotal, 2);
    assert.equal(parent.tools.failuresByCategory.guardrail_block, 1);
    assert.equal(parent.tools.failuresByCategory.protocol_friction, 1);
    assert.equal(parent.tools.shellNonZeroCount, 1);
    assert.equal(parent.tools.serverRestartCount, 1);
    assert.equal(parent.tools.systemErrorCounts.stream_eof, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Antigravity adapter: separates orchestratorPlanExec (no orchestrator model name) vs orchestratorRouted', () => {
  const tmp = makeTempDir('awm-agy-orch-');
  try {
    const peId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const rtId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    mkdirSync(join(tmp, peId, '.system_generated', 'logs'), { recursive: true });
    mkdirSync(join(tmp, rtId, '.system_generated', 'logs'), { recursive: true });

    const peLines = [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-11-21T10:00:00.000Z', content: 'implement plan' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-21T10:00:05.000Z',
        model: 'gemini-4-sampleA-high',
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 100,
        tool_calls: [{ name: 'exit_plan_mode', args: {} }],
      },
      { step_index: 2, type: 'GENERIC', created_at: '2026-11-21T10:00:06.000Z', content: 'Plan mode is off' },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-21T10:00:10.000Z',
        model: 'gemini-4-sampleB-xhigh',
        input_tokens: 800,
        cache_read_tokens: 200,
        output_tokens: 150,
        tool_calls: [],
      },
    ];
    writeFileSync(join(tmp, peId, '.system_generated', 'logs', 'transcript.jsonl'), peLines.map((x) => JSON.stringify(x)).join('\n'));

    const rtLines = [
      { step_index: 0, type: 'USER_INPUT', created_at: '2026-11-21T11:00:00.000Z', content: 'route task' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-11-21T11:00:05.000Z',
        model: 'gemini-orchestrator',
        input_tokens: 500,
        cache_read_tokens: 500,
        output_tokens: 80,
        tool_calls: [],
      },
    ];
    writeFileSync(join(tmp, rtId, '.system_generated', 'logs', 'transcript.jsonl'), rtLines.map((x) => JSON.stringify(x)).join('\n'));

    const res = loadAntigravitySessions(tmp);
    const sPe = res.sessions.find((s) => s.rawId === peId);
    const sRt = res.sessions.find((s) => s.rawId === rtId);

    assert.equal(sPe.cacheAttribution.usesOrchestratorPlanExec, true);
    assert.equal(sPe.cacheAttribution.usesOrchestratorModel, false);
    assert.equal(sPe.cacheAttribution.usesOrchestrator, true);

    assert.equal(sRt.cacheAttribution.usesOrchestratorPlanExec, false);
    assert.equal(sRt.cacheAttribution.usesOrchestratorModel, true);
    assert.equal(sRt.cacheAttribution.usesOrchestrator, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
