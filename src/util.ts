import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';

const run = promisify(execFile);

export interface FileRef { uri: vscode.Uri; rel: string }

export async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
  } catch {
    return undefined;
  }
}

export async function writeText(uri: vscode.Uri, text: string) {
  await vscode.workspace.fs.writeFile(uri, Buffer.from(text, 'utf8'));
}

export async function git(root: vscode.Uri, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd: root.fsPath, maxBuffer: 4_000_000 });
    return stdout.trim();
  } catch {
    return '';
  }
}

export async function listFiles(): Promise<FileRef[]> {
  const exclude = '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**,**/build/**,**/.projectpilot/**,**/*.lock,**/package-lock.json,**/__pycache__/**,**/*.pyc,**/.venv/**,**/venv/**,**/.pytest_cache/**,**/.mypy_cache/**,**/.ruff_cache/**,**/.next/**,**/target/**,**/coverage/**,**/.idea/**,**/.DS_Store,**/*.log,**/*.sqlite*,**/*.db}';
  const files = await vscode.workspace.findFiles('**/*', exclude, 3000);
  return files.map((uri) => ({ uri, rel: vscode.workspace.asRelativePath(uri, false) })).sort((a, b) => a.rel.localeCompare(b.rel));
}

export function norm(p: string): string {
  return p.trim().replace(/^\.?\//, '').replace(/\/+$/, '');
}

/** fichiers dont le chemin est p (fichier) ou sous p (dossier) */
export function under<T extends { rel: string }>(files: T[], p: string): T[] {
  const n = norm(p);
  if (!n || n === '.') return files;
  return files.filter((f) => f.rel === n || f.rel.startsWith(n + '/'));
}

export function extractJson(text: string): any {
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e < 0) throw new Error('Unreadable AI response (no JSON).');
  return JSON.parse(text.slice(s, e + 1));
}

const ENV_RE = /(command not found|is not recognized as an internal|No module named '?_?pytest|Cannot find module '(jest|vitest|mocha)|Missing script|npm ERR! missing script|no tests ran|collected 0 items|no tests found)/i;

/** Distingue un vrai échec de test d'un problème d'environnement (qui ne dit rien sur le code). */
export function runStatus(cmd: string, exitCode: number, text: string): 'pass' | 'fail' | 'error' {
  if (exitCode === 0) return 'pass';
  if ([126, 127, 130, 137, 143].includes(exitCode) || ENV_RE.test(text)) return 'error';
  if (/pytest/.test(cmd) && exitCode !== 1) return 'error';
  return 'fail';
}
