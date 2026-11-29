import { TOOL_TO_CATEGORY } from './schema.mjs';

const DISCIPLINE_SKILL_SLUGS = new Set([
  'prove-it',
  'grill',
  'grill-me',
  'grilling',
  'de-slop',
  'tidy',
  'architect',
  'agent-workflow-discipline',
  'parity-audit',
  'plan',
  'learn',
  'goal',
  'compact',
  'boost',
]);

const IGNORED_SLASH_TOKENS = new Set([
  'tmp', 'usr', 'var', 'etc', 'home', 'opt', 'bin', 'dev', 'mnt',
  'proc', 'root', 'grant', 'inheritance', 'permission', 'remove', 'reset', 'sys', 'lib', 'run',
]);

const LINE_START_SLASH_RE = /(?:^|\n)\s*(\/[a-z][a-z0-9_-]{1,30})(?=$|[\s\n.,;:!?，。；：！？])/gim;
const ANY_SLASH_RE = /(?:^|[\s\n])(\/[a-z][a-z0-9_-]{1,30})(?=$|[\s\n.,;:!?，。；：！？])/gim;

export function normalizeSkillSlug(skillName) {
  return String(skillName || 'unknown').toLowerCase().trim().replace(/_/g, '-');
}

/**
 * Extract explicit `/command` skill triggers while filtering POSIX path prefixes
 * and Windows CLI flags (`/tmp`, `/grant`, `/inheritance`, etc.).
 */
export function extractSlashCommands(text, { lineStartOnly = false } = {}) {
  const out = [];
  const src = typeof text === 'string' ? text : '';
  const re = lineStartOnly ? LINE_START_SLASH_RE : ANY_SLASH_RE;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    const slug = normalizeSkillSlug(m[1].slice(1));
    if (!IGNORED_SLASH_TOKENS.has(slug)) out.push(slug);
  }
  return out;
}

/**
 * Classify a skill slug into 'discipline' (counter-instinct process gates)
 * vs 'domain_task' (concrete noun/tool workflows or built-in platform guides).
 */
export function classifySkillKind(skillName, _scope) {
  const slug = normalizeSkillSlug(skillName);
  return DISCIPLINE_SKILL_SLUGS.has(slug) ? 'discipline' : 'domain_task';
}

/**
 * Record a skill trigger/load metric onto a NormalizedSession without overwriting non-unknown scopes.
 */
export function bumpSkillMetric(session, skillName, field, { scope = 'unknown', kind = null } = {}) {
  const slug = normalizeSkillSlug(skillName);
  const existing = session.skills.bySkill[slug];
  if (!existing) {
    const resolvedScope = scope || 'unknown';
    session.skills.bySkill[slug] = {
      explicitTriggers: 0,
      explicitLoads: 0,
      proactiveLoads: 0,
      scope: resolvedScope,
      kind: kind ?? classifySkillKind(slug, resolvedScope),
    };
  } else if (existing.scope === 'unknown' && scope && scope !== 'unknown') {
    existing.scope = scope;
  }
  session.skills.bySkill[slug][field] += 1;
  session.skills[field] += 1;
}

export function classifyTool(toolName) {
  if (!toolName || typeof toolName !== 'string') return 'other';
  return TOOL_TO_CATEGORY[toolName] ?? 'other';
}

/**
 * Extract integer exit code from shell tool output text when present.
 * Returns null if no explicit exit code pattern is found.
 */
export function extractShellExitCode(platform, text) {
  if (typeof text !== 'string' || !text) return null;
  if (platform === 'antigravity') {
    const m = text.match(/Command exited with code (\d+)/);
    return m ? Number.parseInt(m[1], 10) : null;
  }
  const m = text.match(/exit(?:ed with)? code[:\s]+(\d+)/i);
  return m ? Number.parseInt(m[1], 10) : null;
}

/**
 * Classify a tool failure message into one of:
 *   - self_reference (excluded from real failure counts)
 *   - guardrail_block
 *   - user_cancel
 *   - protocol_friction
 *   - service_error
 *   - other_error
 * Never returns raw user prose or file paths in the classification object.
 */
export function classifyToolFailure(platform, toolName, rawText, { status = '' } = {}) {
  const text = typeof rawText === 'string' ? rawText : '';
  const clipped = text.slice(0, 800);

  // 0. Exclude self-referential discussions of error messages (per wf-miner)
  const cannotModifyCount = (text.match(/cannot modify/g) ?? []).length;
  if (cannotModifyCount > 1 || text.includes('seq=') || text.includes('type=tool/result')) {
    return { category: 'self_reference', subtype: 'SELF_REFERENCE' };
  }

  // 1. Guardrails (hook / sandbox / read-only plan mode)
  if (/pre-tool hook|Plan mode is on|Plan mode is read-only/i.test(clipped)) {
    return { category: 'guardrail_block', subtype: 'PLAN_MODE_HOOK' };
  }
  if ((/hook/i.test(clipped) && /拦截|blocked|deny|denied|禁止/i.test(clipped)) || /受保护文件/.test(clipped)) {
    return { category: 'guardrail_block', subtype: 'HOOK_DENY' };
  }
  if (/sandbox:\s*file access denied/i.test(clipped)) {
    return { category: 'guardrail_block', subtype: 'SANDBOX_DENIED' };
  }

  // 2. User cancellation / abort
  if (status === 'CANCELED' || status === 'CANCELLED' || /tool call aborted|cancelled by user|user declined/i.test(clipped)) {
    return { category: 'user_cancel', subtype: 'USER_CANCEL' };
  }

  // 3. Protocol friction (pre-read guard, stale read, edit target mismatch, binary read guard, task state)
  if (/file changed since it was read/i.test(clipped) || (/file has not been read/i.test(clipped) && /re-read the file/i.test(clipped))) {
    return { category: 'protocol_friction', subtype: 'FS_STALE_VERSION' };
  }
  if (/file has not been read/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'FS_NOT_OBSERVED' };
  }
  if (/file no longer exists/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'FS_FILE_VANISHED' };
  }
  if (/old_string was not found|String to replace not found|target content not found in the file/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'EDIT_TARGET_NOT_FOUND' };
  }
  if (/Found \d+ matches of the string to replace/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'EDIT_NOT_UNIQUE' };
  }
  if (/old_string and new_string are exactly the same/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'EDIT_NOOP' };
  }
  if (/appears to be a binary file/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'READ_BINARY' };
  }
  if (/file does not exist|no such file or directory/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'FILE_NOT_FOUND' };
  }
  if (/task is not running/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'TASK_NOT_RUNNING' };
  }
  if (/already exists/i.test(clipped)) {
    return { category: 'protocol_friction', subtype: 'FILE_ALREADY_EXISTS' };
  }

  // 4. Upstream service / API / malformed call
  if (/tool call timed out|timed out after \d+ms/i.test(clipped)) {
    return { category: 'service_error', subtype: 'TOOL_TIMEOUT' };
  }
  if (/HTTP [45]\d\d|fetch failed|ECONNREFUSED/i.test(clipped)) {
    return { category: 'service_error', subtype: 'WEB_FETCH_ERROR' };
  }
  if (/503 Service Unavailable|No capacity available|API error \(attempt|streamGenerateContent|Malformed function call|ECONNRESET|ETIMEDOUT/i.test(clipped)) {
    return { category: 'service_error', subtype: 'SERVICE_OR_API_ERROR' };
  }

  return { category: 'other_error', subtype: `OTHER_${String(toolName || 'UNKNOWN').toUpperCase()}` };
}

/**
 * Classify Antigravity ERROR_MESSAGE events safely without preserving raw URLs/paths.
 */
export function classifySystemError(rawText) {
  const s = typeof rawText === 'string' ? rawText : '';
  if (/unexpected EOF|\bEOF\b/i.test(s)) {
    return 'stream_eof';
  }
  if (/write tcp|read tcp|wsarecv|wsasend|ECONNRESET|connection reset|broken pipe/i.test(s)) {
    return 'tcp_disconnect';
  }
  if (/503|No capacity|overloaded|429|RESOURCE_EXHAUSTED/i.test(s)) {
    return 'api_503_or_quota';
  }
  if (/Malformed function call|improperly formatted function call/i.test(s)) {
    return 'malformed_function_call';
  }
  if (/API error \(attempt|streamGenerateContent/i.test(s)) {
    return 'api_stream_retry';
  }
  return 'other_system_error';
}
