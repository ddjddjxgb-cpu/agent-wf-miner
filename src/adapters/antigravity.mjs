import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bumpSkillMetric,
  classifySystemError,
  classifyTool,
  classifyToolFailure,
  extractShellExitCode,
  extractSlashCommands,
  normalizeSkillSlug,
} from '../classify.mjs';
import { createEmptySession, PLATFORMS, unwrapArgsObject } from '../schema.mjs';

const BUILTIN_SKILL_RE = /\.gemini[\\/]antigravity[\\/]builtin[\\/]skills[\\/]+([^\\/"']+)[\\/]+SKILL\.md$/i;
const USER_SKILL_RE = /\.gemini[\\/]config[\\/]skills[\\/]+([^\\/"']+)[\\/]+SKILL\.md$/i;
const ANY_SKILL_MD_RE = /[\\/]SKILL\.md$/i;

function parseIsoMs(iso) {
  if (typeof iso !== 'string' || !iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Infer a raw workspace/project label from a file path inside tool_calls[].args
 * without retaining the full path.
 */
function inferProjectFromPath(p) {
  if (typeof p !== 'string' || !p) return null;
  const norm = p.replace(/\//g, '\\');
  if (/\\.gemini\\antigravity\\(brain|builtin)/i.test(norm) || /\\.gemini\\config\\skills/i.test(norm)) {
    return null;
  }
  // e.g. D:\workspace\code\demo-proj\... -> demo-proj
  const mCode = norm.match(/^[A-Za-z]:\\[^\\]+\\(?:code|projects)\\([^\\]+)/i);
  if (mCode) return mCode[1];
  // e.g. D:\workspace\archive\... or D:\workspace\projects\...
  const mDriveSub = norm.match(/^[A-Za-z]:\\([^\\]+)\\([^\\]+)/);
  if (mDriveSub && !/^Users$/i.test(mDriveSub[1])) {
    return `${mDriveSub[1]}/${mDriveSub[2]}`;
  }
  const mDrive = norm.match(/^[A-Za-z]:\\([^\\]+)/);
  if (mDrive && !/^Users$/i.test(mDrive[1])) return mDrive[1];
  const mUserSub = norm.match(/^[A-Za-z]:\\Users\\[^\\]+\\([^\\]+)/i);
  if (mUserSub) return mUserSub[1];
  return null;
}

function extractUserSkillSignals(content) {
  const explicitMap = new Map(); // normalizedSlug -> scope ('builtin' | 'user_config')
  const text = typeof content === 'string' ? content : '';

  // 1. Check <USER_REQUEST>...</USER_REQUEST> for explicit /slash commands
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  const userBody = reqMatch ? reqMatch[1] : text.split(/<ADDITIONAL_METADATA>/)[0];
  for (const slug of extractSlashCommands(userBody, { lineStartOnly: false })) {
    explicitMap.set(slug, 'user_config');
  }

  // 2. Check <SKILL>...skills\...\SKILL.md</SKILL> metadata injected for slash commands
  const skillBlocks = text.match(/<SKILL>[\s\S]*?<\/SKILL>/g) ?? [];
  for (const blk of skillBlocks) {
    const scope = /\.gemini[\\/]antigravity[\\/]builtin[\\/]/i.test(blk) ? 'builtin' : 'user_config';
    const sm = blk.match(/skills[\\/]+([^\\/\s"']+)[\\/]+SKILL\.md/i);
    if (sm) explicitMap.set(normalizeSkillSlug(sm[1]), scope);
  }
  if (text.includes('<GRILL_ME>')) explicitMap.set('grill-me', 'user_config');

  return explicitMap;
}

function classifyInstalledAgySkill(filePath) {
  const b = filePath.match(BUILTIN_SKILL_RE);
  if (b) return { slug: normalizeSkillSlug(b[1]), scope: 'builtin' };
  const u = filePath.match(USER_SKILL_RE);
  if (u) return { slug: normalizeSkillSlug(u[1]), scope: 'user_config' };
  return null;
}

/**
 * Load all Antigravity sessions from `<agyRoot>/<convId>/.system_generated/logs/transcript.jsonl`.
 * Strictly read-only.
 */
export function loadAntigravitySessions(agyRoot) {
  if (!agyRoot || !existsSync(agyRoot)) {
    return { sessions: [], stats: { scannedDirs: 0, parsedSessions: 0, parseErrors: 0 } };
  }

  const dirs = readdirSync(agyRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  const parsedRaw = [];
  const childRoleMap = new Map(); // childConvId -> subagentType
  let parseErrors = 0;

  // Pass 1: Read JSONL lines & discover invoke_subagent child conversation IDs
  for (const d of dirs) {
    const tp = join(agyRoot, d.name, '.system_generated', 'logs', 'transcript.jsonl');
    if (!existsSync(tp)) continue;
    const lines = readFileSync(tp, 'utf8').split(/\r?\n/);
    const events = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        events.push(obj);
      } catch {
        parseErrors += 1;
      }
    }

    let pendingQueue = [];
    for (const o of events) {
      if (o.type === 'PLANNER_RESPONSE' && Array.isArray(o.tool_calls)) {
        pendingQueue = o.tool_calls.map((tc) => {
          if (tc.name === 'invoke_subagent') {
            const args = unwrapArgsObject(tc.args);
            return { name: tc.name, subagentType: String(args.TypeName || args.typeName || 'subagent') };
          }
          return { name: tc.name, subagentType: null };
        });
      } else if (o.type === 'GENERIC') {
        const paired = pendingQueue.shift();
        if (typeof o.content === 'string' && (paired?.name === 'invoke_subagent' || o.content.includes('conversationId'))) {
          const ids = o.content.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
          for (const id of ids) {
            if (id.toLowerCase() !== d.name.toLowerCase()) {
              childRoleMap.set(id.toLowerCase(), paired?.subagentType || 'subagent');
            }
          }
        }
      }
    }

    parsedRaw.push({ convId: d.name, events });
  }

  // Pass 2: Build NormalizedSession objects
  const sessions = [];
  for (const { convId, events } of parsedRaw) {
    const subType = childRoleMap.get(convId.toLowerCase()) ?? null;
    const session = createEmptySession({
      platform: PLATFORMS.ANTIGRAVITY,
      rawId: convId,
      rawProject: 'unknown',
      sessionRole: subType ? 'subagent' : 'main',
      subagentType: subType,
      logVersion: 'transcript.jsonl',
    });

    let tMin = Infinity;
    let tMax = 0;
    let pendingTools = [];
    let currentTurnExplicitSkills = new Set();
    let inferredProject = null;

    // Cache-miss attribution tracking state across planner steps
    let prevPlannerModel = null;
    let prevPlannerMs = null;
    let sawCheckpoint = false;
    let sawExitPlan = false;
    let sawEnterPlan = false;
    let sawUserInput = false;
    let sawPlanReview = false;
    let sawModelSel = false;
    let prevEventType = null;

    for (const o of events) {
      session.eventCount += 1;
      const ms = parseIsoMs(o.created_at);
      if (ms !== null) {
        if (ms < tMin) tMin = ms;
        if (ms > tMax) tMax = ms;
      }

      if (o.type !== 'PLANNER_RESPONSE') {
        if (o.type === 'USER_INPUT') sawUserInput = true;
        if (o.type === 'CHECKPOINT') sawCheckpoint = true;
        const evtText = String(o.error || o.content || '');
        if (o.type === 'SYSTEM_MESSAGE') {
          if (/\[plan review\]/i.test(evtText)) sawPlanReview = true;
          if (/server restart/i.test(evtText)) session.tools.serverRestartCount += 1;
        }
        if (/model_selection|switched model|Model Selection/i.test(evtText)) {
          sawModelSel = true;
        }

        if (o.type === 'USER_INPUT') {
          session.turnCount += 1;
          session.userMsgCount += 1;
          const explicitMap = extractUserSkillSignals(o.content);
          currentTurnExplicitSkills = new Set(explicitMap.keys());
          for (const [sk, scope] of explicitMap.entries()) {
            bumpSkillMetric(session, sk, 'explicitTriggers', { scope });
          }
        } else if (o.type === 'CHECKPOINT') {
          session.compactionCount += 1;
          session.tokens.checkpointInput += o.input_tokens || 0;
          session.tokens.checkpointCacheRead += o.cache_read_tokens || 0;
          session.tokens.checkpointOutput += o.output_tokens || 0;
        } else if (o.type === 'ERROR_MESSAGE') {
          const sysCat = classifySystemError(o.error || o.content);
          session.tools.systemErrorCounts[sysCat] = (session.tools.systemErrorCounts[sysCat] ?? 0) + 1;
        } else if (o.type === 'GENERIC') {
          const paired = pendingTools.shift();
          const toolName = paired?.name ?? '(unpaired)';
          const toolCat = paired?.cat ?? 'other';
          const contentStr = typeof o.content === 'string' ? o.content : '';

          if (toolCat === 'shell') {
            if (o.status === 'RUNNING' || contentStr.includes('running as a background task')) {
              session.tools.shellBgCount += 1;
            }
            const exitCode = extractShellExitCode(PLATFORMS.ANTIGRAVITY, contentStr);
            if (exitCode !== null && exitCode !== 0) {
              session.tools.shellNonZeroCount += 1;
            }
          }

          if (o.status === 'ERROR' || o.status === 'CANCELED' || o.status === 'CANCELLED' || Boolean(o.error)) {
            const { category, subtype } = classifyToolFailure(PLATFORMS.ANTIGRAVITY, toolName, o.error || contentStr, {
              status: o.status,
            });
            if (category === 'self_reference') {
              session.tools.selfRefExcluded += 1;
            } else {
              session.tools.protocolErrorsTotal += 1;
              session.tools.protocolErrorsByTool[toolName] = (session.tools.protocolErrorsByTool[toolName] ?? 0) + 1;
              session.tools.protocolErrorsByCategory[toolCat] = (session.tools.protocolErrorsByCategory[toolCat] ?? 0) + 1;
              session.tools.failuresByCategory[category] = (session.tools.failuresByCategory[category] ?? 0) + 1;
              session.tools.failureSubtypes[subtype] = (session.tools.failureSubtypes[subtype] ?? 0) + 1;
            }
          }
        }

        prevEventType = o.type || 'OTHER';
        continue;
      }

      session.assistantStepCount += 1;
      const uIn = o.input_tokens || 0;
      const cRead = o.cache_read_tokens || 0;
      const outTok = o.output_tokens || 0;
      session.tokens.uncachedInput += uIn;
      session.tokens.cacheRead += cRead;
      session.tokens.output += outTok;

      if (typeof o.thinking === 'string' && o.thinking.length > 0) {
        session.thinking.stepsWithThinking += 1;
        session.thinking.totalChars += o.thinking.length;
      }

      const curModel = typeof o.model === 'string' && o.model ? o.model : 'unknown';
      if (curModel !== 'unknown') {
        session.models.stepsByRawModel[curModel] = (session.models.stepsByRawModel[curModel] ?? 0) + 1;
        const seq = session.models.sequence;
        if (seq.length === 0 || seq[seq.length - 1] !== curModel) {
          if (seq.length > 0) session.models.switchCount += 1;
          seq.push(curModel);
        }
      }

      // 4-dimension cache-miss attribution
      const ca = session.cacheAttribution;
      if (curModel.toLowerCase().includes('orchestrator')) {
        ca.usesOrchestratorModel = true;
        ca.usesOrchestrator = true;
      }
      let bucket;
      if (prevPlannerModel === null) {
        bucket = 'first_step';
      } else if (curModel !== prevPlannerModel) {
        bucket = 'after_model_switch';
        let subReason = 'mid_turn_other';
        if (sawExitPlan) subReason = 'plan_to_exec_handoff';
        else if (sawPlanReview || sawEnterPlan) subReason = 'exec_to_plan_review';
        else if (sawUserInput && sawModelSel) subReason = 'user_model_selection';
        else if (sawUserInput) subReason = 'new_user_turn_auto_plan';
        if (
          subReason === 'plan_to_exec_handoff' ||
          subReason === 'exec_to_plan_review' ||
          subReason === 'new_user_turn_auto_plan'
        ) {
          ca.usesOrchestratorPlanExec = true;
          ca.usesOrchestrator = true;
        }
        const sw = ca.modelSwitchBreakdown[subReason];
        sw.steps += 1;
        sw.uncachedInput += uIn;
        sw.cacheRead += cRead;
      } else if (sawCheckpoint) {
        bucket = 'after_checkpoint';
      } else {
        const gapMs = (ms !== null && prevPlannerMs !== null) ? Math.max(0, ms - prevPlannerMs) : 0;
        if (gapMs > 300000) bucket = 'same_model_gap_gt_5m';
        else if (gapMs > 60000) bucket = 'same_model_gap_1_5m';
        else bucket = 'same_model_fast_lt_1m';
      }

      const bk = ca.buckets[bucket];
      bk.steps += 1;
      bk.uncachedInput += uIn;
      bk.cacheRead += cRead;
      if (cRead === 0) bk.zeroCacheSteps += 1;

      if (bucket === 'same_model_fast_lt_1m') {
        const stepInTotal = uIn + cRead;
        if (stepInTotal > 0 && cRead / stepInTotal < 0.5) {
          ca.fastStepDropsLt50.total += 1;
          if (cRead === 0) ca.fastStepDropsLt50.zeroCache += 1;
          const pred = prevEventType || 'OTHER';
          ca.fastStepDropsLt50.byPredecessor[pred] = (ca.fastStepDropsLt50.byPredecessor[pred] ?? 0) + 1;
        }
      }

      pendingTools = [];
      const tcNames = [];
      if (Array.isArray(o.tool_calls)) {
        for (const tc of o.tool_calls) {
          const name = tc.name || 'unknown';
          tcNames.push(name);
          const cat = classifyTool(name);
          session.tools.callsTotal += 1;
          session.tools.callsByTool[name] = (session.tools.callsByTool[name] ?? 0) + 1;
          session.tools.callsByCategory[cat] = (session.tools.callsByCategory[cat] ?? 0) + 1;
          if (cat === 'shell') session.tools.shellCalls += 1;

          const args = unwrapArgsObject(tc.args);
          const pathArg = args.Path || args.path || args.Cwd || '';
          if (!inferredProject && pathArg && !ANY_SKILL_MD_RE.test(pathArg)) {
            const cand = inferProjectFromPath(pathArg);
            if (cand) inferredProject = cand;
          }

          if (name === 'read_file' && typeof args.Path === 'string') {
            const inst = classifyInstalledAgySkill(args.Path);
            if (inst) {
              const matchedExplicit = currentTurnExplicitSkills.has(inst.slug);
              bumpSkillMetric(session, inst.slug, matchedExplicit ? 'explicitLoads' : 'proactiveLoads', { scope: inst.scope });
            } else if (ANY_SKILL_MD_RE.test(args.Path)) {
              session.skills.nonInstalledSkillReadsExcluded += 1;
            }
          }

          pendingTools.push({ name, cat });
        }
      }

      prevPlannerModel = curModel;
      if (ms !== null) prevPlannerMs = ms;
      sawExitPlan = tcNames.includes('exit_plan_mode');
      sawEnterPlan = tcNames.includes('enter_plan_mode');
      sawCheckpoint = false;
      sawUserInput = false;
      sawPlanReview = false;
      sawModelSel = false;
      prevEventType = 'PLANNER_RESPONSE';
    }

    if (inferredProject) session.rawProject = inferredProject;
    if (Number.isFinite(tMin) && tMax >= tMin) {
      session.startedAtMs = tMin;
      session.endedAtMs = tMax;
      session.durationMs = tMax - tMin;
    }
    const modelEntries = Object.entries(session.models.stepsByRawModel).sort((a, b) => b[1] - a[1]);
    session.models.distinctCount = modelEntries.length;
    if (modelEntries.length > 0) session.models.primaryRawModel = modelEntries[0][0];

    sessions.push(session);
  }

  sessions.sort((a, b) => (a.startedAtMs ?? 0) - (b.startedAtMs ?? 0));
  return {
    sessions,
    stats: {
      scannedDirs: dirs.length,
      parsedSessions: sessions.length,
      parseErrors,
    },
  };
}
