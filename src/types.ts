export type Check =
  | { type: 'file_exists'; path: string }
  | { type: 'grep'; pattern: string; path: string }
  | { type: 'test_file'; path: string }
  | { type: 'no_errors'; path: string }
  | { type: 'command'; cmd: string };

export interface Step {
  id: string;
  name: string;
  description: string; // critère "terminé"
  weight: number; // 1-5
  expectedLoc: number; // taille attendue (lignes) quand l'étape est finie
  paths: string[]; // fichiers/dossiers où l'étape se voit dans le code
  checks: Check[]; // vérifications locales automatiques
  needsTests?: boolean; // set by AI: false for steps that tests cannot prove (docs, design, config…)
  needsTestsUser?: boolean; // user override (wins over AI)
}
export interface Plan {
  goal: string;
  sourceFile: string;
  sourceHash: string;
  steps: Step[];
}
export type Status = 'done' | 'in_progress' | 'todo' | 'blocked';
export interface CheckResult {
  label: string;
  ok: boolean | null; // null = non exécuté (commande non autorisée)
  detail?: string; // dernière ligne de sortie (tests)
}
export type Health = 'works' | 'incomplete' | 'broken' | 'unverified' | 'none';
export interface StepScore {
  percent: number;
  local: number; // % mesuré localement
  status: Status;
  note: string;
  checks: CheckResult[];
  ai: boolean; // affiné par l'IA lors de cette analyse
  health?: Health; // fonctionne / incomplet / cassé / non vérifié
  raw?: number; // % avant plafonnement
  fp?: string; // fingerprint of the step's code + test results at scoring time
  noTest?: boolean; // this step does not need tests: no 70% cap
  testFiles?: string[]; // fichiers de test liés à l'étape
}
export interface Entry {
  sha: string;
  date: string;
  subject: string;
  commitsCovered: number;
  overall: number;
  steps: Record<string, StepScore>;
  summary: string;
  verdict: 'on_track' | 'at_risk' | 'off_track';
  nextSteps: string[];
  risks: string[];
  provider: string; // local | lm | cli | api
  refined: number; // nb d'étapes envoyées à l'IA
}
export interface State {
  plan: Plan;
  history: Entry[];
  approvedCommands: string[];
}

/** Résultat d'un lancement de tests fait par l'utilisateur dans son terminal. */
export interface TestRun {
  command: string;
  exitCode: number;
  status?: 'pass' | 'fail' | 'error'; // error = environnement (lanceur/module introuvable, Ctrl+C), pas un échec de test
  at: string; // ISO
  files: string[]; // fichiers de test cités dans la commande
  perFile: Record<string, 'pass' | 'fail'>; // détail lu dans la sortie
  tail: string; // ligne de résumé
}
