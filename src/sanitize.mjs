import os from 'node:os';

const GENERIC_PROJECT_ALLOWLIST = new Set([
  'unknown', 'code', 'docs', 'test', 'tests', 'learn', 'life', 'src', 'web', 'app', 'data',
  'agent-wf-miner', 'desktop', 'downloads', 'documents', 'backups', 'workplace', 'projects',
]);

/**
 * Deterministic structural model bucketing:
 * Maps raw model names into public tier/family labels without ever embedding
 * unannounced internal codenames in source code.
 */
export class ModelMapper {
  constructor(stepCountsByRawModel = {}) {
    this.remappedRawModels = new Set();
    this.seriesTokens = new Set();
    this.tierMap = new Map();

    // Rank unknown gemini series tokens by descending step count (tie-break alphabetically)
    const seriesTotals = new Map();
    for (const [raw, cnt] of Object.entries(stepCountsByRawModel)) {
      const series = ModelMapper.extractGeminiSeries(raw);
      if (series) {
        seriesTotals.set(series, (seriesTotals.get(series) ?? 0) + cnt);
      }
    }
    const ranked = [...seriesTotals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    ranked.forEach(([series], idx) => {
      const letter = String.fromCharCode(65 + (idx % 26));
      const suffix = idx >= 26 ? String(Math.floor(idx / 26)) : '';
      this.tierMap.set(series, `tier${letter}${suffix}`);
      this.seriesTokens.add(series);
    });
  }

  static extractGeminiSeries(raw) {
    if (typeof raw !== 'string') return null;
    const low = raw.toLowerCase();
    if (!low.startsWith('gemini-')) return null;
    if (low.includes('orchestrator') || low.includes('flash')) return null;
    const m = low.match(/^gemini-[0-9.]+-([a-z0-9]+)/);
    return m ? m[1] : null;
  }

  toPublicLabel(raw) {
    if (!raw || raw === 'unknown' || raw === '(none)') return 'unknown';
    const low = String(raw).toLowerCase().trim();

    let label;
    if (low === 'deepseek-flash' || low === 'minimax-m3') {
      label = low;
    } else if (low.startsWith('deepseek-') && low.includes('vision')) {
      label = 'deepseek-vision';
    } else if (low.startsWith('deepseek-')) {
      label = 'deepseek-other';
    } else if (low.startsWith('claude-')) {
      const effort = low.endsWith('-xhigh') ? '-xhigh' : (low.endsWith('-high') ? '-high' : '');
      label = `claude-frontier${effort}`;
    } else if (low.startsWith('gemini-')) {
      if (low.includes('orchestrator')) {
        label = 'gemini-orchestrator';
      } else if (low.includes('flash')) {
        const effort = low.endsWith('-xhigh') ? '-xhigh' : (low.endsWith('-high') ? '-high' : '');
        label = `gemini-fast${effort}`;
      } else {
        const series = ModelMapper.extractGeminiSeries(low);
        const tier = series ? (this.tierMap.get(series) ?? 'other') : 'other';
        const hasTiered = low.includes('-tiered-') ? '-tiered' : '';
        const effort = low.endsWith('-xhigh') ? '-xhigh' : (low.endsWith('-high') ? '-high' : '');
        label = `gemini-${tier}${hasTiered}${effort}`;
      }
    } else {
      label = 'other-model';
    }

    if (label !== low) {
      this.remappedRawModels.add(raw);
    }
    return label;
  }
}

/**
 * Sanitize skill names for public output: keep clean lowercase ASCII slugs,
 * anonymize anything unusual or containing non-ASCII characters.
 */
export function createSkillSanitizer(mode) {
  const customMap = new Map();
  let customIdx = 0;
  return (rawName) => {
    const clean = String(rawName || 'unknown').trim().toLowerCase().replace(/\s+/g, '-');
    if (mode === 'local') return clean;
    if (/^[a-z0-9][a-z0-9_-]{0,36}$/.test(clean)) return clean;
    if (!customMap.has(clean)) {
      customIdx += 1;
      customMap.set(clean, `custom_skill_${String(customIdx).padStart(2, '0')}`);
    }
    return customMap.get(clean);
  };
}

/**
 * Collect runtime dynamic denylist from parsed raw sessions so the final gate
 * can prove zero raw project names, raw session IDs, or remapped model strings leak.
 */
export function buildDynamicDenylist(sessions, modelMapper, extraTerms = []) {
  const terms = new Set();

  for (const s of sessions) {
    if (s.rawId && s.rawId.length >= 8) {
      terms.add(s.rawId);
      terms.add(s.rawId.slice(0, 8));
    }
    const proj = String(s.rawProject || '').trim();
    if (proj.length >= 4 && !GENERIC_PROJECT_ALLOWLIST.has(proj.toLowerCase())) {
      terms.add(proj);
      for (const seg of proj.split(/[/\\]/)) {
        if (seg.length >= 5 && !GENERIC_PROJECT_ALLOWLIST.has(seg.toLowerCase())) {
          terms.add(seg);
        }
      }
    }
  }

  if (modelMapper) {
    for (const rm of modelMapper.remappedRawModels) {
      if (rm && rm.length >= 6) terms.add(rm);
    }
  }

  const envTerms = process.env.WF_MINER_REDACT_TERMS ?? '';
  for (const t of envTerms.split(/[,;]/)) {
    const trimmed = t.trim();
    if (trimmed.length >= 2) terms.add(trimmed);
  }
  for (const t of extraTerms) {
    const trimmed = String(t || '').trim();
    if (trimmed.length >= 2) terms.add(trimmed);
  }

  return [...terms];
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract OS/WSL usernames dynamically from CLI root path arguments so personal
 * account directories (Windows Users/<name> or WSL home/<name>) are blocked
 * by assertPublicSafe without ever hardcoding them in source code.
 */
export function extractSensitivePathTokens(paths = []) {
  const skip = new Set(['public', 'default', 'default user', 'all users', 'shared']);
  const tokens = new Set();
  for (const p of paths) {
    const s = String(p || '');
    for (const m of s.matchAll(/(?:^|[\\/])(?:Users|home)[\\/]([^\\/\s"']+)/gi)) {
      const seg = m[1].trim();
      if (seg.length >= 3 && !skip.has(seg.toLowerCase())) {
        tokens.add(seg);
      }
    }
  }
  return [...tokens];
}

/**
 * Scan generated text for any privacy or secret/codename leaks.
 */
export function scanForLeaks(text, { dynamicTerms = [], username = os.userInfo().username } = {}) {
  const hits = [];
  const src = String(text ?? '');

  const addMatch = (rule, matchText) => {
    hits.push({ rule, snippet: String(matchText).slice(0, 60) });
  };

  // 1. OS username (boundary-checked)
  if (username && username.length >= 3) {
    const reUser = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(username)}(?![A-Za-z0-9])`, 'gi');
    for (const m of src.matchAll(reUser)) addMatch('os_username', m[0]);
  }

  // 2. Absolute local paths / WSL UNC / file URIs
  const pathPatterns = [
    ['win_path', /[A-Za-z]:\\(?:Users|soft|ai[\s_-]|backups|Program Files)/gi],
    ['wsl_unc_path', /\\\\wsl(?:\.localhost|\$)[\\/][^\\\s"']+/gi],
    ['posix_home_path', /[\\/]home[\\/][A-Za-z0-9._-]+/gi],
    ['file_uri', /file:\/\/\//gi],
  ];
  for (const [rule, re] of pathPatterns) {
    for (const m of src.matchAll(re)) addMatch(rule, m[0]);
  }

  // 3. Raw UUIDs
  for (const m of src.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi)) {
    addMatch('raw_uuid', m[0]);
  }

  // 4. Internal API endpoints & unmapped versioned internal model strings
  const internalPatterns = [
    ['internal_endpoint', /cloudcode-pa\.googleapis\.com|v1internal/gi],
    ['internal_model_versioned', /\b(?:gemini-[4-9](?:\.[0-9]+)?|gemini-3\.[5-9]|claude-opus-[5-9]|opus-[5-9]|deepseek-v[4-9]-[a-z0-9-]*exp)\b/gi],
  ];
  for (const [rule, re] of internalPatterns) {
    for (const m of src.matchAll(re)) addMatch(rule, m[0]);
  }

  // 5. Dynamic corpus & user-supplied denylist
  for (const term of dynamicTerms) {
    if (!term) continue;
    const isAsciiToken = /^[A-Za-z0-9_.-]+$/.test(term);
    const re = isAsciiToken
      ? new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(term)}(?![A-Za-z0-9_])`, 'gi')
      : new RegExp(escapeRegExp(term), 'g');
    const m = src.match(re);
    if (m) addMatch('dynamic_denylist', `${term.slice(0, 12)}... (x${m.length})`);
  }

  return { ok: hits.length === 0, hits };
}

/**
 * Gate check for `--public` artifacts. Throws an Error if any file fails scanForLeaks.
 */
export function assertPublicSafe(fileEntries, context = {}) {
  const allHits = [];
  for (const { name, content } of fileEntries) {
    const res = scanForLeaks(content, context);
    if (!res.ok) {
      for (const h of res.hits) {
        allHits.push({ file: name, ...h });
      }
    }
  }
  if (allHits.length > 0) {
    const summary = allHits
      .slice(0, 10)
      .map((h) => `[${h.file}] ${h.rule}`)
      .join('; ');
    const err = new Error(`Public sanitization gate blocked output (${allHits.length} hits): ${summary}`);
    err.hits = allHits;
    throw err;
  }
  return { checkedFiles: fileEntries.length, hits: 0 };
}
