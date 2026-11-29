import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import {
  bumpSkillMetric,
  classifyTool,
  classifyToolFailure,
  extractShellExitCode,
  extractSlashCommands,
  normalizeSkillSlug,
} from '../classify.mjs';
import { createEmptySession, PLATFORMS } from '../schema.mjs';

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const INSTALLED_DSH_SKILL_RE = /(?:^|[\\/])\.(?:dsh|claude|agents|gemini|codex)[\\/].*skills[\\/]+([^\\/"']+)[\\/]+SKILL\.md/i;

/**
 * Decode concatenated zstd frames from a DSH `.jsonl.zstd` container.
 */
export function decodeZstdFrames(buf) {
  const starts = [];
  let i = 0;
  for (;;) {
    const at = buf.indexOf(ZSTD_MAGIC, i);
    if (at < 0) break;
    starts.push(at);
    i = at + 4;
  }
  const out = [];
  let truncatedFrames = 0;
  for (let k = 0; k < starts.length; k += 1) {
    const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
    try {
      out.push(zstdDecompressSync(buf.subarray(starts[k], end)));
    } catch {
      truncatedFrames += 1;
    }
  }
  return {
    text: Buffer.concat(out).toString('utf8'),
    frames: starts.length,
    truncatedFrames,
  };
}

function decodeCwdSlug(cwdName) {
  let clean = String(cwdName || '')
    .replace(/^--/, '')
    .replace(/--$/, '')
    .replace(/~0020/g, ' ');
  // Strip POSIX home/<user> prefix so personal WSL usernames never become rawProject
  clean = clean.replace(/^home-[^-]+(?:-(.+))?$/i, (_, rest) => rest || 'home');
  // Normalize e.g. D-workspace-workplace-demo-proj -> demo-proj or workplace
  const parts = clean.split('-').filter(Boolean);
  if (clean.includes('workplace-')) {
    return clean.split('workplace-').pop() || clean;
  }
  return parts.length > 2 ? parts.slice(-2).join('-') : (clean || 'unknown');
}

function extractCallId(e) {
  const direct = e.data?.message?.source?.callId ?? e.data?.callId;
  if (typeof direct === 'string' && direct) return direct;
  const content = e.data?.message?.content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part?.id === 'string' && part.id) return part.id;
      const args = typeof part?.arguments === 'string' ? part.arguments : '';
      const m = args.match(/"(?:callId|id)"\s*:\s*"([^"]+)"/);
      if (m) return m[1];
    }
  }
  const raw = JSON.stringify(e.data ?? {});
  const m = raw.match(/"(call_[A-Za-z0-9_]+)"/);
  return m ? m[1] : '';
}

function extractResultText(e) {
  const content = e.data?.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let s = '';
  for (const part of content) {
    if (!part) continue;
    if (Array.isArray(part.content)) {
      for (const inner of part.content) {
        if (typeof inner?.text === 'string') s += inner.text;
      }
    } else if (typeof part.text === 'string') {
      s += part.text;
    }
  }
  return s;
}

function resultIsError(e) {
  if (e.type === 'tool/result/error') return true;
  if (e.data?.message?.isError === true || e.data?.isError === true) return true;
  const content = e.data?.message?.content;
  return Array.isArray(content) && content.some((p) => p?.isError === true);
}

function extractUserText(e) {
  const c = e.data?.content ?? e.data?.message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.filter((p) => p?.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
  }
  return '';
}

function extractToolArgsStr(e) {
  const c = e.data?.message?.content;
  if (Array.isArray(c)) {
    return c.map((p) => (typeof p?.arguments === 'string' ? p.arguments : JSON.stringify(p?.arguments ?? ''))).join(' ');
  }
  if (typeof e.data?.arguments === 'string') return e.data.arguments;
  return JSON.stringify(e.data?.arguments ?? '');
}

function extractSkillArgName(argsStr) {
  if (typeof argsStr === 'string' && argsStr.trim()) {
    try {
      const parsed = JSON.parse(argsStr);
      const raw = parsed?.name ?? parsed?.skill ?? parsed?.skillName;
      if (typeof raw === 'string' && raw.trim()) return normalizeSkillSlug(raw);
    } catch {
      // Fallback regex when arguments payload is truncated or concatenated
    }
    const sm = argsStr.match(/"(?:name|skill|skillName)"\s*:\s*"([^"]+)"/i);
    if (sm) return normalizeSkillSlug(sm[1]);
  }
  return 'unknown';
}

function loadProjcache(projcacheDir, sessionDirName) {
  if (!projcacheDir || !existsSync(projcacheDir)) return null;
  const base = sessionDirName.replace(/^session-/, '');
  for (const cand of [sessionDirName, base, `session-${base}`]) {
    const p = join(projcacheDir, `${cand}.json`);
    if (existsSync(p)) {
      try {
        return JSON.parse(readFileSync(p, 'utf8')).record ?? null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Load all DSH sessions across one or more DSH root directories.
 * Prefers `session.v4.jsonl.zstd` over `session.v3.jsonl.zstd`.
 * Strictly read-only.
 */
export function loadDshSessions(dshRoots) {
  const roots = Array.isArray(dshRoots) ? dshRoots : [dshRoots];
  const sessions = [];
  let scannedDirs = 0;
  let truncatedFramesTotal = 0;
  let parseErrors = 0;

  for (let rootIdx = 0; rootIdx < roots.length; rootIdx += 1) {
    const root = roots[rootIdx];
    if (!root) continue;
    const sourceTag = `dsh_root_${rootIdx + 1}`;
    const sessionsRoot = join(root, 'sessions');
    const projcacheDir = join(root, 'storages', 'session_projcache', 'sessions');
    if (!existsSync(sessionsRoot)) continue;

    for (const cwdDir of readdirSync(sessionsRoot, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      const cwdPath = join(sessionsRoot, cwdDir.name);
      for (const sDir of readdirSync(cwdPath, { withFileTypes: true }).filter((d) => d.isDirectory())) {
        const sPath = join(cwdPath, sDir.name);
        const v4Path = join(sPath, 'session.v4.jsonl.zstd');
        const v3Path = join(sPath, 'session.v3.jsonl.zstd');
        const logPath = existsSync(v4Path) ? v4Path : (existsSync(v3Path) ? v3Path : null);
        if (!logPath) continue;

        scannedDirs += 1;
        const logVersion = logPath === v4Path ? 'v4' : 'v3';
        let decoded;
        try {
          decoded = decodeZstdFrames(readFileSync(logPath));
        } catch {
          parseErrors += 1;
          continue;
        }
        truncatedFramesTotal += decoded.truncatedFrames;

        const pc = loadProjcache(projcacheDir, sDir.name);
        const rows = pc?.rows ?? {};
        const isSeeded = pc?.identity?.isSeeded === true;

        const session = createEmptySession({
          platform: PLATFORMS.DSH,
          rawId: sDir.name.replace(/^session-/, ''),
          rawProject: decodeCwdSlug(cwdDir.name),
          sessionRole: isSeeded ? 'seeded' : 'main',
          subagentType: isSeeded ? 'seeded' : null,
          logVersion,
          sourceTag,
        });

        const callIdToTool = new Map();
        let tMin = Infinity;
        let tMax = 0;
        let currentTurnExplicitSkills = new Set();
        let lastUserTextLower = '';

        for (const line of decoded.text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          let e;
          try {
            e = JSON.parse(line);
          } catch {
            parseErrors += 1;
            continue;
          }

          session.eventCount += 1;
          if (typeof e.time === 'number') {
            if (e.time < tMin) tMin = e.time;
            if (e.time > tMax) tMax = e.time;
          }

          const t = e.type ?? '';
          if (t === 'turn/start') session.turnCount += 1;
          if (t === 'compaction/start') session.compactionCount += 1;
          if (t === 'hook/invoked') session.tools.hookInvokedCount += 1;
          if (t === 'llm/retry') {
            session.tools.systemErrorCounts.llm_retry = (session.tools.systemErrorCounts.llm_retry ?? 0) + 1;
            continue;
          }

          if (t === 'user/message') {
            session.userMsgCount += 1;
            const uTxt = extractUserText(e);
            lastUserTextLower = uTxt.toLowerCase();
            currentTurnExplicitSkills = new Set(extractSlashCommands(uTxt, { lineStartOnly: true }));
            for (const sk of currentTurnExplicitSkills) {
              bumpSkillMetric(session, sk, 'explicitTriggers', { scope: 'dsh_skill' });
            }
            continue;
          }

          if (t === 'assistant/message') {
            session.assistantStepCount += 1;
            continue;
          }

          if (t === 'tool/call') {
            const name = e.data?.name ?? 'unknown';
            const cat = classifyTool(name);
            session.tools.callsTotal += 1;
            session.tools.callsByTool[name] = (session.tools.callsByTool[name] ?? 0) + 1;
            session.tools.callsByCategory[cat] = (session.tools.callsByCategory[cat] ?? 0) + 1;
            if (cat === 'shell') session.tools.shellCalls += 1;

            const cid = extractCallId(e);
            if (cid) callIdToTool.set(cid, { name, cat });

            const argsStr = extractToolArgsStr(e);
            if (name === 'skill') {
              const sk = extractSkillArgName(argsStr);
              const isExplicit =
                currentTurnExplicitSkills.has(sk) ||
                (sk !== 'unknown' && lastUserTextLower.includes(sk));
              bumpSkillMetric(session, sk, isExplicit ? 'explicitLoads' : 'proactiveLoads', { scope: 'dsh_skill' });
            } else if (name === 'read' && /SKILL\.md/i.test(argsStr)) {
              const sm = argsStr.match(INSTALLED_DSH_SKILL_RE);
              if (sm) {
                const sk = normalizeSkillSlug(sm[1]);
                const isExplicit =
                  currentTurnExplicitSkills.has(sk) ||
                  (sk !== 'unknown' && lastUserTextLower.includes(sk));
                bumpSkillMetric(session, sk, isExplicit ? 'explicitLoads' : 'proactiveLoads', { scope: 'dsh_skill' });
              } else {
                session.skills.nonInstalledSkillReadsExcluded += 1;
              }
            }
            continue;
          }

          if (t === 'tool/result' || t === 'tool/result/error') {
            const cid = e.data?.message?.source?.callId ?? e.data?.message?.toolCallId ?? '';
            const mapped = callIdToTool.get(cid);
            const toolName = mapped?.name ?? '(unknown)';
            const toolCat = mapped?.cat ?? 'other';
            const body = extractResultText(e);

            if (toolCat === 'shell') {
              const exitCode = extractShellExitCode(PLATFORMS.DSH, body);
              if (exitCode !== null && exitCode !== 0) {
                session.tools.shellNonZeroCount += 1;
              }
            }

            if (resultIsError(e)) {
              const { category, subtype } = classifyToolFailure(PLATFORMS.DSH, toolName, body);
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
        }

        if (Number.isFinite(tMin) && tMax >= tMin) {
          session.startedAtMs = tMin;
          session.endedAtMs = tMax;
          session.durationMs = tMax - tMin;
        }

        // Token totals from projcache (authoritative billing records)
        const tok = rows.tokenUsage?.val?.totals ?? {};
        session.tokens.projcacheHit = Boolean(pc);
        session.tokens.uncachedInput = tok.uncachedInputTokens ?? 0;
        session.tokens.cacheRead = tok.cacheReadTokens ?? 0;
        session.tokens.cacheWrite = tok.cacheWriteTokens ?? 0;
        session.tokens.output = tok.outputTokens ?? 0;

        // Model from projcache
        const rawModel = rows.modelSelection?.val?.lastUsed?.model || 'unknown';
        session.models.primaryRawModel = rawModel;
        const stepCount = Math.max(session.assistantStepCount, 1);
        session.models.stepsByRawModel[rawModel] = stepCount;
        session.models.sequence = [rawModel];
        session.models.distinctCount = rawModel === 'unknown' ? 0 : 1;

        sessions.push(session);
      }
    }
  }

  sessions.sort((a, b) => (a.startedAtMs ?? 0) - (b.startedAtMs ?? 0));
  return {
    sessions,
    stats: {
      scannedDirs,
      parsedSessions: sessions.length,
      truncatedFramesTotal,
      parseErrors,
    },
  };
}
