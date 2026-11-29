function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render a zero-external-request, single-file offline HTML dashboard with
 * inline SVG charts, Antigravity 4-dim cache attribution, Skill polarization,
 * and an interactive Main-Only (default) / All-Sessions view switcher.
 */
export function renderHtml(report) {
  const safeJson = JSON.stringify(report).replace(/<\/script/gi, '<\\/script');
  const badgeText = report.mode === 'public' ? 'PUBLIC 脱敏已校验' : 'LOCAL 本地复盘版';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agent-wf-miner · 双平台 Agent 工作流实测看板</title>
<style>
  :root {
    --bg: #f6f7f9;
    --card: #ffffff;
    --ink: #111827;
    --muted: #5b6472;
    --line: #e2e6ee;
    --dsh: #0f766e;
    --dsh-soft: #ccfbf1;
    --agy: #2563eb;
    --agy-soft: #dbeafe;
    --warn: #d97706;
    --danger: #dc2626;
    --ok: #15803d;
    --purple: #7c3aed;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
    line-height: 1.5;
  }
  .wrap { max-width: 1220px; margin: 0 auto; padding: 24px 20px 56px; }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding-bottom: 18px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 20px;
  }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  .sub { font-size: 13px; color: var(--muted); }
  .controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .badge {
    font-size: 12px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 999px;
    background: #dcfce7;
    color: #166534;
    border: 1px solid #bbf7d0;
  }
  .seg {
    display: inline-flex;
    background: #e9edf4;
    padding: 3px;
    border-radius: 8px;
  }
  .seg button {
    border: 0;
    background: transparent;
    padding: 6px 14px;
    font-size: 13px;
    font-weight: 600;
    color: var(--muted);
    border-radius: 6px;
    cursor: pointer;
  }
  .seg button.active {
    background: var(--card);
    color: var(--ink);
    box-shadow: 0 1px 2px rgba(0,0,0,0.08);
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
    gap: 14px;
    margin-bottom: 20px;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 16px 18px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); font-weight: 600; }
  .kpi-pair { display: flex; justify-content: space-between; align-items: baseline; margin-top: 8px; gap: 8px; }
  .kpi-val { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .tag-dsh { color: var(--dsh); }
  .tag-agy { color: var(--agy); }
  .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 8px; }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(520px, 1fr));
    gap: 16px;
    margin-bottom: 18px;
  }
  @media (max-width: 600px) { .grid-2 { grid-template-columns: 1fr; } }
  h2 { font-size: 15px; margin: 0 0 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); margin-bottom: 10px; }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
  svg { width: 100%; height: auto; display: block; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
  th { font-size: 12px; color: var(--muted); font-weight: 600; background: #fafbfc; }
  td.num, th.num { text-align: right; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 5px; font-size: 11px; font-weight: 600; }
  .pill-dsh { background: var(--dsh-soft); color: var(--dsh); }
  .pill-agy { background: var(--agy-soft); color: var(--agy); }
  .bounds { background: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 14px 18px; font-size: 13px; color: #78350f; }
  .bounds ul { margin: 8px 0 0; padding-left: 18px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>agent-wf-miner · 双平台 Agent 工作流实测看板</h1>
      <div class="sub">生成于 ${escapeHtml(report.generatedAt)} · Schema v${escapeHtml(report.schemaVersion)} · 默认「仅主会话」公平口径 · 零外链离线单文件</div>
    </div>
    <div class="controls">
      <span class="badge">${escapeHtml(badgeText)}</span>
      <div class="seg" role="tablist" aria-label="会话视角切换">
        <button id="btn-main" class="active" data-view="mainOnly" type="button">仅主会话</button>
        <button id="btn-all" data-view="all" type="button">全部会话</button>
      </div>
    </div>
  </header>

  <section class="kpi-grid" id="kpi-grid"></section>

  <section class="grid-2">
    <div class="card">
      <h2><span>1. Token 构成与输入缓存命中率</span><span class="sub">H1</span></h2>
      <div class="legend">
        <span><i class="dot" style="background:#0f766e"></i>缓存读 (Cache Read)</span>
        <span><i class="dot" style="background:#f59e0b"></i>未命中输入</span>
        <span><i class="dot" style="background:#6366f1"></i>输出 (Output)</span>
      </div>
      <div id="chart-tokens"></div>
      <div id="note-tokens" class="kpi-sub"></div>
    </div>

    <div class="card">
      <h2><span>2. Antigravity 缓存未命中四维归因拆账</span><span class="sub">H1 深度</span></h2>
      <div class="legend">
        <span><i class="dot" style="background:#dc2626"></i>跨模型切换</span>
        <span><i class="dot" style="background:#ea580c"></i>停顿衰减 (>1m)</span>
        <span><i class="dot" style="background:#0f766e"></i>同模型快步 (&lt;1m)</span>
        <span><i class="dot" style="background:#64748b"></i>冷启动 / Checkpoint</span>
      </div>
      <div id="chart-cache-attr"></div>
      <div id="note-cache-attr" class="kpi-sub"></div>
    </div>
  </section>

  <section class="grid-2">
    <div class="card">
      <h2><span>3. 读写工具失败率与错误归因拆分</span><span class="sub">H2 · H3</span></h2>
      <div class="legend">
        <span><i class="dot" style="background:#16a34a"></i>护栏拦截</span>
        <span><i class="dot" style="background:#64748b"></i>用户取消</span>
        <span><i class="dot" style="background:#d97706"></i>协议摩擦</span>
        <span><i class="dot" style="background:#dc2626"></i>服务/API</span>
        <span><i class="dot" style="background:#9333ea"></i>其他</span>
      </div>
      <div id="chart-errors"></div>
      <div id="note-errors" class="kpi-sub"></div>
    </div>

    <div class="card">
      <h2><span>4. Skill 两极分化：具象任务 vs 反本能纪律</span><span class="sub">H4</span></h2>
      <div class="legend">
        <span><i class="dot" style="background:#2563eb"></i>显式触发 / 点名加载</span>
        <span><i class="dot" style="background:#0f766e"></i>Agent 无提示主动拉取</span>
      </div>
      <div id="chart-skills"></div>
      <div id="note-skills" class="kpi-sub"></div>
    </div>
  </section>

  <section class="card" style="margin-bottom:18px;">
    <h2><span>5. 会话事件规模分布与运行稳定性对比</span><span class="sub">H5 · H6</span></h2>
    <div class="grid-2" style="margin-bottom:0;">
      <div>
        <div class="legend">
          <span><i class="dot" style="background:#0f766e"></i>DSH</span>
          <span><i class="dot" style="background:#2563eb"></i>Antigravity</span>
        </div>
        <div id="chart-scale"></div>
        <div id="note-scale" class="kpi-sub"></div>
      </div>
      <div id="table-stability"></div>
    </div>
  </section>

  <section class="card" style="margin-bottom:18px;">
    <h2><span>6. 双平台工具调用与模型明细对照</span><span id="view-label" class="sub">当前视角：仅主会话</span></h2>
    <div class="grid-2" style="margin-bottom:0;">
      <div id="table-tools"></div>
      <div id="table-models"></div>
    </div>
  </section>

  <section class="bounds">
    <strong>统计口径边界声明（必读）</strong>
    <ul id="boundaries-list"></ul>
  </section>
</div>

<script id="report-data" type="application/json">${safeJson}</script>
<script>
(function () {
  const report = JSON.parse(document.getElementById('report-data').textContent);
  let currentView = 'mainOnly';

  const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
  const fmtM = (n) => {
    const v = Number(n || 0);
    if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
    if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
    return fmtInt(v);
  };
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function renderKpis(dsh, agy) {
    const dshDisc = (dsh.skills.byKind && dsh.skills.byKind.discipline) || { proactiveRatePct: 0, explicitEffective: 0, proactiveLoads: 0 };
    const agyDisc = (agy.skills.byKind && agy.skills.byKind.discipline) || { proactiveRatePct: 0, explicitEffective: 0, proactiveLoads: 0 };
    const items = [
      {
        label: '会话数 / 事件总量',
        dsh: fmtInt(dsh.overview.sessions) + ' 会话',
        agy: fmtInt(agy.overview.sessions) + ' 会话',
        sub: 'DSH ' + fmtInt(dsh.overview.events) + ' 事件 · AGY ' + fmtInt(agy.overview.events) + ' 事件'
      },
      {
        label: '输入缓存命中率 (Cache Hit)',
        dsh: dsh.tokens.cacheHitRateOfInputPct.toFixed(1) + '%',
        agy: agy.tokens.cacheHitRateOfInputPct.toFixed(1) + '%',
        sub: '总计 DSH ' + fmtM(dsh.tokens.total) + ' · AGY ' + fmtM(agy.tokens.total) + ' tokens'
      },
      {
        label: '写 / 读工具失败率倍差',
        dsh: (dsh.tools.readVsWrite.writeToReadRatio ?? 'N/A') + 'x',
        agy: (agy.tools.readVsWrite.writeToReadRatio ?? 'N/A') + 'x',
        sub: '协议错误率 DSH ' + dsh.overview.protocolErrorRatePct.toFixed(2) + '% · AGY ' + agy.overview.protocolErrorRatePct.toFixed(2) + '%'
      },
      {
        label: 'Shell 非零退出码率',
        dsh: dsh.tools.shell.nonZeroExitRatePct.toFixed(1) + '%',
        agy: agy.tools.shell.nonZeroExitRatePct.toFixed(1) + '%',
        sub: 'DSH ' + dsh.tools.shell.nonZeroExitCount + '/' + dsh.tools.shell.calls + ' · AGY ' + agy.tools.shell.nonZeroExitCount + '/' + agy.tools.shell.calls
      },
      {
        label: '纪律型 Skill 主动率',
        dsh: dshDisc.proactiveRatePct.toFixed(0) + '%',
        agy: agyDisc.proactiveRatePct.toFixed(0) + '%',
        sub: '显式/自主：DSH ' + dshDisc.explicitEffective + '/' + dshDisc.proactiveLoads + ' · AGY ' + agyDisc.explicitEffective + '/' + agyDisc.proactiveLoads
      }
    ];

    document.getElementById('kpi-grid').innerHTML = items.map((it) => (
      '<div class="card">' +
        '<div class="kpi-label">' + esc(it.label) + '</div>' +
        '<div class="kpi-pair">' +
          '<div><span class="pill pill-dsh">DSH</span> <span class="kpi-val tag-dsh">' + esc(it.dsh) + '</span></div>' +
          '<div><span class="pill pill-agy">AGY</span> <span class="kpi-val tag-agy">' + esc(it.agy) + '</span></div>' +
        '</div>' +
        '<div class="kpi-sub">' + esc(it.sub) + '</div>' +
      '</div>'
    )).join('');
  }

  function renderTokensChart(dsh, agy) {
    const rows = [
      { name: 'DSH', t: dsh.tokens },
      { name: 'Antigravity', t: agy.tokens }
    ];
    const W = 540, H = 148;
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-label="Token 构成对比">';
    rows.forEach((r, idx) => {
      const y = 18 + idx * 64;
      const tot = Math.max(r.t.total, 1);
      const wCache = (r.t.cacheRead / tot) * 390;
      const wUncached = (r.t.uncachedInput / tot) * 390;
      const wOut = Math.max(0, 390 - wCache - wUncached);
      svg += '<text x="0" y="' + (y + 15) + '" font-size="12" font-weight="600" fill="#111827">' + esc(r.name) + '</text>';
      svg += '<rect x="92" y="' + y + '" width="' + wCache.toFixed(1) + '" height="22" fill="#0f766e" rx="2"/>';
      svg += '<rect x="' + (92 + wCache).toFixed(1) + '" y="' + y + '" width="' + wUncached.toFixed(1) + '" height="22" fill="#f59e0b"/>';
      svg += '<rect x="' + (92 + wCache + wUncached).toFixed(1) + '" y="' + y + '" width="' + wOut.toFixed(1) + '" height="22" fill="#6366f1" rx="2"/>';
      svg += '<text x="536" y="' + (y + 15) + '" font-size="11" font-weight="600" fill="#374151" text-anchor="end">' + r.t.cacheHitRateOfInputPct.toFixed(1) + '%</text>';
      svg += '<text x="92" y="' + (y + 39) + '" font-size="11" fill="#5b6472">缓存读 ' + r.t.pctOfTotal.cacheRead.toFixed(1) + '% · 未命中 ' + r.t.pctOfTotal.uncachedInput.toFixed(1) + '% · 输出 ' + r.t.pctOfTotal.output.toFixed(1) + '%</text>';
    });
    svg += '</svg>';
    document.getElementById('chart-tokens').innerHTML = svg;
    const think = agy.thinking ? ('AGY Thinking 覆盖 ' + agy.thinking.coveragePct.toFixed(1) + '% 规划步（' + fmtM(agy.thinking.totalChars) + ' 字符）') : '';
    document.getElementById('note-tokens').textContent = 'AGY 会话内多模型切换率：' + agy.models.multiModelSwitchRatePct.toFixed(1) + '% · ' + think;
  }

  function renderCacheAttributionChart(agy) {
    const ca = agy.cacheAttribution;
    if (!ca || !ca.buckets || !ca.buckets.length) {
      document.getElementById('chart-cache-attr').innerHTML = '<div class="kpi-sub">无 Antigravity 规划步数据</div>';
      document.getElementById('note-cache-attr').textContent = '';
      return;
    }
    const labels = {
      after_model_switch: '跨模型切换',
      same_model_gap_gt_5m: '同模型停顿 >5m',
      same_model_gap_1_5m: '同模型停顿 1–5m',
      same_model_fast_lt_1m: '同模型连续 <1m',
      first_step: '会话首步冷启动',
      after_checkpoint: 'Checkpoint 后重置'
    };
    const colors = {
      after_model_switch: '#dc2626',
      same_model_gap_gt_5m: '#ea580c',
      same_model_gap_1_5m: '#d97706',
      same_model_fast_lt_1m: '#0f766e',
      first_step: '#64748b',
      after_checkpoint: '#94a3b8'
    };
    const maxShare = Math.max(...ca.buckets.map((b) => b.uncachedSharePct || 0), 1);
    const W = 540, H = 192;
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-label="Antigravity 缓存未命中归因">';
    ca.buckets.forEach((b, i) => {
      const y = 8 + i * 30;
      const barW = Math.max((b.uncachedSharePct / maxShare) * 215, b.steps > 0 ? 3 : 0);
      svg += '<text x="0" y="' + (y + 13) + '" font-size="11" fill="#111827">' + esc(labels[b.bucket] || b.bucket) + '</text>';
      svg += '<rect x="132" y="' + y + '" width="' + barW.toFixed(1) + '" height="18" fill="' + (colors[b.bucket] || '#64748b') + '" rx="3"/>';
      svg += '<text x="358" y="' + (y + 13) + '" font-size="11" fill="#374151">未命中 ' + b.uncachedSharePct.toFixed(1) + '% · 命中 ' + b.cacheHitPct.toFixed(1) + '%</text>';
    });
    svg += '</svg>';
    document.getElementById('chart-cache-attr').innerHTML = svg;

    const auto = ca.modelSwitchBreakdown.planExecAuto;
    const man = ca.modelSwitchBreakdown.manualSelection;
    const orchAll = ca.sessionProfiles.orchestratorAll;
    const orchPe = ca.sessionProfiles.orchestratorPlanExec;
    const orchRt = ca.sessionProfiles.orchestratorRouted;
    const drops = ca.fastStepDropsLt50;
    const topPred = drops.byPredecessor[0];
    document.getElementById('note-cache-attr').textContent =
      'Plan/Exec 自动切换 ' + auto.steps + ' 步吃掉 ' + auto.uncachedShareOfAllPct.toFixed(1) + '% 未命中输入（手动切模型仅 ' + man.steps + ' 步/' + man.uncachedShareOfAllPct.toFixed(1) + '%）；' +
      'Orchestrator 合计 ' + orchAll.sessions + ' 会话（双模型接力 ' + orchPe.sessions + ' / 单路由 ' + orchRt.sessions + '）占未命中 ' + orchAll.uncachedSharePct.toFixed(1) + '%（接力组命中 ' + orchPe.cacheHitPct.toFixed(1) + '% vs 单路由 ' + orchRt.cacheHitPct.toFixed(1) + '%）；' +
      '<1m 快步掉破50%共 ' + drops.total + ' 步' +
      (topPred ? '（' + topPred.count + '/' + drops.total + ' 紧随 ' + topPred.type + '）' : '') + '。';
  }

  function renderErrorsChart(dsh, agy) {
    const rwMax = Math.max(
      dsh.tools.readVsWrite.readErrorRatePct,
      dsh.tools.readVsWrite.writeErrorRatePct,
      agy.tools.readVsWrite.readErrorRatePct,
      agy.tools.readVsWrite.writeErrorRatePct,
      1
    );
    const attrColors = {
      guardrail_block: '#16a34a',
      user_cancel: '#64748b',
      protocol_friction: '#d97706',
      service_error: '#dc2626',
      other_error: '#9333ea'
    };
    const W = 540, H = 185;
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-label="读写失败率与归因对比">';
    const bars = [
      { label: 'DSH 读', val: dsh.tools.readVsWrite.readErrorRatePct, color: '#14b8a6' },
      { label: 'DSH 写', val: dsh.tools.readVsWrite.writeErrorRatePct, color: '#0f766e' },
      { label: 'AGY 读', val: agy.tools.readVsWrite.readErrorRatePct, color: '#60a5fa' },
      { label: 'AGY 写', val: agy.tools.readVsWrite.writeErrorRatePct, color: '#2563eb' }
    ];
    bars.forEach((b, i) => {
      const y = 8 + i * 24;
      const w = (b.val / rwMax) * 320;
      svg += '<text x="0" y="' + (y + 13) + '" font-size="11" fill="#111827">' + b.label + '</text>';
      svg += '<rect x="65" y="' + y + '" width="' + Math.max(w, 2).toFixed(1) + '" height="16" fill="' + b.color + '" rx="3"/>';
      svg += '<text x="' + (72 + Math.max(w, 2)).toFixed(1) + '" y="' + (y + 13) + '" font-size="11" fill="#374151">' + b.val.toFixed(2) + '%</text>';
    });
    const attrs = [
      { name: 'DSH 归因', arr: dsh.tools.failureAttribution, tot: dsh.overview.protocolErrors },
      { name: 'AGY 归因', arr: agy.tools.failureAttribution, tot: agy.overview.protocolErrors }
    ];
    attrs.forEach((a, idx) => {
      const y = 118 + idx * 32;
      let x = 65;
      svg += '<text x="0" y="' + (y + 14) + '" font-size="11" font-weight="600" fill="#111827">' + a.name + '</text>';
      const tot = Math.max(a.tot, 1);
      for (const seg of a.arr) {
        if (!seg.count) continue;
        const w = (seg.count / tot) * 380;
        svg += '<rect x="' + x.toFixed(1) + '" y="' + y + '" width="' + w.toFixed(1) + '" height="18" fill="' + (attrColors[seg.category] || '#999') + '"/>';
        x += w;
      }
      svg += '<text x="455" y="' + (y + 14) + '" font-size="11" fill="#374151">' + a.tot + ' 次</text>';
    });
    svg += '</svg>';
    document.getElementById('chart-errors').innerHTML = svg;
    document.getElementById('note-errors').textContent =
      '协议错误外另计 Shell 非零退出码：DSH ' + dsh.tools.shell.nonZeroExitCount + '/' + dsh.tools.shell.calls + '（' + dsh.tools.shell.nonZeroExitRatePct.toFixed(1) + '%），AGY ' + agy.tools.shell.nonZeroExitCount + '/' + agy.tools.shell.calls + '（' + agy.tools.shell.nonZeroExitRatePct.toFixed(1) + '%）';
  }

  function renderSkillsChart(dsh, agy) {
    const dk = dsh.skills.byKind || { domain_task: { explicitEffective: 0, proactiveLoads: 0, proactiveRatePct: 0 }, discipline: { explicitEffective: 0, proactiveLoads: 0, proactiveRatePct: 0 } };
    const ak = agy.skills.byKind || { domain_task: { explicitEffective: 0, proactiveLoads: 0, proactiveRatePct: 0 }, discipline: { explicitEffective: 0, proactiveLoads: 0, proactiveRatePct: 0 } };
    const rows = [
      { label: 'DSH · 具象/任务型', st: dk.domain_task },
      { label: 'DSH · 反本能纪律', st: dk.discipline },
      { label: 'AGY · 具象/内置型', st: ak.domain_task },
      { label: 'AGY · 反本能纪律', st: ak.discipline }
    ];
    const maxV = Math.max(...rows.flatMap((r) => [r.st.explicitEffective || 0, r.st.proactiveLoads || 0]), 1);
    const W = 540, H = 172;
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-label="Skill 两极分化对比">';
    rows.forEach((r, idx) => {
      const y = 10 + idx * 40;
      const wExp = ((r.st.explicitEffective || 0) / maxV) * 205;
      const wPro = ((r.st.proactiveLoads || 0) / maxV) * 205;
      svg += '<text x="0" y="' + (y + 18) + '" font-size="11" font-weight="600" fill="#111827">' + esc(r.label) + '</text>';
      svg += '<rect x="130" y="' + (y + 2) + '" width="' + Math.max(wExp, r.st.explicitEffective ? 3 : 0).toFixed(1) + '" height="11" fill="#2563eb" rx="2"/>';
      svg += '<rect x="130" y="' + (y + 16) + '" width="' + Math.max(wPro, r.st.proactiveLoads ? 3 : 0).toFixed(1) + '" height="11" fill="#0f766e" rx="2"/>';
      svg += '<text x="348" y="' + (y + 18) + '" font-size="11" fill="#374151">显式 ' + r.st.explicitEffective + ' · 自主 ' + r.st.proactiveLoads + '（主动 ' + r.st.proactiveRatePct.toFixed(0) + '%）</text>';
    });
    svg += '</svg>';
    document.getElementById('chart-skills').innerHTML = svg;
    document.getElementById('note-skills').textContent =
      '已剔除源码/归档误读 SKILL.md：DSH ' + dsh.skills.nonInstalledSkillReadsExcluded + ' 次 · AGY ' + agy.skills.nonInstalledSkillReadsExcluded + ' 次（仅计真实 skill 与已安装目录）';
  }

  function renderScaleAndStability(dsh, agy) {
    const keys = [
      { k: 'lt50', label: '<50' },
      { k: 'b50_199', label: '50-199' },
      { k: 'b200_499', label: '200-499' },
      { k: 'ge500', label: '500+' }
    ];
    const maxB = Math.max(
      ...keys.map((x) => dsh.scale.sizeBuckets[x.k] || 0),
      ...keys.map((x) => agy.scale.sizeBuckets[x.k] || 0),
      1
    );
    const W = 520, H = 150;
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-label="会话规模分布">';
    keys.forEach((item, idx) => {
      const gx = 30 + idx * 120;
      const vd = dsh.scale.sizeBuckets[item.k] || 0;
      const va = agy.scale.sizeBuckets[item.k] || 0;
      const hd = (vd / maxB) * 95;
      const ha = (va / maxB) * 95;
      svg += '<rect x="' + gx + '" y="' + (115 - hd).toFixed(1) + '" width="34" height="' + hd.toFixed(1) + '" fill="#0f766e" rx="3"/>';
      svg += '<text x="' + (gx + 17) + '" y="' + (110 - hd).toFixed(1) + '" font-size="11" text-anchor="middle" fill="#0f766e">' + vd + '</text>';
      svg += '<rect x="' + (gx + 40) + '" y="' + (115 - ha).toFixed(1) + '" width="34" height="' + ha.toFixed(1) + '" fill="#2563eb" rx="3"/>';
      svg += '<text x="' + (gx + 57) + '" y="' + (110 - ha).toFixed(1) + '" font-size="11" text-anchor="middle" fill="#2563eb">' + va + '</text>';
      svg += '<text x="' + (gx + 37) + '" y="136" font-size="11" text-anchor="middle" fill="#5b6472">' + item.label + ' 事件</text>';
    });
    svg += '</svg>';
    document.getElementById('chart-scale').innerHTML = svg;
    document.getElementById('note-scale').textContent =
      '事件 P50/P90/Max：DSH ' + dsh.scale.events.p50 + '/' + dsh.scale.events.p90 + '/' + dsh.scale.events.max +
      ' · AGY ' + agy.scale.events.p50 + '/' + agy.scale.events.p90 + '/' + agy.scale.events.max;

    const ds = dsh.stability || { serverRestartCount: 0, sessionsWithServerRestart: 0, systemErrorsTotal: 0, sessionsWithSystemError: 0, systemErrorsByType: [] };
    const as = agy.stability || { serverRestartCount: 0, sessionsWithServerRestart: 0, systemErrorsTotal: 0, sessionsWithSystemError: 0, systemErrorsByType: [] };
    const formatSys = (arr) => arr.length ? arr.map((x) => esc(x.type) + '=' + x.count).join(' · ') : '0';
    document.getElementById('table-stability').innerHTML =
      '<table><thead><tr><th>稳定性观测（H6）</th><th class="num">DSH</th><th class="num">Antigravity</th></tr></thead><tbody>' +
      '<tr><td>系统 / 网络重试异常</td><td class="num">' + fmtInt(ds.systemErrorsTotal) + ' 次（' + ds.sessionsWithSystemError + ' 会话）</td><td class="num">' + fmtInt(as.systemErrorsTotal) + ' 次（' + as.sessionsWithSystemError + ' 会话）</td></tr>' +
      '<tr><td>服务端重启中断通知</td><td class="num">' + fmtInt(ds.serverRestartCount) + '</td><td class="num">' + fmtInt(as.serverRestartCount) + ' 次（' + as.sessionsWithServerRestart + ' 会话）</td></tr>' +
      '<tr><td>上下文压缩事件数</td><td class="num">' + fmtInt(dsh.overview.compactions) + '</td><td class="num">' + fmtInt(agy.overview.compactions) + '</td></tr>' +
      '<tr><td>异常细分构成</td><td class="num"><code>' + formatSys(ds.systemErrorsByType) + '</code></td><td class="num"><code>' + formatSys(as.systemErrorsByType) + '</code></td></tr>' +
      '</tbody></table>';
  }

  function renderTables(dsh, agy) {
    const dshCats = Object.fromEntries(dsh.tools.byCategory.map((x) => [x.category, x]));
    const agyCats = Object.fromEntries(agy.tools.byCategory.map((x) => [x.category, x]));
    const cats = [...new Set([...Object.keys(dshCats), ...Object.keys(agyCats)])];

    document.getElementById('table-tools').innerHTML =
      '<table><thead><tr><th>工具类别</th><th class="num">DSH 调用(错率)</th><th class="num">AGY 调用(错率)</th></tr></thead><tbody>' +
      cats.map((c) => {
        const dc = dshCats[c] || { calls: 0, errorRatePct: 0 };
        const ac = agyCats[c] || { calls: 0, errorRatePct: 0 };
        return '<tr><td><code>' + esc(c) + '</code></td>' +
          '<td class="num">' + fmtInt(dc.calls) + ' (' + dc.errorRatePct.toFixed(1) + '%)</td>' +
          '<td class="num">' + fmtInt(ac.calls) + ' (' + ac.errorRatePct.toFixed(1) + '%)</td></tr>';
      }).join('') +
      '</tbody></table>';

    const mRows = [
      ...dsh.models.stepsByModel.map((m) => ({ plat: 'DSH', cls: 'pill-dsh', ...m })),
      ...agy.models.stepsByModel.map((m) => ({ plat: 'AGY', cls: 'pill-agy', ...m }))
    ];
    document.getElementById('table-models').innerHTML =
      '<table><thead><tr><th>平台</th><th>模型公开归类</th><th class="num">步数</th><th class="num">占比</th></tr></thead><tbody>' +
      mRows.map((r) =>
        '<tr><td><span class="pill ' + r.cls + '">' + r.plat + '</span></td>' +
        '<td><code>' + esc(r.model) + '</code></td>' +
        '<td class="num">' + fmtInt(r.steps) + '</td>' +
        '<td class="num">' + r.pct.toFixed(1) + '%</td></tr>'
      ).join('') +
      '</tbody></table>';
  }

  function renderAll() {
    const dsh = report.platforms.dsh[currentView];
    const agy = report.platforms.antigravity[currentView];
    document.getElementById('view-label').textContent = '当前视角：' + (currentView === 'all' ? '全部会话（含 seeded / subagent）' : '仅主会话（主口径）');
    renderKpis(dsh, agy);
    renderTokensChart(dsh, agy);
    renderCacheAttributionChart(agy);
    renderErrorsChart(dsh, agy);
    renderSkillsChart(dsh, agy);
    renderScaleAndStability(dsh, agy);
    renderTables(dsh, agy);
  }

  document.getElementById('boundaries-list').innerHTML = report.boundaries.map((b) => '<li>' + esc(b) + '</li>').join('');
  document.getElementById('btn-all').addEventListener('click', () => {
    currentView = 'all';
    document.getElementById('btn-all').classList.add('active');
    document.getElementById('btn-main').classList.remove('active');
    renderAll();
  });
  document.getElementById('btn-main').addEventListener('click', () => {
    currentView = 'mainOnly';
    document.getElementById('btn-main').classList.add('active');
    document.getElementById('btn-all').classList.remove('active');
    renderAll();
  });

  renderAll();
})();
</script>
</body>
</html>
`;
}
