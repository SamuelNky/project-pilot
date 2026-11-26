import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { extractJson } from './util';

export type Tier = 'plan' | 'score';
export interface AIResult { text: string; provider: 'lm' | 'cli' | 'api' }

export const KEY = 'projectPilot.anthropicKey';
let secrets: vscode.SecretStorage;
export const initAI = (s: vscode.SecretStorage) => { secrets = s; };
export let onProgress: (msg: string) => void = () => {};
export const setProgress = (f: (msg: string) => void) => { onProgress = f; };
export const setKey = (k: string) => secrets.store(KEY, k);

async function callProvider(p: string, system: string, user: string, maxTokens: number, tier: Tier): Promise<AIResult> {
  if (p === 'lm') return { text: await viaLM(system, user, tier), provider: 'lm' };
  if (p === 'cli') return { text: await viaCLI(system, user, tier), provider: 'cli' };
  if (p === 'api') return { text: await viaAPI(system, user, maxTokens, tier), provider: 'api' };
  throw new Error('fournisseur inconnu');
}

/** Essaie chaque fournisseur jusqu'à obtenir un JSON valide. */
export async function askAIJson(system: string, user: string, maxTokens: number, tier: Tier): Promise<{ json: any; provider: string }> {
  const pref = vscode.workspace.getConfiguration('projectPilot').get<string>('provider', 'auto');
  const order = pref === 'auto' ? ['lm', 'cli', 'api'] : [pref];
  const errors: string[] = [];
  for (const p of order) {
    onProgress(`asking ${p === 'lm' ? 'IDE model' : p === 'cli' ? 'claude CLI' : 'API'}…`);
    try {
      const r = await callProvider(p, system, user, maxTokens, tier);
      return { json: extractJson(r.text), provider: r.provider };
    } catch (e: any) {
      errors.push(`${p}: ${String(e?.message ?? e).slice(0, 160)}`);
    }
  }
  throw new Error('No AI provider gave a valid answer → ' + errors.join(' | '));
}

async function viaLM(system: string, user: string, tier: Tier): Promise<string> {
  const models = await vscode.lm.selectChatModels({});
  if (!models.length) throw new Error('no model exposed by this IDE');
  const label = (m: vscode.LanguageModelChat) => `${m.id} ${m.family}`;
  const pick =
    tier === 'score'
      ? models.find((m) => /haiku|mini|flash|lite/i.test(label(m))) ?? models[0]
      : models.find((m) => /sonnet|gpt-4|pro/i.test(label(m))) ?? models[0];
  const cts = new vscode.CancellationTokenSource();
  const timer = setTimeout(() => cts.cancel(), 60_000);
  try {
    const res = await pick.sendRequest([vscode.LanguageModelChatMessage.User(system + '\n\n' + user)], {}, cts.token);
    let t = '';
    for await (const chunk of res.text) t += chunk;
    if (cts.token.isCancellationRequested) throw new Error('IDE model: timed out (60 s) — maybe waiting for your permission');
    return t;
  } catch (e: any) {
    if (cts.token.isCancellationRequested) throw new Error('IDE model: timed out (60 s) — maybe waiting for your permission');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function findClaude(): string {
  const cfg = vscode.workspace.getConfiguration('projectPilot').get<string>('claudePath', '');
  if (cfg) return cfg;
  const home = os.homedir();
  const candidates = [
    path.join(home, '.claude', 'local', 'claude'),
    path.join(home, '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? 'claude';
}

function viaCLI(system: string, user: string, tier: Tier): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--system-prompt', system,
      '--model', tier === 'plan' ? 'sonnet' : 'haiku',
      '--disallowedTools', 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit',
    ];
    // cwd neutre : évite de charger le CLAUDE.md / les outils du projet
    const child = spawn(findClaude(), args, { cwd: os.tmpdir(), env: process.env });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('CLI: timed out (120 s)')); }, 120_000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e: any) => {
      clearTimeout(timer);
      reject(new Error(e?.code === 'ENOENT' ? 'claude CLI not found (setting projectPilot.claudePath)' : String(e)));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0 && out.trim() ? resolve(out) : reject(new Error(`CLI code ${code} ${err.slice(0, 200)}`));
    });
    child.stdin.write(user);
    child.stdin.end();
  });
}

async function viaAPI(system: string, user: string, maxTokens: number, tier: Tier): Promise<string> {
  const key = await secrets.get(KEY);
  if (!key) throw new Error('API key missing (command “Set Anthropic API key”)');
  const cfg = vscode.workspace.getConfiguration('projectPilot');
  const model = tier === 'plan' ? cfg.get<string>('planModel', 'claude-sonnet-5-5') : cfg.get<string>('scoreModel', 'claude-haiku-5-5');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    signal: AbortSignal.timeout(90_000),
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, temperature: 0, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data: any = await res.json();
  return (data.content ?? []).map((b: any) => b.text ?? '').join('');
}
