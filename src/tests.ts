import * as vscode from 'vscode';
import { TestRun } from './types';
import { readText, runStatus, writeText } from './util';

const CMD_RE =
  /(^|[\s/])(pytest|py\.test|vitest|jest|mocha|npm\s+(run\s+)?test|pnpm\s+(run\s+)?test|yarn\s+(run\s+)?test|bun\s+test|cargo\s+test|go\s+test|python3?\s+-m\s+(pytest|unittest)|rspec|phpunit|dotnet\s+test|swift\s+test)\b/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g;
export const TERMINAL_NAME = 'Project Pilot: tests';

const runsUri = (root: vscode.Uri) => vscode.Uri.joinPath(root, '.projectpilot', 'tests.json');

export async function loadRuns(root: vscode.Uri): Promise<TestRun[]> {
  try {
    const t = await readText(runsUri(root));
    return t ? (JSON.parse(t) as TestRun[]) : [];
  } catch {
    return [];
  }
}

async function saveRun(root: vscode.Uri, run: TestRun) {
  const runs = await loadRuns(root);
  runs.push(run);
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(root, '.projectpilot'));
  await writeText(runsUri(root), JSON.stringify(runs.slice(-30), null, 2));
}

function parseOutput(text: string): { perFile: TestRun['perFile']; tail: string } {
  const perFile: TestRun['perFile'] = {};
  const set = (k: string, v: 'pass' | 'fail') => { if (perFile[k] !== 'fail') perFile[k] = v; };
  const lines = text.split('\n');
  for (const line of lines) {
    let m = /^\s*([\w./\\-]+\.py)\s+([.FEsxX]+)(\s|$)/.exec(line);
    if (m) { set(m[1], /[FE]/.test(m[2]) ? 'fail' : 'pass'); continue; }
    m = /^\s*(PASS|FAIL)\s+(\S+)/.exec(line);
    if (m) { set(m[2], m[1] === 'PASS' ? 'pass' : 'fail'); continue; }
    m = /^\s*([✓❯×✗])\s+(\S+\.(?:test|spec)\.\S+)/.exec(line);
    if (m) set(m[2], m[1] === '✓' ? 'pass' : 'fail');
  }
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const summary = [...clean].reverse().find((l) => /(passed|failed|error|tests?:|\bok\b|FAIL|PASS)/i.test(l));
  return { perFile, tail: (summary ?? clean[clean.length - 1] ?? '').slice(0, 160) };
}

const fileTokens = (cmd: string) =>
  cmd.split(/\s+/).filter((t) => /\.(py|[jt]sx?|mjs|rs|go)(::|$)/.test(t)).map((t) => t.split('::')[0]);

/** Écoute les commandes de test lancées dans n'importe quel terminal du workspace. Renvoie false si l'IDE n'a pas la "shell integration". */
export function registerTestCapture(ctx: vscode.ExtensionContext, getRoot: () => vscode.Uri | undefined, onDone: (run: TestRun) => void): boolean {
  if (typeof vscode.window.onDidStartTerminalShellExecution !== 'function') return false;
  const bufs = new WeakMap<object, { text: string; done: Promise<void> }>();
  ctx.subscriptions.push(
    vscode.window.onDidStartTerminalShellExecution((e) => {
      if (!CMD_RE.test(e.execution.commandLine.value)) return;
      const b = { text: '', done: Promise.resolve() };
      bufs.set(e.execution, b);
      b.done = (async () => {
        try {
          for await (const chunk of e.execution.read()) {
            b.text += chunk;
            if (b.text.length > 60000) b.text = b.text.slice(-30000);
          }
        } catch { /* flux fermé */ }
      })();
    }),
    vscode.window.onDidEndTerminalShellExecution(async (e) => {
      const b = bufs.get(e.execution);
      const root = getRoot();
      if (!b || !root || e.exitCode === undefined) return;
      const cwd = e.execution.cwd;
      if (cwd && !cwd.fsPath.startsWith(root.fsPath)) return;
      await Promise.race([b.done, new Promise((r) => setTimeout(r, 500))]);
      const cmd = e.execution.commandLine.value.trim();
      const clean = b.text.replace(ANSI, '').replace(/\r/g, '');
      const { perFile, tail } = parseOutput(clean);
      const status = runStatus(cmd, e.exitCode, clean);
      const run: TestRun = { command: cmd, exitCode: e.exitCode, status, at: new Date().toISOString(), files: fileTokens(cmd), perFile, tail };
      await saveRun(root, run);
      onDone(run);
    })
  );
  return true;
}

/** Ouvre un terminal visible et y lance la commande : c'est l'utilisateur qui déclenche, il peut l'interrompre (Ctrl+C). */
export async function runInTerminal(root: vscode.Uri, command: string) {
  let term = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME);
  if (!term) term = vscode.window.createTerminal({ name: TERMINAL_NAME, cwd: root });
  term.show(true);
  if (!term.shellIntegration) {
    await new Promise<void>((res) => {
      const d = vscode.window.onDidChangeTerminalShellIntegration((ev) => { if (ev.terminal === term) { d.dispose(); res(); } });
      setTimeout(() => { d.dispose(); res(); }, 4000);
    });
  }
  if (term.shellIntegration) term.shellIntegration.executeCommand(command);
  else term.sendText(command);
}
