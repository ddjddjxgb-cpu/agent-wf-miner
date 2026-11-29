import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadAntigravitySessions } from '../src/adapters/antigravity.mjs';
import { loadDshSessions } from '../src/adapters/dsh.mjs';
import { buildReport } from '../src/aggregate.mjs';
import {
  assertPublicSafe,
  extractSensitivePathTokens,
  ModelMapper,
  scanForLeaks,
} from '../src/sanitize.mjs';

test('Adversarial sanitization gate: MUST block username, paths, WSL UNC, UUID, internal codenames, endpoints & custom terms', () => {
  const uname = os.userInfo().username;
  const vectors = [
    { name: 'os_username', payload: `Session owner ${uname} ran script` },
    { name: 'win_path', payload: 'Error reading C:\\Users\\sample\\file.txt' },
    { name: 'posix_path', payload: 'Located at /home/alice/workplace/code' },
    { name: 'wsl_unc_path', payload: 'From \\\\wsl.localhost\\Ubuntu\\home\\sampleuser\\.dsh' },
    { name: 'raw_uuid', payload: 'conv 12345678-1234-1234-1234-123456789abc failed' },
    { name: 'internal_model_v', payload: 'Switched to gemini-4-samplecodename-high' },
    { name: 'internal_opus_v', payload: 'Used claude-opus-5-5-high for planning' },
    { name: 'internal_endpoint', payload: 'POST https://daily-cloudcode-pa.googleapis.com/v1internal:stream' },
    { name: 'dynamic_project', payload: 'Working on secret-client-proj today' },
    { name: 'custom_redact_term', payload: 'Author ID 2699999999 submitted' },
  ];

  const dynamicTerms = ['secret-client-proj', '2699999999'];

  for (const v of vectors) {
    const res = scanForLeaks(v.payload, { dynamicTerms, username: uname });
    assert.equal(res.ok, false, `Gate failed to catch vector: ${v.name}`);
    assert.throws(
      () => assertPublicSafe([{ name: `${v.name}.md`, content: v.payload }], { dynamicTerms, username: uname }),
      /Public sanitization gate blocked output/,
      `assertPublicSafe did not throw for ${v.name}`,
    );
  }
});

test('extractSensitivePathTokens dynamically extracts Windows & WSL usernames from paths', () => {
  const tokens = extractSensitivePathTokens([
    'C:\\Users\\alice_test\\.gemini\\antigravity\\brain',
    '\\\\wsl.localhost\\Ubuntu\\home\\bob_wsl\\.dsh',
    '/home/carol_linux/.dsh',
  ]);
  assert.ok(tokens.includes('alice_test'));
  assert.ok(tokens.includes('bob_wsl'));
  assert.ok(tokens.includes('carol_linux'));
});

test('ModelMapper strips internal tokens deterministically', () => {
  const mapper = new ModelMapper({
    'gemini-4-samplealpha-high': 50,
    'gemini-4-samplealpha-xhigh': 20,
    'gemini-4-samplebeta-high': 15,
    'gemini-3.8-flash-high': 10,
    'claude-opus-5-5-high': 5,
    'deepseek-flash': 30,
  });
  assert.equal(mapper.toPublicLabel('gemini-4-samplealpha-high'), 'gemini-tierA-high');
  assert.equal(mapper.toPublicLabel('gemini-4-samplealpha-xhigh'), 'gemini-tierA-xhigh');
  assert.equal(mapper.toPublicLabel('gemini-4-samplebeta-high'), 'gemini-tierB-high');
  assert.equal(mapper.toPublicLabel('gemini-3.8-flash-high'), 'gemini-fast-high');
  assert.equal(mapper.toPublicLabel('claude-opus-5-5-high'), 'claude-frontier-high');
  assert.equal(mapper.toPublicLabel('deepseek-flash'), 'deepseek-flash');
  assert.ok(mapper.remappedRawModels.has('gemini-4-samplealpha-high'));
});

function discoverAvailableDshRoots() {
  if (process.env.WF_MINER_TEST_DSH_ROOTS) {
    return process.env.WF_MINER_TEST_DSH_ROOTS.split(';').filter(Boolean);
  }
  const roots = [process.env.DSH_HOME || 'D:\\soft\\dsh'];
  const wslHome = '\\\\wsl.localhost\\Ubuntu\\home';
  if (existsSync(wslHome)) {
    try {
      for (const ent of readdirSync(wslHome, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const cand = join(wslHome, ent.name, '.dsh');
        if (existsSync(cand)) roots.push(cand);
      }
    } catch {
      // Ignore inaccessible WSL home during offline tests
    }
  }
  return roots;
}

test('Real --public artifacts (if present) pass full sanitization gate with 0 hits', () => {
  const pubDir = join(process.cwd(), 'out', 'public');
  const files = ['report.json', 'report.md', 'dashboard.html']
    .map((name) => ({ name, path: join(pubDir, name) }))
    .filter((f) => existsSync(f.path));

  if (files.length === 0) return;

  const agyRoot = join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const dshRoots = discoverAvailableDshRoots();
  const agy = loadAntigravitySessions(agyRoot);
  const dsh = loadDshSessions(dshRoots);
  const pathTerms = extractSensitivePathTokens([agyRoot, ...dshRoots]);
  const { dynamicDenylist } = buildReport({
    antigravitySessions: agy.sessions,
    dshSessions: dsh.sessions,
    mode: 'public',
    extraRedactTerms: pathTerms,
  });

  const entries = files.map((f) => ({ name: f.name, content: readFileSync(f.path, 'utf8') }));
  const res = assertPublicSafe(entries, { dynamicTerms: dynamicDenylist });
  assert.equal(res.hits, 0);
});
