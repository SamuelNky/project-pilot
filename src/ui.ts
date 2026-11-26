import { State, Entry, Status, Health, StepScore } from './types';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const STATUS: Record<Status, string> = { done: 'Done', in_progress: 'In progress', todo: 'To do', blocked: 'Blocked' };
const HEALTH: Record<Health, [string, string]> = {
  works: ['Working', 'up'], incomplete: ['Incomplete', 'wr'], broken: ['Broken', 'dn'], unverified: ['Unverified', ''], none: ['No code', ''],
};
const healthChip = (h?: Health, _noTest?: boolean) => { const [l, c] = HEALTH[h ?? 'unverified']; return `<span class="chip ${c}">${l}</span>`; };
const capNote = (sc: StepScore) => {
  if (sc.raw === undefined || sc.raw <= sc.percent) return '';
  const broken = sc.health === 'broken';
  const why = broken ? 'a test is failing' : 'no test has proven it works yet';
  const fix = broken ? 'Fix it, then re-run the tests.' : 'Run its tests to unlock it.';
  return `<div class="cap">🔒 Capped at ${sc.percent}% (estimated: ${sc.raw}%): ${why}. ${fix}</div>`;
};
const testBtn = (id: string, sc: StepScore) =>
  sc.testFiles?.length && sc.raw !== undefined && sc.raw > sc.percent
    ? `<button class="btn sm" data-msg="tests:${esc(id)}" title="${esc(sc.testFiles.join(', '))}">▶ Run this step's tests (${sc.testFiles.length})</button>`
    : '';
const pendingIds = (cur: Entry, plan: State['plan']) =>
  plan.steps.filter((st) => { const sc = cur.steps[st.id]; return sc && sc.raw !== undefined && sc.raw > sc.percent && sc.testFiles?.length; }).map((st) => st.id);
const pendingBtn = (cur: Entry, plan: State['plan'], where: 'foot' | 'side') => {
  const n = pendingIds(cur, plan).length;
  if (!n) return '';
  return `<button class="${where === 'side' ? 'btn p' : ''}" data-msg="tests:pending" title="Runs only the tests of capped steps (70% waiting for tests, or 50% with a failing test)">▶ Run tests for capped steps (${n})</button>`;
};
const problems = (sc: StepScore): string[] => {
  const out: string[] = [];
  for (const c of sc.checks ?? []) {
    if (c.ok === false) out.push(`❌ ${esc(c.label)}${c.detail ? ` — <i>${esc(c.detail)}</i>` : ''}`);
    else if (c.ok === null) out.push(`⏳ ${esc(c.label)}${c.detail ? ` — <i>${esc(c.detail)}</i>` : ''}`);
  }
  if (sc.raw !== undefined && sc.raw > sc.percent) out.push(`🔒 Capped at ${sc.percent}% (estimated ${sc.raw}%): ${sc.health === 'broken' ? 'a test is failing' : 'no test has proven it works yet'}`);
  if (sc.health === 'incomplete') out.push('⚠️ TODOs or stubs remain in the code');
  if (sc.health === 'none') out.push('⚠️ No code found for this step yet');
  return out;
};
const VERDICT: Record<string, string> = { on_track: 'On track', at_risk: 'At risk', off_track: 'Off track' };

const CSS = `
:root{--bg:#18181b;--side:#131315;--card:#1d1d21;--card2:#151518;--bd:#2b2b31;--tx:#d4d4d8;--mu:#8b8b94;
--blue:#6ea8fe;--green:#4cc38a;--gold:#e5b13a;--orange:#e07b53;--red:#e5534b;--teal:#4fb8a0}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:13px/1.5 var(--vscode-font-family,system-ui,sans-serif)}
.app{display:grid;grid-template-columns:210px minmax(0,1fr);min-height:100vh}
aside{background:var(--side);border-right:1px solid var(--bd);display:flex;flex-direction:column;padding:12px 8px;position:sticky;top:0;height:100vh}
.brand{padding:4px 8px 12px;border-bottom:1px solid var(--bd);margin-bottom:8px}
.brand b{color:var(--gold);font-size:14px;display:block}.brand span{color:var(--mu);font-size:11px;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.sec{font-size:10px;letter-spacing:.12em;color:var(--mu);padding:12px 8px 4px;font-weight:600}
nav button{all:unset;display:flex;justify-content:space-between;align-items:center;width:calc(100% - 16px);padding:6px 8px;border-radius:5px;cursor:pointer;color:var(--tx)}
nav button:hover{background:#ffffff0d}nav button.on{background:#243342}
.badge{background:#3b7ca8;color:#fff;border-radius:10px;font-size:10px;padding:0 7px;font-weight:600}
.foot{margin-top:auto;display:flex;flex-direction:column;gap:6px;padding:8px}
.foot button,.btn{background:#2a2a30;color:var(--tx);border:1px solid var(--bd);border-radius:5px;padding:6px 10px;cursor:pointer;font:inherit}
.foot button:hover,.btn:hover{background:#34343b}.btn.p{background:#3b7ca8;border-color:#3b7ca8;color:#fff}
.mu{color:var(--mu);font-size:11px}
main{padding:22px 26px;max-width:1200px;width:100%;min-width:0;overflow-wrap:anywhere}
h1{font-size:20px;margin:0 0 4px;font-weight:600}h2{font-size:15px;margin:26px 0 8px;font-weight:600}
.sub{color:var(--mu);margin:0 0 14px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:14px 0}
.tile{background:var(--card);border:1px solid var(--bd);border-radius:6px;padding:14px;text-align:center}
.tile .v{font-size:26px;font-weight:600}.tile .l{font-size:10px;letter-spacing:.1em;color:var(--mu);text-transform:uppercase}
.card{background:var(--card);border:1px solid var(--bd);border-radius:6px;padding:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.sc{display:flex;gap:12px}.sc .t{flex:1;min-width:0}.sc b{display:block}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 8px}
.chip{font-size:10px;padding:1px 7px;border-radius:9px;background:#2a2a30;font-weight:600}
.up{color:var(--green);background:#4cc38a22}.dn{color:var(--red);background:#e5534b22}
.lbl{font-size:11px;font-weight:600}
.wr{color:var(--gold);background:#e5b13a22}
.sm{padding:2px 8px;font-size:11px;margin-top:8px}
.cap{margin-top:6px;font-size:11px;color:var(--gold)}
details summary{cursor:pointer;font-weight:600}details ul{margin-top:8px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:800px){.two{grid-template-columns:1fr}}
ul{margin:0;padding-left:18px}li{margin:4px 0}
.bar{height:6px;background:#2a2a30;border-radius:3px;overflow:hidden;margin:6px 0}.bar>i{display:block;height:100%}
.tl{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--bd)}
.tl:last-child{border:0}.sha{font-family:var(--vscode-editor-font-family,monospace);color:var(--blue)}
.flash{animation:fl 1.4s}@keyframes fl{0%,60%{box-shadow:0 0 0 2px var(--blue)}100%{box-shadow:0 0 0 0 transparent}}
.how2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px}@media(max-width:800px){.how2{grid-template-columns:1fr}}.how2>div{background:var(--card2);border:1px solid var(--bd);border-radius:6px;padding:10px 12px}.how2 ul{margin:6px 0}
.how{display:grid;grid-template-columns:110px 1fr;gap:8px 14px;align-items:start;margin-top:10px}.how .chip{justify-self:start;white-space:nowrap}
.track{position:relative;height:10px;border-radius:5px;margin:22px 4px 14px;background:#2a2a30}.seg{position:absolute;top:0;height:100%;opacity:.8}.seg:first-child{border-radius:5px 0 0 5px}.seg:nth-child(3){border-radius:0 5px 5px 0}.mk{position:absolute;top:-20px;transform:translateX(-50%);font-size:14px}
.legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:6px}.legend>div{background:var(--card2);border:1px solid var(--bd);border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:2px}.em{font-size:18px}
.foot .p{background:#3b7ca8;border-color:#3b7ca8;color:#fff}.more summary{cursor:pointer;color:var(--mu);font-size:11px;padding:2px 0}.more button{display:block;width:100%;margin-top:6px}
.pg{display:none}.pg.on{display:block}
#busy{display:none;position:fixed;top:0;left:210px;right:0;background:#3b7ca8;color:#fff;padding:6px 26px;z-index:9}
code{background:#2a2a30;padding:1px 5px;border-radius:3px;font-size:11px}
`;

const color = (p: number) => (p >= 90 ? 'var(--green)' : p >= 60 ? 'var(--teal)' : p >= 30 ? 'var(--gold)' : 'var(--orange)');

function ring(p: number, size = 56): string {
  const r = 24, c = 2 * Math.PI * r;
  return `<svg width="${size}" height="${size}" viewBox="0 0 60 60" style="flex:none">
<circle cx="30" cy="30" r="${r}" fill="none" stroke="#2a2a30" stroke-width="5"/>
<circle cx="30" cy="30" r="${r}" fill="none" stroke="${color(p)}" stroke-width="5" stroke-linecap="round"
 stroke-dasharray="${(c * p) / 100} ${c}" transform="rotate(-90 30 30)"/>
<text x="30" y="35" text-anchor="middle" font-size="15" font-weight="600" fill="${color(p)}">${p}</text></svg>`;
}

function delta(cur: number, prev?: number): string {
  if (prev === undefined) return '<span class="chip">new</span>';
  const d = cur - prev;
  if (d === 0) return '<span class="chip">= vs previous</span>';
  return `<span class="chip ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : ''}${d} vs previous</span>`;
}

function barChart(h: Entry[]): string {
  const data = h.slice(-30);
  const W = 800, H = 220, L = 34, B = 26, T = 8;
  const bw = (W - L) / data.length;
  const y = (p: number) => T + (H - B - T) * (1 - p / 100);
  const grid = [0, 25, 50, 75, 100]
    .map((g) => `<line x1="${L}" x2="${W}" y1="${y(g)}" y2="${y(g)}" stroke="#2b2b31"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="10" fill="#8b8b94">${g}</text>`)
    .join('');
  const bars = data
    .map((e, i) => {
      const x = L + i * bw + bw * 0.15;
      return `<rect x="${x}" y="${y(e.overall)}" width="${bw * 0.7}" height="${H - B - y(e.overall)}" fill="#4fb8a0" opacity=".85"><title>${esc(e.sha)} · ${e.overall}% · ${esc(e.subject)}</title></rect>
<text x="${x + bw * 0.35}" y="${H - 10}" text-anchor="middle" font-size="9" fill="#8b8b94">${esc(e.sha.slice(0, 5))}</text>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${grid}${bars}</svg>`;
}

function spark(vals: number[]): string {
  if (vals.length < 2) return '';
  const w = 200, h = 28;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - (v / 100) * h}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="28" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="#6ea8fe" stroke-width="2"/></svg>`;
}

function shell(inner: string, side: string): string {
  const nonce = Math.random().toString(36).slice(2);
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${CSS}</style></head><body><div id="busy">Analyzing…</div>${inner.replace('%%SIDE%%', side)}
<script nonce="${nonce}">
const v=acquireVsCodeApi();const st=v.getState()||{page:'dashboard'};
function show(p){document.querySelectorAll('.pg').forEach(e=>e.classList.toggle('on',e.id==='pg-'+p));
document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.page===p));v.setState({page:p});}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>show(b.dataset.page));
document.querySelectorAll('[data-msg]').forEach(b=>b.onclick=()=>v.postMessage(b.dataset.msg));
document.querySelectorAll('.stepcard').forEach(c=>c.onclick=e=>{if(e.target.closest('button'))return;show('steps');const t=document.getElementById('st-'+c.dataset.go);if(t){t.scrollIntoView({block:'start'});t.classList.add('flash');setTimeout(()=>t.classList.remove('flash'),1400);}});
document.querySelectorAll('.ptog').forEach(b=>b.onclick=e=>{const l=b.parentElement.querySelector('.plist');const open=l.style.display==='none';l.style.display=open?'block':'none';b.textContent=(open?'Hide problems (':'Show problems (')+b.dataset.n+')';});
window.addEventListener('message',e=>{const b=document.getElementById('busy');if(e.data&&e.data.busy){b.textContent=e.data.busy;b.style.display='block';}});
show(document.getElementById('pg-'+st.page)?st.page:'dashboard');
</script></body></html>`;
}

export function renderMessage(text: string, button?: { label: string; msg: string }): string {
  return shell(
    `<div style="padding:40px;max-width:560px"><h1>Project Pilot</h1><p class="sub">${esc(text)}</p>
${button ? `<button class="btn p" data-msg="${esc(button.msg)}">${esc(button.label)}</button>` : ''}
<p class="mu" style="margin-top:18px">API key: command “Project Pilot: Set Anthropic API key”.</p></div>`,
    ''
  );
}

export function renderDashboard(s: State): string {
  const { plan, history } = s;
  const cur = history[history.length - 1];
  const prev = history[history.length - 2];
  const doneCount = plan.steps.filter((st) => (cur.steps[st.id]?.percent ?? 0) >= 100).length;

  const side = `<aside>
<div class="brand"><b>Project Pilot</b><span title="${esc(plan.goal)}">${esc(plan.goal)}</span></div>
<nav>
<div class="sec">OBSERVE</div>
<button data-page="dashboard">Dashboard</button>
<button data-page="timeline">Timeline <span class="badge">${history.length}</span></button>
<div class="sec">MEASURE</div>
<button data-page="steps">Steps <span class="badge">${plan.steps.length}</span></button>
</nav>
<div class="foot">
<span class="mu">Last analyzed commit: <span class="sha">${esc(cur.sha.slice(0, 7))}</span><br>${esc(cur.date)}</span>
<span class="mu">Source : ${esc(cur.provider === 'local' ? 'local measures' : cur.provider)} · ${cur.refined} step(s) via AI</span>
${pendingBtn(cur, plan, 'foot')}
<button class="p" data-msg="analyze" title="Re-scores only the steps whose code changed">Analyze</button>
<details class="more"><summary>More</summary>
<button data-msg="full" title="Re-scores every step with AI, even unchanged ones">Re-score everything</button>
<button data-msg="replan" title="Rebuilds the list of steps from your CLAUDE.md goal">Rebuild steps from goal</button>
</details>
</div></aside>`;

  const stepCards = plan.steps
    .map((st) => {
      const sc = cur.steps[st.id] ?? { percent: 0, status: 'todo' as Status, note: '' };
      return `<div class="card stepcard" data-go="${esc(st.id)}" title="Click for details" style="cursor:pointer"><div class="sc">${ring(sc.percent)}<div class="t"><b>${esc(st.name)}</b>
<span class="lbl" style="color:${color(sc.percent)}">${esc(STATUS[sc.status])}</span>
<div class="chips">${healthChip(sc.health, sc.noTest)} ${delta(sc.percent, prev?.steps[st.id]?.percent)}</div>
<div class="mu">${esc(sc.note)}</div>${capNote(sc)}<div>${testBtn(st.id, sc)}</div><div class="mu" style="margin-top:6px">Details →</div></div></div></div>`;
    })
    .join('');

  const dashboard = `<div class="pg" id="pg-dashboard">
<h1>Dashboard</h1><p class="sub">Goal: ${esc(plan.goal)}</p>
<div class="tiles">
<div class="tile"><div class="v" style="color:${color(cur.overall)}">${cur.overall}%</div><div class="l">Overall progress</div></div>
<div class="tile"><div class="v" style="color:var(--green)">${doneCount}/${plan.steps.length}</div><div class="l">Steps done</div></div>
<div class="tile"><div class="v" style="color:var(--teal)">${plan.steps.filter((st) => !cur.steps[st.id]?.noTest && cur.steps[st.id]?.health === 'works').length}/${plan.steps.filter((st) => !cur.steps[st.id]?.noTest).length}</div><div class="l">Verified by tests</div></div>
<div class="tile"><div class="v">${history.length}</div><div class="l">Analyses</div></div>
<div class="tile"><div class="v" style="font-size:16px;padding:7px 0">${esc(VERDICT[cur.verdict] ?? cur.verdict)}</div><div class="l">Verdict</div></div>
</div>
<div class="card">${esc(cur.summary)}</div>
<details class="card" style="margin-top:8px"><summary>How to read the scores?</summary>
<div class="how">
<span class="chip up">100%</span><span>The step's criterion is met in the code <b>and</b> its tests pass.</span>
<span class="chip wr">70% cap</span><span>Until a test proves the step works, it can't exceed 70%, even if the code looks complete (🔒 on the card). Run its tests to unlock it.</span>
<span class="chip dn">50% cap</span><span>One of the step's tests is failing.</span>
<span class="chip">Unverified</span><span>Code exists but no test has been run (or the step has no test).</span>
<span class="chip wr">Incomplete</span><span>TODOs or stubs remain.</span>
<span class="chip dn">Broken</span><span>A test fails.</span>
<span class="chip up">Working</span><span>Tests pass.</span>
<span class="chip">±25 pts</span><span>The score starts from local measures (files, keywords, tests); AI then adjusts it by at most 25 points.</span>
</div></details>
<details class="card" style="margin-top:8px"><summary>How does it work? Local vs AI</summary>
<div class="how2">
<div><b>Local — free, always the same</b><ul>
<li>Files exist, keywords found in the code, TODOs and stubs</li>
<li>IDE errors on the step's files</li>
<li>Results of the tests <b>you</b> run (captured from your terminal)</li>
<li>The 70% / 50% caps: only tests can lift them</li></ul>
<span class="mu">Runs on every <b>Analyze</b>. Nothing runs in the background.</span></div>
<div><b>AI — costs tokens, can vary a little</b><ul>
<li>Reads your CLAUDE.md goal and builds the list of steps (once)</li>
<li>Refines the score of a step <b>whose code changed</b>, by ±25 points at most</li>
<li>Judges whether a step needs tests at all</li>
<li>Writes the summary, next actions and risks</li></ul>
<span class="mu">Sent to the AI: your goal section and short code excerpts of changed steps only. Unchanged steps keep their score and cost nothing.</span></div>
</div></details>
<h2>Progress by step</h2><div class="grid">${stepCards}</div>
<h2>Overall progress by commit</h2><div class="card">${barChart(history)}</div>
<div class="two"><div><h2>Next actions</h2><div class="card"><ul>${cur.nextSteps.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>—</li>'}</ul></div></div>
<div><h2>Risks</h2><div class="card"><ul>${cur.risks.map((x) => `<li>${esc(x)}</li>`).join('') || '<li>None</li>'}</ul></div></div></div>
</div>`;

  const timeline = `<div class="pg" id="pg-timeline"><h1>Timeline</h1><p class="sub">One point per analyzed commit.</p><div class="card">
${history
  .map((e, i) => {
    const p = history[i - 1];
    const chips = plan.steps
      .map((st) => {
        const d = (e.steps[st.id]?.percent ?? 0) - (p?.steps[st.id]?.percent ?? 0);
        return d !== 0 && p ? `<span class="chip ${d > 0 ? 'up' : 'dn'}">${esc(st.name)} ${d > 0 ? '+' : ''}${d}</span>` : '';
      })
      .join('');
    return `<div class="tl"><div style="width:90px"><span class="sha">${esc(e.sha.slice(0, 7))}</span><div class="mu">${esc(e.date)}</div></div>
<div style="flex:1"><b>${esc(e.subject)}</b>${e.commitsCovered > 1 ? ` <span class="mu">(+${e.commitsCovered - 1} commits)</span>` : ''}
<div class="bar"><i style="width:${e.overall}%;background:${color(e.overall)}"></i></div><div class="chips">${chips}</div></div>
<div style="width:50px;text-align:right;font-weight:600;color:${color(e.overall)}">${e.overall}%</div></div>`;
  })
  .reverse()
  .join('')}</div></div>`;

  const steps = `<div class="pg" id="pg-steps"><h1>Steps</h1><p class="sub">Identified from <code>${esc(plan.sourceFile)}</code>. Weight = relative effort.</p>
${plan.steps
  .map((st) => {
    const sc = cur.steps[st.id] ?? { percent: 0, status: 'todo' as Status, note: '' };
    const pr = problems(sc);
    return `<div class="card" id="st-${esc(st.id)}" style="margin-bottom:10px"><div class="sc">${ring(sc.percent, 64)}<div class="t">
<b>${esc(st.name)} <span class="mu">· weight ${st.weight}</span></b><span class="lbl" style="color:${color(sc.percent)}">${esc(STATUS[sc.status])}</span> ${healthChip(sc.health, sc.noTest)}
<div class="mu" style="margin-top:4px">Criterion: ${esc(st.description)}</div></div></div>
<div class="bar"><i style="width:${sc.percent}%;background:${color(sc.percent)}"></i></div>
<div>${esc(sc.note)}</div>${capNote(sc)}
<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${testBtn(st.id, sc).replace('margin-top:8px', '')}
<button class="btn sm ptog" data-n="${pr.length}">Show problems (${pr.length})</button></div>
<ul class="plist" style="display:none;list-style:none;padding:0;margin-top:6px">${pr.map((x) => `<li class="mu">${x}</li>`).join('') || '<li class="mu">No problems found ✅</li>'}</ul>
<div class="mu" style="margin-top:6px">Local measure: <b>${sc.local ?? '?'}%</b>${sc.ai ? ' · refined by AI' : ''}</div>
${(sc.checks ?? []).length ? `<ul style="list-style:none;padding:0;margin-top:6px">${sc.checks.map((c) => `<li class="mu">${c.ok === null ? '⏳' : c.ok ? '✅' : '❌'} ${esc(c.label)}${c.detail ? ` — <i>${esc(c.detail)}</i>` : ''}</li>`).join('')}</ul>` : ''}
${st.paths.length ? `<div class="mu" style="margin-top:6px">Code: ${st.paths.map((p) => `<code>${esc(p)}</code>`).join(' ')}</div>` : ''}
<div style="margin-top:8px">${spark(history.map((e) => e.steps[st.id]?.percent ?? 0))}</div></div>`;
  })
  .join('')}</div>`;

  return shell(`<div class="app">%%SIDE%%<main>${dashboard}${timeline}${steps}</main></div>`, side);
}

export function renderCompact(s?: State): string {
  const nonce = Math.random().toString(36).slice(2);
  const cur = s?.history[s.history.length - 1];
  const body = !s || !cur
    ? `<p class="mu">No analysis yet.</p><button class="btn p" data-msg="open">Open dashboard</button>`
    : `<div style="display:flex;gap:12px;align-items:center">${ring(cur.overall, 64)}<div><b>${esc(VERDICT[cur.verdict] ?? cur.verdict)}</b>
<div class="mu">${esc(cur.date)} · ${s.history.length} analysis(es)</div></div></div>
<div style="margin:12px 0">${s.plan.steps
  .map((st) => {
    const p = cur.steps[st.id]?.percent ?? 0;
    return `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between"><span>${esc(st.name)}</span><b style="color:${color(p)}">${p}%</b></div>
<div class="bar"><i style="width:${p}%;background:${color(p)}"></i></div></div>`;
  })
  .join('')}</div>
<div style="display:flex;flex-direction:column;gap:6px"><button class="btn p" data-msg="open">Open dashboard</button>
${pendingBtn(cur, s.plan, 'side')}
<button class="btn" data-msg="analyze">Analyze</button></div>`;
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${CSS}body{background:transparent;color:var(--vscode-foreground);padding:10px}</style></head><body>${body}
<script nonce="${nonce}">const v=acquireVsCodeApi();document.querySelectorAll('[data-msg]').forEach(b=>b.onclick=()=>v.postMessage(b.dataset.msg));</script></body></html>`;
}
