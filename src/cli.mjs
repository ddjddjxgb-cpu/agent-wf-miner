#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAntigravitySessions } from './adapters/antigravity.mjs';
import { loadDshSessions } from './adapters/dsh.mjs';
import { buildReport } from './aggregate.mjs';
import { renderHtml } from './render/html.mjs';
import { renderJson } from './render/json.mjs';
import { renderMarkdown } from './render/markdown.mjs';
import { assertPublicSafe, extractSensitivePathTokens } from './sanitize.mjs';

const DEFAULT_AGY_ROOT = join(os.homedir(), '.gemini', 'antigravity', 'brain');
const DEFAULT_DSH_ROOT = process.env.DSH_HOME || 'D:\\soft\\dsh';

export function parseCliArgs(argv) {
  let mode = 'public';
  let agyRoot = DEFAULT_AGY_ROOT;
  const dshRoots = [];
  let outDir = null;
  let emitHtml = true;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--public') mode = 'public';
    else if (a === '--local') mode = 'local';
    else if (a === '--no-html') emitHtml = false;
    else if (a === '--agy-root' && i + 1 < argv.length) agyRoot = argv[++i];
    else if (a === '--dsh-root' && i + 1 < argv.length) dshRoots.push(argv[++i]);
    else if (a === '--out' && i + 1 < argv.length) outDir = argv[++i];
    else if (a === '--help' || a === '-h') {
      return { help: true };
    }
  }

  return {
    help: false,
    mode,
    agyRoot,
    dshRoots: dshRoots.length ? dshRoots : [DEFAULT_DSH_ROOT],
    outDir: resolve(outDir || join('out', mode)),
    emitHtml,
  };
}

export function runPipeline(opts) {
  const agyRes = loadAntigravitySessions(opts.agyRoot);
  const dshRes = loadDshSessions(opts.dshRoots);
  const pathRedactTerms = extractSensitivePathTokens([opts.agyRoot, ...(opts.dshRoots ?? [])]);
  const extraRedactTerms = [...new Set([...(opts.extraRedactTerms ?? []), ...pathRedactTerms])];

  const { report, dynamicDenylist } = buildReport({
    antigravitySessions: agyRes.sessions,
    dshSessions: dshRes.sessions,
    mode: opts.mode,
    extraRedactTerms,
  });

  const jsonStr = renderJson(report);
  const mdStr = renderMarkdown(report);
  const filesToWrite = [
    { name: 'report.json', content: jsonStr },
    { name: 'report.md', content: mdStr },
  ];
  if (opts.emitHtml) {
    filesToWrite.push({ name: 'dashboard.html', content: renderHtml(report) });
  }

  let gateResult = null;
  if (opts.mode === 'public') {
    gateResult = assertPublicSafe(filesToWrite, { dynamicTerms: dynamicDenylist });
  }

  mkdirSync(opts.outDir, { recursive: true });
  for (const f of filesToWrite) {
    writeFileSync(join(opts.outDir, f.name), f.content, 'utf8');
  }

  return {
    report,
    dynamicDenylist,
    gateResult,
    agyStats: agyRes.stats,
    dshStats: dshRes.stats,
    writtenFiles: filesToWrite.map((f) => join(opts.outDir, f.name)),
  };
}

// Execute only when invoked as CLI entry
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node src/cli.mjs [--public|--local] [--agy-root <dir>] [--dsh-root <dir>] [--out <dir>] [--no-html]');
    process.exit(0);
  }
  const res = runPipeline(opts);
  const dm = res.report.platforms.dsh.mainOnly;
  const da = res.report.platforms.dsh.all;
  const am = res.report.platforms.antigravity.mainOnly;
  const aa = res.report.platforms.antigravity.all;
  console.log(`[agent-wf-miner] mode=${opts.mode} out=${opts.outDir}`);
  console.log(`  DSH mainOnly        : ${dm.overview.sessions} sessions, ${dm.overview.events} events, ${dm.overview.toolCalls} tool calls, cacheHit=${dm.tokens.cacheHitRateOfInputPct}%`);
  console.log(`  DSH all             : ${da.overview.sessions} sessions (${da.overview.roles.seeded ?? 0} seeded), ${da.overview.events} events, ${da.overview.toolCalls} tool calls, cacheHit=${da.tokens.cacheHitRateOfInputPct}%`);
  console.log(`  Antigravity mainOnly: ${am.overview.sessions} sessions, ${am.overview.events} events, ${am.overview.toolCalls} tool calls, cacheHit=${am.tokens.cacheHitRateOfInputPct}%`);
  console.log(`  Antigravity all     : ${aa.overview.sessions} sessions (${aa.overview.roles.subagent ?? 0} subagent), ${aa.overview.events} events, ${aa.overview.toolCalls} tool calls, cacheHit=${aa.tokens.cacheHitRateOfInputPct}%`);
  if (res.gateResult) {
    console.log(`  SanitizeGate: PASS (${res.gateResult.checkedFiles} files, 0 leaks)`);
  }
}
