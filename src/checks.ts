import * as vscode from 'vscode';
import * as path from 'path';
import { Check, CheckResult, Health, Step, TestRun } from './types';
import { FileRef, readText, under, norm, runStatus } from './util';


export interface LocalCtx {
  root: vscode.Uri;
  files: FileRef[];
  runs: TestRun[]; // tests lancés par l'utilisateur (capturés dans le terminal)
  cache: Map<string, string>;
}

const TEST_RE = /(\.|_)(test|spec)\.[a-z]+$|(^|\/)__tests__\/|(^|\/)tests?\/|(^|\/)test_[^/]+\.py$/i;
const STUB_RE = /\b(TODO|FIXME)\b|not implemented|NotImplemented|unimplemented!?/i;
const MAX_FILE = 200_000;
const st = (r: TestRun) => r.status ?? runStatus(r.command, r.exitCode, r.tail);

async function read(c: LocalCtx, f: FileRef): Promise<string> {
  let t = c.cache.get(f.rel);
  if (t === undefined) {
    t = (await readText(f.uri)) ?? '';
    if (t.length > MAX_FILE) t = '';
    c.cache.set(f.rel, t);
  }
  return t;
}

export function stepPaths(step: Step): string[] {
  const set = new Set<string>(step.paths.map(norm));
  for (const ch of step.checks) if ('path' in ch) set.add(norm(ch.path));
  set.delete('');
  return [...set];
}

export function commandsOf(step: Step): string[] {
  return step.checks.filter((c): c is Extract<Check, { type: 'command' }> => c.type === 'command').map((c) => c.cmd);
}

async function evalOne(ch: Check, c: LocalCtx): Promise<CheckResult> {
  switch (ch.type) {
    case 'file_exists': {
      const label = `existe : ${ch.path}`;
      return { label, ok: under(c.files, ch.path).length > 0 };
    }
    case 'grep': {
      const label = `contient /${ch.pattern}/ dans ${ch.path}`;
      let re: RegExp;
      try { re = new RegExp(ch.pattern, 'i'); } catch { return { label, ok: false }; }
      for (const f of under(c.files, ch.path).slice(0, 80)) {
        if (re.test(await read(c, f))) return { label, ok: true };
      }
      return { label, ok: false };
    }
    case 'test_file': {
      const label = `un test existe pour ${ch.path}`;
      const base = norm(ch.path).split('/').pop()!.replace(/\.[^.]+$/, '').toLowerCase();
      const ok = c.files.some(
        (f) => TEST_RE.test(f.rel) && (f.rel.startsWith(norm(ch.path) + '/') || (base && f.rel.toLowerCase().includes(base)))
      );
      return { label, ok };
    }
    case 'no_errors': {
      const label = `aucune erreur IDE dans ${ch.path}`;
      const mine = under(c.files, ch.path);
      if (!mine.length) return { label, ok: false };
      const set = new Set(mine.map((f) => f.uri.toString()));
      const errors = vscode.languages
        .getDiagnostics()
        .filter(([u]) => set.has(u.toString()))
        .reduce((n, [, d]) => n + d.filter((x) => x.severity === vscode.DiagnosticSeverity.Error).length, 0);
      return { label, ok: errors === 0 };
    }
    case 'command': {
      const label = `$ ${ch.cmd}`;
      const n = (s: string) => s.replace(/\s+/g, ' ').trim();
      const run = [...c.runs].reverse().find((r) => n(r.command) === n(ch.cmd));
      if (!run) return { label, ok: null, detail: 'run it yourself in your terminal' };
      if (st(run) === 'error') return { label, ok: null, detail: `lancement impossible (${run.tail}) : corrige l’environnement puis relance` };
      return { label, ok: st(run) === 'pass', detail: run.tail };
    }
  }
}

export async function evalChecks(step: Step, c: LocalCtx): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const ch of step.checks) out.push(await evalOne(ch, c));
  return out;
}

export async function metrics(step: Step, c: LocalCtx): Promise<{ loc: number; stubs: number }> {
  const seen = new Set<string>();
  let loc = 0, stubs = 0;
  for (const p of stepPaths(step)) {
    for (const f of under(c.files, p)) {
      if (seen.has(f.rel) || seen.size >= 150) continue;
      seen.add(f.rel);
      if (TEST_RE.test(f.rel)) continue;
      const t = await read(c, f);
      if (!t) continue;
      for (const line of t.split('\n')) {
        if (line.trim()) loc++;
        if (STUB_RE.test(line)) stubs++;
      }
    }
  }
  return { loc, stubs };
}

export function localPercent(step: Step, results: CheckResult[], m: { loc: number; stubs: number }): number {
  if (m.loc === 0 && stepPaths(step).length > 0) return 0;
  const known = results.filter((r) => r.ok !== null);
  let base: number;
  if (known.length) base = (100 * known.filter((r) => r.ok).length) / known.length;
  else base = step.expectedLoc > 0 ? Math.min(100, (100 * m.loc) / step.expectedLoc) : m.loc > 0 ? 20 : 0;
  const penalty = Math.min(30, m.stubs * 3);
  return Math.round(Math.max(0, Math.min(100, base - penalty)));
}

// ---------- tests : lancés par l'utilisateur, résultats capturés ----------

export type Runner = 'pytest' | 'npm';

export async function detectRunner(c: LocalCtx): Promise<Runner | undefined> {
  if (c.files.some((f) => /(^|\/)(test_[^/]+|[^/]+_test)\.py$/.test(f.rel) || /(^|\/)pytest\.ini$/.test(f.rel))) return 'pytest';
  const pkg = await readText(vscode.Uri.joinPath(c.root, 'package.json'));
  try {
    const s = JSON.parse(pkg ?? '{}').scripts?.test;
    if (s && !/no test specified/i.test(s)) return 'npm';
  } catch { /* ignore */ }
  return undefined;
}

/** Commande à lancer dans le terminal (relative à la racine du projet). */
export async function testCommand(c: LocalCtx): Promise<string | undefined> {
  const runner = await detectRunner(c);
  if (runner === 'npm') return 'npm test';
  if (runner === 'pytest') {
    for (const p of ['.venv/bin/python', 'venv/bin/python']) {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.joinPath(c.root, p));
        return `${p} -m pytest`;
      } catch { /* next */ }
    }
    return 'python3 -m pytest';
  }
  return undefined;
}

const GENERIC = new Set(['src', 'tests', 'test', 'lib', 'app', 'core', 'utils', '']);

function testFilesOf(step: Step, c: LocalCtx): FileRef[] {
  const paths = stepPaths(step);
  const bases = paths
    .map((p) => norm(p).split('/').pop()!.replace(/\.[^.]+$/, '').toLowerCase())
    .filter((b) => !GENERIC.has(b));
  return c.files.filter(
    (f) => TEST_RE.test(f.rel) && (paths.some((p) => under([f], p).length > 0) || bases.some((b) => f.rel.toLowerCase().includes(b)))
  );
}

export function stepTestFiles(step: Step, c: LocalCtx): string[] {
  return testFilesOf(step, c).slice(0, 8).map((f) => f.rel);
}

async function changedSince(step: Step, c: LocalCtx, since: number): Promise<boolean> {
  const seen = new Set<string>();
  for (const p of stepPaths(step)) {
    for (const f of under(c.files, p)) {
      if (seen.size >= 40 || seen.has(f.rel) || TEST_RE.test(f.rel)) continue;
      seen.add(f.rel);
      try {
        if ((await vscode.workspace.fs.stat(f.uri)).mtime > since + 1000) return true;
      } catch { /* ignore */ }
    }
  }
  return false;
}

const ago = (ms: number) => {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export async function terminalTestResult(step: Step, c: LocalCtx): Promise<CheckResult | null> {
  const files = testFilesOf(step, c).slice(0, 8);
  if (!files.length) return null;
  const names = files.map((f) => path.basename(f.rel));
  const label = `tests (terminal): ${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`;
  const newestFirst = [...c.runs].reverse().filter((r) => st(r) !== 'error');
  const lastError = [...c.runs].reverse().find((r) => st(r) === 'error');
  let known = 0, fails = 0, newest = 0;
  let tail = '';
  for (const f of files) {
    const base = path.basename(f.rel);
    let res: 'pass' | 'fail' | undefined;
    for (const r of newestFirst) {
      const pf = r.perFile[f.rel] ?? Object.entries(r.perFile).find(([k]) => path.basename(k) === base)?.[1];
      if (pf) res = pf;
      else if (r.files.some((x) => path.basename(x) === base)) res = st(r) === 'pass' ? 'pass' : 'fail';
      else if (!r.files.length && !Object.keys(r.perFile).length) res = st(r) === 'pass' ? 'pass' : 'fail';
      if (res) {
        newest = Math.max(newest, Date.parse(r.at));
        tail ||= r.tail;
        break;
      }
    }
    if (res) { known++; if (res === 'fail') fails++; }
  }
  if (!known) {
    if (lastError) return { label, ok: null, detail: `dernier lancement impossible (${lastError.tail}) : corrige l’environnement puis relance les tests` };
    return { label, ok: null, detail: 'no result yet: run the tests (“Run tests” button)' };
  }
  if (await changedSince(step, c, newest)) {
    return { label, ok: null, detail: 'stale result (code changed since the last run): re-run the tests' };
  }
  const when = ago(newest);
  if (fails) return { label, ok: false, detail: `${when} · ${tail}` };
  if (known < files.length) return { label, ok: null, detail: `partial result (${known}/${files.length} files) · ${when}` };
  return { label, ok: true, detail: `${when} · ${tail}` };
}

export function healthOf(step: Step, results: CheckResult[], m: { loc: number; stubs: number }): Health {
  const runs = results.filter((r) => r.label.startsWith('$ ') || r.label.startsWith('tests ('));
  if (runs.some((r) => r.ok === false)) return 'broken';
  if (m.loc === 0 && stepPaths(step).length > 0) return 'none';
  if (m.stubs > 0) return 'incomplete';
  if (runs.some((r) => r.ok === true)) return 'works';
  return 'unverified';
}

export const needsTests = (st: Step) => st.needsTestsUser ?? st.needsTests ?? true;

/** Health of a step that does not need tests: judged on the code and the non-test checks only. */
export function healthNoTest(step: Step, results: CheckResult[], m: { loc: number; stubs: number }): Health {
  if (m.loc === 0 && stepPaths(step).length > 0) return 'none';
  if (m.stubs > 0 || results.some((r) => r.ok === false)) return 'incomplete';
  return 'works';
}
