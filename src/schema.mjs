/**
 * Unified normalized schema constants and argument parsing helpers
 * for Antigravity and DSH session logs.
 */

export const PLATFORMS = Object.freeze({
  ANTIGRAVITY: 'antigravity',
  DSH: 'dsh',
});

export const TOOL_CATEGORIES = Object.freeze([
  'read',
  'write',
  'shell',
  'plan',
  'subagent',
  'skill',
  'web',
  'meta',
  'other',
]);

export const ERROR_CATEGORIES = Object.freeze([
  'guardrail_block',
  'user_cancel',
  'protocol_friction',
  'service_error',
  'other_error',
]);

export const TOOL_TO_CATEGORY = Object.freeze({
  // read
  read_file: 'read',
  read: 'read',
  read_image: 'read',
  diagram_read: 'read',
  grep: 'read',
  glob: 'read',
  // write
  edit_file: 'write',
  write_file: 'write',
  edit: 'write',
  write: 'write',
  diagram_apply: 'write',
  // shell
  run_command: 'shell',
  pwsh: 'shell',
  bash: 'shell',
  command_run: 'shell',
  // plan & user alignment
  enter_plan_mode: 'plan',
  exit_plan_mode: 'plan',
  ask_question: 'plan',
  ask_user_question: 'plan',
  update_steps: 'plan',
  todo_write: 'plan',
  create_goal: 'plan',
  update_goal: 'plan',
  get_goal: 'plan',
  // subagent & orchestration
  invoke_subagent: 'subagent',
  manage_subagents: 'subagent',
  send_message: 'subagent',
  subagent: 'subagent',
  subagent_fork: 'subagent',
  workflow: 'subagent',
  list_agents: 'subagent',
  interrupt_agent: 'subagent',
  swarm: 'subagent',
  // skill
  skill: 'skill',
  // web & browser
  search_web: 'web',
  web_search: 'web',
  web_fetch: 'web',
  webview_browser: 'web',
  // meta / task / presentation
  update_focus: 'meta',
  manage_task: 'meta',
  job_list: 'meta',
  job_output: 'meta',
  job_kill: 'meta',
  present: 'meta',
  structured_output: 'meta',
  generate_image: 'meta',
  list_plugin_accounts: 'meta',
  diagram_export: 'meta',
  mg_style: 'meta',
  motion_voice: 'meta',
});

/**
 * Unwrap Antigravity JSON-encoded string values inside tool_calls[].args
 * (e.g. "\"C:\\\\foo\\\\SKILL.md\"" -> "C:\\foo\\SKILL.md").
 */
export function safeUnwrapJsonString(val) {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return val;
}

/**
 * Normalize an arbitrary tool_calls[].args object by unwrapping string values.
 */
export function unwrapArgsObject(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    out[k] = safeUnwrapJsonString(v);
  }
  return out;
}

/**
 * Create an empty NormalizedSession container.
 */
export function createEmptySession({
  platform,
  rawId,
  rawProject,
  sessionRole = 'main',
  subagentType = null,
  logVersion = null,
  sourceTag = null,
}) {
  return {
    platform,
    rawId,
    rawProject: rawProject || 'unknown',
    sessionRole,
    subagentType,
    logVersion,
    sourceTag,
    startedAtMs: null,
    endedAtMs: null,
    durationMs: null,
    eventCount: 0,
    turnCount: 0,
    userMsgCount: 0,
    assistantStepCount: 0,
    compactionCount: 0,
    tokens: {
      uncachedInput: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      checkpointInput: 0,
      checkpointCacheRead: 0,
      checkpointOutput: 0,
      projcacheHit: null,
    },
    thinking: {
      stepsWithThinking: 0,
      totalChars: 0,
    },
    models: {
      stepsByRawModel: {},
      sequence: [],
      distinctCount: 0,
      switchCount: 0,
      primaryRawModel: 'unknown',
    },
    tools: {
      callsTotal: 0,
      callsByTool: {},
      callsByCategory: {},
      protocolErrorsTotal: 0,
      protocolErrorsByTool: {},
      protocolErrorsByCategory: {},
      failuresByCategory: {},
      failureSubtypes: {},
      selfRefExcluded: 0,
      shellCalls: 0,
      shellNonZeroCount: 0,
      shellBgCount: 0,
      hookInvokedCount: 0,
      serverRestartCount: 0,
      systemErrorCounts: {},
    },
    skills: {
      explicitTriggers: 0,
      explicitLoads: 0,
      proactiveLoads: 0,
      nonInstalledSkillReadsExcluded: 0,
      bySkill: {}, // skillName -> { explicitTriggers, explicitLoads, proactiveLoads, scope, kind }
    },
    cacheAttribution: platform === PLATFORMS.ANTIGRAVITY
      ? {
          buckets: {
            first_step: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
            after_model_switch: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
            after_checkpoint: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
            same_model_gap_gt_5m: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
            same_model_gap_1_5m: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
            same_model_fast_lt_1m: { steps: 0, uncachedInput: 0, cacheRead: 0, zeroCacheSteps: 0 },
          },
          modelSwitchBreakdown: {
            plan_to_exec_handoff: { steps: 0, uncachedInput: 0, cacheRead: 0 },
            exec_to_plan_review: { steps: 0, uncachedInput: 0, cacheRead: 0 },
            new_user_turn_auto_plan: { steps: 0, uncachedInput: 0, cacheRead: 0 },
            user_model_selection: { steps: 0, uncachedInput: 0, cacheRead: 0 },
            mid_turn_other: { steps: 0, uncachedInput: 0, cacheRead: 0 },
          },
          fastStepDropsLt50: {
            total: 0,
            zeroCache: 0,
            byPredecessor: {},
          },
          usesOrchestratorPlanExec: false,
          usesOrchestratorModel: false,
          usesOrchestrator: false,
        }
      : null,
  };
}
