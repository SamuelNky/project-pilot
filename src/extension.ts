import * as vscode from 'vscode';
import * as path from 'path';
import { createHash } from 'crypto';
import { Check, Entry, Health, Plan, State, Status, Step, StepScore } from './types';
import { askAIJson, initAI, setKey, setProgress } from './ai';
import { LocalCtx, evalChecks, healthNoTest, healthOf, needsTests, localPercent, metrics, stepPaths, stepTestFiles, terminalTestResult, testCommand } from './checks';
import { loadRuns, registerTestCapture, runInTerminal } from './tests';
import { git, listFiles, readText, under, writeText } from './util';
import { renderCompact, renderDashboard, renderMessage } from './ui';

let panel: vscode.WebviewPanel | undefined;
let status: vscode.StatusBarItem;
let sidebar: vscode.WebviewView | undefined;
let running = false;

export function activate(ctx: vscode.ExtensionContext) {
  initAI(ctx.secrets);
  setProgress((m) => { if (running) { status.text = `$(sync~spin) ${m}`; panel?.webview.postMessage({ busy: `AI: ${m}` }); } });
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'projectPilot.openDashboard';
  status.text = '$(graph) Pilot';
  status.show();
  ctx.subscriptions.push(
    status,
    vscode.window.registerWebviewViewProvider('projectPilot.sidebar', {
      resolveWebviewView(view) {
        sidebar = view;
        view.webview.options = { enableScripts: true };
        view.onDidDispose(() => (sidebar = undefined));
        view.webview.onDidReceiveMessage((m) => {
          if (m === 'open') openDashboard(ctx);
          else if (m === 'analyze') analyze(ctx, false, false);
          else if (typeof m === 'string' && m.startsWith('tests:')) runTests(m.slice(6));
        });
        loadState().then((s) => (view.webview.html = renderCompact(s))).catch(() => (view.webview.html = renderCompact()));
      },
    }),
    vscode.commands.registerCommand('projectPilot.openDashboard', () => openDashboard(ctx)),
    vscode.commands.registerCommand('projectPilot.analyze', () => analyze(ctx, false, false)),
    vscode.commands.registerCommand('projectPilot.analyzeFull', () => analyze(ctx, true, false)),
    vscode.commands.registerCommand('projectPilot.replan', () => analyze(ctx, true, true)),
    vscode.commands.registerCommand('projectPilot.runPendingTests', () => runTests('pending')),
    vscode.commands.registerCommand('projectPilot.setApiKey', async () => {
      const v = await vscode.window.showInputBox({ prompt: 'Anthropic API key (stored in the IDE secure storage)', password: true, ignoreFocusOut: true });
      if (v) await setKey(v.trim());
    })
  );
  registerTestCapture(ctx, () => vscode.workspace.workspaceFolders?.[0]?.uri, (run) => {
    vscode.window
      .showInformationMessage(`Project Pilot: tests ${run.exitCode === 0 ? '✅ passed' : '❌ failed'} — ${run.tail}`, 'Analyze')
      .then((p) => { if (p === 'Analyze') analyze(ctx, false, false); });
  });
  loadState().then((s) => s && updateStatus(s)).catch(() => {});
}

export function deactivate() {}

// ---------- state ----------

function root(): vscode.Uri {
  const f = vscode.workspace.workspaceFolders?.[0];
  if (!f) throw new Error('Open a project folder first.');
  return f.uri;
}
const stateUri = () => vscode.Uri.joinPath(root(), '.projectpilot', 'state.json');

async function loadState(): Promise<State | undefined> {
  try {
    const t = await readText(stateUri());
    return t ? (JSON.parse(t) as State) : undefined;
  } catch {
    return undefined;
  }
}
async function saveState(s: State) {
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(root(), '.projectpilot'));
  await writeText(stateUri(), JSON.stringify(s, null, 2));
}
function updateStatus(s: State) {
  const last = s.history[s.history.length - 1];
  status.text = last ? `$(graph) ${last.overall}%` : '$(graph) Pilot';
  status.tooltip = last ? `Project Pilot — ${s.plan.goal}` : 'Project Pilot';
  if (sidebar) sidebar.webview.html = renderCompact(s);
}

// ---------- plan (IA, une seule fois) ----------

const CHECK_TYPES = ['file_exists', 'grep', 'test_file', 'no_errors', 'command'];

function sanitizeCheck(c: any): Check | undefined {
  if (!c || !CHECK_TYPES.includes(c.type)) return undefined;
  const s = (v: any) => (typeof v === 'string' ? v.slice(0, 200) : '');
  switch (c.type) {
    case 'file_exists': case 'test_file': case 'no_errors':
      return s(c.path) ? { type: c.type, path: s(c.path) } : undefined;
    case 'grep':
      return s(c.pattern) && s(c.path) ? { type: 'grep', pattern: s(c.pattern), path: s(c.path) } : undefined;
    case 'command':
      return s(c.cmd) ? { type: 'command', cmd: s(c.cmd) } : undefined;
  }
}

const PLAN_SYSTEM = `You are a rigorous project manager. From the project context file (CLAUDE.md), find the FINAL GOAL and split it into 4 to 8 ordered steps that can be verified in the code. Write all text (goal, names, descriptions) in English.
IMPORTANT: include ALL project steps from the beginning, including those the file describes as already done (e.g. "Done: step 1, 2, 3"), not only the remaining ones. For a finished step, use checks that point to files that EXIST in the provided list. Paths must be files from the list, except for a step not started yet (planned location).
For each step:
- id: stable slug; name; description: the "done" criterion in one sentence; weight 1-5 (relative effort);
- expectedLoc: number of lines of code expected when the step is finished;
- paths: 1 to 4 files/folders of the repo (relative, from the provided list, otherwise the logical planned location);
- needsTests: true if automated tests can prove this step works (code, logic, APIs); false if tests make no sense (docs, design, assets, configuration, prompts, content);
- checks: 3 to 6 automatic checks, using exactly these types:
  {"type":"file_exists","path":"..."} | {"type":"grep","pattern":"regex","path":"..."} | {"type":"test_file","path":"..."} | {"type":"no_errors","path":"..."} | {"type":"command","cmd":"..."}
  Prefer file_exists/grep/test_file. Use "command" only for a script that exists in package.json (e.g. "npm test").
If an existing plan is provided, keep the ids of unchanged steps.
The "goal" must be a complete, self-contained summary of at most 2 short sentences (under 250 characters), never cut off.
Answer ONLY with JSON: {"goal":"...","steps":[{"id","name","description","weight","expectedLoc","needsTests":true,"paths":[],"checks":[]}]}`;

async function makePlan(src: { file: string; text: string }, rels: string[], existing?: Plan): Promise<{ plan: Plan; provider: string }> {
  const pkg = await readText(vscode.Uri.joinPath(root(), 'package.json'));
  let scripts = '(no package.json)';
  try { if (pkg) scripts = JSON.stringify(JSON.parse(pkg).scripts ?? {}); } catch { /* ignore */ }
  const user = [
    `# ${src.file}\n${src.text.slice(0, 12000)}`,
    `# FILES (${rels.length})\n${rels.slice(0, 300).join('\n')}`,
    `# package.json scripts\n${scripts}`,
    existing ? `# EXISTING PLAN\n${JSON.stringify(existing.steps.map((s) => ({ id: s.id, name: s.name })))}` : '',
  ].join('\n\n');
  const { json: j, provider } = await askAIJson(PLAN_SYSTEM, user, 4000, 'plan');
  const steps: Step[] = (Array.isArray(j.steps) ? j.steps : []).slice(0, 10).map((s: any, i: number) => ({
    id: String(s.id ?? `s${i + 1}`).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 40) || `s${i + 1}`,
    name: String(s.name ?? `Step ${i + 1}`).slice(0, 80),
    description: String(s.description ?? '').slice(0, 200),
    weight: Math.max(1, Math.min(5, Math.round(Number(s.weight) || 2))),
    expectedLoc: Math.max(0, Math.round(Number(s.expectedLoc) || 0)),
    paths: (Array.isArray(s.paths) ? s.paths : []).filter((p: any) => typeof p === 'string').slice(0, 6),
    needsTests: s.needsTests === false ? false : true,
    checks: (Array.isArray(s.checks) ? s.checks : []).map(sanitizeCheck).filter(Boolean).slice(0, 8) as Check[],
  }));
  for (const st of steps) { const old = existing?.steps.find((x) => x.id === st.id); if (old?.needsTestsUser !== undefined) st.needsTestsUser = old.needsTestsUser; }
  if (!steps.length) throw new Error('The generated plan contains no steps.');
  return { plan: { goal: String(j.goal ?? 'Project goal').slice(0, 600), sourceFile: src.file, sourceHash: '', steps }, provider };
}

// ---------- scoring IA (uniquement étapes modifiées) ----------

const SCORE_SYSTEM = `You are a rigorous project manager. For each step provided you get the locally measured score (automatic checks), the previous score and recent code changes.
Refine the progress percentage from the REAL CODE (never commit messages). The local score is the baseline: do not deviate from it by more than 25 points, and justify in one short sentence (the evidence). 100 = the "done" criterion is met and visible in the code.
For each step also say "needsTests": false if automated tests cannot meaningfully prove this step works (docs, design, assets, configuration, prompts, content, pure data), otherwise true. A step that does not need tests is scored on its real completeness, with no cap.
Also give an overall verdict, a summary (2 sentences, English, direct), 3 to 5 prioritized next actions and 0 to 3 risks.
Answer ONLY with JSON: {"steps":{"<id>":{"percent":0-100,"status":"done|in_progress|todo|blocked","note":"...","needsTests":true}},"summary":"","verdict":"on_track|at_risk|off_track","nextSteps":[],"risks":[]}`;

async function stepEvidence(rootUri: vscode.Uri, step: Step, lastSha: string | undefined, files: LocalCtx['files'], c: LocalCtx): Promise<string> {
  const paths = stepPaths(step);
  let out = '';
  if (lastSha && paths.length) {
    const patch = await git(rootUri, ['diff', '--unified=2', `${lastSha}`, '--', ...paths]);
    if (patch) out += patch.slice(0, 4000);
  }
  if (!out && paths.length) {
    // pas de diff exploitable : aperçu de quelques fichiers
    for (const p of paths) {
      for (const f of under(files, p).slice(0, 3)) {
        const t = c.cache.get(f.rel) ?? (await readText(f.uri)) ?? '';
        out += `--- ${f.rel}\n${t.slice(0, 1200)}\n`;
        if (out.length > 4000) return out.slice(0, 4000);
      }
    }
  }
  return out || '(no code found for this step)';
}

// ---------- analyse ----------

const STATUS_OF = (p: number): Status => (p >= 100 ? 'done' : p > 0 ? 'in_progress' : 'todo');
const clamp = (n: number, a = 0, b = 100) => Math.max(a, Math.min(b, Math.round(n)));

const GOAL_HEADING = /goal|objectif|\bbut\b|vision|mission|roadmap|étapes|etapes|milestone|jalon|\bplan\b/i;

/** Extrait uniquement les sections « goal / roadmap / étapes » d'un markdown. */
function goalSections(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let level = 0, on = false, fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = fence ? null : /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const lv = h[1].length;
      if (on && lv <= level) on = false;
      if (!on && GOAL_HEADING.test(h[2])) { on = true; level = lv; }
    }
    if (on) out.push(line);
  }
  return out.join('\n').trim();
}

async function readSource(r: vscode.Uri, files: LocalCtx['files']): Promise<{ file: string; text: string; stable?: string }> {
  const claude = await readText(vscode.Uri.joinPath(r, 'CLAUDE.md'));
  if (claude) {
    const g = goalSections(claude);
    if (g) return { file: 'CLAUDE.md', text: g };
  }
  for (const f of ['GOAL.md', 'README.md']) {
    const t = await readText(vscode.Uri.joinPath(r, f));
    if (t && t.trim()) return { file: f, text: t };
  }
  // Aucun goal écrit : l'IA le déduit du code (plan figé tant que tu ne cliques pas sur « Régénérer le plan »)
  const keyRe = /^(readme[^/]*|pyproject\.toml|requirements\.txt|package\.json|main\.py|app\.py|index\.(js|ts)|src\/(main|index|app)\.[a-z]+)$/i;
  let text = 'NO WRITTEN GOAL: infer the most likely goal from its code and state it in "goal".\n\n';
  for (const f of files.filter((x) => keyRe.test(x.rel)).slice(0, 5)) {
    text += `--- ${f.rel}\n${((await readText(f.uri)) ?? '').slice(0, 1500)}\n`;
  }
  if (text.length < 300) {
    for (const f of files.filter((x) => /\.(py|js|ts|tsx|swift|go|rs)$/.test(x.rel)).slice(0, 4)) {
      text += `--- ${f.rel}\n${((await readText(f.uri)) ?? '').slice(0, 1200)}\n`;
    }
  }
  return { file: '(inferred from code)', text, stable: 'inferred' };
}

async function analyze(ctx: vscode.ExtensionContext, full: boolean, replan: boolean, localOnly = false) {
  if (running) return;
  running = true;
  try {
    const r = root();
    if (!panel) await openDashboard(ctx);
    const busy = (m: string) => panel?.webview.postMessage({ busy: m });
    busy('Analyzing… measuring locally');
    status.text = '$(sync~spin) Pilot…';

    const files = await listFiles();
    const src = await readSource(r, files);
    const hash = createHash('sha1').update(src.stable ?? src.text).digest('hex');
    let state = await loadState();
    let provider = 'local';
    let newPlan = false;

    if (!state || replan || state.plan.sourceHash !== hash || state.plan.sourceFile !== src.file) {
      busy('Reading your goal and building the steps with AI…');
      const made = await makePlan(src, files.map((f) => f.rel), state?.plan);
      made.plan.sourceHash = hash;
      state = { plan: made.plan, history: state?.history ?? [], approvedCommands: state?.approvedCommands ?? [] };
      provider = made.provider;
      newPlan = true;
    }

    const lc: LocalCtx = { root: r, files, runs: await loadRuns(r), cache: new Map() };
    const last = state.history[state.history.length - 1];
    const sha = (await git(r, ['rev-parse', '--short', 'HEAD'])) || 'local';
    const dirtyTree = (await git(r, ['status', '--porcelain'])).split('\n').filter(Boolean).map((l) => l.slice(3).trim());

    const fresh = full || newPlan || !last;

    // 1) mesures locales (gratuit)
    const local: Record<string, { pct: number; checks: StepScore['checks']; health: Health }> = {};
    for (const st of state.plan.steps) {
      const nt = !needsTests(st);
      const checks = await evalChecks(nt ? { ...st, checks: st.checks.filter((c) => c.type !== 'test_file' && c.type !== 'command') } : st, lc);
      const tr = nt ? undefined : await terminalTestResult(st, lc);
      if (tr) checks.push(tr);
      const m = await metrics(st, lc);
      local[st.id] = { pct: localPercent(st, checks, m), checks, health: nt ? healthNoTest(st, checks, m) : healthOf(st, checks, m) };
    }

    // fingerprint of each step: content of its files + test results. Same fingerprint = nothing to re-score (works without git too)
    const fp: Record<string, string> = {};
    for (const st of state.plan.steps) {
      const h = createHash('sha1');
      for (const p of stepPaths(st)) {
        for (const f of under(files, p).slice(0, 60)) h.update(f.rel + '\0' + ((lc.cache.get(f.rel) ?? (await readText(f.uri))) ?? '') + '\0');
      }
      fp[st.id] = h.digest('hex').slice(0, 16);
    }

    // 2) étapes à affiner par l'IA = celles dont les fichiers ont changé
    const dirty = localOnly ? [] : state.plan.steps.filter((st) => {
      if (fresh || (st.needsTests === undefined && st.needsTestsUser === undefined)) return true;
      const pf = last?.steps[st.id]?.fp;
      return pf !== undefined && pf !== fp[st.id]; // no previous fingerprint (older version): keep the old score once
    });

    let ai: any;
    if (dirty.length) {
      busy(`Asking AI to re-score ${dirty.length} changed step${dirty.length > 1 ? 's' : ''}…`);
      const blocks: string[] = [];
      for (const st of dirty) {
        const ev = await stepEvidence(r, st, fresh ? undefined : last?.sha, files, lc);
        blocks.push(
          `## ${st.id} — ${st.name}\nCriterion: ${st.description}\nLocal score: ${local[st.id].pct}% | Previous score: ${last?.steps[st.id]?.percent ?? 'none'}%\nHealth: ${local[st.id].health}\nChecks: ${local[st.id].checks.map((c) => `${c.ok === null ? '?' : c.ok ? '✓' : '✗'} ${c.label}${c.detail ? ` (${c.detail})` : ''}`).join(' ; ') || '(none)'}\nCode:\n${ev}`
        );
      }
      const user = `# GOAL\n${state.plan.goal}\n\n# STEPS TO EVALUATE\n${blocks.join('\n\n').slice(0, 24000)}`;
      try {
        const res = await askAIJson(SCORE_SYSTEM, user, 2500, 'score');
        ai = res.json;
        provider = res.provider;
      } catch (e: any) {
        vscode.window.showWarningMessage(`Project Pilot: AI unavailable, local measures only. (${String(e?.message ?? e).slice(0, 200)})`);
      }
    } else if (!localOnly && last && last.sha === sha) {
      vscode.window.showInformationMessage('Project Pilot: nothing changed since the last analysis (0 AI calls).');
    }

    // the AI decides which steps do not need tests (unless the user overrode it): they leave the cap
    if (ai?.steps) {
      for (const st of state.plan.steps) {
        const a = ai.steps[st.id];
        if (!a || typeof a.needsTests !== 'boolean' || !dirty.includes(st) || st.needsTestsUser !== undefined) continue;
        st.needsTests = a.needsTests;
        if (!a.needsTests) {
          const checks = local[st.id].checks.filter((c) => !c.label.startsWith('$ ') && !c.label.startsWith('tests ('));
          local[st.id].checks = checks;
          local[st.id].health = healthNoTest(st, checks, await metrics(st, lc));
        }
      }
    }

    // every step sent to the AI once gets a decision, even if the AI omitted it, so it is not re-sent forever
    if (ai) for (const st of dirty) if (st.needsTests === undefined) st.needsTests = true;

    // 3) scores finaux
    const steps: Record<string, StepScore> = {};
    for (const st of state.plan.steps) {
      const l = local[st.id];
      const prev = last?.steps[st.id];
      const a = ai?.steps?.[st.id];
      const isDirty = dirty.includes(st);
      let percent: number, note: string, st8: Status, refined = false;
      if (isDirty && a && Number.isFinite(Number(a.percent))) {
        percent = clamp(Number(a.percent), l.pct - 25, l.pct + 25);
        const before = prev?.raw;
        if (!fresh && before !== undefined && Math.abs(percent - before) < 5) percent = before; // ignore AI noise
        note = String(a.note ?? '').slice(0, 200);
        st8 = ['done', 'in_progress', 'todo', 'blocked'].includes(a.status) ? a.status : STATUS_OF(percent);
        if (st8 === 'done' && percent < 100) st8 = 'in_progress';
        refined = true;
      } else if (!isDirty && prev) {
        percent = prev.raw ?? prev.percent; note = prev.note; st8 = prev.status === 'blocked' ? 'in_progress' : prev.status;
      } else {
        percent = l.pct; note = 'Local measure (not refined by AI)'; st8 = STATUS_OF(percent);
      }
      const raw = percent;
      // un code qui n'est pas prouvé fonctionnel est plafonné ; un code cassé encore plus
      if (l.health === 'broken') { percent = Math.min(percent, 50); st8 = 'blocked'; }
      else if (l.health !== 'works') percent = Math.min(percent, 70);
      if (st8 === 'done' && percent < 100) st8 = 'in_progress';
      steps[st.id] = { percent, local: l.pct, status: st8, note, checks: l.checks, ai: refined, health: l.health, raw, fp: fp[st.id], noTest: !needsTests(st), testFiles: needsTests(st) ? stepTestFiles(st, lc) : [] };
    }

    const wsum = state.plan.steps.reduce((n, s) => n + s.weight, 0) || 1;
    const overall = clamp(state.plan.steps.reduce((n, s) => n + s.weight * steps[s.id].percent, 0) / wsum);

    const subject =
      ((await git(r, ['log', '-1', '--pretty=%s'])) || 'Manual analysis') + (dirtyTree.length ? ' (+ uncommitted changes)' : '');
    const covered = last && last.sha !== 'local' ? Number(await git(r, ['rev-list', '--count', `${last.sha}..HEAD`])) || 1 : 1;
    const verdicts = ['on_track', 'at_risk', 'off_track'];
    const entry: Entry = {
      sha,
      date: new Date().toISOString().slice(0, 10),
      subject,
      commitsCovered: covered,
      overall,
      steps,
      summary: String(ai?.summary ?? last?.summary ?? 'Local measures only: run the analysis with an available AI for a summary.').slice(0, 500),
      verdict: verdicts.includes(ai?.verdict) ? ai.verdict : last?.verdict ?? 'at_risk',
      nextSteps: Array.isArray(ai?.nextSteps) ? ai.nextSteps.slice(0, 5).map(String) : last?.nextSteps ?? [],
      risks: Array.isArray(ai?.risks) ? ai.risks.slice(0, 3).map(String) : last?.risks ?? [],
      provider: ai ? provider : 'local',
      refined: ai ? dirty.length : 0,
    };
    if (last && last.sha === sha) state.history[state.history.length - 1] = entry;
    else state.history.push(entry);
    state.history = state.history.slice(-300);

    await saveState(state);
    if (ai && !fresh && dirty.length) vscode.window.showInformationMessage(`Project Pilot: re-scored by AI (code changed): ${dirty.map((s) => s.name).join(', ')}`);
    updateStatus(state);
    if (panel) panel.webview.html = renderDashboard(state);
  } catch (e: any) {
    const msg = e?.message ?? String(e);
    if (panel) panel.webview.html = renderMessage(`Error: ${msg}`, { label: 'Retry', msg: 'analyze' });
    vscode.window.showErrorMessage(`Project Pilot: ${msg}`);
    const s = await loadState().catch(() => undefined);
    if (s) updateStatus(s); else status.text = '$(graph) Pilot';
  } finally {
    running = false;
  }
}

// ---------- tests (lancés par l'utilisateur, résultats capturés) ----------

async function runTests(which?: string) {
  try {
    const r = root();
    const lc: LocalCtx = { root: r, files: await listFiles(), runs: [], cache: new Map() };
    let cmd = await testCommand(lc);
    if (!cmd) {
      vscode.window.showInformationMessage('Project Pilot: no test runner detected (pytest or npm test).');
      return;
    }
    if (which) {
      const state = await loadState();
      const last = state?.history[state.history.length - 1];
      let steps = state?.plan.steps.filter((s) => s.id === which) ?? [];
      if (which === 'pending') {
        // steps capped at 70% that are only waiting for a passing test
        steps = (state?.plan.steps ?? []).filter((s) => {
          const sc = last?.steps[s.id];
          return sc && sc.raw !== undefined && sc.raw > sc.percent;
        });
      }
      const files = [...new Set(steps.flatMap((s) => stepTestFiles(s, lc)))];
      if (!files.length) {
        vscode.window.showInformationMessage('Project Pilot: no test files found for the selected step(s).');
        return;
      }
      const q = (p: string) => (/[^\w./-]/.test(p) ? `'${p.replace(/'/g, "'\\''")}'` : p);
      cmd += (cmd === 'npm test' ? ' -- ' : ' ') + files.map(q).join(' ');
    }
    if (typeof vscode.window.onDidStartTerminalShellExecution !== 'function') {
      vscode.window.showWarningMessage('This IDE cannot read terminal command output: update VS Code.');
    }
    await runInTerminal(r, cmd);
  } catch (e: any) {
    vscode.window.showErrorMessage(`Project Pilot: ${e?.message ?? e}`);
  }
}

// ---------- webview ----------

async function openDashboard(ctx: vscode.ExtensionContext) {
  const r = root();
  if (!panel) {
    panel = vscode.window.createWebviewPanel('projectPilot', 'Project Pilot', vscode.ViewColumn.Active, { enableScripts: true });
    panel.onDidDispose(() => (panel = undefined), null, ctx.subscriptions);
    panel.webview.onDidReceiveMessage(
      (m) => {
        if (m === 'analyze') analyze(ctx, false, false);
        else if (m === 'full') analyze(ctx, true, false);
        else if (m === 'replan') analyze(ctx, true, true);
        else if (typeof m === 'string' && m.startsWith('tests:')) runTests(m.slice(6));
      },
      null,
      ctx.subscriptions
    );
  } else panel.reveal();
  const s = await loadState();
  panel.webview.html =
    s && s.history.length
      ? renderDashboard(s)
      : renderMessage(`No analysis yet for “${path.basename(r.fsPath)}”.`, { label: 'Generate plan and analyze', msg: 'analyze' });
}
