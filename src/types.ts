export type Check =
  | { type: 'file_exists'; path: string }
  | { type: 'grep'; pattern: string; path: string }
  | { type: 'test_file'; path: string }
  | { type: 'no_errors'; path: string }
  | { type: 'command'; cmd: string };

export interface Step {
  id: string;
  name: string;
  description: string; // "done" criterion
  weight: number; // 1-5
  expectedLoc: number; // expected size (lines) once the step is finished
  paths: string[]; // files/folders where the step shows in the code
  checks: Check[]; // automatic local checks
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
  ok: boolean | null; // null = no result yet
  detail?: string; // last output line (tests)
}
export type Health = 'works' | 'incomplete' | 'broken' | 'unverified' | 'none';
export interface StepScore {
  percent: number;
  local: number; // locally measured %
  status: Status;
  note: string;
  checks: CheckResult[];
  ai: boolean; // refined by AI during this analysis
  health?: Health; // working / incomplete / broken / unverified / no code
  raw?: number; // % before capping
  fp?: string; // fingerprint of the step's code at scoring time
  noTest?: boolean; // this step does not need tests: no 70% cap
  testFiles?: string[]; // test files related to the step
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
  refined: number; // number of steps sent to the AI
}
export interface State {
  plan: Plan;
  history: Entry[];
}

/** Result of a test run started by the user in their terminal. */
export interface TestRun {
  command: string;
  exitCode: number;
  status?: 'pass' | 'fail' | 'error'; // error = environment problem (missing runner/module, Ctrl+C), not a test failure
  at: string; // ISO
  files: string[]; // test files named in the command
  perFile: Record<string, 'pass' | 'fail'>; // per-file detail parsed from the output
  tail: string; // summary line
}
